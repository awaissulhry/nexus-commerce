/** What a sale leaves for ads, with the tax taken out: two shops, two formulas, one rule (never above the number of today). */
import { describe, expect, it } from 'vitest'
import { blendLimits, limitForAds, taxInside, type AdSalesCount, type LimitForAds, type TaxedShop } from './left-for-ads.js'

const amazon = (o: Partial<Parameters<typeof limitForAds>[0]> = {}) => limitForAds({ shop: 'AMAZON', grossCents: 12_200, costsCents: 5_830, taxCents: 2_200, counts: 'without_tax', on: true, ...o })!
const ebay = (o: Partial<Parameters<typeof limitForAds>[0]> = {}) => limitForAds({ shop: 'EBAY', grossCents: 12_200, costsCents: 5_938, taxCents: 2_200, on: true, ...o })!

/** A small generator with a seed, so that a red run can be repeated. */
function random(seed: number) {
  let s = seed >>> 0
  const next = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296 }
  return { next, between: (a: number, b: number) => a + next() * (b - a), pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]! }
}

describe('taxInside', () => {
  it('takes the tax out of a price that has it inside', () => {
    expect(taxInside(12_200, 0.22)).toBeCloseTo(2_200, 6)
    expect(taxInside(11_900, 0.19)).toBeCloseTo(1_900, 6)
  })
  it('a price without tax has none inside, and an unknown rate is not zero', () => {
    expect(taxInside(10_000, 0)).toBe(0)
    expect(taxInside(10_000, null)).toBeNull()
  })
  it('a rate that is no rate is not known', () => {
    for (const bad of [-0.2, 1, 22, Number.NaN, Number.POSITIVE_INFINITY]) expect(taxInside(10_000, bad)).toBeNull()
  })
})

describe('limitForAds, Amazon', () => {
  it('its ad sales are without tax: what is left is measured against the price without tax', () => {
    const l = amazon()
    expect(l.today).toBeCloseTo(0.5221, 4)
    expect(l.withoutTax).toBeCloseTo(0.417, 4)
    expect(l.inForce).toBe(l.withoutTax)
    expect(l.held).toBeNull()
  })
  it('would they count the tax in, the same money is measured against the whole price', () => {
    expect(amazon({ counts: 'with_tax' }).withoutTax).toBeCloseTo(0.3418, 4)
  })
  it('not proven: the new number is said, the number of today stays in force', () => {
    const l = amazon({ counts: null })
    expect(l.withoutTax).toBeCloseTo(0.417, 4)
    expect(l.inForce).toBe(l.today)
    expect(l.held).toBe('not_proven')
  })
})

describe('limitForAds, eBay', () => {
  it('the rate is taken from the whole amount, tax inside', () => {
    const l = ebay()
    expect(l.today).toBeCloseTo(0.5133, 4)
    expect(l.withoutTax).toBeCloseTo(0.333, 4)
    expect(l.inForce).toBe(l.withoutTax)
  })
  it('a tax on the fee makes both numbers smaller', () => {
    const l = ebay({ taxOnFees: 0.22 })
    expect(l.today).toBeCloseTo(0.5133 / 1.22, 3)
    expect(l.withoutTax).toBeCloseTo(0.333 / 1.22, 3)
  })
  it('needs no proof of what the ad sales count: the fee names its own base', () => {
    expect(ebay({ counts: null }).held).toBeNull()
  })
})

describe('what holds the number of today', () => {
  it('the switch is off', () => {
    for (const l of [amazon({ on: false }), ebay({ on: false })]) { expect(l.inForce).toBe(l.today); expect(l.withoutTax).toBeLessThan(l.today); expect(l.held).toBe('off') }
  })
  it('no tax rate: the number of today, never "not known" and never a rate of zero', () => {
    for (const l of [amazon({ taxCents: null }), ebay({ taxCents: null })]) { expect(l.withoutTax).toBeNull(); expect(l.inForce).toBe(l.today); expect(l.held).toBe('no_rate') }
  })
  it('a market whose prices carry no tax: both numbers are the same', () => {
    const l = amazon({ taxCents: 0 })
    expect(l.withoutTax).toBe(l.today)
    expect(l.held).toBeNull()
  })
  it('nothing left is 0, not "not known"', () => {
    const l = amazon({ costsCents: 10_500 })
    expect(l.today).toBeCloseTo(0.1393, 4)
    expect(l.withoutTax).toBe(0)
    expect(l.inForce).toBe(0)
  })
  it('costs below zero, a credit bigger than the fees, do not lift the new number over the old one', () => {
    const l = amazon({ costsCents: -500 })
    expect(l.withoutTax).toBe(l.today)
  })
  it('without a sale there is nothing to say', () => {
    expect(limitForAds({ shop: 'AMAZON', grossCents: 0, costsCents: 0, taxCents: 0, counts: 'without_tax', on: true })).toBeNull()
  })
})

