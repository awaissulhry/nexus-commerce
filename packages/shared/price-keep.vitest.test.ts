import { describe, expect, it } from 'vitest'
import { keepOf, lowestPriceFor, type PriceParts } from './price-keep'

const italy: PriceParts = { vatPercent: 22, feeShare: 0.15, feeCents: 0, shippingCents: 907, returnsShare: 0.03, costCents: 6140 }

describe('what a price leaves', () => {
  it('takes the VAT out first, and the lines add up to the cent', () => {
    const k = keepOf(16990, italy)!
    expect(k).toEqual({ priceCents: 16990, vatCents: 3064, feeCents: 2549, shippingCents: 907, returnsCents: 418, costCents: 6140, keepCents: 3912, margin: 28.1 })
    expect(k.vatCents + k.feeCents + k.shippingCents + k.returnsCents + k.costCents + k.keepCents).toBe(16990)
  })
  it('the case of the old cost page: 122 € with 22 % VAT, cost 50 €, fee 15 % is 31.7 %, not 44 %', () => {
    expect(keepOf(12200, { vatPercent: 22, feeShare: 0.15, feeCents: 0, shippingCents: 0, returnsShare: 0, costCents: 5000 })!.margin).toBe(31.7)
  })
  it('without a cost nothing is worked out: never 0', () => {
    expect(keepOf(16990, { ...italy, costCents: null })).toBeNull()
    expect(lowestPriceFor({ ...italy, costCents: null }, 15)).toBeNull()
  })
})

describe('the floor', () => {
  it('leaves the margin, and 20 cents less does not', () => {
    const floor = lowestPriceFor(italy, 15)!
    expect(keepOf(floor, italy)!.margin).toBeGreaterThanOrEqual(15)
    expect(keepOf(floor - 20, italy)!.margin).toBeLessThan(15)
    expect(floor % 10).toBe(0)
  })
  it('no price is enough when the fee takes more than what is left', () => {
    expect(lowestPriceFor({ ...italy, feeShare: 0.8 }, 15)).toBeNull()
  })
})
