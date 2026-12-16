import { describe, expect, it } from 'vitest'

import type { FbaPlacementOption, FbaPlanView, FbaTransportOption } from '@nexus/shared/fba-send'

import { withOwn } from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'
import { sendNowTitle, sendPill, sendRail, sendStep } from './sendFrameModel'
import {
  ownerFeeHeld,
  autoBooking, bookWords, carrierCards, dayRangeWords, pickedKind, startPicks, stoppedBooking, transportBooked, transportLine, transportNote, voidPillWords, voidUsed,
} from './sendTransportModel'

/** FBA v3 FW-32 — the send window's Transport step, with the numbers of board F54 (IT restock 12-15). */

const TZ = 'Europe/Rome'
const NOW = Date.parse('2026-12-14T09:42:00Z') // 10:42 Rome
const can = { edit: false, send: false, discard: false, choose: true, newOptions: false, retry: false, cancel: true }

const ups = (sh: string, amount: number, voidableUntil: string | null = null): FbaTransportOption => ({
  transportationOptionId: `ups-${sh}`, shipmentId: sh, carrierName: 'UPS', carrierCode: 'UPSN', shippingMode: 'GROUND_SMALL_PARCEL',
  shippingSolution: 'AMAZON_PARTNERED_CARRIER', quote: { cost: { amount, currency: 'EUR' }, expiresAt: null, voidableUntil }, preconditions: [],
})
const own = (sh: string): FbaTransportOption => ({
  transportationOptionId: `own-${sh}`, shipmentId: sh, carrierName: null, carrierCode: null, shippingMode: 'GROUND_SMALL_PARCEL',
  shippingSolution: 'USE_YOUR_OWN_CARRIER', quote: null, preconditions: [],
})
const kn = (sh: string, amount: number, voidableUntil: string | null = null): FbaTransportOption => ({
  ...ups(sh, amount, voidableUntil), transportationOptionId: `kn-${sh}`, carrierName: 'Kuehne-Nagel', carrierCode: 'KNIG', shippingMode: 'FREIGHT_LTL',
})
const window = (sh: string) => ({ deliveryWindowOptionId: `w-${sh}`, start: '2026-12-18T08:00:00Z', end: '2026-12-24T17:00:00Z', availabilityType: 'AVAILABLE', validUntil: '2026-12-15T09:00:00Z' })

const option = (transport: (sh: string) => FbaTransportOption[]): FbaPlacementOption => ({
  placementOptionId: 'a', status: 'OFFERED', expiresAt: null, fees: [], discounts: [],
  shipments: [
    { shipmentId: 'sh1', destinationFc: 'MXP5', destinationTown: null, transport: transport('sh1'), deliveryWindows: [window('sh1')] },
    { shipmentId: 'sh2', destinationFc: 'FCO1', destinationTown: null, transport: transport('sh2'), deliveryWindows: [window('sh2')] },
  ],
})
const priced = (sh: string) => (sh === 'sh1' ? 121.6 : 109.8)

const box = (id: string, kg: number) => ({ boxId: id, kind: null, lengthCm: 40, widthCm: 30, heightCm: 30, weightKg: kg, items: [] })
const shipment = (sh: string, fc: string, id: string, boxes: number, kg: number) => ({
  id: `fs-${sh}`, amazonShipmentId: sh, shipmentConfirmationId: id, destinationFc: fc, status: 'WORKING', units: 100,
  boxes: Array.from({ length: boxes }, (_, i) => box(`${sh}-${i}`, kg)), transport: null, tracking: null, shippedAt: null, shippedBy: null,
})

function plan(over: Partial<FbaPlanView> = {}): FbaPlanView {
  const opt = option((sh) => [ups(sh, priced(sh)), own(sh)])
  return {
    id: 'p1', name: 'IT restock 12-15', status: 'WAITING_FOR_CHOICE', step: 'CONFIRM', source: 'matrix', amazonPlanId: 'wf1', market: 'IT', marketplaceId: 'APJ6JRA9NG5V4',
    from: { locationId: 'l1', code: 'IT-MAIN', name: 'IT-MAIN' }, readyToShipOn: null, mixedBox: null, skus: 5, units: 217, shippedUnits: 0, lines: [], steps: [],
    options: { readAt: '2026-12-14T09:44:00Z', expiresAt: null, placements: [opt] }, choice: null,
    shipments: [shipment('sh1', 'MXP5', 'FBA15K2XQ7RM', 8, 12), shipment('sh2', 'FCO1', 'FBA15K2XQ8TN', 7, 12.01)],
    problems: [], message: null, nextCheckAt: null, createdAt: '2026-12-13T09:00:00Z', createdBy: null, confirmedAt: null, confirmedBy: null, cancelledAt: null, can,
    ...over,
  } as FbaPlanView
}

