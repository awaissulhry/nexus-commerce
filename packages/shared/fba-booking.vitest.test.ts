import { describe, expect, it } from 'vitest'
import { autoMayStart, durationWords, FBA_NO_PALLET_OPTION_WORDS, fbaBookingPick, fbaPalletCount, fbaVoidState, parseFbaPalletInput, fbaPackingFee, fbaPackingFeeStop, fbaPackingFeeWords } from './fba-booking.js'
import type { FbaPackingSnapshot, FbaPlanOptions, FbaTransportOption } from './fba-send.js'

const NOW = '2026-12-14T01:00:00.000Z'
const LATER = '2026-12-15T01:00:00.000Z'
const eur = (amount: number) => ({ amount, currency: 'EUR' })
const partnered = (shipmentId: string, id: string, amount: number, mode = 'GROUND_SMALL_PARCEL', voidableUntil: string | null = LATER): FbaTransportOption => ({
  transportationOptionId: id, shipmentId, carrierName: mode === 'GROUND_SMALL_PARCEL' ? 'UPS' : 'Kuehne+Nagel', carrierCode: 'UPSN', shippingMode: mode,
  shippingSolution: 'AMAZON_PARTNERED_CARRIER', quote: { cost: eur(amount), expiresAt: LATER, voidableUntil }, preconditions: [],
})
const own = (shipmentId: string, id: string): FbaTransportOption => ({
  transportationOptionId: id, shipmentId, carrierName: 'UPS', carrierCode: 'UPSN', shippingMode: 'GROUND_SMALL_PARCEL', shippingSolution: 'USE_YOUR_OWN_CARRIER', quote: null, preconditions: [],
})
const fee = (amount: number) => ({ type: 'FEE', target: 'Placement Services', description: null, value: eur(amount) })
function options(placements: Array<{ id: string; fee?: number; shipments: Array<{ id: string; transport: FbaTransportOption[] }> }>): FbaPlanOptions {
  return {
    readAt: NOW, expiresAt: LATER,
    placements: placements.map((p) => ({
      placementOptionId: p.id, status: 'OFFERED', expiresAt: LATER, fees: [fee(p.fee ?? 0)], discounts: [],
      shipments: p.shipments.map((s) => ({ shipmentId: s.id, destinationFc: 'MXP5', destinationTown: 'Milano', transport: s.transport, deliveryWindows: [] })),
    })),
  }
}
const packing: FbaPackingSnapshot = { packingOptionId: 'po1', fees: [{ type: 'FEE', target: null, description: null, value: eur(0) }], groups: [], sentAt: null }

describe('fbaBookingPick', () => {
  it('picks the cheapest option with a €0 Amazon fee where every shipment has a partnered parcel', () => {
    const pick = fbaBookingPick(options([
      { id: 'pl-cheap-fee', fee: 5, shipments: [{ id: 's1', transport: [own('s1', 'o1'), partnered('s1', 't1', 20)] }] },
      { id: 'pl-free', shipments: [{ id: 's2', transport: [own('s2', 'o2'), partnered('s2', 't2', 40)] }, { id: 's3', transport: [partnered('s3', 't3', 46.4)] }] },
      { id: 'pl-own-only', shipments: [{ id: 's4', transport: [own('s4', 'o4')] }] },
    ]), packing, NOW)
    expect(pick).toMatchObject({
      found: true, placementOptionId: 'pl-free', carrierCents: 8_640, feeCents: 0, mode: 'PARCEL', pallets: 0, shipments: 2, voidableUntil: LATER, carrier: 'UPS',
    })
    expect(pick.choice).toEqual({ placementOptionId: 'pl-free', shipments: [
      { shipmentId: 's2', transportationOptionId: 't2', deliveryWindowOptionId: null },
      { shipmentId: 's3', transportationOptionId: 't3', deliveryWindowOptionId: null },
    ] })
    expect(pick.words).toBe('UPS parcel · €86.40 · 2 shipments')
  })

  it('with no €0 option the cheapest overall comes back with its fee (Auto then stops on it)', () => {
    const pick = fbaBookingPick(options([{ id: 'pl', fee: 13.68, shipments: [{ id: 's1', transport: [partnered('s1', 't1', 20)] }] }]), packing, NOW)
    expect(pick).toMatchObject({ found: true, feeCents: 1_368, carrierCents: 2_000 })
  })

  it('freight is a pallet; no partnered carrier; a quote with no void deadline is never assumed', () => {
    expect(fbaBookingPick(options([{ id: 'pl', shipments: [{ id: 's1', transport: [partnered('s1', 't1', 148, 'FREIGHT_LTL')] }] }]), packing, NOW))
      .toMatchObject({ found: true, mode: 'PALLET', pallets: 1 })
    expect(fbaBookingPick(options([{ id: 'pl', shipments: [{ id: 's1', transport: [own('s1', 'o1')] }] }]), packing, NOW))
      .toMatchObject({ found: false, words: 'Amazon offered no partnered carrier for this send' })
    expect(fbaBookingPick(options([{ id: 'pl', shipments: [{ id: 's1', transport: [partnered('s1', 't1', 20, 'GROUND_SMALL_PARCEL', null)] }] }]), packing, NOW))
      .toMatchObject({ found: true, voidableUntil: null })
  })

  it('expired options give nothing', () => {
    expect(fbaBookingPick(options([{ id: 'pl', shipments: [{ id: 's1', transport: [partnered('s1', 't1', 20)] }] }]), packing, '2026-12-16T00:00:00.000Z').found).toBe(false)
    expect(fbaBookingPick(null, null, NOW).found).toBe(false)
  })
})

