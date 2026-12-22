import { describe, expect, it } from 'vitest'

import type { FbaPlanView, FbaPlanCosts } from '@nexus/shared/fba-send'

import {
  COPY_HELD, DONE_DAYS, LANES, ageWords, allClear, leftWords, boardCard, boardCountLine, boardOrder, boardSummary, buildBoard, laneOf, phaseOf, phoneLane,
  railSteps, shortDay,
} from './fbaBoardModel'

/**
 * Outbound › FBA › Shipments board (visual pass P2 §A2–A3; boards O25FbaShipments / Phone) — the lanes, the seven-step rail,
 * the cards in words and the one next action, with the board's own sample plans.
 */

const NOW = Date.parse('2026-12-14T09:00:00Z')
const H = 3_600_000
const D = 24 * H
const iso = (ms: number) => new Date(ms).toISOString()
const OPTS = { now: NOW, timeZone: 'Europe/Rome' }

type Shipment = FbaPlanView['shipments'][number]
const shipment = (over: Partial<Shipment> = {}): Shipment => ({
  id: 's1', amazonShipmentId: 'sh1', shipmentConfirmationId: 'FBA15K2', destinationFc: 'MXP5', status: 'WORKING', units: 120,
  boxes: [1, 2, 3, 4, 5].map((n) => ({ boxId: `b${n}`, kind: 'case' as const, lengthCm: 60, widthCm: 40, heightCm: 40, weightKg: 12, items: [] })),
  transport: null, tracking: null, shippedAt: null, shippedBy: null,
  ...over,
})

const plan = (over: Partial<FbaPlanView> = {}): FbaPlanView => ({
  id: 'pl1', name: 'IT restock 11-11', status: 'READY_TO_SHIP', step: 'TRACKING', source: 'matrix', amazonPlanId: 'wf1',
  market: 'IT', marketplaceId: 'APJ6JRA9NG5V4', from: { locationId: 'loc-1', code: 'IT-MAIN', name: 'Main' }, readyToShipOn: null,
  mixedBox: null, skus: 3, units: 120, shippedUnits: 0,
  lines: [{ productId: 'p1', sku: 'GALE-JKT-BLK-M', msku: 'GALE-JKT-BLK-M', quantity: 120, cases: [], looseUnits: 0, prepOwner: null, labelOwner: null, shippedQuantity: 0, held: true }],
  steps: [], options: null, choice: null, shipments: [shipment()],
  problems: [], message: null, nextCheckAt: null, createdAt: iso(NOW - 10 * D), createdBy: null, confirmedAt: iso(NOW - 6 * D),
  confirmedBy: null, cancelledAt: null,
  can: { edit: false, send: false, discard: false, choose: false, newOptions: false, retry: false, cancel: true },
  ...over,
})

const costs = (over: Partial<FbaPlanCosts> = {}): FbaPlanCosts => ({
  currency: 'EUR', mixedCurrency: false, basis: 'NONE', packing: null, placementFees: null, placementDiscounts: null, carrier: null, total: null,
  units: 214, perUnit: null, ownCarrier: false,
  options: [
    { placementOptionId: 'a', shipments: 2, placementFees: 0, placementDiscounts: 0, carrierCheapest: 172.2, total: 184.2, perUnit: 0.86, ownCarrierShipments: 0, expiresAt: null, cheapest: true, fewestShipments: false },
    { placementOptionId: 'b', shipments: 1, placementFees: 38.4, placementDiscounts: 0, carrierCheapest: 190.6, total: 241, perUnit: 1.13, ownCarrierShipments: 0, expiresAt: null, cheapest: false, fewestShipments: true },
    { placementOptionId: 'c', shipments: 3, placementFees: 10, placementDiscounts: 0, carrierCheapest: 177.8, total: 199.8, perUnit: 0.93, ownCarrierShipments: 0, expiresAt: null, cheapest: false, fewestShipments: false },
  ],
  ...over,
})

