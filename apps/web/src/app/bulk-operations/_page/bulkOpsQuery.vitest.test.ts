import { describe, expect, it } from 'vitest'
import { DEFAULT_BULK_OPS_QUERY, bulkOpsSheetKey, filtersOn, parseBulkOpsQuery, serializeBulkOpsQuery, withFilters, withoutFilters, type BulkOpsQuery } from './bulkOpsQuery'

const parse = (search: string) => parseBulkOpsQuery(new URLSearchParams(search))

describe('parseBulkOpsQuery (contract C5)', () => {
  it('an empty address is the Shared product, page 1, 25 families, no filter', () => {
    expect(parse('')).toEqual(DEFAULT_BULK_OPS_QUERY)
    expect(DEFAULT_BULK_OPS_QUERY.limit).toBe(25)
  })

  it('reads every key', () => {
    expect(parse('scope=master&market=it&locale=IT&page=3&limit=50&q=%20DEMO-M%20&status=draft&types=JACKET,HELMET&brands=BrandA&listed=no')).toEqual({
      scope: { kind: 'master' }, market: 'IT', locale: 'it', page: 3, limit: 50, q: 'DEMO-M', status: 'DRAFT',
      types: ['JACKET', 'HELMET'], brands: ['BrandA'], listed: 'no', follows: null, missing: false, noBase: false, listedOn: [], priceMin: null, priceMax: null, stock: [],
    } satisfies BulkOpsQuery)
  })

  it('a channel scope carries its market and, when given, its account', () => {
    expect(parse('scope=EBAY:IT').scope).toEqual({ kind: 'channel', channel: 'EBAY', market: 'IT', accountId: null })
    expect(parse('scope=amazon:de:acc:1').scope).toEqual({ kind: 'channel', channel: 'AMAZON', market: 'DE', accountId: 'acc:1' })
  })

  it('the old flat-file address opens that channel view; productType is the product type filter', () => {
    const old = parse('channel=amazon&marketplace=IT&productType=JACKET')
    expect(old.scope).toEqual({ kind: 'channel', channel: 'AMAZON', market: 'IT', accountId: null })
    expect(old.types).toEqual(['JACKET'])
  })

  it('a value it cannot use falls back to the default, never to a guess', () => {
    const q = parse('scope=EBAY&page=0&limit=30&status=SOLD&listed=maybe&market=1&locale=Italian')
    expect(q.scope).toEqual({ kind: 'master' })
    expect(q.page).toBe(1)
    expect(q.limit).toBe(25)
    expect(q.status).toBeNull()
    expect(q.listed).toBeNull()
    expect(q.market).toBeNull()
    expect(q.locale).toBeNull()
  })
})

describe('serializeBulkOpsQuery', () => {
  it('writes only what differs from the default, so the plain page keeps a plain address', () => {
    expect(serializeBulkOpsQuery(DEFAULT_BULK_OPS_QUERY)).toBe('')
    expect(serializeBulkOpsQuery({ ...DEFAULT_BULK_OPS_QUERY, page: 2, q: 'DEMO' })).toBe('page=2&q=DEMO')
  })

  it('round-trips every state', () => {
    const states: BulkOpsQuery[] = [
      { ...DEFAULT_BULK_OPS_QUERY, market: 'IT', locale: 'it', limit: 100, status: 'INACTIVE', types: ['A', 'B'], brands: ['X'] },
      { ...DEFAULT_BULK_OPS_QUERY, scope: { kind: 'channel', channel: 'EBAY', market: 'IT', accountId: 'acc-2' }, listed: 'yes', page: 4 },
      { ...DEFAULT_BULK_OPS_QUERY, missing: true, noBase: true },
      { ...DEFAULT_BULK_OPS_QUERY, listedOn: ['EBAY:IT', 'AMAZON:DE'], priceMin: 49.9, priceMax: 300, stock: ['low', 'out'] },
    ]
    for (const state of states) expect(parse(serializeBulkOpsQuery(state))).toEqual(state)
  })
})

