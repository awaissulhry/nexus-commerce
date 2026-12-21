import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../lib/api/client'
import { ApiError } from '../../../lib/api/errors'
import { recordPageOf } from '../../shell/nav/portal-nav'
import { openItems, receiptOf } from '../neworder/request-model'
import { EMPTY_COMPOSE } from '../../../lib/request-compose/model'
import { fetchRequest, type SendAnswer } from '../requests/api'
import { REQUESTS } from '../requests/design-data'
import { EMAIL_KIND, isEmailKind, requestHref } from '../requests/model'
import { listRowsOf, rowViewOf, type ListWords } from './list-view-model'
import { rowHref, threadHref } from './model'
import { readRequestRoute } from './request-record'

/**
 * FR-10 (fix round 2026-12-21, R2 #3) — a brand person WITH the drafts right (portal.orderDrafts.edit) who opened an e-mail request
 * (an `Inquiry`) from the Orders list read a 404 on every open: the route asked the draft read (GET /portal/order-requests/:id) first,
 * which knows no such id, then fell back to the e-mail page. A door that KNOWS the row is an e-mail request now says so in the address
 * (`?k=email`) and the route reads only the e-mail request. No mark (an old or typed address): as before.
 * The brand wall: the mark opens no door — the e-mail page reads GET /portal/inquiries/:id itself, and another customer's id answers 404
 * there (the server's wall, W37), which the page draws as its neutral "not one of yours". Written, not run (Owner rule: checks at the end).
 */

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')

// A fake API that records every path asked: the draft read on /portal/order-requests/:id, the e-mail request on /portal/inquiries/:id,
// the e-mail requests' list on /portal/inquiries.
function apiOf(answers: { draft?: unknown; email?: unknown; list?: unknown }) {
  const asked: string[] = []
  const answer = (value: unknown) => (value instanceof Error ? Promise.reject(value) : Promise.resolve(value))
  const api = {
    get: (path: string) => {
      asked.push(path)
      return answer(path.startsWith('/portal/order-requests/') ? answers.draft : path === '/portal/inquiries' ? answers.list : answers.email)
    },
  } as unknown as ApiClient
  return { api, asked }
}

const EMAIL_ID = '01a28114-5ed4-718a-9c90-5d6b04915700'
const OTHER_CUSTOMERS_ID = '01a28114-5ed4-718a-9c90-5d6b04915799'
const notFound = () => new ApiError('not_found', 404, 'NOT_FOUND', 'Request not found.')
const DRAFTS = { mayDraft: true, reads: true }

describe('FR-10 R2 #3 — the route with the e-mail mark asks no draft read', () => {
  it('with the mark and the drafts right: the e-mail page at once, nothing asked here', async () => {
    const fake = apiOf({ draft: notFound() })
    expect(await readRequestRoute(fake.api, EMAIL_ID, { ...DRAFTS, email: true })).toEqual({ kind: 'email' })
    expect(fake.asked).toEqual([])
    expect(fake.asked.some((path) => path.startsWith('/portal/order-requests/'))).toBe(false)
  })

  it('with the mark and only the orders right: the same — no list read either', async () => {
    const fake = apiOf({ list: { rows: [], counts: { needsYou: 0, open: 0 }, complete: true } })
    expect(await readRequestRoute(fake.api, EMAIL_ID, { mayDraft: false, reads: true, email: true })).toEqual({ kind: 'email' })
    expect(fake.asked).toEqual([])
  })

  it('without the mark (an old or typed address): as before — the draft read first, its 404 gives the e-mail page', async () => {
    const fake = apiOf({ draft: notFound() })
    expect(await readRequestRoute(fake.api, EMAIL_ID, DRAFTS)).toEqual({ kind: 'email' })
    expect(fake.asked).toEqual([`/portal/order-requests/${EMAIL_ID}`])
    const record = { request: { id: EMAIL_ID } }
    expect(await readRequestRoute(apiOf({ draft: record }).api, EMAIL_ID, { ...DRAFTS, email: false })).toEqual({ kind: 'draft', record })
  })

  it('the brand wall: another customer\'s id with the mark still reads nothing — its e-mail read answers 404, the page\'s neutral words', async () => {
    const fake = apiOf({ email: notFound(), draft: { request: { id: OTHER_CUSTOMERS_ID } } })
    // The route itself asks nothing (not even the draft read, which would answer only for the reader's own customer anyway).
    expect(await readRequestRoute(fake.api, OTHER_CUSTOMERS_ID, { ...DRAFTS, email: true })).toEqual({ kind: 'email' })
    expect(fake.asked).toEqual([])
    // The e-mail page's one read is the server-walled GET /portal/inquiries/:id: a 404 for another customer's id.
    await expect(fetchRequest(fake.api, OTHER_CUSTOMERS_ID)).rejects.toMatchObject({ kind: 'not_found' })
    expect(fake.asked).toEqual([`/portal/inquiries/${OTHER_CUSTOMERS_ID}`])
    // …which the page draws as "missing" (the neutral "not one of yours" words), never an error with Try again, never a field of it.
    const page = read('../requests/RequestPage.tsx')
    expect(page).toContain("setState(isApiError(error) && (error.kind === 'not_found' || error.kind === 'invalid') ? 'missing' : 'error')")
  })

  it('the mark is one exact value; anything else is no mark', () => {
    expect(EMAIL_KIND).toBe('email')
    expect(isEmailKind('email')).toBe(true)
    for (const other of [null, undefined, '', 'EMAIL', 'draft', ['email'], 'email ']) expect(isEmailKind(other as string | null)).toBe(false)
  })

  it('the page reads the mark from its address and hands it to the route', () => {
    const page = read('./RequestOrderPage.tsx')
    expect(page).toContain("const email = isEmailKind(useSearchParams().get('k'))")
    expect(page).toContain('const route = await readRequestRoute(api, id, { mayDraft, reads, email })')
  })
})

