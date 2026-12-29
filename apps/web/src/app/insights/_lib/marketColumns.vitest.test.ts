/** Which markets stand beside each other in "Channels and markets", and how wide. */
import { describe, expect, it } from 'vitest'
import { marketColumns, ROOM, ROOM_PHONE } from './marketColumns'

const NAMES: Record<string, string> = { IT: 'Italy', DE: 'Germany', ES: 'Spain', FR: 'France', NL: 'Netherlands', UK: 'United Kingdom', CH: 'Switzerland' }
const shop = (sales: Record<string, number>) => Object.entries(sales).map(([market, euro]) => ({ market, marketName: NAMES[market], sales: euro * 100 }))
const heads = (sales: Record<string, number>, narrow = false) => marketColumns(shop(sales), narrow).cols.map((c) => c.head)

describe('the columns of channels and markets', () => {
  it('stand with their names when all have room, the best first', () => {
    expect(heads({ ES: 900, IT: 3_000, DE: 1_200 })).toEqual(['Italy', 'Germany', 'Spain'])
  })
  it('🔴 a name that has no room never breaks in two: then all stand with their letters', () => {
    expect(heads({ IT: 8_653, DE: 4_628, NL: 1_757, CH: 1_044, FR: 154 })).toEqual(['IT', 'DE', 'NL', 'CH', 'FR'])
  })
  it('🔴 no sum is lost: what has no room stands under "Others"', () => {
    const rows = shop({ IT: 8_653, DE: 4_628, ES: 1_757, FR: 1_044, NL: 154, UK: 132, CH: 90 })
    for (const narrow of [false, true]) {
      const { cols, all } = marketColumns(rows, narrow)
      expect(cols.at(-1)!.head).toBe('Others')
      for (const r of rows) expect(cols.filter((c) => c.of(r)), `${r.market} ${narrow}`).toHaveLength(1)
      expect(cols.reduce((n, c) => n + c.wide, all)).toBeLessThanOrEqual(narrow ? ROOM_PHONE : ROOM)
    }
  })
  it('🔴 sums of millions take room from other markets, never from themselves', () => {
    const [small, big] = [1, 10_000].map((times) => marketColumns(shop({ IT: 865 * times, DE: 462 * times, ES: 175 * times, FR: 104 * times }), false))
    expect(big.cols.length).toBeLessThanOrEqual(small.cols.length)
    expect(big.all).toBeGreaterThan(small.all)
  })
  it('🔴 millions on a phone: the sum alone, never two numbers on each other', () => {
    expect(heads({ IT: 8_653_140, DE: 4_628_320, ES: 1_756_610 }, true)).toEqual([])
    expect(heads({ IT: 8_653, DE: 4_628, ES: 1_757 }, true).length).toBeGreaterThan(0)
  })
  it('one market is one column', () => { expect(heads({ IT: 100 }, true)).toEqual(['IT']) })
})
