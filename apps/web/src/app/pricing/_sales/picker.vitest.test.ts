import { expect, it } from 'vitest'
import type { PriceRow } from '../_lib/answers'
import { marginOf, priceOf, sortPicks } from './ProductPicker'

/** sizes: [price before a sale, margin on Amazon, margin on eBay] */
const row = (key: string, ...sizes: Array<[number | null, number | null, number | null]>): PriceRow => ({
  key, familyId: key, name: key, colour: null, sku: key, photo: null, type: null, brand: null, sold: 0,
  sizes: sizes.map(([masterCents, amazon, ebay], i) => ({ productId: `${key}${i}`, sku: `${key}${i}`, masterCents, cells: { 'AMAZON:IT': { margin: amazon }, 'EBAY:IT': { margin: ebay } } })),
} as unknown as PriceRow)
const rows = [row('gloves', [3000, 40, 5]), row('jacket', [15000, 20, 30], [17000, 12, 30]), row('no-cost', [9000, null, null]), row('boots', [9000, 25, null]), row('new', [null, null, null])]
const keys = (list: PriceRow[]) => list.map((r) => r.key)

it('🔴 the list of products goes by the highest price or the highest margin; what nobody knows stands last', () => {
  expect(keys(sortPicks(rows, '', null)), 'as it came').toEqual(['gloves', 'jacket', 'no-cost', 'boots', 'new'])
  expect(keys(sortPicks(rows, 'PRICE', null)), 'the same price: as it came').toEqual(['jacket', 'no-cost', 'boots', 'gloves', 'new'])
  expect(keys(sortPicks(rows, 'MARGIN', new Set(['AMAZON:IT'])))).toEqual(['gloves', 'boots', 'jacket', 'no-cost', 'new'])
  expect(keys(sortPicks(rows, 'MARGIN', null)), 'every channel counts').toEqual(['boots', 'jacket', 'gloves', 'no-cost', 'new'])
})
it('🔴 a product speaks for its sizes: the dearest one, and the one that keeps least', () => {
  expect([priceOf(rows[1]), marginOf(rows[1], null), marginOf(rows[4], null)]).toEqual([17000, 12, null])
})
