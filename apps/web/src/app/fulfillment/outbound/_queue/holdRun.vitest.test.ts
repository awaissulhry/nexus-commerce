/** Outbound › Ship queue — "Hold": which call an order takes, what the toast says of those that stay, and what the Undo releases. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { calls, answers } = vi.hoisted(() => ({ calls: [] as Array<{ path: string; body: Record<string, unknown> }>, answers: [] as unknown[] }))
vi.mock('../../../messages/_lib/api', () => ({
  get: vi.fn(),
  send: vi.fn(async (_method: string, path: string, body: Record<string, unknown>) => { calls.push({ path, body }); return answers.shift() }),
}))
const { holdMany } = await import('../../../orders/_window/acts')
const { amazonLate, holdWords, planOf, runHold, undoHold } = await import('./holdRun')
type Order = import('./queueModel').QueueOrder

const NOW = new Date('2026-12-28T09:00:00.000Z')
const at = (h: number) => new Date(NOW.getTime() + h * 3_600_000).toISOString()
const order = (id: string, h: number, over: Partial<Order> = {}) => ({ id, channelOrderId: `N-${id}`, channel: 'AMAZON', shipByDate: at(h), snoozedUntil: null, ...over }) as Order
const ok = (data: unknown) => ({ data, error: null, code: null, status: 200, body: null })
const press = { reason: 'Wait for stock', note: '', until: at(4) }
beforeEach(() => { calls.length = 0; answers.length = 0 })

describe('Hold in the Ship queue', () => {
  it('🔴 late orders are held until Release, the others until the time; the note goes with the reason; one that stays is never sent', async () => {
    const plan = planOf([order('far', 30), order('late', -3), order('now', 1)], NOW)
    expect(amazonLate(plan)).toBe(1)
    answers.push(ok({ held: 1, skipped: [] }), ok({ snoozed: 1, skipped: [] }))
    const run = await runHold(plan, { ...press, note: 'Call the supplier' })
    expect(calls).toEqual([
      { path: '/fulfillment/outbound/orders/hold', body: { orderIds: ['late'], reason: 'Wait for stock: Call the supplier' } },
      { path: '/fulfillment/outbound/orders/snooze', body: { orderIds: ['far'], hold: true, reason: 'Wait for stock: Call the supplier', until: at(4) } },
    ])
    expect(run).toMatchObject({ held: ['late', 'far'], open: 1, failed: 0 })
    expect(holdWords(run)).toEqual({ tone: 'warning', words: '2 orders on hold, 1 of them until you release it. 1 order stays as it was. N-now: Must ship within 2 hours: no time left to wait.' })
  })
  it('"As long as it can" sends no time: the server ends each before its own ship-by', async () => {
    answers.push(ok({ snoozed: 2, skipped: [] }))
    const run = await runHold(planOf([order('a', 30), order('b', 9)], NOW), { ...press, until: null })
    expect(calls[0].body).toEqual({ orderIds: ['a', 'b'], hold: true, reason: 'Wait for stock' })
    expect(holdWords(run)).toEqual({ tone: 'success', words: '2 orders on hold. Each ends by itself before its ship-by time.' })
  })
  it('🔴 what the server refuses is not counted as held, and says why; a call that fails is no hold either; at most 200 in a call', async () => {
    const many = Array.from({ length: 250 }, (_, i) => order(`o${i}`, -5))
    answers.push(ok({ held: 198, skipped: [{ orderId: 'o0', reason: 'REFUSED', detail: 'The parcel has left.' }, { orderId: 'o1', reason: 'ALREADY_HELD' }] }), { data: null, error: 'Nexus could not do this. Try again.', code: null, status: 500, body: null })
    const run = await runHold(planOf(many, NOW), press)
    expect(calls.map((c) => (c.body.orderIds as string[]).length)).toEqual([200, 50])
    expect([run.held.length, run.held.includes('o0'), run.held.includes('o1'), run.failed]).toEqual([198, false, false, 50])
    expect(holdWords(run).words).toBe('198 orders on hold until you release them. 2 orders stay as they were. N-o0: The parcel has left; N-o1: On hold already. 50 orders not changed: Nexus could not do this. Try again.')
  })
  it('nothing went: it says so', () => {
    expect(holdWords({ held: [], open: 0, stay: [{ id: 'a', number: 'N-a', why: 'The parcel has left.' }], failed: 0, error: null })).toEqual({ tone: 'warning', words: 'Nothing was put on hold. 1 order stays as it was. N-a: The parcel has left.' })
    expect(holdWords({ held: ['a'], open: 1, stay: [], failed: 0, error: null }).words).toBe('1 order on hold until you release it.')
  })
  it('the Undo says when an order stayed on hold', async () => {
    const release = vi.fn(async (ids: readonly string[]) => ({ done: ids.length - 1, not: ['A label is being bought.'], error: null }))
    expect(await undoHold(['a', 'b'], release)).toBe('1 of 2 still on hold. A label is being bought.')
    expect(await undoHold(['a'], async () => ({ done: 1, not: [], error: null }))).toBeNull()
  })
})

it('🔴 Orders: the Undo of a hold of many never releases an order that was on hold before', async () => {
  answers.push(ok({ held: 1, skipped: [{ orderId: 'was', reason: 'ALREADY_HELD' }] }))
  expect(await holdMany(['new', 'was'], 'Wait for stock', null)).toMatchObject({ done: 1, ids: ['new'], error: null })
})