describe('the sheet key and filters', () => {
  it('a page, a search or a filter makes a new sheet; nothing else does', () => {
    const base = bulkOpsSheetKey(DEFAULT_BULK_OPS_QUERY, 'IT', 'it')
    expect(bulkOpsSheetKey({ ...DEFAULT_BULK_OPS_QUERY }, 'IT', 'it')).toBe(base)
    expect(bulkOpsSheetKey({ ...DEFAULT_BULK_OPS_QUERY, page: 2 }, 'IT', 'it')).not.toBe(base)
    expect(bulkOpsSheetKey({ ...DEFAULT_BULK_OPS_QUERY, q: 'DEMO' }, 'IT', 'it')).not.toBe(base)
    expect(bulkOpsSheetKey(DEFAULT_BULK_OPS_QUERY, 'IT', 'de')).not.toBe(base)
  })

  it('a new search or filter starts again on page 1', () => {
    expect(withFilters({ ...DEFAULT_BULK_OPS_QUERY, page: 5 }, { q: 'DEMO' })).toMatchObject({ page: 1, q: 'DEMO' })
  })
})

describe('the tile filters (PAGE-2)', () => {
  it('missing=1 and nobase=1, nothing else turns them on', () => {
    expect(parse('missing=1&nobase=1')).toMatchObject({ missing: true, noBase: true })
    expect(parse('missing=true&nobase=yes')).toMatchObject({ missing: false, noBase: false })
    expect(serializeBulkOpsQuery({ ...DEFAULT_BULK_OPS_QUERY, missing: true })).toBe('missing=1')
  })
  it('a tile filter makes a new sheet and counts as a filter', () => {
    expect(bulkOpsSheetKey({ ...DEFAULT_BULK_OPS_QUERY, noBase: true }, 'IT', 'it')).not.toBe(bulkOpsSheetKey(DEFAULT_BULK_OPS_QUERY, 'IT', 'it'))
    expect(filtersOn(DEFAULT_BULK_OPS_QUERY)).toBe(false)
    expect(filtersOn({ ...DEFAULT_BULK_OPS_QUERY, missing: true })).toBe(true)
  })
  it('Clear takes every filter off and keeps the search; the empty sheet\'s Clear filters takes the search too', () => {
    const on: BulkOpsQuery = { ...DEFAULT_BULK_OPS_QUERY, page: 3, q: 'DEMO', status: 'DRAFT', types: ['A'], brands: ['B'], missing: true, noBase: true }
    expect(withoutFilters(on)).toEqual({ ...DEFAULT_BULK_OPS_QUERY, q: 'DEMO' })
    expect(withoutFilters(on, true)).toEqual(DEFAULT_BULK_OPS_QUERY)
  })
})

describe('PAGE-2b filters in the address', () => {
  it('listedOn, the price range and stock', () => {
    expect(parse('listedOn=ebay:it,AMAZON:DE,bad&priceMin=49,90&priceMax=300&stock=in,low,some')).toMatchObject({
      listedOn: ['EBAY:IT', 'AMAZON:DE'], priceMin: 49.9, priceMax: 300, stock: ['in', 'low'],
    })
  })
  it('a bound that is no price is no bound; bounds that cross are both dropped, never one guessed', () => {
    expect(parse('priceMin=abc&priceMax=-5')).toMatchObject({ priceMin: null, priceMax: null })
    expect(parse('priceMin=300&priceMax=50')).toMatchObject({ priceMin: null, priceMax: null })
    expect(parse('priceMax=0')).toMatchObject({ priceMin: null, priceMax: 0 })
  })
  it('they count as filters, and Clear takes them off', () => {
    const on = { ...DEFAULT_BULK_OPS_QUERY, listedOn: ['EBAY:IT'], priceMax: 10, stock: ['out' as const] }
    expect(filtersOn(on)).toBe(true)
    expect(withoutFilters(on)).toEqual(DEFAULT_BULK_OPS_QUERY)
    expect(bulkOpsSheetKey(on, 'IT', 'it')).not.toBe(bulkOpsSheetKey(DEFAULT_BULK_OPS_QUERY, 'IT', 'it'))
  })
})
