/** What a sale leaves for ads, with the tax taken out: two shops, two formulas, one rule (never above the number of today). */
import { describe, expect, it } from 'vitest'
import { goalTogether, limitForAds, taxInside, type AdSalesCount, type LimitForAds, type SoldPart, type TaxedShop } from './left-for-ads.js'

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
  it('the switch is on, and this market does not count with it: it says what it waits for, and no number moves', () => {
    const off = [amazon({ on: false }), ebay({ on: false })], on = [amazon({ on: false, shopOn: true }), ebay({ on: false, shopOn: true })]
    expect(on.map((l) => ({ ...l, held: 'off' }))).toEqual(off); expect(on.map((l) => l.held)).toEqual(['waits', 'waits'])
    expect(amazon({ on: false, shopOn: true, counts: null }).held).toBe('not_proven'); expect(amazon({ on: false, shopOn: true, taxCents: null }).held).toBe('no_rate')
    expect(amazon({ shopOn: true })).toEqual(amazon())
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
  const one = (shop: TaxedShop): { limit: LimitForAds; part: SoldPart } => {
    const gross = Math.round(r.between(1, 60_000))
    // Costs over the price, a rate that is no rate, a tax over the price: what bad data can bring.
    const rate = r.pick([null, 0, 0.04, 0.1, 0.19, 0.22, 0.27, r.between(0, 0.99), -0.3, 22])
    const taxCents = r.next() < 0.05 ? r.pick([-500, gross * 2, Number.NaN]) : taxInside(gross, rate)
    const costsCents = Math.round(r.between(-0.2, 1.4) * gross), counts = r.pick<AdSalesCount>(['without_tax', 'with_tax', null]), on = r.next() < 0.8
    return { part: { id: 'p', grossCents: gross, leftCents: gross - costsCents, taxCents, counts, on }, limit: limitForAds({ shop, grossCents: gross, costsCents, taxCents, taxOnFees: r.pick([0, 0.22]), counts, on })! }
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

  it.each([true, false])('60,000 groups of products with different rates, switches and proofs; off, it is the number of before to the last digit (an engine: %s)', (lossAsZero) => {
    let lower = 0, off = 0
    for (let i = 0; i < 60_000; i++) {
      const shop = r.pick(['AMAZON', 'EBAY'] as const), parts = Array.from({ length: 1 + Math.floor(r.next() * 5) }, () => one(shop).part)
      const { limit: g } = goalTogether(parts, { shop, lossAsZero }), before = (lossAsZero ? mean : added)(parts, shop)
      if (!g || g.today !== before || !(g.inForce <= g.today) || !(g.inForce >= 0) || (g.withoutTax != null && !(g.withoutTax <= g.today && g.withoutTax >= 0))) throw new Error(`group ${i}: ${JSON.stringify({ parts, g, before })}`)
      if (g.inForce < g.today) lower++
      const still = goalTogether(parts.map((p) => ({ ...p, on: false })), { shop, lossAsZero }).limit!
      if (still.inForce !== before || !still.held) throw new Error(`off ${i}: ${JSON.stringify({ parts, still, before })}`); else off++
    }
    expect(lower).toBeGreaterThan(20_000); expect(off).toBe(60_000)
  })
})

/** What the engines did before: the mean of the single limits, the bigger seller counting more. */
function mean(parts: readonly SoldPart[], shop: TaxedShop): number {
  let sum = 0, weight = 0
  for (const p of parts) { sum += limitForAds({ shop, grossCents: p.grossCents, costsCents: p.grossCents - p.leftCents, taxCents: p.taxCents, counts: p.counts, on: false })!.today * p.grossCents; weight += p.grossCents }
  return sum / weight
}
/** What the pages did before: added up first, then counted once. */
function added(parts: readonly SoldPart[], shop: TaxedShop): number {
  const gross = parts.reduce((n, p) => n + p.grossCents, 0), left = parts.reduce((n, p) => n + p.leftCents, 0)
  return Math.max(0, (gross - (gross - left)) / gross)
}
describe('several products under one limit', () => {
  const part = (id: string, euros: number, costs: number, rate: number | null, o: Partial<SoldPart> = {}): SoldPart => ({ id, grossCents: euros * 100, leftCents: (euros - costs) * 100, taxCents: taxInside(euros * 100, rate), on: true, counts: 'without_tax', ...o })
  const say = (parts: SoldPart[]) => { const { limit: l, losing } = goalTogether(parts, { shop: 'AMAZON', lossAsZero: true }); const pct = (x: number | null) => (x === null ? null : Math.round(x * 1000) / 10); return [pct(l!.today), pct(l!.withoutTax), pct(l!.inForce), l!.held, l!.loses ?? 0, losing.map((x) => x.id)] }
  it('🔴 one of them loses money: off, it counts as 0 as before (20%); on, the loss takes from the other (0%, not 13%)', () => {
    const at = (on: boolean) => [part('good', 1000, 600, 0.22, { on }), part('bad', 1000, 1200, 0.22, { on })]
    expect(say(at(false))).toEqual([20, 0, 20, 'off', 1, ['bad']]); expect(say(at(true))).toEqual([20, 0, 0, null, 1, ['bad']])
  })
  it('🔴 a small loss beside a good seller: 37.9% as before, 24.3% without the tax and with the loss', () => {
    // 2,000 less 360.66 of tax is 1,639.34; costs of 400 and 841 leave 398.34.
    expect(say([part('good', 1000, 400, 0.22), part('bad', 1000, 841, 0.22)])).toEqual([38, 24.3, 24.3, null, 1, ['bad']])
  })
  it('🔴 one market loses money: its loss counts too, each market with its own tax', () => {
    expect(say([part('DE', 1000, 500, 0.19), part('IT', 1000, 950, 0.22)])).toEqual([27.5, 12.7, 12.7, null, 1, ['IT']])
  })
  it('it loses only once the tax is out: that is a loss too, the biggest one first', () => {
    expect(say([part('a', 100, 85, 0.22), part('b', 100, 95, 0.22), part('c', 100, 20, 0.22)])).toMatchObject({ 4: 2, 5: ['b', 'a'] })
  })
  it('without a loss and with one tax it is what each of them alone would say, the bigger seller counting more', () => {
    expect(say([part('a', 300, 150, 0), part('b', 100, 90, 0)])).toEqual([40, 40, 40, null, 0, []])
  })
  it('🔴 a page adds up first, with the tax too: a loss was never "nothing left" there, so nothing is to explain', () => {
    const page = (on: boolean) => goalTogether([part('good', 1000, 600, 0, { on }), part('bad', 1000, 1200, 0, { on })]).limit!
    expect(page(false)).toEqual({ today: 0.1, withoutTax: 0.1, inForce: 0.1, held: 'off' }); expect(page(true)).toEqual({ today: 0.1, withoutTax: 0.1, inForce: 0.1, held: null })
  })
  it('one product alone is no mean: nothing to explain', () => expect(say([part('bad', 1000, 1200, 0.22)])).toEqual([0, 0, 0, null, 0, ['bad']]))
  it('one market is not proven: it keeps the number of today, the other one counts without the tax', () => {
    // DE keeps 50%; IT alone is 39%: together 44.5%.
    expect(say([part('DE', 1000, 500, 0.19, { counts: null }), part('IT', 1000, 500, 0.22)])).toEqual([50, 39.8, 44.5, 'not_proven', 0, []])
  })
  it('one product without a rate: no new number for all of them, and the others keep theirs in force', () => {
    const [today, without, inForce, held] = say([part('a', 100, 50, 0.22), part('b', 100, 70, null)]); expect([today, without, inForce, held]).toEqual([40, null, 34.5, 'no_rate'])
  })
  it('nothing sold, nothing to say', () => { expect(goalTogether([])).toEqual({ limit: null, losing: [] }); expect(goalTogether([part('a', 0, 0, 0.22)]).limit).toBeNull() })
})