const pick = () => plan({
  id: 'pick', name: 'IT restock GALE 12-12', status: 'WAITING_FOR_CHOICE', step: 'CONFIRM', skus: 4, units: 214, confirmedAt: null, shipments: [],
  steps: [{ step: 'QUOTE', call: null, operationId: null, shipmentId: null, startedAt: iso(NOW - 2 * D - H), finishedAt: iso(NOW - 2 * D), result: 'SUCCESS', problems: [], note: null }],
  options: { readAt: iso(NOW - 2 * D), expiresAt: iso(NOW + 21 * H), placements: [] }, costs: costs(),
  can: { edit: false, send: false, discard: false, choose: true, newOptions: false, retry: false, cancel: true },
})
const ahead = () => plan({
  id: 'ahead', holdEndsAt: iso(NOW + 12 * D),
  amazonAhead: { shipmentId: 's1', shipmentConfirmationId: 'FBA15K2', amazonStatus: 'IN_TRANSIT', since: iso(Date.parse('2026-12-13T08:00:00Z')) },
})
const draft = () => plan({
  id: 'draft', name: 'IT restock 12-12', status: 'DRAFT', step: 'CREATE', skus: 2, units: 48, shipments: [], confirmedAt: null, createdAt: iso(NOW - 2 * D),
  can: { edit: true, send: true, discard: true, choose: false, newOptions: false, retry: false, cancel: false },
})
const holdEnding = () => plan({
  id: 'hold', name: 'DE restock 11-19', market: 'DE', units: 168, holdEndsAt: iso(NOW + 4 * D),
  shipments: [shipment({ boxes: [...shipment().boxes, ...shipment().boxes.slice(0, 2)].map((b, i) => ({ ...b, boxId: `x${i}` })), tracking: { boxes: [{ boxId: 'x0', trackingId: '1Z1' }, { boxId: 'x1', trackingId: '1Z2' }, { boxId: 'x2', trackingId: '1Z3' }], sentAt: null } })],
})
const failed = () => plan({
  id: 'failed', name: 'DE restock AIREON 12-10', status: 'FAILED', step: 'PLACE', confirmedAt: null, shipments: [], message: 'Stopped at Placing: Amazon did not answer after 3 tries.',
  steps: [{ step: 'PLACE', call: null, operationId: null, shipmentId: null, startedAt: iso(NOW - 21 * H), finishedAt: iso(NOW - 20 * H), result: 'FAILED', problems: [], note: null }],
  can: { edit: false, send: false, discard: false, choose: false, newOptions: false, retry: true, cancel: true },
})
const quoting = () => plan({
  id: 'quoting', name: 'DE restock AIREON 12-13', status: 'QUOTING', step: 'QUOTE', confirmedAt: null, shipments: [],
  steps: [{ step: 'QUOTE', call: null, operationId: 'op', shipmentId: null, startedAt: iso(NOW - 60_000), finishedAt: null, result: 'IN_PROGRESS', problems: [], note: null }],
})
const held = () => plan({
  id: 'held', name: 'IT restock 12-13', status: 'HELD', step: 'PLACE', confirmedAt: null, shipments: [], message: 'Amazon writes are off for this account.',
  steps: [{ step: 'PLACE', call: null, operationId: null, shipmentId: null, startedAt: iso(NOW - 18 * H), finishedAt: null, result: null, problems: [], note: null }],
})
const onTheWay = (days: number) => plan({
  id: `way${days}`, name: 'IT restock 12-04', status: 'SHIPPED', units: 96, holdEndsAt: null,
  shipments: [shipment({ destinationFc: 'FCO1', shippedAt: iso(NOW - days * D), boxes: shipment().boxes.slice(0, 4), transport: { transportationOptionId: 't', carrierName: 'UPS', carrierCode: null, shippingMode: 'SP', shippingSolution: 'AMAZON_PARTNERED_CARRIER', deliveryWindow: null, quote: null } })],
})
const receiving = () => plan({
  id: 'recv', name: 'DE restock 11-25', status: 'AT_AMAZON', market: 'DE', skus: 5, units: 320, holdEndsAt: null,
  shipments: [shipment({ destinationFc: 'DTM2', shippedAt: iso(NOW - 14 * D), amazonStatus: 'RECEIVING', amazonStatusAt: iso(NOW - 60_000), receivingSince: iso(NOW - 9 * D) })],
  receiving: { sent: 320, received: 290, missing: 30, extra: 0, final: false, closedShort: false, syncedAt: iso(NOW - H), lines: [] },
})
const closedShort = () => plan({
  id: 'short', name: 'IT restock 11-14', status: 'CLOSED', units: 320, holdEndsAt: null, cancelledAt: null,
  shipments: [shipment({ shippedAt: iso(NOW - 25 * D), amazonStatus: 'CLOSED' })],
  receiving: { sent: 320, received: 318, missing: 2, extra: 0, final: true, closedShort: true, syncedAt: iso(Date.parse('2026-11-30T10:00:00Z')), lines: [] },
})
const cancelledByAmazon = () => plan({
  id: 'cxa', name: 'DE restock 11-20', status: 'CANCELLED', confirmedAt: null, units: 84, holdEndsAt: null, cancelledAt: null,
  steps: [{ step: 'CREATE', call: null, operationId: null, shipmentId: null, startedAt: iso(NOW - 23 * D), finishedAt: iso(NOW - 22 * D), result: 'SUCCESS', problems: [], note: null }],
  shipments: [shipment({ status: 'CANCELLED', amazonStatus: 'CANCELLED' })],
})
const cancelledByYou = () => plan({ id: 'cxy', name: 'FR restock 11-16', status: 'CANCELLED', confirmedAt: null, shipments: [], cancelledAt: iso(NOW - 27 * D) })
const oldClosed = () => plan({ id: 'old', status: 'CLOSED', shipments: [], cancelledAt: null, createdAt: iso(NOW - 90 * D), confirmedAt: iso(NOW - 80 * D), receiving: null })

