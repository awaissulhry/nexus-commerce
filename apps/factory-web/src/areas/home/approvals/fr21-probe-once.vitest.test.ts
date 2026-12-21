import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../lib/api/client'
import { ApiError } from '../../../lib/api/errors'
import { recordAddress } from '../../../lib/records/record-links'
import { OFFICE_PAGES } from '../../../shell/nav/office-nav'
import { officeAddress } from '../../../links/approve/office/model'
import { taskHref } from '../../_shared/customer-override/model'
import { answerHref } from '../../production/work-orders/record/customer/model'
import { stillDoorOf } from '../../sales/orders/record/changes/model'
import { requestHref } from '../../warehouse/receipts/held/model'
import { openAddress } from '../notifications/model'
import { controlsOf, inboxAddress, nextControls, probePlan, type InboxControls } from './inbox'
import { approvalsOpenHref, openKindOf, OPEN_KINDS } from '../../../lib/approvals/open-kind'
import { probeOpen } from './requests/use-request-review'

/**
 * FR-6 (fix round 21 Dec, R2 #11; read from the code only, so this test came first): opening a request in Home › Approvals asked
 * its id as an engine task, a customer request, a batch and a work-order change — up to three 404s in the console for one open.
 * Two ways it happened, both from the code: (1) a tile pressed while a request was open — for one render the page drew the new
 * view from the old view's rows, the id was not listed, and the probe ran before the new view was read; (2) a request that
 * just left the list (a quote approved here, a live event) — its id was still open and was asked as everything else.
 * Now: a door that knows what it opens says it in the address (`&as=task|request|change|quote`), and so does the row the id was
 * listed as; the probe asks only that one. Nothing is asked while the inbox reads. An old or typed address keeps the old order.
 */

const notFound = () => new ApiError('not_found', 404, 'not_found', 'Not found.', null, [])
type Call = { readonly method: string; readonly path: string; readonly query?: unknown }

/** A client that answers 404 to every read (another customer's id, PW-H01b; or none of these), or a bare 200 for one path prefix. */
function client(found: string | null = null): { api: ApiClient; calls: Call[] } {
  const calls: Call[] = []
  const reply = async (call: Call) => {
    calls.push(call)
    if (found && call.path.startsWith(found)) return call.path === '/production/brand-requests' ? { asOf: 'x', items: [{}], count: 1, waitingByKind: [], live: { events: [] } } : {}
    if (call.path === '/production/brand-requests') return { asOf: 'x', items: [], count: 0, waitingByKind: [], live: { events: [] } }
    throw notFound()
  }
  const api = {
    get: async (path: string, options: { query?: unknown } = {}) => reply({ method: 'GET', path, query: options.query }),
  } as unknown as ApiClient
  return { api, calls }
}
const all = { tasks: true, requests: true, changes: true }

