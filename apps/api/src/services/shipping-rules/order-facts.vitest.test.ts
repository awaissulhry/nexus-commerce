import { describe, expect, it } from 'vitest'
import { ruleWeightAndHazmat, loadRuleWeightAndHazmat, type RuleFactProduct } from './order-facts.js'
import { matchConditions, type RuleOrderContext } from './applier.js'

const product = (id: string, over: Partial<RuleFactProduct> = {}): RuleFactProduct => ({
  id, weightValue: null, weightUnit: null, hazmatClass: null, hazmatUnNumber: null, ...over,
})

describe('ruleWeightAndHazmat', () => {
  it('sums weight × quantity across units', () => {
    const r = ruleWeightAndHazmat(
      [{ productId: 'p-jacket', quantity: 2 }, { productId: 'p-glove', quantity: 1 }],
      [product('p-jacket', { weightValue: '1.2', weightUnit: 'kg' }), product('p-glove', { weightValue: 250, weightUnit: 'g' })],
    )
    expect(r).toEqual({ weightGrams: 2650, hasHazmat: false })
  })

  it('reads a missing unit as kg, like the pack helper', () => {
    expect(ruleWeightAndHazmat([{ productId: 'p', quantity: 1 }], [product('p', { weightValue: 2 })]).weightGrams).toBe(2000)
  })

  it('weight is unknown when one line has no weight, no product, or no product row', () => {
    const products = [product('p-a', { weightValue: 1, weightUnit: 'kg' }), product('p-b')]
    expect(ruleWeightAndHazmat([{ productId: 'p-a', quantity: 1 }, { productId: 'p-b', quantity: 1 }], products).weightGrams).toBeNull()
    expect(ruleWeightAndHazmat([{ productId: 'p-a', quantity: 1 }, { productId: null, quantity: 1 }], products).weightGrams).toBeNull()
    expect(ruleWeightAndHazmat([{ productId: 'p-gone', quantity: 1 }], products).weightGrams).toBeNull()
    expect(ruleWeightAndHazmat([], products).weightGrams).toBeNull()
  })

  it('hazmat when any product has a UN class or UN number; blank text is not hazmat', () => {
    expect(ruleWeightAndHazmat([{ productId: 'p', quantity: 1 }], [product('p', { hazmatClass: '9' })]).hasHazmat).toBe(true)
    expect(ruleWeightAndHazmat([{ productId: 'p', quantity: 1 }], [product('p', { hazmatUnNumber: 'UN3481' })]).hasHazmat).toBe(true)
    expect(ruleWeightAndHazmat([{ productId: 'p', quantity: 1 }], [product('p', { hazmatClass: '  ' })]).hasHazmat).toBe(false)
  })

  it('hazmat is still found when the weight is unknown', () => {
    const r = ruleWeightAndHazmat(
      [{ productId: 'p-a', quantity: 1 }, { productId: 'p-b', quantity: 1 }],
      [product('p-a'), product('p-b', { hazmatClass: '3' })],
    )
    expect(r).toEqual({ weightGrams: null, hasHazmat: true })
  })
})

describe('loadRuleWeightAndHazmat', () => {
  it('reads each product once and skips the query with no product ids', async () => {
    const calls: any[] = []
    const db = { product: { findMany: async (args: any) => { calls.push(args); return [product('p', { weightValue: 1, weightUnit: 'kg' })] } } }
    const r = await loadRuleWeightAndHazmat(db, [{ productId: 'p', quantity: 1 }, { productId: 'p', quantity: 2 }])
    expect(r.weightGrams).toBe(3000)
    expect(calls).toHaveLength(1)
    expect(calls[0].where.id.in).toEqual(['p'])
    expect(await loadRuleWeightAndHazmat(db, [{ productId: null, quantity: 1 }])).toEqual({ weightGrams: null, hasHazmat: false })
    expect(calls).toHaveLength(1)
  })
})

describe('rules now match on real facts', () => {
  const ctx = (facts: { weightGrams: number | null; hasHazmat: boolean }): RuleOrderContext => ({
    channel: 'AMAZON', marketplace: 'IT', destinationCountry: 'IT', orderTotalCents: 5000, itemCount: 1, isPrime: null,
    skus: ['TEST-SKU'], ...facts,
  })
  it('a weight band matches an order whose weight is known', () => {
    expect(matchConditions({ weightGramsMin: 1000, weightGramsMax: 3000 }, ctx({ weightGrams: 2650, hasHazmat: false }))).toBe(true)
  })
  it('"Has hazmat" matches a hazmat order and "No hazmat" skips it', () => {
    expect(matchConditions({ hasHazmat: true }, ctx({ weightGrams: null, hasHazmat: true }))).toBe(true)
    expect(matchConditions({ hasHazmat: false }, ctx({ weightGrams: null, hasHazmat: true }))).toBe(false)
  })
})
