/**
 * Outbound › Ship queue — ticking and acting on many orders (boards O02d, O04, O03, O05): calls of at most 200, the
 * bulk result's words, Retry sends only the failed orders, Waiting hides the rate column, the empty and error words.
 */
import { describe, expect, it } from 'vitest'
import { parseShipQueueParams } from '../_lib/outboundParams'
import {
  BULK_MAX, BULK_VERB_WORDS, NO_CREATE, NO_VERB, addCreateAnswer, addVerbAnswer, allMatchingHolds, bulkChunks, bulkCreateLabel, countChangedAsk, createResult, matchingQuery,
  oneRun, rateColumnShown, retryOrders, uniqueOrders, verbFailedWords, waitingOffer,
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
    const qs = [1, 2, 3].map((page) => new URLSearchParams(matchingQuery(state, page)))
    expect(qs.map((q) => q.get('page'))).toEqual(['1', '2', '3'])
    for (const q of qs) {
      expect(q.get('pageSize')).toBe('200')
      expect(q.get('tab')).toBe('waiting')
      expect(q.get('channel')).toBe('AMAZON')
      expect(q.get('search')).toBe('GALE')
    }
  })
  it('🔴 the server leaves out the orders that a person must look at first', () => {
    expect(new URLSearchParams(matchingQuery(parseShipQueueParams('tab=ready'), 1)).get('askFirst')).toBe('out')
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
    expect(rateColumnShown('snoozed')).toBe(false)
    for (const tab of ['ready', 'held'] as const) expect(rateColumnShown(tab)).toBe(true)
    expect(queuePersistKeys('waiting')).not.toContain('columnVisibility')
    expect(queuePersistKeys('snoozed')).not.toContain('columnVisibility')
    expect(queuePersistKeys('ready')).toContain('columnVisibility')
  })
  it('the empty Ready tab offers "Show waiting for stock (n)" when the server counts some and no filter is on', () => {
    const answer = { counts: { tabs: { ready: 0, waiting: 4, held: 1, snoozed: 0 } } } as unknown as QueueAnswer
    expect(waitingOffer('ready', false, answer)).toBe('Show waiting for stock (4)')
    expect(waitingOffer('ready', true, answer)).toBeNull()
    expect(waitingOffer('held', false, answer)).toBeNull()
    expect(waitingOffer('ready', false, { counts: { tabs: { ready: 0, waiting: 0, held: 0, snoozed: 0 } } } as unknown as QueueAnswer)).toBeNull()
    expect(waitingOffer('ready', false, null)).toBeNull()
  })
})

describe('a bulk runs once (MUST 1)', () => {
  it('a second press while a run is open sends nothing; after it closes the next press runs', async () => {
    const states: boolean[] = []
    const runner = oneRun((r) => states.push(r))
    const sent: string[] = []
    let finish: () => void = () => {}
    const first = runner.run(() => new Promise<void>((done) => { sent.push('first'); finish = done }))
    expect(runner.running).toBe(true)
    expect(await runner.run(async () => { sent.push('second') })).toBe(false)
    expect(sent).toEqual(['first'])
    finish()
    expect(await first).toBe(true)
    expect(runner.running).toBe(false)
    expect(await runner.run(async () => { sent.push('third') })).toBe(true)
    expect(sent).toEqual(['first', 'third'])
    expect(states).toEqual([true, false, true, false])
  })
  it('a run that throws still closes', async () => {
    const runner = oneRun()
    await expect(runner.run(async () => { throw new Error('boom') })).rejects.toThrow('boom')
    expect(runner.running).toBe(false)
  })
})

describe('select all asks when the count moved (MUST 2)', () => {
  it('more orders match now than were seen: asks with the real number', () => {
    const ask = countChangedAsk(64, 74, BULK_VERB_WORDS.create)!
    expect(ask.title).toBe('74 orders match now, not 64. Create 74 shipments?')
    expect(ask.confirmLabel).toBe('Create 74 shipments')
  })
  it('fewer: asks the same way, for every bulk verb', () => {
    expect(countChangedAsk(64, 60, BULK_VERB_WORDS.release)!.title).toBe('60 orders match now, not 64. Release 60 orders?')
    expect(countChangedAsk(64, 1, BULK_VERB_WORDS.snooze)!.title).toBe('1 order matches now, not 64. Snooze 1 order?')
    expect(countChangedAsk(3, 2, BULK_VERB_WORDS.wake)!.confirmLabel).toBe('Wake 2 orders')
    expect(countChangedAsk(3, 2, BULK_VERB_WORDS.partShip)!.confirmLabel).toBe('Ship what we have for 2 orders')
    expect(countChangedAsk(3, 4, BULK_VERB_WORDS.export)!.confirmLabel).toBe('Export 4 orders')
  })
  it('the same number does not ask', () => {
    expect(countChangedAsk(64, 64, BULK_VERB_WORDS.create)).toBeNull()
  })
})

describe('"all matching" survives a list that moves by itself', () => {
  it('a person unticks a row: the page is given back', () => {
    expect(allMatchingHolds('checkboxSelected', 24, 25)).toBe(false)
    expect(allMatchingHolds('spaceKey', 24, 25)).toBe(false)
  })
  it('a new order pushes a ticked row off the page: still all matching', () => {
    expect(allMatchingHolds('rowDataChanged', 24, 25)).toBe(true)
  })
  it('the whole page is ticked: still all matching', () => {
    expect(allMatchingHolds('uiSelectAllCurrentPage', 25, 25)).toBe(true)
  })
})

describe('Ship what we have names every failure (MUST 3)', () => {
  it('the bulk result for part shipments: each order with the API reason; Retry n failed', () => {
    const tally = { asked: 4, created: 2, errors: [{ orderId: 'a', reason: 'Nothing of this order is in stock.' }, { orderId: 'c', reason: 'The order already has a shipment.' }] }
    const v = createResult(tally, (id) => `no-${id}`, 'part')
    expect(v.title).toBe('2 orders got no part shipment')
    expect(v.subtitle).toBe('2 of 4 part shipments were created.')
    expect(v.rows).toEqual([
      { id: 'a', label: 'no-a', ok: false, reason: 'Nothing of this order is in stock.' },
      { id: 'c', label: 'no-c', ok: false, reason: 'The order already has a shipment.' },
    ])
    expect(v.retryLabel).toBe('Retry 2 failed')
    expect(v.note).toContain('the rest of each order waits on hold')
    expect(retryOrders(['a', 'c'], ['a', 'b', 'c', 'd'].map((id) => order(id))).map((o) => o.id)).toEqual(['a', 'c'])
  })
})