describe('FR-6: probeOpen with a kind asks only that one', () => {
  it('a task, a customer request, a batch, a work-order change: ONE read each, never the others', async () => {
    const task = client()
    expect(await probeOpen(task.api, 'id-1', all, 'task')).toBe('none')
    expect(task.calls.map((call) => call.path)).toEqual(['/approvals/tasks/id-1'])

    const request = client()
    expect(await probeOpen(request.api, 'id-2', all, 'request')).toBe('none')
    expect(request.calls.map((call) => call.path)).toEqual(['/production/brand-requests/id-2'])

    const change = client()
    expect(await probeOpen(change.api, 'id-3', all, 'change')).toBe('none')
    expect(change.calls.map((call) => call.path)).toEqual(['/production/work-order-changes/id-3'])

    const batch = client()
    expect(await probeOpen(batch.api, 'id-4', all, 'batch')).toBe('none')
    expect(batch.calls).toEqual([{ method: 'GET', path: '/production/brand-requests', query: { batchId: 'id-4', status: 'ALL', limit: 200 } }])
  })

  it('a read that is not a 404 opens that kind (its window says the problem with Try again); a 404 is the neutral "not there any more"', async () => {
    const found = client('/approvals/tasks/')
    // A bare 200 fails the task's parse: not a 404, so it opens as the task (its review reads it again and says what went wrong).
    expect(await probeOpen(found.api, 'id-1', all, 'task')).toBe('task')
    expect(found.calls).toHaveLength(1)
    const batch = client('/production/brand-requests')
    expect(await probeOpen(batch.api, 'b-1', all, 'batch')).toBe('batch')
  })

  it('a quote approval is never asked by its id (it opens from its listed row): no read, the neutral "not there any more"', async () => {
    const quote = client()
    expect(await probeOpen(quote.api, 'q-1', all, 'quote')).toBe('none')
    expect(quote.calls).toEqual([])
  })

  it('without the read right of that kind nothing is asked', async () => {
    const narrow = client()
    expect(await probeOpen(narrow.api, 'x', { tasks: false, requests: false, changes: false }, 'task')).toBe('none')
    expect(await probeOpen(narrow.api, 'x', { tasks: false, requests: false, changes: false }, 'request')).toBe('none')
    expect(await probeOpen(narrow.api, 'x', { tasks: false, requests: false, changes: false }, 'change')).toBe('none')
    expect(narrow.calls).toEqual([])
  })

  it('without a kind (an old or typed address) the old order stays: task, request, batch, change', async () => {
    const foreign = client()
    expect(await probeOpen(foreign.api, 'brand-a-request', all)).toBe('none')
    expect(foreign.calls.map((call) => call.path)).toEqual(['/approvals/tasks/brand-a-request', '/production/brand-requests/brand-a-request', '/production/brand-requests', '/production/work-order-changes/brand-a-request'])
    const legacy = client()
    expect(await probeOpen(legacy.api, 'x', all, null)).toBe('none')
    expect(legacy.calls).toHaveLength(4)
  })
})

describe('FR-6: when the page asks at all (probePlan)', () => {
  const settled = { openId: 'id-1', loaded: true, view: 'waiting' as const, readView: 'waiting' as const, listed: null, asked: false, target: null, hint: null, remembered: null }

  it('nothing while the inbox reads: not loaded, or the view in the address not read yet (a tile just pressed)', () => {
    expect(probePlan({ ...settled, loaded: false })).toBeNull()
    expect(probePlan({ ...settled, readView: null })).toBeNull()
    expect(probePlan({ ...settled, view: 'overdue', readView: 'waiting' })).toBeNull()
    expect(probePlan({ ...settled, view: 'overdue', readView: 'overdue' })).toEqual({ kind: null })
  })

  it('nothing for no id, a listed row, an id asked already, or a window kept open', () => {
    expect(probePlan({ ...settled, openId: null })).toBeNull()
    expect(probePlan({ ...settled, listed: 'task' })).toBeNull()
    expect(probePlan({ ...settled, asked: true })).toBeNull()
    expect(probePlan({ ...settled, target: 'request' })).toBeNull()
  })

  it('the kind the door said wins; else the kind the id was listed as; else the old order', () => {
    expect(probePlan({ ...settled, hint: 'change' })).toEqual({ kind: 'change' })
    expect(probePlan({ ...settled, hint: 'task', remembered: 'request' })).toEqual({ kind: 'task' })
    expect(probePlan({ ...settled, remembered: 'task' })).toEqual({ kind: 'task' })
    expect(probePlan({ ...settled })).toEqual({ kind: null })
  })

  it('a quote that just left the list (decided here, or by someone else) is not asked as anything: its next opens, or the window closes', () => {
    expect(probePlan({ ...settled, remembered: 'quote' })).toBeNull()
    // A door that names a quote (the bell's "a quote waits for your yes") asks nothing either, and says "not there any more".
    expect(probePlan({ ...settled, hint: 'quote' })).toEqual({ kind: 'quote' })
  })
})

