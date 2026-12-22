import { describe, expect, it } from 'vitest'

import type { FbaPlacementOption, FbaPlanView, FbaTransportOption } from '@nexus/shared/fba-send'

import { choicePayload } from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'
import { priceNow, startChoice } from './sendPriceModel'

/** Easy Send slice 4 — one price card and one press that books exactly the price it names. */

const NOW = Date.parse('2026-12-22T09:00:00Z') // 10:00 Rome
const UNTIL = '2026-12-23T09:00:00Z'

const carrier = (over: Partial<FbaTransportOption> & { amount?: number | null } = {}): FbaTransportOption => {
  const { amount = 23.4, ...rest } = over
  return {
    transportationOptionId: 'ups', shipmentId: 'sh1', carrierName: 'UPS', carrierCode: 'UPSN', shippingMode: 'GROUND_SMALL_PARCEL', shippingSolution: 'AMAZON_PARTNERED_CARRIER',
    quote: amount === null ? null : { cost: { amount, currency: 'EUR' }, expiresAt: null, voidableUntil: UNTIL }, preconditions: [], ...rest,
  }
}
const own = carrier({ transportationOptionId: 'own', carrierName: null, carrierCode: null, shippingSolution: 'USE_YOUR_OWN_CARRIER', amount: null })
const pallet = carrier({ transportationOptionId: 'kn', carrierName: 'Kuehne-Nagel', shippingMode: 'FREIGHT_LTL', amount: 164 })
const fee = (amount: number | null) => ({ type: 'FEE', target: 'Placement Services', description: '', value: amount === null ? null : { amount, currency: 'EUR' } }) as never

const option = (id: string, transport: FbaTransportOption[], fees: never[] = [], over: Partial<FbaPlacementOption> = {}): FbaPlacementOption => ({
  placementOptionId: id, status: 'OFFERED', expiresAt: null, fees, discounts: [],
  shipments: [{ shipmentId: 'sh1', destinationFc: 'MXP5', destinationTown: null, transport, deliveryWindows: [{ deliveryWindowOptionId: 'w1', start: '2026-12-28T08:00:00Z', end: '2026-12-30T17:00:00Z', availabilityType: 'AVAILABLE', validUntil: null }] }],
  ...over,
})
const plan = (placements: FbaPlacementOption[], over: Partial<FbaPlanView> = {}): FbaPlanView => ({
  id: 'p1', status: 'WAITING_FOR_CHOICE', step: 'CONFIRM', market: 'IT', units: 36, from: { locationId: 'l', code: 'IT-MAIN', name: 'Main' }, message: null, packing: null, shipments: [], problems: [], steps: [],
  options: { readAt: '2026-12-22T08:50:00Z', expiresAt: null, placements }, choice: null, costs: null, can: { choose: true, askAgain: true, newOptions: false }, ...over,
}) as unknown as FbaPlanView
const now = (p: FbaPlanView, isOwner: boolean | null = true) => {
  const start = startChoice(p, NOW)
  return priceNow(p, start?.option ?? null, start?.picks ?? {}, { now: NOW, isOwner, person: false })
}

describe('what the window shows first (the same rule as Auto)', () => {
  it('an option without an Amazon fee goes before a cheaper one with a fee', () => {
    const p = plan([option('cheap', [carrier({ amount: 10 })], [fee(4)]), option('free', [carrier()])])
    expect(startChoice(p, NOW)!.option.placementOptionId).toBe('free')
    expect(now(p)).toMatchObject({ state: 'book', title: 'UPS parcel · 1 shipment to MXP5', price: '€23.40', fee: 'No Amazon fee', label: 'Book · €23.40', held: null, warning: null })
  })

  it('says before the press what it costs and until when it can be cancelled', () => {
    expect(now(plan([option('a', [carrier()])])).before).toBe('Costs €23.40. You can cancel it for free until Wed 23 Dec 10:00.')
    const never = carrier({ quote: { cost: { amount: 23.4, currency: 'EUR' }, expiresAt: null, voidableUntil: null } as never })
    expect(now(plan([option('a', [never])])).before).toBe('Costs €23.40. Amazon names no time to cancel it for free.')
  })

  it('sends exactly the price on the button', () => {
    const p = plan([option('a', [carrier()], [fee(4)])])
    const start = startChoice(p, NOW)!
    expect(now(p).shownPrice).toEqual({ carrierCents: 2340, feeCents: 400, currency: 'EUR' })
    expect(choicePayload(start.option, start.picks)).toMatchObject({ placementOptionId: 'a', shipments: [{ shipmentId: 'sh1', transportationOptionId: 'ups' }] })
  })
})