describe('never above the number of today', () => {
  const r = random(20_261_226)
  const one = (shop: TaxedShop): { limit: LimitForAds; gross: number } => {
    const gross = Math.round(r.between(1, 60_000))
    // Costs over the price, a rate that is no rate, a tax over the price: what bad data can bring.
    const rate = r.pick([null, 0, 0.04, 0.1, 0.19, 0.22, 0.27, r.between(0, 0.99), -0.3, 22])
    const taxCents = r.next() < 0.05 ? r.pick([-500, gross * 2, Number.NaN]) : taxInside(gross, rate)
    return { gross, limit: limitForAds({ shop, grossCents: gross, costsCents: Math.round(r.between(-0.2, 1.4) * gross), taxCents, taxOnFees: r.pick([0, 0.22]), counts: r.pick<AdSalesCount>(['without_tax', 'with_tax', null]), on: r.next() < 0.8 })! }
  }

  it('100,000 products in each shop', () => {
    for (const shop of ['AMAZON', 'EBAY'] as const) {
      let lower = 0
      for (let i = 0; i < 100_000; i++) {
        const { limit: l } = one(shop)
        if (!(l.inForce <= l.today) || !(l.inForce >= 0) || (l.withoutTax != null && !(l.withoutTax <= l.today)) || (l.held && l.inForce !== l.today)) throw new Error(`${shop} ${i}: ${JSON.stringify(l)}`)
        if (l.inForce < l.today) lower++
      }
      // The test has teeth only when the new number is often another one.
      expect(lower).toBeGreaterThan(20_000)
    }
  })

  it('60,000 blends of products with different rates', () => {
    let lower = 0
    for (let i = 0; i < 60_000; i++) {
      const parts = Array.from({ length: 1 + Math.floor(r.next() * 5) }, () => one(r.pick(['AMAZON', 'EBAY'] as const)))
      const b = blendLimits(parts.map((p) => ({ limit: p.limit, weight: p.gross })))!
      if (!(b.inForce <= b.today + 1e-12) || (b.withoutTax != null && b.withoutTax > b.today + 1e-12)) throw new Error(`blend ${i}: ${JSON.stringify({ parts, b })}`)
      if (b.inForce < b.today) lower++
    }
    expect(lower).toBeGreaterThan(20_000)
  })
})

describe('blendLimits', () => {
  const l = (today: number, withoutTax: number | null, inForce = withoutTax ?? today): LimitForAds => ({ today, withoutTax, inForce, held: withoutTax == null ? 'no_rate' : null })
  it('weighs by what was sold, the bigger seller counting more', () => {
    expect(blendLimits([{ limit: l(0.5, 0.4), weight: 300 }, { limit: l(0.1, 0), weight: 100 }])).toEqual({ today: 0.4, withoutTax: expect.closeTo(0.3, 10), inForce: expect.closeTo(0.3, 10), held: null })
  })
  it('the weights are the sales WITH tax: with weights without tax this pair would go up, from 4.5% to 5.4%', () => {
    const free = limitForAds({ shop: 'AMAZON', grossCents: 100, costsCents: 50, taxCents: 0, counts: 'without_tax', on: true })!
    const taxed = limitForAds({ shop: 'AMAZON', grossCents: 1_000, costsCents: 1_100, taxCents: taxInside(1_000, 0.22), counts: 'without_tax', on: true })!
    const b = blendLimits([{ limit: free, weight: 100 }, { limit: taxed, weight: 1_000 }])!
    expect(b.inForce).toBe(b.today)
  })
  it('one product without a rate: the blend has no new number, and each part keeps its own in force', () => {
    const b = blendLimits([{ limit: l(0.5, 0.4), weight: 100 }, { limit: l(0.3, null), weight: 100 }])!
    expect(b.withoutTax).toBeNull()
    expect(b.inForce).toBeCloseTo(0.35, 10)
    expect(b.held).toBe('no_rate')
  })
  it('nothing to blend', () => { expect(blendLimits([])).toBeNull(); expect(blendLimits([{ limit: l(0.5, 0.4), weight: 0 }])).toBeNull() })
})
