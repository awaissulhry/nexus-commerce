import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { waste } from './fixtures'
import { watchFollowUp } from './followUp'
import { linesOf } from './history'
import { rowOf, stopItem } from './rows'
import { listSearch, morePages, stopOne } from './wasteApi'
import { askAgain, decideRows, lookAt, mustLook, refusedSaid, sendLook, sendNow, type Sending } from './wasteCalls'
import type { FollowUpView, HistoryItem, PreviewStep } from './wasteTypes'
import { askLines } from '../negativeAsks'

const NOW = Date.parse('2026-12-25T12:00:00Z'), SOON = new Date(NOW + 20_000).toISOString()
const step = (rowId: string, over: Partial<PreviewStep> = {}): PreviewStep => ({ rowId, action: 'NEGATE_EXACT', text: 'x', place: { portfolio: null, campaign: { id: 'c', name: 'C' }, adGroup: { id: 'g', name: 'G' } }, from: null, to: null, lands: 'amazon', runsAt: null, refusal: null, raise: false, needsCode: false, tool: null, summary: null, ...over })
const list = (...ids: string[]): Sending[] => ids.map((id) => ({ id, items: [stopItem(waste({ id }))] }))
type Call = { method: string; path: string; body: Record<string, unknown> | null; key: string | null }
let calls: Call[], answers: Record<string, Array<{ status?: number; body: unknown }>>
beforeEach(() => {
  vi.useFakeTimers({ now: NOW }); calls = []; answers = {}
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url).replace(/^.*?\/api\//, ''), at = Object.keys(answers).find((k) => path.startsWith(k)), a = at ? (answers[at]!.length > 1 ? answers[at]!.shift()! : answers[at]![0]!) : { status: 404, body: { error: `no answer for ${path}` } }
    calls.push({ method: init?.method ?? 'GET', path, body: init?.body ? JSON.parse(String(init.body)) : null, key: new Headers(init?.headers).get('idempotency-key') })
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200, headers: { 'content-type': 'application/json' } })
  }))
})
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })
const sent = (path: string) => calls.filter((c) => c.path.startsWith(path))