describe('the void window', () => {
  it('open, red under 1 h, ended; unknown when Amazon named none', () => {
    expect(fbaVoidState(LATER, NOW, 8_640)).toMatchObject({ state: 'OPEN', urgent: false, msLeft: 86_400_000, words: 'Void free for 24 h 0 min: Amazon refunds the €86.40 in full.' })
    expect(fbaVoidState('2026-12-14T01:34:00.000Z', NOW).urgent).toBe(true)
    expect(fbaVoidState(NOW, NOW, 14_800)).toMatchObject({ state: 'ENDED', msLeft: 0 })
    expect(fbaVoidState(NOW, NOW, 14_800).words).toContain('Amazon keeps the €148')
    expect(fbaVoidState(null, NOW).state).toBe('UNKNOWN')
    expect(durationWords(63_780_000)).toBe('17 h 43 min')
  })
})

describe('autoMayStart', () => {
  it('only quote-stage facts not known yet', () => {
    expect(autoMayStart([{ code: 'EUR_PER_SEND', pass: null }, { code: 'NOT_WORKING_DAY', pass: null }]).ok).toBe(true)
    expect(autoMayStart([]).ok).toBe(true)
    expect(autoMayStart([{ code: 'EUR_PER_SEND', pass: false }])).toEqual({ ok: false, blocking: ['EUR_PER_SEND'] })
    expect(autoMayStart([{ code: 'NO_FNSKU', pass: null }])).toEqual({ ok: false, blocking: ['NO_FNSKU'] })
  })
})

