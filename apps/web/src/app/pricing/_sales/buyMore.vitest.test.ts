import { describe, expect, it } from 'vitest'
import type { PartsRow, PriceRow, PriceSize } from '../_lib/answers'
import { moreLines, tiersOf } from './buyMore'

const parts: PartsRow[] = [{ vatPercent: 22, feeShare: 0.1, feeCents: 0, shippingCents: 500, returnsShare: 0, costCents: 1500, how: { fee: 'LIST', vat: 'KNOWN' } }]
const size = (name: string, over = {}): PriceSize => ({ productId: name, sku: name, size: name, cells: { 'EBAY:IT': { priceCents: 5490, parts: 0, floorCents: null, floorHow: null, ...over } } }) as unknown as PriceSize
const row = { key: 'g', name: 'Gloves', sizes: [] } as unknown as PriceRow

describe('buy more, pay less', () => {
  it('the steps are 2, 3 and 4 pieces, each better than the one before', () => {
    expect(tiersOf(['5', '8,5'])).toEqual({ tiers: [{ minQty: 2, percentOff: 5 }, { minQty: 3, percentOff: 8.5 }], problem: null })
    expect(tiersOf(['5', '5']).problem).toBe('3 pieces must give more than 2')
    expect(tiersOf(['']).problem).toBe('Type a percent for 2 pieces')
  })
  it('🔴 what is left is worked out with every cost, not with the cost alone; a step under the floor is named', () => {
    const [line] = moreLines([{ row, size: size('S') }, { row, size: size('M') }], 'EBAY:IT', [{ minQty: 2, percentOff: 10 }], parts)
    expect(line).toMatchObject({ sizes: [{ size: 'S' }, { size: 'M' }], nowCents: 5490, low: false, steps: [{ minQty: 2, priceCents: 4941 }] })
    expect(line.steps[0].margin!).toBeLessThan(45)
    expect(moreLines([{ row, size: size('S') }], 'EBAY:IT', [{ minQty: 2, percentOff: 40 }], parts)[0]).toMatchObject({ low: true })
    expect(moreLines([{ row, size: size('S', { floorCents: 5000, floorHow: 'TYPED' }) }], 'EBAY:IT', [{ minQty: 2, percentOff: 10 }], parts)[0].words).toBe('Under the floor of this product')
    expect(moreLines([{ row, size: size('S') }], 'EBAY:DE', [{ minQty: 2, percentOff: 10 }], parts)).toEqual([])
  })
})