describe('the carrier cards (F54 first state)', () => {
  it('partnered parcel with Amazon\'s quotes per FC, the pallet not offered (Italy), own carrier with the delivery window', () => {
    const p = plan()
    const opt = p.options!.placements[0]
    const cards = carrierCards(p, opt, startPicks(opt), { timeZone: TZ })
    expect(cards.map((c) => [c.kind, c.title, c.price, c.offered, c.pill?.words ?? null])).toEqual([
      ['parcel', 'Amazon partnered · UPS parcel', '€231.40', true, 'Cheapest partnered'],
      ['pallet', 'Amazon partnered · pallet (Kuehne-Nagel)', '—', false, 'Not confirmed for Italy'],
      ['own', 'Own carrier', '—', true, null],
    ])
    expect(cards[0].lines.map((l) => l.words)).toEqual([
      'MXP5 €121.60 · FCO1 €109.80 (Amazon\'s quote, 10:44)',
      'Amazon gives no pick-up time',
      'Tracking comes from Amazon: nobody types it',
      'Lost or damaged: Amazon pays the replacement value',
      'Void within 24 h of booking, then final',
    ])
    expect(cards[1].lines.map((l) => l.words)[0]).toBe('Amazon gave no pallet option for this plan.')
    expect(cards[1].why).toBe('Amazon gave no pallet option for this plan.')
    expect(cards[2].lines[0].words).toBe('Amazon\'s delivery window 18–24 Dec · confirm it by 15 Dec 10:00')
  })

  it('outside Italy the pallet card says only what Amazon gave', () => {
    const p = plan({ market: 'DE' })
    const cards = carrierCards(p, p.options!.placements[0], startPicks(p.options!.placements[0]), { timeZone: TZ })
    expect(cards[1].pill).toBeNull()
    expect(cards[1].lines.map((l) => l.words)).toEqual(['Amazon gave no pallet option for this plan.', 'If offered: void within 1 h of booking'])
  })

  it('a pallet Amazon quoted is a card with its €; the cheaper partnered card says so', () => {
    const opt = option((sh) => [ups(sh, priced(sh)), kn(sh, 50), own(sh)])
    const p = plan({ options: { readAt: '2026-12-14T09:44:00Z', expiresAt: null, placements: [opt] } })
    const cards = carrierCards(p, opt, startPicks(opt), { timeZone: TZ })
    expect(cards[1]).toMatchObject({ title: 'Amazon partnered · pallet (Kuehne-Nagel)', price: '€100.00', offered: true, pill: { words: 'Cheapest partnered' } })
    expect(cards[0].pill).toBeNull()
  })

  it('picking a card books that kind for every shipment; the ask and the button name the €', () => {
    const p = plan()
    const opt = p.options!.placements[0]
    const start = startPicks(opt)
    expect(pickedKind(opt, start)).toBe('parcel')
    const ownCard = carrierCards(p, opt, start).find((c) => c.kind === 'own')!
    expect(pickedKind(opt, ownCard.picks!)).toBe('own')
    expect(ownCard.picks!.sh1.deliveryWindowOptionId).toBe('w-sh1')
    const parcel = carrierCards(p, opt, start)[0]
    expect(bookWords(parcel)).toEqual({ label: 'Book UPS · €231.40', title: 'Book UPS for €231.40?', partnered: true })
    expect(bookWords(ownCard)).toEqual({ label: 'Book own carrier', title: 'Book own carrier?', partnered: false })
    expect(transportNote(parcel)).toBe('Booking spends money: UPS charges Amazon\'s quote; you can void it for 24 h.')
  })

  it('FW-32: the typed own carrier on its card; the pick-up Amazon named per FC, else from when the boxes are ready', () => {
    const p = plan()
    const opt = p.options!.placements[0]
    let picks = carrierCards(p, opt, startPicks(opt)).find((c) => c.kind === 'own')!.picks!
    picks = withOwn(picks, 'sh1', { carrierName: 'BRT', price: '18,50', pickupOn: '2099-12-16' })
    expect(carrierCards(p, opt, picks)[2]).toMatchObject({ title: 'Own carrier · BRT', price: '—', cents: null })
    picks = withOwn(picks, 'sh2', { price: '1.5' })
    const card = carrierCards(p, opt, picks, { timeZone: TZ })[2]
    expect(card).toMatchObject({ price: '€20.00', cents: null })
    expect(card.lines.map((l) => l.words).slice(0, 2)).toEqual(['The price you typed; your carrier bills you', 'Pick-up 16 Dec'])
    expect(bookWords(card).label).toBe('Book BRT')
    // Amazon's carriers looked at in between: the typed fields stay.
    expect(carrierCards(p, opt, carrierCards(p, opt, picks)[0].picks!)[2].price).toBe('€20.00')
    const at = { start: '2026-12-16T07:00:00Z', end: '2026-12-16T11:00:00Z' }
    const named = option((sh) => [{ ...ups(sh, 1), pickup: sh === 'sh1' ? at : null }])
    const words = (q: FbaPlanView, o: FbaPlacementOption) => carrierCards(q, o, startPicks(o), { timeZone: TZ })[0].lines[1].words
    expect(words(p, named)).toBe('Amazon\'s carrier picks up MXP5 16 Dec 08:00–12:00')
    expect(words(plan({ readyToShipOn: '2026-12-16' }), opt)).toBe('Amazon gives no pick-up time; the boxes are ready from 16 Dec')
  })

  it('FW-32: the stopped run names what the Book ask buys', () => {
    const choice = { placementOptionId: 'a', shipments: ['sh1', 'sh2'].map((shipmentId) => ({ shipmentId, transportationOptionId: `ups-${shipmentId}`, deliveryWindowOptionId: null })) }
    expect(stoppedBooking(plan({ choice }))).toBeNull()
    expect(stoppedBooking(plan({ choice, status: 'FAILED', message: 'The run was stopped for this plan: Amazon has the placement' }))).toEqual({
      title: 'The run was stopped for this plan', text: 'Amazon has the placement.', book: { label: 'Book UPS · €231.40', title: 'Book UPS for €231.40?' },
    })
  })

  it('the title row line: shipments, boxes and Amazon\'s weighed kg', () => {
    const p = plan()
    expect(transportLine(p, p.options!.placements[0])).toBe('2 shipments · 15 boxes · 180.1 kg')
  })

  it('day ranges', () => {
    expect(dayRangeWords('2026-12-18T08:00:00Z', '2026-12-24T17:00:00Z', TZ)).toBe('18–24 Dec')
    expect(dayRangeWords('2026-12-30T08:00:00Z', '2027-01-03T17:00:00Z', TZ)).toBe('30 Dec–3 Jan')
  })
})