describe('lanes', () => {
  it('a person\'s status or a flag → Needs you; the job → Amazon working; Shipped → On the way; at Amazon → Receiving; closed → Done', () => {
    expect(laneOf(pick(), NOW)).toBe('needs')
    expect(laneOf(draft(), NOW)).toBe('needs')
    expect(laneOf(failed(), NOW)).toBe('needs')
    expect(laneOf(quoting(), NOW)).toBe('working')
    expect(laneOf(held(), NOW)).toBe('working')
    expect(laneOf(onTheWay(3), NOW)).toBe('way')
    expect(laneOf(receiving(), NOW)).toBe('receiving')
    expect(laneOf(closedShort(), NOW)).toBe('done')
    expect(laneOf(cancelledByAmazon(), NOW)).toBe('done')
  })

  it('a flagged plan sits in Needs you only, with its own lane as "also"', () => {
    const shippedHoldEnding = plan({ status: 'SHIPPED', holdEndsAt: iso(NOW + 3 * D), shipments: [shipment({ shippedAt: iso(NOW - D) })] })
    expect(laneOf(shippedHoldEnding, NOW)).toBe('needs')
    expect(boardCard(shippedHoldEnding, OPTS).alsoIn).toBe('way')
    const error = plan({ status: 'AT_AMAZON', shipments: [shipment({ amazonStatus: 'ERROR', destinationFc: 'FCO1' })] })
    expect(laneOf(error, NOW)).toBe('needs')
    expect(boardCard(error, OPTS).flag?.text).toBe('Amazon reports an error on FCO1.')
  })
})

