import { describe, expect, it } from 'vitest'

import type { FbaPlanCosts, FbaPlanView } from '@nexus/shared/fba-send'

import {
  boxTiles, cancelledShipmentWords, cancelledWords, checkedInAt, cheapestPicks, nowKind, nowShipments, nowTitle, optionCards, optionsMax, pickButtonLabel, pickNote,
  receivedRows, receivedSummary, showReconcile, signedMoney, wayWords, windowLine,
} from './fbaPlanNowModel'

/** The plan window's Now part (visual pass P2 §A4; board F09FbaPlanWindow), with the board's own numbers. */

const NOW = Date.parse('2026-12-14T09:00:00Z')
const D = 86_400_000
const iso = (ms: number) => new Date(ms).toISOString()
const OPTS = { now: NOW, timeZone: 'Europe/Rome' }

type Shipment = FbaPlanView['shipments'][number]
const box = (id: string, kg: number | null, cm = 58) => ({ boxId: id, kind: 'case' as const, lengthCm: cm, widthCm: 40, heightCm: 40, weightKg: kg, items: [] })
const shipment = (over: Partial<Shipment> = {}): Shipment => ({
  id: 's1', amazonShipmentId: 'sh1', shipmentConfirmationId: 'FBA15K2XQ7RM', destinationFc: 'MXP5', status: 'WORKING', units: 120,
  boxes: [box('b1', 21.4), box('b2', 22.8, 60), box('b3', 23.6, 64), box('b4', null)],
  transport: { transportationOptionId: 't', carrierName: 'UPS', carrierCode: null, shippingMode: 'SP', shippingSolution: 'AMAZON_PARTNERED_CARRIER', deliveryWindow: { deliveryWindowOptionId: 'w', start: '2026-12-16T08:00:00Z', end: '2026-12-19T08:00:00Z' }, quote: null },
  tracking: { boxes: [{ boxId: 'b1', trackingId: '1Z8A4F93' }], sentAt: null }, shippedAt: null, shippedBy: null,
  ...over,
})
const plan = (over: Partial<FbaPlanView> = {}): FbaPlanView => ({
  id: 'p', name: 'IT restock 11-11', status: 'READY_TO_SHIP', step: 'TRACKING', source: 'matrix', amazonPlanId: 'wf', market: 'IT', marketplaceId: 'm',
  from: { locationId: 'l', code: 'IT-MAIN', name: 'Main' }, readyToShipOn: null, mixedBox: null, skus: 4, units: 214, shippedUnits: 0, lines: [],
  steps: [], options: null, choice: null, shipments: [shipment()], problems: [], message: null, nextCheckAt: null, createdAt: iso(NOW - 2 * D), createdBy: null,
  confirmedAt: iso(NOW - D), confirmedBy: null, cancelledAt: null,
  can: { edit: false, send: false, discard: false, choose: false, newOptions: false, retry: false, cancel: true },
  ...over,
})
const money = (amount: number) => ({ amount, currency: 'EUR' })
const transport = (fc: string, amount: number) => ({ transportationOptionId: `t-${fc}`, shipmentId: fc, carrierName: 'UPS', carrierCode: null, shippingMode: 'SP', shippingSolution: 'AMAZON_PARTNERED_CARRIER', quote: { cost: money(amount), expiresAt: null, voidableUntil: null }, preconditions: [] })
const placement = (id: string, fcs: Array<[string, number]>) => ({
  placementOptionId: id, status: 'OFFERED', expiresAt: null, fees: [], discounts: [],
  shipments: fcs.map(([fc, amount]) => ({ shipmentId: fc, destinationFc: fc, destinationTown: null, transport: [transport(fc, amount)], deliveryWindows: [] })),
})
const costs: FbaPlanCosts = {
  currency: 'EUR', mixedCurrency: false, basis: 'NONE', packing: 12, placementFees: null, placementDiscounts: null, carrier: null, total: null, units: 214, perUnit: null, ownCarrier: false,
  options: [
    { placementOptionId: 'a', shipments: 2, placementFees: 0, placementDiscounts: 0, carrierCheapest: 172.2, total: 184.2, perUnit: 0.86, ownCarrierShipments: 0, expiresAt: null, cheapest: true, fewestShipments: false },
    { placementOptionId: 'b', shipments: 1, placementFees: 38.4, placementDiscounts: 0, carrierCheapest: 190.6, total: 241, perUnit: 1.13, ownCarrierShipments: 0, expiresAt: null, cheapest: false, fewestShipments: true },
  ],
}
const pick = () => plan({
  name: 'IT restock GALE 12-12', status: 'WAITING_FOR_CHOICE', step: 'CONFIRM', confirmedAt: null, shipments: [], costs,
  options: { readAt: iso(NOW - D), expiresAt: iso(NOW + 21 * 3_600_000), placements: [placement('a', [['MXP5', 98.1], ['FCO1', 74.1]]), placement('b', [['MXP5', 190.6]])] },
  can: { edit: false, send: false, discard: false, choose: true, newOptions: false, retry: false, cancel: true },
})

