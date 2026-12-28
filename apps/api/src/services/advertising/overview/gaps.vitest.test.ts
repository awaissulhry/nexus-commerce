/** One cost for one product: several live eBay items of the same product need it once, whatever they are called and wherever they sell. */
import { describe, expect, it, vi } from 'vitest'
import type { AdsOverviewGapLine } from '@nexus/shared/ads-overview'

vi.mock('../../../db.js', () => ({ default: {} }))
vi.mock('../../../lib/queue.js', () => ({ redis: { connection: {} } }))
const { onceForEachProduct } = await import('./gaps.js')

const line = (id: string, sold: number, name = id): AdsOverviewGapLine => ({ key: `ebay|IT|${id}`, channel: 'EBAY', market: 'IT', id, name, sku: null, imageUrl: null, currency: 'EUR', priceCents: 1_000, sold })
const of = (map: Record<string, string[]>) => (l: AdsOverviewGapLine) => map[l.id] ?? []

describe('missing costs of eBay listings', () => {
  it('two items of one product are one line, with the pieces of both', () => {
    const out = onceForEachProduct([line('main', 3), line('alias', 9)], of({ main: ['cap-s', 'cap-m'], alias: ['cap-m', 'cap-s'] }))
    expect(out.map((l) => [l.id, l.sold, l.listings])).toEqual([['alias', 12, 2]])
  })
  it('the item with all sizes stands for one that sells only some of them', () => {
    const out = onceForEachProduct([line('only-small', 9), line('all', 1)], of({ 'only-small': ['cap-s'], all: ['cap-s', 'cap-m'] }))
    expect(out.map((l) => [l.id, l.sold, l.listings])).toEqual([['all', 10, 2]])
  })
  it('an item that sells a size the others do not have keeps its own line', () => {
    const out = onceForEachProduct([line('a', 5), line('b', 4)], of({ a: ['cap-s', 'cap-m'], b: ['cap-m', 'cap-l'] }))
    expect(out.map((l) => [l.id, l.listings])).toEqual([['a', 1], ['b', 1]])
  })
  it('items that belong to no product are never put together', () => {
    expect(onceForEachProduct([line('x', 1), line('y', 1)], of({})).map((l) => l.id)).toEqual(['x', 'y'])
  })
})