describe('the rail: seven phases, your turn, time in the step, late', () => {
  it('phases follow the statuses; a failed or cancelled plan sits where it stopped', () => {
    expect(phaseOf(draft())).toBe(0)
    expect(phaseOf(quoting())).toBe(1)
    expect(phaseOf(pick())).toBe(2)
    expect(phaseOf(ahead())).toBe(3)
    expect(phaseOf(onTheWay(3))).toBe(4)
    expect(phaseOf(receiving())).toBe(5)
    expect(phaseOf(closedShort())).toBe(6)
    expect(phaseOf(failed())).toBe(1)
    expect(phaseOf(cancelledByAmazon())).toBe(1)
    expect(phaseOf(cancelledByYou())).toBe(0)
  })

  it('Your pick · Step 3 of 7 · 2 d, your turn', () => {
    const rail = railSteps(pick(), OPTS)
    expect(rail.map((s) => s.state)).toEqual(['done', 'done', 'current', 'todo', 'todo', 'todo', 'todo'])
    expect(rail[2]).toMatchObject({ label: 'Your pick', since: '2 d', yourTurn: true, current: true })
  })

  it('late words: Hold ends in 4 d · Failed 20 h ago · Held 18 h (over 2 h) · 9 d, no check-in', () => {
    expect(railSteps(holdEnding(), OPTS)[3].late).toBe('Hold ends in 4 d')
    expect(railSteps(failed(), OPTS)[1].late).toBe('Failed 20 h ago')
    expect(railSteps(held(), OPTS)[1].late).toBe('On hold 18 h (over 2 h)')
    expect(railSteps(onTheWay(9), OPTS)[4].late).toBe('9 d, no check-in')
    expect(railSteps(onTheWay(3), OPTS)[4]).toMatchObject({ since: '3 d' })
    expect(railSteps(onTheWay(3), OPTS)[4].late).toBeUndefined()
  })

  it('closed: every step done, Closed is the step it is at; cancelled says Cancelled where it stopped', () => {
    const closed = railSteps(closedShort(), OPTS)
    expect(closed.every((s, i) => (i < 6 ? s.state === 'done' : s.state === 'current'))).toBe(true)
    expect(railSteps(cancelledByAmazon(), OPTS)[1]).toMatchObject({ label: 'Cancelled', state: 'current' })
  })

  it('ages: 1 min · 18 h · 2 d', () => {
    expect([ageWords(60_000), ageWords(18 * H), ageWords(2 * D + 3 * H)]).toEqual(['1 min', '18 h', '2 d'])
    expect(shortDay(Date.parse('2026-12-11T10:00:00Z'), NOW, 'Europe/Rome')).toBe('11 Dec')
    // a deadline rounds up, so the rail and the hold bar agree ("Hold ends in 4 d" · "4 d left")
    expect([leftWords(4 * D - 60_000), leftWords(20 * H + 1), leftWords(59_000)]).toEqual(['4 d', '21 h', '1 min'])
    const nearly = boardCard(plan({ ...holdEnding(), holdEndsAt: iso(NOW + 4 * D - 60_000) }), OPTS)
    expect(nearly.rail[3].late).toBe('Hold ends in 4 d')
    expect(nearly.hold?.bold).toBe('4 d')
  })
})