describe('FR-10 R2 #3 — every door that knows the row is an e-mail request says so', () => {
  const PREFIX = '/p/BRAND-BETA'
  const request = listRowsOf(null, '', [REQUESTS[0]!], [], 'en')[0]!
  const marked = `${PREFIX}/orders/requests/${REQUESTS[0]!.id}?k=email`

  it('requestHref: the mark only when asked', () => {
    expect(requestHref(PREFIX, 'abc')).toBe(`${PREFIX}/orders/requests/abc`)
    expect(requestHref(PREFIX, 'abc', { email: true })).toBe(`${PREFIX}/orders/requests/abc?k=email`)
    expect(requestHref(PREFIX, 'a/b', { email: true })).toBe(`${PREFIX}/orders/requests/a%2Fb?k=email`)
  })

  it('the Orders list: the row, its chat door and the shared cells\' door', () => {
    expect(request.kind).toBe('request')
    expect(rowHref(PREFIX, request)).toBe(marked)
    expect(threadHref(PREFIX, request)).toBe(marked)
    const words: ListWords = { t: (key) => key, list: (key) => key, locale: 'en', day: (iso) => iso }
    const view = rowViewOf(request, { prefix: PREFIX, words })
    expect(view.href).toBe(marked)
    expect(view.number.door).toMatchObject({ href: marked }) // a Door is { href, tip } or { held }
    expect(view.messages.href).toBe(marked)
  })

  it('the sheet\'s doors of an e-mail request, the receipt and the side column', () => {
    expect(read('./OrdersPage.tsx')).toContain('router.push(requestHref(frame.prefix, inquiryIdOfKey(key), { email: true }))')
    expect(read('../neworder/ComposePage.tsx')).toContain('openHref: requestHref(frame.prefix, answer.answer.request.id, { email: true })')
    const answer = { request: { id: EMAIL_ID, shipTo: null, customerRef: null, wantedDate: null, receivedAt: '2026-12-21T09:00:00Z' }, receipt: { yourNumber: null, subject: 'Made-up' } } as unknown as SendAnswer
    expect(receiptOf(answer, EMPTY_COMPOSE, [], PREFIX, (iso) => iso).requestHref).toBe(`${PREFIX}/orders/requests/${EMAIL_ID}?k=email`)
    const items = openItems(REQUESTS.filter((row) => row.state.open), PREFIX, 'en', (iso) => iso)
    expect(items.length).toBeGreaterThan(0)
    for (const item of items) expect(item.href).toBe(`${PREFIX}/orders/requests/${item.id}?k=email`)
  })

  it('the API\'s links (notifications, tasks, mails via /open/Inquiry/<id>) land with the mark; an order request\'s pages do not get it', () => {
    expect(recordPageOf(['CUSTOMER'], 'Inquiry', EMAIL_ID)).toBe(`/orders/requests/${EMAIL_ID}?k=email`)
    expect(recordPageOf(['CUSTOMER'], 'SalesOrder', EMAIL_ID)).toBe(`/orders/${EMAIL_ID}`)
    // A Draft or Sent order (PortalOrderRequest) is never marked: the sent line's "Open the order" keeps the plain address.
    expect(read('./OrdersPage.tsx')).toContain(': requestHref(frame.prefix, sentLine.page.id)) : null,')
  })
})
