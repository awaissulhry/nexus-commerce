import { expect, it, vi } from 'vitest'
vi.mock('../../db.js', () => ({ default: {} }))
const { costTargets } = await import('./ebay-product-cost.service.js')

it('one number never goes over a cost that is known, when a listing has more than one size', () => {
  const p = (id: string, costPrice: string | null, weightedAvgCostCents: number | null = null) => ({ id, costPrice, weightedAvgCostCents }), ids = (r: ReturnType<typeof costTargets<ReturnType<typeof p>>>) => [r.write.map((x) => x.id), r.keep.map((x) => x.id)]
  expect(ids(costTargets([p('s', '10'), p('m', null), p('l', '0'), p('xl', null, 900)]))).toEqual([['m', 'l'], ['s', 'xl']]); expect(ids(costTargets([p('one', '10')]))).toEqual([['one'], []]); expect(ids(costTargets([p('a', '1'), p('b', '2')]))).toEqual([[], ['a', 'b']])
})