describe('booked: the void window (F54 second and third states)', () => {
  const bookedAt = '2026-12-14T09:12:00Z' // 10:12 Rome
  const steps = [
    { step: 'CONFIRM', call: 'confirmPlacementOption', operationId: 'op1', shipmentId: null, startedAt: bookedAt, finishedAt: bookedAt, result: 'SUCCESS', problems: [], note: null },
    { step: 'CONFIRM', call: 'confirmTransportationOptions', operationId: 'op2', shipmentId: 'sh1', startedAt: bookedAt, finishedAt: bookedAt, result: 'SUCCESS', problems: [], note: null },
  ] as FbaPlanView['steps']
  const choice = { placementOptionId: 'a', shipments: [{ shipmentId: 'sh1', transportationOptionId: 'ups-sh1', deliveryWindowOptionId: null }, { shipmentId: 'sh2', transportationOptionId: 'ups-sh2', deliveryWindowOptionId: null }] }
  const voidUntil = '2026-12-15T09:12:00Z'
  const bookedPlan = (over: Partial<FbaPlanView> = {}) => {
    const opt = option((sh) => [ups(sh, priced(sh), voidUntil), own(sh)])
    return plan({ status: 'LABELS', step: 'LABELS', steps, choice, confirmedBy: 'anna@xavia.example', confirmedAt: bookedAt, options: { readAt: bookedAt, expiresAt: null, placements: [opt] }, ...over })
  }

  it('a partnered parcel: €, carrier, Amazon\'s voidableUntil, the words, the shipments', () => {
    const b = transportBooked(bookedPlan(), NOW, { timeZone: TZ })!
    expect(b).toMatchObject({
      mode: 'PARCEL', carrier: 'UPS', amount: '€231.40', amountCents: 23140, voidableUntil: voidUntil, urgent: false,
      title: 'UPS booked · €231.40', meter: 'Void window · UPS parcel', meterWords: 'Booked 10:12 · void until ', until: '15 Dec 10:12',
      text: 'Voiding gives the money back and cancels the plan at Amazon. After 15 Dec 10:12 the charge is final; you can still cancel the plan, but Amazon charges the carrier.',
    })
    expect(b.items).toEqual([
      { label: 'Shipment MXP5', value: 'FBA15K2XQ7RM · 8 boxes · €121.60' },
      { label: 'Shipment FCO1', value: 'FBA15K2XQ8TN · 7 boxes · €109.80' },
      { label: 'Booked by', value: '14 Dec 10:12' },
      { label: 'Charged as', value: 'Inbound Transportation Fee (settlement)' },
      { label: 'Pick-up', value: 'Amazon gives no pick-up time' },
      { label: 'Amazon quote ids', value: 'ups-sh1 · ups-sh2' },
    ])
    const named = { ...bookedPlan(), confirmedAt: '2026-12-14T09:00:00Z', transport: { bookedByName: 'Anna' } } as unknown as FbaPlanView
    expect(transportBooked(named, NOW, { timeZone: TZ })!.items[2]).toEqual({ label: 'Booked by', value: 'Anna · 14 Dec 10:12' })
    expect(b.used).toBeCloseTo(30 / (24 * 60), 3)
    expect(voidPillWords(voidUntil, NOW)).toBe('Void 23 h 30 m')
  })

  it('a pallet: one hour, red under an hour, the pick-up and the quote ids, no shipment rows', () => {
    const until = '2026-12-14T10:12:00Z'
    const opt = option((sh) => [kn(sh, 82, until)])
    const p = bookedPlan({ options: { readAt: bookedAt, expiresAt: null, placements: [opt] }, choice: { placementOptionId: 'a', shipments: [{ shipmentId: 'sh1', transportationOptionId: 'kn-sh1', deliveryWindowOptionId: null }, { shipmentId: 'sh2', transportationOptionId: 'kn-sh2', deliveryWindowOptionId: null }] } })
    const b = transportBooked(p, Date.parse('2026-12-14T09:30:00Z'), { timeZone: TZ })!
    expect(b).toMatchObject({ mode: 'PALLET', title: 'Pallet booked · €164.00', urgent: true, until: '11:12', meter: 'Void window · pallet (1 h)' })
    expect(b.items.map((i) => i.label)).toEqual(['Pick-up', 'Amazon quote ids'])
    expect(b.text).toBe('A pallet can be voided for only 1 hour. The run never books a pallet by itself.')
    expect(voidPillWords(until, Date.parse('2026-12-14T09:30:00Z'))).toBe('Void 42 m')
  })

  it('a send that FAILED after Amazon booked it still shows the booking: Void now is there', () => {
    expect(transportBooked(bookedPlan({ status: 'FAILED', step: 'CONFIRM' }), NOW)).toMatchObject({ mode: 'PARCEL', amountCents: 23140 })
    expect(transportBooked(bookedPlan({ status: 'FAILED', step: 'CONFIRM', steps: [] }), NOW)).toBeNull()
  })

  it('never shown: window ended, no deadline named, a shipment shipped, own carrier, not booked', () => {
    expect(transportBooked(bookedPlan(), Date.parse(voidUntil) + 1)).toBeNull()
    const noDeadline = option((sh) => [ups(sh, priced(sh), null)])
    expect(transportBooked(bookedPlan({ options: { readAt: bookedAt, expiresAt: null, placements: [noDeadline] } }), NOW)).toBeNull()
    const p = bookedPlan()
    expect(transportBooked({ ...p, shipments: [{ ...p.shipments[0], shippedAt: bookedAt }, p.shipments[1]] }, NOW)).toBeNull()
    expect(transportBooked(bookedPlan({ choice: { placementOptionId: 'a', shipments: [{ shipmentId: 'sh1', transportationOptionId: 'own-sh1', deliveryWindowOptionId: 'w-sh1' }, { shipmentId: 'sh2', transportationOptionId: 'own-sh2', deliveryWindowOptionId: 'w-sh2' }] } }), NOW)).toBeNull()
    expect(transportBooked(bookedPlan({ steps: [] }), NOW)).toBeNull()
    expect(transportBooked(bookedPlan({ status: 'SHIPPED' }), NOW)).toBeNull()
  })
})