describe('many rows are one press and one stop', () => {
  it('one look, one request, and one thing to stop for all of them', async () => {
    answers['advertising/waste/preview'] = [{ body: { steps: [step('a'), step('b'), step('c', { refusal: { code: 'held', label: 'The ad group is 5 days old: nothing is stopped in a place younger than 14 days.' } })], blocked: 1, planHash: 'h1' } }]
    answers['advertising/waste/apply'] = [{ status: 202, body: { changeSetId: 'set1', status: 'queued', executeAfter: SOON, approve: { ok: true } } }]
    const out = await sendNow(list('a', 'b', 'c'))
    if (out === 'look') throw new Error('look')
    expect(sent('advertising/waste/apply')).toHaveLength(1)
    expect(sent('advertising/waste/apply')[0]!.body).toMatchObject({ planHash: 'h1' })
    expect(out.queued).toEqual([{ queueId: 'own:set1', stopAt: NOW + 20_000, rows: ['a', 'b'] }])
    expect(out.rows.c).toEqual({ ok: false, words: 'The ad group is 5 days old. Nexus stops nothing in the first 14 days' })
  })
  it('a block that would also stop a search that sold is shown first, and nothing is sent', async () => {
    answers['advertising/waste/preview'] = [{ body: { steps: [step('a', { reach: { windowDays: 60, currency: 'EUR', terms: 3, clicks: 9, orders: 1, sold: [{ text: 'y', orders: 1 }] } })], blocked: 0, planHash: 'h' } }]
    expect(await sendNow(list('a'))).toBe('look')
    expect(sent('advertising/waste/apply')).toHaveLength(0)
    expect(mustLook([step('a')])).toBe(false)
  })
  it('something moved between the look and the press: it is looked at once more, once', async () => {
    answers['advertising/waste/preview'] = [{ body: { steps: [step('a')], blocked: 0, planHash: 'h1' } }, { body: { steps: [step('a')], blocked: 0, planHash: 'h2' } }]
    answers['advertising/waste/apply'] = [{ status: 409, body: { error: 'preview again', planHash: 'h2' } }, { status: 202, body: { changeSetId: 's', status: 'queued', executeAfter: SOON } }]
    const out = await sendNow(list('a'))
    expect(sent('advertising/waste/apply').map((c) => c.body!.planHash)).toEqual(['h1', 'h2'])
    expect(out !== 'look' && out.rows.a!.ok).toBe(true)
    // Another request is another key: the server never takes it for the same one.
    expect(new Set(sent('advertising/waste/apply').map((c) => c.key)).size).toBe(2)
  })
  it('a window says that it moved, and does not send again by itself', async () => {
    answers['advertising/waste/preview'] = [{ body: { steps: [step('a')], blocked: 0, planHash: 'h1' } }]
    answers['advertising/waste/apply'] = [{ status: 409, body: { error: 'preview again' } }]
    const look = await lookAt(list('a')); if (!look.ok) throw new Error('look')
    const { out, answer } = await sendLook(look.data)
    expect([out.ok, answer.rows.a!.ok, sent('advertising/waste/apply').length]).toEqual([false, false, 1])
  })
  it('more than the server takes at once is said, not cut off', async () => {
    const out = await lookAt(Array.from({ length: 201 }, (_, i) => list(`r${i}`)[0]!))
    expect(out).toMatchObject({ ok: false, words: 'At most 200 in one go' })
    expect(calls).toHaveLength(0)
  })
  it('with a protection that goes first, one stop ends both steps', async () => {
    answers['advertising/waste/preview'] = [{ body: { steps: [step('a', { action: 'UNPROTECT' }), step('a', { after: 'UNPROTECT' })], blocked: 0, planHash: 'h' } }]
    answers['advertising/waste/apply'] = [{ status: 202, body: { changeSetId: 'rm', status: 'queued', executeAfter: SOON, followUp: { approvalId: 'rm' } } }]
    const out = await sendNow([{ id: 'a', items: [{ rowId: 'a', action: 'UNPROTECT', protectionId: 'p' }, stopItem(waste({ id: 'a' }))] }])
    expect(out !== 'look' && out.queued[0]!.queueId).toBe('follow:rm')
    answers['advertising/waste/follow-ups/rm/cancel'] = [{ body: { approvalId: 'rm', status: 'CANCELLED', changeSetId: null, rowIds: ['a'], results: [] } }]
    answers['agent/fleet/approvals/rm/undo'] = [{ body: { ok: true } }]
    answers['advertising/waste/waiting/decide'] = [{ body: { results: [{ approvalId: 'rm', ok: true, status: 'rejected' }] } }]
    expect((await stopOne('follow:rm')).ok).toBe(true)
    expect(calls.slice(-3).map((c) => c.path)).toEqual(['advertising/waste/follow-ups/rm/cancel', 'agent/fleet/approvals/rm/undo', 'advertising/waste/waiting/decide'])
  })
})

describe('yes and no', () => {
  const ask = (id: string, approvalId: string) => rowOf(waste({ id, waiting: { approvalId, by: { id: 'r1', name: 'Clear waste' }, at: '2026-12-25T06:00:00Z', expiresAt: null } }), null)
  it('the yeses of one press carry one press number and stop together; one question decides all its rows', async () => {
    answers['advertising/waste/waiting/decide'] = [{ body: { pressId: 'p', stopUntil: SOON, results: [{ approvalId: 'suggestion:1', ok: true, queued: [{ outboundQueueId: 'q1', stopUntil: SOON }] }, { approvalId: 'suggestion:2', ok: true, queued: [{ outboundQueueId: 'q2', stopUntil: SOON }] }] } }]
    const out = await decideRows([ask('a', 'suggestion:1'), ask('b', 'suggestion:1'), ask('c', 'suggestion:2')], true), body = sent('advertising/waste/waiting/decide')[0]!.body!
    expect(sent('advertising/waste/waiting/decide')).toHaveLength(1)
    expect(body.pressId).toMatch(/^[0-9a-f-]{36}$/)
    expect((body.decisions as unknown[]).length).toBe(2)
    expect(out.queued).toHaveLength(1)
    expect(out.queued[0]!.rows).toEqual(['a', 'b', 'c'])
  })
  it('a no is saved without a press, and the question of a rule can be asked again', async () => {
    answers['advertising/waste/waiting/decide'] = [{ body: { results: [{ approvalId: 'suggestion:1', ok: true, status: 'dismissed' }] } }]
    const out = await decideRows([ask('a', 'suggestion:1')], false)
    expect(out).toMatchObject({ rows: { a: { ok: true, words: 'No, saved' } }, queued: [] })
    expect(sent('advertising/waste/waiting/decide')[0]!.body).not.toHaveProperty('pressId')
    answers['advertising/suggestions/bulk'] = [{ body: { ok: true, results: [{ id: '1', ok: true }] } }]
    expect((await askAgain([ask('a', 'suggestion:1')])).a!.ok).toBe(true)
  })
  it('one line for each question, with every place it holds', () => {
    const lines = askLines([ask('a', 'suggestion:1'), ask('b', 'suggestion:1'), ask('c', 'suggestion:2')], null)
    expect(lines.map((l) => [l.id, l.group])).toEqual([['suggestion:1', 'r1'], ['suggestion:2', 'r1']])
    expect(lines[0]!.campaign!.name).toContain('and 1 more place')
    expect(askLines([rowOf(waste({ waiting: { approvalId: 'suggestion:1', by: { id: 'r1', name: 'x' }, at: '', expiresAt: null } }), 'Reading only')], null)[0]!.held).toContain('only read')
  })
})

