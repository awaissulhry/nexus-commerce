import { describe, expect, it } from 'vitest'
import { SHARED_COLUMN_KEYS, catalogueSheetUrl, type CatalogueSheetAddress } from './catalogueSheetUrl'

const address: CatalogueSheetAddress = {
  base: 'http://api.test', market: 'IT', locale: 'it', page: 2, limit: 25,
  search: 'DEMO M', status: 'ACTIVE', productTypes: ['JACKET'], brands: ['BrandA', 'BrandB'], columns: SHARED_COLUMN_KEYS,
}
const paramsOf = (url: string) => new URL(url).searchParams

describe('catalogueSheetUrl (contract C2)', () => {
  it('the page: scope, page, filters and columns=', () => {
    const url = catalogueSheetUrl(address)
    expect(url.startsWith('http://api.test/api/products/studio/sheet?')).toBe(true)
    const p = paramsOf(url)
    expect(Object.fromEntries(p)).toEqual({
      market: 'IT', locale: 'it', page: '2', limit: '25', search: 'DEMO M', status: 'ACTIVE', productTypes: 'JACKET', brands: 'BrandA,BrandB',
      columns: 'name,status,basePrice,minPrice,maxPrice,costPrice,stock_own,stock_fba,brand',
    })
  })

  it('never asks for every column, and never the compact wire itself (useMasterSheet adds it to the page read)', () => {
    for (const url of [catalogueSheetUrl(address), catalogueSheetUrl(address, ['p1'])]) {
      expect(paramsOf(url).get('columns')).toBeTruthy()
      expect(paramsOf(url).has('cells')).toBe(false)
    }
  })

  it('a read-back: the same scope and columns=, the families named, no page and no filter (the read ignores them)', () => {
    const p = paramsOf(catalogueSheetUrl(address, ['p1', 'p2']))
    expect(Object.fromEntries(p)).toEqual({ market: 'IT', locale: 'it', rootIds: 'p1,p2', columns: paramsOf(catalogueSheetUrl(address)).get('columns') })
  })

  it('leaves out a filter that is not on', () => {
    const p = paramsOf(catalogueSheetUrl({ ...address, search: '', status: null, productTypes: [], brands: [] }))
    expect([...p.keys()]).toEqual(['market', 'locale', 'page', 'limit', 'columns'])
  })
})
