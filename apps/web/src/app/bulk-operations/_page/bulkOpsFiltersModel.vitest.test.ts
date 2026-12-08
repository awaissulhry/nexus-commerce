import { describe, expect, it } from 'vitest'
import { DEFAULT_BULK_OPS_QUERY, type BulkOpsQuery } from './bulkOpsQuery'
import { coordinateLabel, fieldFilterCount, filterChips, priceRangeWords, reachBanner, sharedTiles, type SharedTotals } from './bulkOpsFiltersModel'

const totals: SharedTotals = { families: 340, variants: 2104, missingRequired: 27, noBasePrice: 4, inactive: 18 }
const ready = { loading: false, failed: false, totals }

describe('sharedTiles (board Edit in bulk)', () => {
  it('the server\'s counts, the board\'s words and dots', () => {
    expect(sharedTiles(DEFAULT_BULK_OPS_QUERY, ready).map((t) => [t.label, t.value, t.hint, t.accent ?? null, t.active])).toEqual([
      ['Products', '340', '2,104 variants', null, true],
      ['Missing required', '27', 'families', 'var(--nds-warning)', false],
      ['No base price', '4', 'families', 'var(--nds-danger)', false],
      ['Inactive', '18', 'families', null, false],
    ])
  })
  it('a failed read shows a dash, never a zero; a read on its way shows no number', () => {
    expect(sharedTiles(DEFAULT_BULK_OPS_QUERY, { loading: false, failed: true, totals: null }).map((t) => t.value)).toEqual(['—', '—', '—', '—'])
    expect(sharedTiles(DEFAULT_BULK_OPS_QUERY, { loading: true, failed: false, totals }).map((t) => t.value)).toEqual([null, null, null, null])
  })
  it('each tile is a filter: on, then off again; Products takes the tiles\' filters off', () => {
    const [products, missing, nobase, inactive] = sharedTiles(DEFAULT_BULK_OPS_QUERY, ready)
    expect(missing.next(DEFAULT_BULK_OPS_QUERY)).toEqual({ missing: true })
    expect(nobase.next(DEFAULT_BULK_OPS_QUERY)).toEqual({ noBase: true })
    expect(inactive.next(DEFAULT_BULK_OPS_QUERY)).toEqual({ status: 'INACTIVE' })
    const on: BulkOpsQuery = { ...DEFAULT_BULK_OPS_QUERY, missing: true, noBase: true, status: 'INACTIVE' }
    const tiles = sharedTiles(on, ready)
    expect(tiles.map((t) => t.active)).toEqual([false, true, true, true])
    expect(tiles[3].next(on)).toEqual({ status: null })
    expect(products.next(on)).toEqual({ missing: false, noBase: false, status: null })
    expect(sharedTiles({ ...DEFAULT_BULK_OPS_QUERY, status: 'DRAFT' }, ready)[0].next({ ...DEFAULT_BULK_OPS_QUERY, status: 'DRAFT' })).toEqual({ missing: false, noBase: false })
  })
})

describe('filterChips', () => {
  it('one chip per value, each ✕ takes that one value off', () => {
    const q: BulkOpsQuery = { ...DEFAULT_BULK_OPS_QUERY, brands: ['BrandA', 'BrandB'], types: ['JACKET'], status: 'DRAFT', missing: true, noBase: true }
    const chips = filterChips(q, (code) => code.toLowerCase())
    expect(chips.map((c) => c.words)).toEqual(['Brand: BrandA', 'Brand: BrandB', 'Product type: jacket', 'Status: Draft', 'Missing required', 'No base price'])
    expect(chips[0].remove).toEqual({ brands: ['BrandB'] })
    expect(chips[3].remove).toEqual({ status: null })
  })
  it('no filter, no chip; the bar counts its fields', () => {
    expect(filterChips(DEFAULT_BULK_OPS_QUERY)).toEqual([])
    expect(fieldFilterCount(DEFAULT_BULK_OPS_QUERY)).toBe(0)
    expect(fieldFilterCount({ ...DEFAULT_BULK_OPS_QUERY, brands: ['a', 'b'], missing: true })).toBe(2)
  })
})

describe('reachBanner (P3 P2-4)', () => {
  it('says the true reach when more families match than the page holds', () => {
    expect(reachBanner(25, 340)).toEqual({ title: 'Changes here reach the 25 families on this page.', description: '315 more match your filters.' })
    expect(reachBanner(25, 26)).toEqual({ title: 'Changes here reach the 25 families on this page.', description: '1 more matches your filters.' })
  })
  it('nothing to say when the page holds every match, or nothing was counted', () => {
    expect(reachBanner(17, 17)).toBeNull()
    expect(reachBanner(0, 0)).toBeNull()
    expect(reachBanner(25, null)).toBeNull()
  })
})

describe('PAGE-2b chips', () => {
  it('Listed on, Stock (the products list\'s words: Low (1–5)) and the base price range', () => {
    const q: BulkOpsQuery = { ...DEFAULT_BULK_OPS_QUERY, listedOn: ['EBAY:IT'], stock: ['low'], priceMin: 50, priceMax: 300 }
    const chips = filterChips(q)
    expect(chips.map((c) => c.words)).toEqual(['Listed on: eBay · IT', 'Stock: Low (1–5)', 'Base price: €50 – €300'])
    expect(chips[2].remove).toEqual({ priceMin: null, priceMax: null })
    expect(fieldFilterCount(q)).toBe(3)
  })
  it('the range in words; a coordinate by its channel\'s name', () => {
    expect(priceRangeWords(49.9, null)).toBe('from €49.90')
    expect(priceRangeWords(null, 300)).toBe('up to €300')
    expect(priceRangeWords(null, null)).toBeNull()
    expect(coordinateLabel('AMAZON:DE')).toBe('Amazon · DE')
  })
})
