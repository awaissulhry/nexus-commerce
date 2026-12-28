import { describe, expect, it } from 'vitest'
import { parsePriceList } from './priceList'

describe('a price list', () => {
  it('keeps the supplier a row names (the column was dropped, and the list went to the open supplier)', () => {
    expect(parsePriceList('sku,cost,Supplier Name,moq\nA-1,"12,50",Test factory,\nA-2,3,,5')).toEqual([
      { sku: 'A-1', costEur: '12,50', supplierName: 'Test factory', moq: '' }, { sku: 'A-2', costEur: '3', supplierName: '', moq: '5' },
    ])
  })
  it('no header or no rows: nothing', () => { expect(parsePriceList('sku,cost')).toEqual([]) })
})