describe('which Now', () => {
  it('pick / ready / receiving / other, with its title', () => {
    expect([nowKind(pick()), nowTitle(pick())]).toEqual(['pick', 'Now · pick where it goes'])
    expect([nowKind(plan()), nowTitle(plan())]).toEqual(['ready', 'Now · ready to ship · MXP5'])
    // Audit V MUST: SHIPPED is on the way — never the receiving block ("short", a check-in date).
    expect(nowKind(plan({ status: 'SHIPPED' }))).toBe('way')
    expect(nowKind(plan({ status: 'DRAFT' }))).toBe('other')
  })

  it('the header line: route · FCs · boxes · units when ready; SKUs · units before', () => {
    expect(windowLine(plan())).toBe('IT-MAIN → Amazon IT · MXP5 · 4 boxes · 214 units')
    expect(windowLine(pick())).toBe('IT-MAIN → Amazon IT · 4 SKUs · 214 units')
  })
})

describe('pick: the option cards (board F09)', () => {
  it('total, a unit, badge, where, fees in words, one row per FC, the pick button', () => {
    const [a, b] = optionCards(pick())
    expect(a).toMatchObject({ name: 'Option A', badge: { words: 'Cheapest', tone: 'success' }, total: '€184.20', perUnit: '€0.86 a unit', where: '2 shipments · MXP5 + FCO1', pickLabel: 'Pick option A · €184.20' })
    expect(a.fees).toBe('Placement €0.00 · carrier €172.20 · packing €12.00')
    expect(a.rows).toEqual([{ fc: 'MXP5', words: 'UPS est.', amount: '€98.10' }, { fc: 'FCO1', words: 'UPS est.', amount: '€74.10' }])
    // Board F53: the fee pill — none, or any fee above €0 goes to a person.
    expect(a.fee).toEqual({ words: 'No fee', tone: 'success' })
    expect(b.fee).toEqual({ words: 'Fee €38.40 → a person decides', tone: 'warning' })
    expect(b).toMatchObject({ badge: { words: 'Fewest shipments', tone: 'info' }, where: '1 shipment · MXP5' })
  })

  it('a fee not known shows no pill', () => {
    const p = pick()
    const [a] = optionCards({ ...p, costs: { ...costs, options: [{ ...costs.options[0]!, placementFees: null }] } })
    expect(a!.fee).toBeNull()
  })

  it('the note under the cards (F53): fees read when, for which boxes; the pick cannot be undone and starts the 45-day hold', () => {
    const when = () => '14 Dec 10:42'
    expect(pickNote(pick(), iso(NOW), when)).toBe(
      "Amazon's fees in EUR, read 14 Dec 10:42. Picking one takes it to Transport; booking the carrier there confirms it at Amazon (it cannot be undone) and starts the 45-day hold on 214 units at IT-MAIN. The other options lapse.",
    )
    const boxed = { ...pick(), shipments: [shipment()] }
    expect(pickNote(boxed, iso(NOW), () => 'Today 10:42')).toMatch(/^Amazon's fees in EUR, read today 10:42 for the 4 weighed boxes\. /)
  })

  it('one scale: the dearest option fills its bar', () => {
    expect(optionsMax(optionCards(pick()))).toBeCloseTo(241, 5)
  })
})

describe('ready: the boxes', () => {
  it('kg of 23 with its tone, tracking, longest side of 63.5', () => {
    const [b1, b2, b3, b4] = boxTiles(shipment())
    expect(b1).toMatchObject({ name: 'Box 1', tracked: true, kgWords: '21.4 of 23 kg', kgTone: 'warn', line: '1Z8A4F93 · longest side 58 cm (limit 63.5)', tooLong: false })
    expect(b2).toMatchObject({ tracked: false, kgTone: 'warn', line: 'add tracking · longest side 60 cm (limit 63.5)' })
    expect(b3).toMatchObject({ kgTone: 'bad', tooLong: true })
    expect(b4).toMatchObject({ kg: null, kgWords: 'Weight not set (limit 23 kg)' })
  })

  it('the shipments still to ship, Amazon-ahead first', () => {
    const two = plan({ shipments: [shipment({ id: 'x' }), shipment({ id: 'y', destinationFc: 'FCO1' }), shipment({ id: 'z', shippedAt: iso(NOW) })], amazonAhead: { shipmentId: 'y', shipmentConfirmationId: 'FBA1', amazonStatus: 'IN_TRANSIT', since: iso(NOW) } })
    expect(nowShipments(two).map((s) => s.id)).toEqual(['y', 'x'])
  })
})

describe('receiving: received vs sent', () => {
  const recv = () => plan({
    status: 'AT_AMAZON', name: 'DE restock 11-25',
    receiving: {
      sent: 320, received: 290, missing: 32, extra: 2, final: false, closedShort: false, syncedAt: iso(NOW),
      lines: [
        { productId: 'a', sku: 'GALE-JKT-BLK-M', msku: null, fnsku: null, sent: 96, received: 96, diff: 0, amazonShipped: null, shipments: [] },
        { productId: 'b', sku: 'GALE-JKT-BLK-L', msku: null, fnsku: null, sent: 72, received: 58, diff: -14, amazonShipped: null, shipments: [] },
        { productId: 'c', sku: 'AIREON-VEST-YEL-L', msku: null, fnsku: null, sent: 24, received: 26, diff: 2, amazonShipped: null, shipments: [] },
        { productId: 'd', sku: 'MOSS-BAG-GRN-12', msku: null, fnsku: null, sent: 68, received: 50, diff: -18, amazonShipped: null, shipments: [] },
      ],
    },
  })
  it('rows with the difference in words; the summary; Reconcile while units are missing', () => {
    expect(nowKind(recv())).toBe('receiving')
    expect(receivedRows(recv()).map((r) => [r.sku, r.diff, r.tone])).toEqual([
      ['GALE-JKT-BLK-M', '0', 'good'], ['GALE-JKT-BLK-L', '− 14', 'short'], ['AIREON-VEST-YEL-L', '+ 2', 'over'], ['MOSS-BAG-GRN-12', '− 18', 'short'],
    ])
    expect(receivedSummary(recv())).toEqual({ bold: '290', after: ' of 320 received · 2 SKUs short (− 32) · 1 SKU over (+ 2)' })
    expect(showReconcile(recv())).toBe(true)
  })
})

describe('the cancelled words', () => {
  it('cancelled by Amazon or by you, and what it did not do', () => {
    const byAmazon = plan({ status: 'CANCELLED', confirmedAt: null, units: 84, shipments: [shipment({ status: 'CANCELLED', amazonStatus: 'CANCELLED', amazonStatusAt: '2026-11-22T10:00:00Z' })] })
    expect(cancelledWords(byAmazon, OPTS)).toEqual({ title: 'Amazon cancelled this shipment on 22 Nov', text: 'Nothing was shipped. The hold on 84 units at IT-MAIN was released.' })
    const byYou = plan({ status: 'CANCELLED', confirmedAt: null, shipments: [], cancelledAt: '2026-11-17T10:00:00Z' })
    expect(cancelledWords(byYou, OPTS)).toEqual({ title: 'You cancelled this plan on 17 Nov', text: 'It was cancelled before it was confirmed. Nothing was charged.' })
    expect(cancelledWords(plan(), OPTS)).toBeNull()
  })
})

describe('audit V: honest times and states in the window', () => {
  it('check-in is the first receipt (receivingSince), never the poll time (amazonStatusAt)', () => {
    const at = plan({ status: 'AT_AMAZON', shipments: [
      shipment({ amazonStatus: 'RECEIVING', amazonStatusAt: iso(NOW - 60_000), receivingSince: iso(NOW - 9 * D), shippedAt: iso(NOW - 12 * D) }),
      shipment({ id: 's2', amazonStatus: 'RECEIVING', amazonStatusAt: iso(NOW - 60_000), receivingSince: iso(NOW - 7 * D), shippedAt: iso(NOW - 12 * D) }),
    ] })
    expect(checkedInAt(at)).toBe(iso(NOW - 9 * D))
    // Nothing received: no check-in date at all (not "today").
    expect(checkedInAt(plan({ status: 'SHIPPED', shipments: [shipment({ amazonStatusAt: iso(NOW) })] }))).toBeNull()
  })

  it('on the way: no "short", no check-in — when it left and that Amazon has not counted it', () => {
    const way = plan({ status: 'SHIPPED', shipments: [shipment({ shippedAt: iso(NOW - 2 * D) })] })
    expect(nowKind(way)).toBe('way')
    expect(wayWords(way, () => '12 Dec')).toBe('Shipped 12 Dec · UPS · 4 boxes. Amazon has not checked anything in yet.')
  })

  it('a shipment Amazon cancelled inside a closed plan is said, not hidden', () => {
    const closed = plan({ status: 'CLOSED', shipments: [shipment(), shipment({ id: 's9', destinationFc: 'BLQ1', units: 12, status: 'CANCELLED', amazonStatus: 'CANCELLED' })] })
    expect(cancelledShipmentWords(closed)).toBe('Amazon cancelled the BLQ1 shipment (12 units). It is not in the received numbers.')
    expect(cancelledShipmentWords(plan())).toBeNull()
  })

  it('the pick buys what its button says: the cheapest QUOTED carrier is picked first, not "Own carrier"', () => {
    const own = { transportationOptionId: 'own-MXP5', shipmentId: 'MXP5', carrierName: null, carrierCode: null, shippingMode: 'SP', shippingSolution: 'USE_YOUR_OWN_CARRIER', quote: null, preconditions: [] }
    const p = pick()
    const option = { ...p.options!.placements[1], shipments: [{ ...p.options!.placements[1].shipments[0], transport: [own, ...p.options!.placements[1].shipments[0].transport], deliveryWindows: [{ deliveryWindowOptionId: 'w1', start: iso(NOW + D), end: iso(NOW + 3 * D), availabilityType: 'AVAILABLE' }] }] }
    const picks = cheapestPicks(option as never)
    expect(picks.MXP5).toEqual({ transportationOptionId: 't-MXP5', deliveryWindowOptionId: null })
    expect(pickButtonLabel(p, option as never, picks)).toBe('Pick option B · €241.00')
    // Own carrier chosen by hand: the button drops the price it would not buy.
    expect(pickButtonLabel(p, option as never, { MXP5: { transportationOptionId: 'own-MXP5', deliveryWindowOptionId: 'w1' } })).toBe('Pick option B')
  })

  it('a negative fee reads with a real minus', () => {
    expect(signedMoney(-4.8, 'EUR')).toMatch(/^− €4\.80$/)
  })
})
