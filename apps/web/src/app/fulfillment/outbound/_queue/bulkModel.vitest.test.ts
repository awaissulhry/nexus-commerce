/**
 * Outbound › Ship queue — ticking and acting on many orders (boards O02d, O04, O03, O05): calls of at most 200, the
 * bulk result's words, Retry sends only the failed orders, Waiting hides the rate column, the empty and error words.
 */
import { describe, expect, it } from 'vitest'
import { parseShipQueueParams } from '../_lib/outboundParams'
import {
  BULK_MAX, NO_CREATE, NO_VERB, addCreateAnswer, addVerbAnswer, bulkChunks, bulkCreateLabel, createResult, matchingQueries, rateColumnShown,
  refreshErrorWords, retryOrders, uniqueOrders, verbFailedWords, waitingOffer,
} from './bulkModel'
import { queuePersistKeys, type QueueAnswer, type QueueOrder } from './queueModel'

const order = (id: string, over: Partial<QueueOrder> = {}): QueueOrder => ({
  id, channel: 'AMAZON', marketplace: 'IT', channelOrderId: `no-${id}`, status: 'PENDING', customerName: null, customerEmail: null,
  shippingAddress: null, purchaseDate: null, shipByDate: null, isPrime: null, totalPrice: 10, currencyCode: 'EUR', createdAt: '2026-12-09T08:00:00.000Z',
  itemCount: 1, totalQuantity: 1, items: [], urgency: 'TODAY', stockState: 'READY', shortUnits: 0, shortLines: [], snoozedUntil: null, snoozedBy: null, ...over,
})
const ids = (n: number) => Array.from({ length: n }, (_, i) => `o${i}`)

describe('calls of at most 200 (bulk-create, release/snooze/wake)', () => {
  it('splits 64 into one call, 450 into 200 · 200 · 50, nothing into no call', () => {
    expect(BULK_MAX).toBe(200)
    expect(bulkChunks(ids(64)).map((c) => c.length)).toEqual([64])
    expect(bulkChunks(ids(450)).map((c) => c.length)).toEqual([200, 200, 50])
    expect(bulkChunks(ids(400)).map((c) => c.length)).toEqual([200, 200])
    expect(bulkChunks([])).toEqual([])
    expect(bulkChunks(ids(450)).flat()).toEqual(ids(450))
  })
})

describe('Select all N matching (O02d)', () => {
  it('reads every matching order 200 a page, under the same tab and filters', () => {
    const state = parseShipQueueParams('tab=waiting&channel=AMAZON&q=GALE&page=3&pageSize=50')
    const qs = matchingQueries(state, 450).map((q) => new URLSearchParams(q))
    expect(qs.map((q) => q.get('page'))).toEqual(['1', '2', '3'])
    for (const q of qs) {
      expect(q.get('pageSize')).toBe('200')
      expect(q.get('tab')).toBe('waiting')
      expect(q.get('channel')).toBe('AMAZON')
      expect(q.get('search')).toBe('GALE')
    }
    expect(matchingQueries(state, 64)).toHaveLength(1)
  })
  it('one list from the pages; an order read twice counts once', () => {
    const a = order('a'), b = order('b'), c = order('c')
    expect(uniqueOrders([[a, b], [b, c]]).map((o) => o.id)).toEqual(['a', 'b', 'c'])
  })
  it('the bulk bar says how many it creates (O02d, O04)', () => {
    expect(bulkCreateLabel(1)).toBe('Create shipment')
    expect(bulkCreateLabel(3)).toBe('Create 3 shipments')
    expect(bulkCreateLabel(64)).toBe('Create 64 shipments')
  })
})

