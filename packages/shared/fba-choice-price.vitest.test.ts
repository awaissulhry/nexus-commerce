/** fbaChoicePrice — the exact price of one choice (mcp-tools PR 9): anything that is not exact is refused, never read as 0. */
import { describe, expect, it } from 'vitest'
import { fbaChoicePrice } from './fba-booking'
import type { FbaChoiceRequest, FbaPlanOptions } from './fba-send'

const NOW = '2026-12-16T10:00:00.000Z'
const LATER = '2026-12-17T10:00:00.000Z'
const PAST = '2026-12-16T09:59:59.000Z'
type Any = Record<string, any>
const fee = (amount: number, currency = 'EUR') => ({ type: 'FEE', target: 'Placement Services', description: null, value: { amount, currency } })
const quote = (over: Any = {}) => ({ cost: { amount: 12.34, currency: 'EUR' }, expiresAt: LATER, voidableUntil: LATER, ...over })
function options(change: (o: Any) => void = () => {}): FbaPlanOptions {
  const shipment = (id: string) => ({
    shipmentId: id, destinationFc: 'MXP5', deliveryWindows: [{ deliveryWindowOptionId: 'w', start: LATER, end: LATER, validUntil: LATER }],
    transport: [
      { transportationOptionId: 'amz', carrierName: 'UPS', shippingMode: 'GROUND_SMALL_PARCEL', shippingSolution: 'AMAZON_PARTNERED_CARRIER', quote: quote() },
      { transportationOptionId: 'own', carrierName: 'GLS', shippingMode: 'GROUND_SMALL_PARCEL', shippingSolution: 'USE_YOUR_OWN_CARRIER', quote: null },
    ],
  })
  const o: Any = { expiresAt: LATER, placements: [{ placementOptionId: 'p', status: 'OFFERED', expiresAt: LATER, fees: [], discounts: [], shipments: [shipment('s1'), shipment('s2')] }] }
  change(o)
  return o as FbaPlanOptions
}
const choice = (a = 'amz', b = a): FbaChoiceRequest => ({ placementOptionId: 'p', shipments: [{ shipmentId: 's1', transportationOptionId: a, deliveryWindowOptionId: 'w' }, { shipmentId: 's2', transportationOptionId: b, deliveryWindowOptionId: 'w' }] })
const price = (o = options(), c = choice()) => fbaChoicePrice(o, null, c, NOW)
const first = (o: Any) => o.placements[0].shipments[0].transport[0]

describe('fbaChoicePrice', () => {
  it('adds every shipment in cents, and the fees', () => {
    expect(price()).toMatchObject({ ok: true, price: { carrierCents: 2468, feeCents: 0, totalCents: 2468, currency: 'EUR', partnered: true, mode: 'PARCEL', shipments: 2, voidableUntil: LATER } })
    expect(price(options((o) => { o.placements[0].fees = [fee(3)] }))).toMatchObject({ ok: true, price: { feeCents: 300, totalCents: 2768 } })
    // A discount never makes the carrier cheaper than Amazon's quote.
    expect(price(options((o) => { o.placements[0].discounts = [fee(50)] }))).toMatchObject({ ok: true, price: { totalCents: 2468 } })
  })
  it('your own carrier has no price at Amazon; a freight option is a pallet', () => {
    expect(price(options(), choice('own'))).toMatchObject({ ok: true, price: { carrierCents: 0, partnered: false, voidableUntil: null } })
    expect(price(options((o) => { first(o).shippingMode = 'FREIGHT_LTL' }))).toMatchObject({ ok: true, price: { mode: 'PALLET' } })
  })
  it.each<[string, (o: Any) => void]>([
    ['the options ended', (o) => { o.expiresAt = PAST }],
    ['the placement ended', (o) => { o.placements[0].expiresAt = PAST }],
    ['the quote ended', (o) => { first(o).quote = quote({ expiresAt: PAST }) }],
    ['the delivery window ended', (o) => { o.placements[0].shipments[0].deliveryWindows[0].validUntil = PAST }],
    ['no quote', (o) => { first(o).quote = null }],
    ['a quote without an amount', (o) => { first(o).quote = quote({ cost: null }) }],
    ['a fee without an amount', (o) => { o.placements[0].fees = [{ ...fee(1), value: null }] }],
    ['two currencies', (o) => { first(o).quote = quote({ cost: { amount: 1, currency: 'GBP' } }) }],
    ['a fee in another currency', (o) => { o.placements[0].fees = [fee(1, 'USD')] }],
    ['the option is gone', (o) => { o.placements[0].shipments[0].transport = [] }],
    ['a third shipment nobody chose for', (o) => { o.placements[0].shipments.push({ ...o.placements[0].shipments[0], shipmentId: 's3' }) }],
  ])('refuses: %s', (_what, change) => {
    expect(price(options(change))).toMatchObject({ ok: false, words: expect.any(String) })
  })
  it('refuses Amazon\'s carrier and your own in one choice, and no options at all', () => {
    expect(price(options(), choice('amz', 'own'))).toMatchObject({ ok: false })
    expect(fbaChoicePrice(null, null, choice(), NOW)).toMatchObject({ ok: false })
  })
})