describe('the void window bar (time used of the window)', () => {
  const until = '2026-12-15T22:29:00Z' // 23:29 Rome
  it('booked 01:13, until 23:29, 16 h left: about a quarter used', () => {
    const now = Date.parse(until) - 16 * 3_600_000
    expect(voidUsed('2026-12-15T00:13:00Z', until, now, 'PARCEL')).toBeCloseTo((22.27 - 16) / 22.27, 2)
  })
  it('23 h 30 m left of 24 h: a thin fill; ended: full; a pallet half way: half', () => {
    expect(voidUsed('2026-12-14T22:29:00Z', until, Date.parse(until) - 23.5 * 3_600_000, 'PARCEL')).toBeCloseTo(0.5 / 24, 3)
    expect(voidUsed('2026-12-14T22:29:00Z', until, Date.parse(until) + 1, 'PARCEL')).toBe(1)
    expect(voidUsed('2026-12-15T21:29:00Z', until, Date.parse(until) - 30 * 60_000, 'PALLET')).toBeCloseTo(0.5, 3)
  })
  it('a booked time after now or after the deadline: the window\'s own length before the deadline', () => {
    const now = Date.parse(until) - 16 * 3_600_000
    expect(voidUsed('2026-12-16T00:13:00Z', until, now, 'PARCEL')).toBeCloseTo(8 / 24, 3)
    expect(voidUsed(null, until, now, 'PARCEL')).toBeCloseTo(8 / 24, 3)
  })
  it('the booking carries it', () => {
    expect(voidUsed('2026-12-14T09:12:00Z', '2026-12-15T09:12:00Z', NOW, 'PARCEL')).toBeCloseTo(30 / (24 * 60), 3)
  })
})