describe('FB-18 pallets', () => {
  it('the pallet pick takes partnered freight only, even next to a cheaper partnered parcel', () => {
    const opts = options([{ id: 'pl1', shipments: [{ id: 's1', transport: [partnered('s1', 'parcel', 20), partnered('s1', 'ltl', 164, 'FREIGHT_LTL', '2026-12-14T02:00:00.000Z')] }] }])
    expect(fbaBookingPick(opts, packing, NOW)).toMatchObject({ mode: 'PARCEL', carrierCents: 2_000 })
    const pallet = fbaBookingPick(opts, packing, NOW, 'PALLET')
    expect(pallet).toMatchObject({ found: true, mode: 'PALLET', carrierCents: 16_400, pallets: 1, voidableUntil: '2026-12-14T02:00:00.000Z' })
    expect(pallet.choice?.shipments[0].transportationOptionId).toBe('ltl')
    expect(fbaBookingPick(options([{ id: 'pl1', shipments: [{ id: 's1', transport: [partnered('s1', 'parcel', 20)] }] }]), packing, NOW, 'PALLET'))
      .toMatchObject({ found: false, words: FBA_NO_PALLET_OPTION_WORDS })
  })

  it('a person\'s pallets are checked: sizes, kg, freight class, the ready day', () => {
    const good = { pallets: [{ lengthCm: 120, widthCm: 80, heightCm: 150, weightKg: 110, quantity: 2, stackable: true }], freightClass: 'FC_100', declaredValueCents: 250_000, readyToShipOn: '2026-12-15' }
    const ok = parseFbaPalletInput(good, '2026-12-14', 'anna', NOW)
    expect(ok).toMatchObject({ ok: true, input: { freightClass: 'FC_100', declaredValueCents: 250_000, readyToShipOn: '2026-12-15', savedBy: 'anna', savedAt: NOW } })
    expect(fbaPalletCount((ok as { input: never }).input)).toBe(2)
    const bad = (over: Record<string, unknown>) => (parseFbaPalletInput({ ...good, ...over }, '2026-12-14', 'anna', NOW) as { words?: string }).words
    expect(bad({ pallets: [] })).toContain('Send { pallets')
    expect(bad({ pallets: [{ ...good.pallets[0], heightCm: 181 }] })).toContain('over 180 cm')
    expect(bad({ pallets: [{ ...good.pallets[0], weightKg: 501 }] })).toContain('over 500 kg')
    expect(bad({ pallets: [{ ...good.pallets[0], quantity: 27 }] })).toContain('at most 26')
    expect(bad({ freightClass: 'FC_999' })).toContain('freightClass is one of')
    expect(bad({ readyToShipOn: '2026-12-13' })).toContain('before today')
    expect(bad({ declaredValueCents: 1.5 })).toContain('whole euro cents')
  })
})

describe('a way to pack with an Amazon fee (Owner, 2026-12-17)', () => {
  const fee = (amount: number | null, over: object = {}) => ({ type: 'FEE', target: null, description: null, value: amount === null ? null : { amount, currency: 'EUR' }, ...over })
  const gbp = (amount: number) => fee(amount, { value: { amount, currency: 'GBP' } })
  it('fees minus discounts in cents, in Amazon\'s one currency; a missing amount, no currency or two currencies have no price', () => {
    expect([[], [fee(0)], [fee(12.5), fee(2.5, { type: 'DISCOUNT' })], [fee(5), fee(5, { type: 'DISCOUNT' })]].map((f) => fbaPackingFee(f)?.feeCents)).toEqual([0, 0, 1000, 0])
    expect([fbaPackingFee([gbp(0)]), fbaPackingFee([gbp(5), gbp(0)])]).toEqual([{ feeCents: 0, currency: 'GBP' }, { feeCents: 500, currency: 'GBP' }])
    for (const bad of [fee(null), fee(NaN), fee(0, { value: { amount: 0, currency: '' } }), gbp(0)]) expect(fbaPackingFee([fee(0), bad])).toBeNull()
  })
  it('the words name the price in its currency', () => {
    expect(fbaPackingFeeWords({ packingOptionId: 'po', feeCents: 1250, currency: 'EUR' })).toContain('the cheapest costs €12.50.')
    expect(fbaPackingFeeWords({ packingOptionId: 'po', feeCents: 500, currency: 'GBP' })).toContain('the cheapest costs GBP 5.00.')
  })
  it('the stop: FAILED at PACK with a price that nobody accepted', () => {
    const offered = { packingOptionId: 'po', feeCents: 1250, currency: 'EUR' as const }
    const at = (over: object = {}) => ({ status: 'FAILED', step: 'PACK', packing: { feeStop: { offered } }, ...over })
    expect(fbaPackingFeeStop(at())).toEqual({ offered })
    expect(fbaPackingFeeStop(at({ packing: { feeStop: { offered: null } } }))).toEqual({ offered: null })
    for (const no of [at({ status: 'PACKING' }), at({ step: 'BOXES' }), at({ packing: null }), at({ packing: {} }), at({ packing: { feeStop: { offered, accepted: { by: 'u', at: 'x' } } } })]) expect(fbaPackingFeeStop(no)).toBeNull()
  })
})