describe('the cards (board O25)', () => {
  it('the price is ready: options end in 21 h; cheapest €184.20 · €0.86 a unit · 3 options; the one action', () => {
    const c = boardCard(pick(), OPTS)
    expect(c.lead).toBe('Amazon’s price is ready')
    expect(c.pill).toEqual({ kind: 'pill', tone: 'warning', words: 'Price ends in 21 h' })
    expect(c.sub).toBe('IT-MAIN → Amazon IT · 4 SKUs · 214 units')
    expect(c.lines[0].strong).toMatch(/^Cheapest €184\.20$/)
    expect(c.lines[0].text).toMatch(/^ · €0\.86 a unit · 3 options$/)
    expect(c.actions).toEqual([{ id: 'pick', label: 'See the price', primary: true }])
  })

  it('options ended: the only action is Ask Amazon again', () => {
    const c = boardCard(pick(), { ...OPTS, now: NOW + 22 * H })
    expect(c.pill?.words).toBe('Prices expired')
    expect(c.actions.map((a) => a.id)).toEqual(['newOptions'])
  })

  it('Confirm shipped: Amazon is ahead, the words say who has not marked it, the hold bar; Confirm shipped opens the window, where Shipped is', () => {
    const c = boardCard(ahead(), OPTS)
    expect(c.lead).toBe('Confirm shipped')
    expect(c.pill).toEqual({ kind: 'pill', tone: 'danger', words: 'Amazon is ahead' })
    expect(c.flag?.text).toBe('Amazon shows MXP5 in transit since 13 Dec. Nobody marked it shipped here.')
    expect(c.hold).toMatchObject({ used: 33, rest: 12, bold: '12 d', after: ' left (ends 26 Dec)' })
    expect(c.hold?.words).toBe('Hold on 120 units · ')
    expect(c.actions.map((a) => [a.id, a.primary])).toEqual([['pack', true]])
  })

  it('a draft: the card opens it ("Continue"), or deletes it; the send is pressed in the window', () => {
    const c = boardCard(draft(), OPTS)
    expect(c.lead).toBe('Continue')
    expect(c.pill).toEqual({ kind: 'tag', tone: 'neutral', words: 'Draft' })
    expect(c.sub).toBe('IT-MAIN → Amazon IT · 2 SKUs · 48 units · made by hand')
    expect(c.rail[0]).toMatchObject({ label: 'Draft', since: '2 d', yourTurn: true })
    expect(c.actions.map((a) => a.id)).toEqual(['delete', 'open'])
  })

  it('Pack & mark shipped: hold ending, 3 of 7 boxes tracked', () => {
    const c = boardCard(holdEnding(), OPTS)
    expect(c.lead).toBe('Pack & mark shipped')
    expect(c.pill?.words).toBe('Hold ending')
    expect(c.hold).toMatchObject({ tone: 'bad', bold: '4 d', after: ' left on the hold of 168 units (ends 18 Dec)' })
    expect(c.boxes).toEqual({ tracked: 3, total: 7 })
    expect(c.actions.map((a) => a.id)).toEqual(['pack'])
  })

  it('what is left was cancelled by Amazon: nothing to ship, the card says where the units are', () => {
    const p = holdEnding()
    const rest = plan({ ...p, shipments: p.shipments.map((s, i) => ({ ...s, ...(i ? { shippedAt: '2026-12-13T09:00:00Z' } : { amazonStatus: 'CANCELLED', units: 12 }) })) })
    const c = boardCard(rest, OPTS)
    expect(c.lead).toBe('Amazon cancelled a shipment')
    expect(c.lines[0].text).toMatch(/^Amazon cancelled 1 shipment: its 12 units stay in your stock/)
    expect(c.actions.map((a) => [a.id, a.label])).toEqual([['open', 'Open']])
  })

  it('a packing fee: a warning that opens the send, never "Try again"', () => {
    const fee = plan({ ...failed(), step: 'PACK', packingFee: { offered: { packingOptionId: 'po', feeCents: 1250, currency: 'EUR' } }, can: { ...failed().can, retry: false } })
    const c = boardCard(fee, OPTS)
    expect(c).toMatchObject({ lane: 'needs', lead: 'Packing fee', pill: { tone: 'warning', words: 'Packing fee' } })
    expect(c.actions.map((a) => a.id)).not.toContain('retry')
    expect(c.actions[0]).toMatchObject({ primary: true })
  })

  it('Try again: failed 20 h ago with the plan\'s sentence', () => {
    const c = boardCard(failed(), OPTS)
    expect(c.lead).toBe('Try again')
    expect(c.lines.map((l) => l.text)).toEqual(['Stopped at Placing: Amazon did not answer after 3 tries.'])
    expect(c.actions.map((a) => a.id)).toEqual(['retry'])
  })

  it('Amazon working: the step in words with a working line; held says why', () => {
    expect(boardCard(quoting(), OPTS)).toMatchObject({ working: true, lines: [{ text: 'Quoting carriers…' }] })
    const h = boardCard(held(), OPTS)
    expect(h).toMatchObject({ lead: 'Waiting', working: false, lines: [{ text: 'Waiting: Amazon writes are off for this account. It goes on when they are back on.' }] })
    expect(h.pill?.words).toBe('On hold')
  })

  it('On the way: FC, carrier, boxes, shipped day; boxes tracked; late after 7 d says the rule', () => {
    const c = boardCard(onTheWay(3), OPTS)
    expect(c.sub).toBe('IT-MAIN → Amazon IT · FCO1 · 96 units')
    expect(c.lines[0].text).toBe('UPS · 4 boxes · shipped 11 Dec')
    expect(c.boxes).toEqual({ tracked: 4, total: 4 })
    expect(c.lines[0].carrier).toBe(true)
    expect(boardCard(onTheWay(9), OPTS).lines.map((l) => l.text)).toEqual(['UPS · 4 boxes · shipped 5 Dec. Amber after 7 d, red after 14 d.'])
    expect(boardCard(onTheWay(9), OPTS).boxes).toBeNull()
  })

  it('Receiving: 290 of 320 received · 91 %', () => {
    const c = boardCard(receiving(), OPTS)
    expect(c.received).toMatchObject({ used: 290, rest: 30, bold: '290', after: ' of 320 received · 91 %' })
    expect(c.rail[5]).toMatchObject({ label: 'Receiving', since: '9 d' })
    expect(c.lines.map((l) => l.text)).toEqual(['Amber at 10 d in receiving.'])
    const early = boardCard(plan({ ...receiving(), shipments: [shipment({ shippedAt: iso(NOW - 8 * D), amazonStatus: 'RECEIVING', amazonStatusAt: iso(NOW - 60_000), receivingSince: iso(NOW - 4 * D) })] }), OPTS)
    expect(early.lines).toEqual([])
  })

  it('Done: closed short with Amazon\'s Reconcile; cancelled by Amazon; cancelled by you', () => {
    const s = boardCard(closedShort(), OPTS)
    expect(s.closedLine).toBe('Closed 30 Nov · MXP5')
    expect(s.outcome).toMatchObject({ pill: 'Closed short', strong: '318', words: ' of 320 received · 2 short' })
    expect(s.reconcile).toBe(true)
    expect(boardCard(cancelledByAmazon(), OPTS).outcome?.pill).toBe('Cancelled by Amazon')
    // F08: "Copy into a new draft" is drawn, held with its reason (no copy route yet).
    expect(boardCard(cancelledByAmazon(), OPTS).actions).toEqual([{ id: 'copy', label: 'Copy into a new draft', primary: false, held: COPY_HELD }])
    expect(boardCard(cancelledByYou(), OPTS).outcome).toMatchObject({ pill: 'Cancelled by you', words: 'before it was confirmed. Nothing was charged.' })
  })
})