describe('what the server says no to, in small words', () => {
  it('no word of the server is left', () => {
    for (const no of [{ code: 'held', label: '"tent" is a protected term: no negative and no pause may stop it.' }, { code: 'not_running_there', label: 'x' }, { code: 'other', label: 'The negative phrase already stands there.' }, { code: 'other', label: 'This search term was negated by a negative exact' }]) expect(refusedSaid(no)).not.toMatch(/negat|search term|protected term/i)
  })
})

describe('the list is read whole', () => {
  it('two big pages at most, and only what is set stands in the address', () => {
    expect([morePages(0), morePages(2500), morePages(2501), morePages(99_999)]).toEqual([[], [], [2], [2]])
    expect(listSearch({ market: 'all', show: 'work', pageSize: 2500 })).toBe('?show=work&pageSize=2500')
    expect(listSearch({ market: 'IT', lists: { productIds: 'p1,p2' } as never })).toBe('?market=IT&productIds=p1%2Cp2')
  })
})

describe('a block that waits until a protection is gone', () => {
  const view = (over: Partial<FollowUpView>): FollowUpView => ({ approvalId: 'rm', status: 'WAITING', changeSetId: null, rowIds: ['a'], results: [], why: null, createdAt: '', endedAt: null, ...over })
  const watch = (looks: Array<FollowUpView | null>, over = () => false) => { const log: string[] = []; let now = 0; return { log, end: watchFollowUp('rm', 20_000, { runNow: async (id) => { log.push(`run ${id}`) }, look: async () => (looks.length > 1 ? looks.shift()! : looks[0]!), sleep: async (ms) => { now += ms }, now: () => now, over, asked: () => log.push('asked') }) } }
  it('the protection goes after its seconds, then the block gets its own', async () => {
    const w = watch([view({}), view({ status: 'SENT', changeSetId: 's2', changeSet: { status: 'scheduled', executeAfter: null } }), view({ status: 'SENT', changeSetId: 's2', changeSet: { status: 'executed', executeAfter: null } })])
    expect(await w.end).toMatchObject({ kind: 'done' })
    expect(w.log).toEqual(['run rm', 'asked', 'run s2'])
  })
  it('refused after the protection went, stopped, or not known in time', async () => {
    expect(await watch([view({ status: 'REFUSED', why: 'archived' })]).end).toMatchObject({ kind: 'done', view: { status: 'REFUSED' } })
    expect(await watch([view({})], () => true).end).toEqual({ kind: 'stopped' })
    expect(await watch([null]).end).toEqual({ kind: 'late' })
  })
})

describe('the history', () => {
  const it_ = (over: Partial<HistoryItem>): HistoryItem => ({ at: '2026-12-20T10:00:00Z', action: 'negated', text: 'x', kind: 'TERM', rowId: null, campaign: { id: 'c', name: 'C' }, adGroup: null, product: null, by: { id: 'u1', name: 'You' }, why: null, changeId: 'l1', changeSetId: null, delivery: 'LIVE', undo: { available: true, why: '' }, ...over })
  it('the newest first, who did what, and why a line cannot go back', () => {
    const lines = linesOf([it_({}), it_({ at: '2026-12-22T10:00:00Z', action: 'removed', by: { id: 'r1', name: 'Clear waste' }, undo: { available: false, why: 'A removed negative is archived at Amazon.' } }), it_({ at: '2026-12-21T10:00:00Z', action: 'skipped', why: 'Skipped until 3 Jan; by You.', undo: { available: false, why: '' } })])
    expect(lines.map((l) => l.label)).toEqual(['“Clear waste” took its block away', 'You skipped it until 3 Jan', 'You blocked it'])
    expect(lines.map((l) => l.held)).toEqual(['It is archived at Amazon, so it cannot be changed any more', '', null])
  })
})