describe('FR-6: the address keeps what the id is, only with the id', () => {
  const read = (query: string) => controlsOf(new URLSearchParams(query))

  it('`as=` is read when it names a kind; another word is ignored', () => {
    expect(OPEN_KINDS).toEqual(['task', 'request', 'batch', 'change', 'quote'])
    expect(openKindOf('task')).toBe('task')
    expect(openKindOf('TASK')).toBeNull()
    expect(openKindOf('')).toBeNull()
    expect(read('open=t1&as=task').opens).toBe('task')
    expect(read('open=t1&as=nonsense').opens ?? null).toBeNull()
    expect(read('open=t1').opens ?? null).toBeNull()
    // Without an id the word means nothing.
    expect(read('as=task').opens ?? null).toBeNull()
  })

  it('written back with its id, dropped when another id opens or the review closes', () => {
    const now: InboxControls = { ...read('open=t1&as=task'), view: 'waiting' }
    expect(inboxAddress(now)).toBe('?open=t1&as=task')
    expect(inboxAddress({ ...now, open: null })).toBe('')
    expect(inboxAddress(nextControls(now, { view: 'decided' }))).toBe('?view=decided&open=t1&as=task')
    expect(inboxAddress(nextControls(now, { open: 't2' }))).toBe('?open=t2')
    expect(inboxAddress(nextControls(now, { open: null }))).toBe('')
  })
})

describe('FR-6: every door that knows what it opens says it', () => {
  it('the helper: the id first (older checks look for `?open=`), then its kind', () => {
    expect(approvalsOpenHref('/w/DEMO', 'r 1', 'request')).toBe('/w/DEMO/home/approvals?open=r%201&as=request')
  })

  it('a customer request (the work order’s Customer card) → request; a second person’s grant → task; a work-order change → change', () => {
    expect(answerHref('/w/DEMO', 'r 1')).toBe('/w/DEMO/home/approvals?open=r%201&as=request')
    expect(taskHref('/w/DEMO', 't1')).toBe('/w/DEMO/home/approvals?open=t1&as=task')
    const place = { prefix: '/w/DEMO', record: '/w/DEMO/sales/orders/o1', address: (ref: { type: string; id: string }) => `/records/${ref.type}/${ref.id}` }
    expect(stillDoorOf({ kind: 'WORK_ORDER_CHANGE', ref: { type: 'WorkOrderChange', id: 'c1', number: null } } as Parameters<typeof stillDoorOf>[0], place)).toBe('/w/DEMO/home/approvals?open=c1&as=change')
    expect(requestHref('/w/DEMO', 't2')).toBe('/w/DEMO/home/approvals?open=t2&as=task')
    expect(recordAddress({ type: 'ApprovalTask', id: 't3' }, OFFICE_PAGES)).toBe('/home/approvals?open=t3&as=task')
  })

  it('the bell and the mailed link: an engine request → task, a quote approval → quote, anything else as before', () => {
    const note = { companyId: 'c1', record: { type: 'ApprovalTask', id: 't1', label: 'PO-1' } }
    expect(openAddress({ ...note, anchor: 'approval:t1' }, OFFICE_PAGES)).toBe('/home/approvals?open=t1&as=task')
    expect(openAddress({ ...note, record: { type: 'Quote', id: 'q1', label: 'Q-1' }, anchor: 'approval:a1' }, OFFICE_PAGES)).toBe('/home/approvals?open=a1&as=quote')
    expect(openAddress({ ...note, record: { type: 'SalesOrder', id: 'so1', label: 'SO-1' }, anchor: 'approval:r1' }, OFFICE_PAGES)).toBe('/home/approvals?open=r1')
    const companies = [{ id: 'c1', code: 'DEMO' }]
    expect(officeAddress({ record: { type: 'Quote', id: 'q', label: 'Q-1' }, companyId: 'c1', anchor: 'approval:a1' }, companies, companies[0]!)).toBe('/w/DEMO/home/approvals?open=a1&as=quote')
    expect(officeAddress({ record: { type: 'ApprovalTask', id: 't', label: 'PO-1' }, companyId: 'c1', anchor: 'approval:t' }, companies, companies[0]!)).toBe('/w/DEMO/home/approvals?open=t&as=task')
  })

  it('the page and the other doors use them (no door builds a bare `?open=` of a kind it knows)', () => {
    const source = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')
    const page = source('./Approvals.tsx')
    expect(page).toContain('probePlan({')
    expect(page).toContain('probeOpen(api, openId, { tasks: can.tasks, requests: can.requests, changes: can.changes }, kind)')
    expect(page).toContain('setReadView(view)')
    expect(source('./requests/view/NextSteps.tsx')).toContain("approvalsOpenHref(prefix, ref.id, 'change')")
    expect(source('../../purchasing/orders/depth/view/LinesDepth.tsx')).toContain("approvalsOpenHref(prefix, task.id, 'task')")
  })
})