describe('the board', () => {
  const all = [pick(), ahead(), draft(), holdEnding(), failed(), quoting(), held(), onTheWay(3), receiving(), closedShort(), cancelledByAmazon(), cancelledByYou(), oldClosed()]
  const none = { q: '', market: [], from: [] }

  it('counts per lane; Done keeps the last 30 days; Needs you by urgency', () => {
    const b = buildBoard(all, none, OPTS)
    expect(b.counts).toEqual({ needs: 5, working: 2, way: 1, receiving: 1, done: 3 })
    expect(b.total).toBe(12)
    expect(b.lanes.needs.map((c) => c.id)).toEqual(['pick', 'ahead', 'draft', 'hold', 'failed'])
    expect(DONE_DAYS).toBe(30)
    expect(boardSummary(b)).toEqual({ total: '12 plans', needs: '5 need you' })
    expect(boardCountLine(b, false)).toBe('12 plans · Done shows the last 30 days')
    expect(boardOrder(b).slice(0, 2)).toEqual(['pick', 'ahead'])
    expect(boardOrder(b, 'done')).toHaveLength(3)
  })

  it('search by SKU or plan name; Market and From filters keep the lane counts', () => {
    const b = buildBoard(all, { q: 'aireon', market: [], from: [] }, OPTS)
    expect(LANES.flatMap((l) => b.lanes[l].map((c) => c.id)).sort()).toEqual(['failed', 'quoting'])
    expect(b.counts.needs).toBe(5)
    expect(boardCountLine(b, true)).toBe('2 of 12 plans · Done shows the last 30 days')
    const de = buildBoard(all, { q: '', market: ['DE'], from: [] }, OPTS)
    expect(de.shown).toBe(2)
    expect(de.markets).toEqual([{ value: 'DE', count: 2 }, { value: 'IT', count: 10 }])
  })

  it('empty Needs you earns its all-clear; the phone opens on Needs you, else the first lane with cards', () => {
    expect(allClear({ needs: 0, working: 2, way: 3, receiving: 2, done: 11 })).toBe('Nothing waits for you · 7 on their way')
    expect(allClear({ needs: 0, working: 0, way: 0, receiving: 0, done: 1 })).toBe('Nothing waits for you')
    expect(phoneLane(null, { needs: 2, working: 0, way: 0, receiving: 0, done: 0 })).toBe('needs')
    expect(phoneLane(null, { needs: 0, working: 0, way: 3, receiving: 0, done: 0 })).toBe('way')
    expect(phoneLane('done', { needs: 2, working: 0, way: 0, receiving: 0, done: 0 })).toBe('done')
  })
})