describe('the bulk result (O02d)', () => {
  it('adds up every call; a refused call fails each id it sent with its reason', () => {
    let t = addCreateAnswer(NO_CREATE, ids(200), { ok: true, created: 198, errors: [{ orderId: 'o3', reason: 'shipment already exists' }, { orderId: 'o9', reason: 'order not found' }] })
    t = addCreateAnswer(t, ['x1', 'x2'], { ok: false, why: 'Nexus answered 503.' })
    expect(t.asked).toBe(202)
    expect(t.created).toBe(198)
    expect(t.errors).toEqual([
      { orderId: 'o3', reason: 'shipment already exists' }, { orderId: 'o9', reason: 'order not found' },
      { orderId: 'x1', reason: 'Nexus answered 503.' }, { orderId: 'x2', reason: 'Nexus answered 503.' },
    ])
  })
  it("the board's words, the order numbers and the API's own reasons", () => {
    const t = addCreateAnswer(NO_CREATE, ids(64), { ok: true, created: 61, errors: [
      { orderId: 'o1', reason: 'shipment already exists' }, { orderId: 'o2', reason: 'order not found' }, { orderId: 'o3', reason: 'shipment already exists' },
    ] })
    const v = createResult(t, (id) => `no-${id}`)
    expect(v.title).toBe('3 orders got no shipment')
    expect(v.subtitle).toBe('61 of 64 shipments were created.')
    expect(v.retryLabel).toBe('Retry 3 failed')
    expect(v.note).toBe('The created shipments moved to Shipments. These orders stay in the queue.')
    expect(v.rows).toEqual([
      { id: 'o1', label: 'no-o1', ok: false, reason: 'shipment already exists' },
      { id: 'o2', label: 'no-o2', ok: false, reason: 'order not found' },
      { id: 'o3', label: 'no-o3', ok: false, reason: 'shipment already exists' },
    ])
    expect(createResult(addCreateAnswer(NO_CREATE, ['a'], { ok: false, why: 'x' }), String).title).toBe('1 order got no shipment')
  })
  it('Retry sends only the failed orders, in the order they were asked', () => {
    const asked = ['a', 'b', 'c', 'd'].map((id) => order(id))
    expect(retryOrders(['d', 'b'], asked).map((o) => o.id)).toEqual(['b', 'd'])
    expect(retryOrders([], asked)).toEqual([])
  })
})

describe('Release · Snooze · Wake in calls of 200', () => {
  it('adds up the counts and skips; a failed call names how many were not changed', () => {
    let t = addVerbAnswer(NO_VERB, ids(200), { ok: true, snoozed: 199, until: '2026-12-12T09:00:00.000Z', skipped: [{ orderId: 'o5', reason: 'NOT_OPEN' }] })
    t = addVerbAnswer(t, ['x1', 'x2'], { ok: false, why: 'Nexus answered 503.' })
    expect(t.changed).toBe(199)
    expect(t.skipped).toHaveLength(1)
    expect(t.until).toBe('2026-12-12T09:00:00.000Z')
    expect(verbFailedWords(t)).toBe('2 orders not changed: Nexus answered 503.')
    expect(verbFailedWords(addVerbAnswer(NO_VERB, ['a'], { ok: true, woken: 1 }))).toBeNull()
  })
})

describe('tabs and empty states (O03, O05)', () => {
  it('Waiting for stock hides the Carrier · rate column, and never remembers that hide', () => {
    expect(rateColumnShown('waiting')).toBe(false)
    for (const tab of ['ready', 'held', 'snoozed'] as const) expect(rateColumnShown(tab)).toBe(true)
    expect(queuePersistKeys(false, 'waiting')).not.toContain('columnVisibility')
    expect(queuePersistKeys(false, 'ready')).toContain('columnVisibility')
    expect(queuePersistKeys(true, 'ready')).not.toContain('columnVisibility')
  })
  it('the empty Ready tab offers "Show waiting for stock (n)" when the server counts some and no filter is on', () => {
    const answer = { counts: { tabs: { ready: 0, waiting: 4, held: 1, snoozed: 0 } } } as unknown as QueueAnswer
    expect(waitingOffer('ready', false, answer)).toBe('Show waiting for stock (4)')
    expect(waitingOffer('ready', true, answer)).toBeNull()
    expect(waitingOffer('held', false, answer)).toBeNull()
    expect(waitingOffer('ready', false, { counts: { tabs: { ready: 0, waiting: 0, held: 0, snoozed: 0 } } } as unknown as QueueAnswer)).toBeNull()
    expect(waitingOffer('ready', false, null)).toBeNull()
  })
  it('the refresh-error banner says when the rows were read', () => {
    expect(refreshErrorWords('Nexus answered 503.', new Date(2026, 11, 9, 14, 52).getTime())).toBe('Nexus answered 503. The rows below are from the last read (14:52).')
  })
})