describe('the frame on Transport', () => {
  it('the window holds the plan on Transport (your turn); Auto booking is Nexus on it', () => {
    expect(sendStep(plan(), 0, false, true)).toEqual({ index: 4, who: 'you' })
    expect(sendStep(plan({ status: 'CONFIRMING', confirmedBy: 'auto:dec1' }))).toEqual({ index: 4, who: 'nexus' })
    expect(sendStep(plan({ status: 'CONFIRMING', confirmedBy: 'anna' }))).toEqual({ index: 4, who: 'amazon' })
    expect(autoBooking(plan({ status: 'CONFIRMING', confirmedBy: 'auto:dec1' }))).toBe(true)
  })

  it('the rail: Placement done with the picked option, Transport your turn with its note', () => {
    const rail = sendRail(plan(), { now: NOW, timeZone: TZ, transport: { placement: 'Option A · 2 FCs', note: 'quotes in since 10:44' } })
    expect(rail[3]).toMatchObject({ state: 'done', note: 'Option A · 2 FCs' })
    expect(rail[4]).toMatchObject({ state: 'current', yourTurn: true, note: 'quotes in since 10:44' })
  })

  it('the titles and the pill', () => {
    expect(sendNowTitle(plan(), 0, null, 'pick')).toBe('Now · pick the carrier')
    expect(sendNowTitle(plan(), 0, null, 'parcel')).toBe('Now · booked · you can still void it')
    expect(sendNowTitle(plan(), 0, null, 'pallet')).toBe('Now · booked · pallet')
    expect(sendNowTitle(plan({ status: 'CONFIRMING', confirmedBy: 'auto:dec1' }))).toBe('Now · Nexus is booking')
    expect(sendPill(plan({ status: 'LABELS' }), { now: NOW, booked: true })).toEqual({ words: 'Booked', tone: 'info' })
    expect(sendPill(plan({ status: 'CONFIRMING', confirmedBy: 'auto:dec1' }), { now: NOW })).toEqual({ words: 'Booking', tone: 'info' })
  })
})

describe('an Amazon fee is the Owner\'s', () => {
  const fee = { ownerFees: { po1: 'Amazon charges €3.00 on this send: only the Owner accepts a fee once' } }
  it('holds Book for a person who is not the Owner, only on the option with the fee', () => {
    expect(ownerFeeHeld(fee, 'po1', false)).toContain('only the Owner')
    expect(ownerFeeHeld(fee, 'po2', false)).toBeNull()
    expect(ownerFeeHeld({}, 'po1', false)).toBeNull()
  })
  it('holds nothing for the Owner, or while it is not read yet who this is', () => {
    expect(ownerFeeHeld(fee, 'po1', true)).toBeNull()
    expect(ownerFeeHeld(fee, 'po1', null)).toBeNull()
  })
})