describe('only options with an Amazon fee', () => {
  const p = plan([option('a', [carrier()], [fee(4)]), option('b', [carrier({ amount: 30 })], [fee(9)])])

  it('the Owner may book the cheapest; the button names the whole price and the fee', () => {
    expect(now(p, true)).toMatchObject({
      state: 'book', price: '€27.40', fee: 'Amazon fee €4.00', label: 'Book · €27.40 (fee €4.00)', held: null,
      warning: { title: 'Every option has an Amazon fee', text: 'The cheapest: UPS €23.40 + fee €4.00. Only the Owner accepts it.' },
    })
  })

  it('anybody else sees the same card, and the button says why it waits', () => {
    expect(now(p, false)).toMatchObject({ label: 'Book · €27.40 (fee €4.00)', held: 'Only the Owner accepts an Amazon fee' })
  })

  it('a fee without its amount is never read as free: no price button', () => {
    expect(now(plan([option('a', [carrier()], [fee(null)])]))).toMatchObject({ state: 'none', label: null, shownPrice: null, warning: { title: 'No clear price', text: 'Amazon names a fee without its amount. Nothing can be booked at this price.' } })
  })
})

describe('no parcel to book', () => {
  it('no partnered carrier: the reason, no price button; the own carrier is one press away', () => {
    expect(now(plan([option('a', [own])]))).toMatchObject({ state: 'own', label: null, warning: { title: 'Amazon offers no carrier for this send' } })
  })

  it('only pallets: a person picks it, so no price button until they did', () => {
    const p = plan([option('a', [pallet, own])])
    expect(now(p)).toMatchObject({ state: 'pallet', label: null, warning: { title: 'Amazon offers only pallets' } })
    const start = startChoice(p, NOW)!
    expect(priceNow(p, start.option, start.picks, { now: NOW, isOwner: true, person: true })).toMatchObject({ state: 'book', title: 'Kuehne-Nagel pallet · 1 shipment to MXP5', label: 'Book · €164.00' })
  })

  it('the own carrier: Amazon takes no money, and a missing window or a wrong price still holds the button', () => {
    const p = plan([option('a', [own])])
    const picks = { sh1: { transportationOptionId: 'own', deliveryWindowOptionId: 'w1' } }
    expect(priceNow(p, p.options!.placements[0], picks, { now: NOW, isOwner: true, person: true })).toMatchObject({
      state: 'book', title: 'Your own carrier · 1 shipment to MXP5', price: null, label: 'Book own carrier', held: null,
      before: 'Amazon charges nothing: your carrier bills you.', shownPrice: { carrierCents: 0, feeCents: 0, currency: 'EUR' },
    })
    expect(priceNow(p, p.options!.placements[0], { sh1: { transportationOptionId: 'own', deliveryWindowOptionId: null } }, { now: NOW, isOwner: true, person: true }).held).toBeTruthy()
  })
})

describe('prices that ended', () => {
  it('a quote or an option that ended has no price button: ask again', () => {
    const gone = '2026-12-22T08:00:00Z'
    const quote = carrier({ quote: { cost: { amount: 23.4, currency: 'EUR' }, expiresAt: gone, voidableUntil: UNTIL } as never })
    for (const p of [plan([option('a', [quote])]), plan([option('a', [carrier()], [], { expiresAt: gone })]), plan([option('a', [carrier()])], { options: { readAt: gone, expiresAt: gone, placements: [option('a', [carrier()])] } as never })]) {
      expect(now(p)).toMatchObject({ state: 'ended', label: null, warning: { title: 'Amazon’s prices have expired' } })
    }
  })
})

describe('a booking that came back at another price', () => {
  it('the button has the new price', () => {
    expect(now(plan([option('a', [carrier({ amount: 25.1 })])])).label).toBe('Book · €25.10')
  })
})
