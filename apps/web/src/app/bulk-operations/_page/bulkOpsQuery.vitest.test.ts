import { describe, expect, it } from 'vitest'
import { DEFAULT_BULK_OPS_QUERY, bulkOpsSheetKey, parseBulkOpsQuery, serializeBulkOpsQuery, withFilters, type BulkOpsQuery } from './bulkOpsQuery'

const parse = (search: string) => parseBulkOpsQuery(new URLSearchParams(search))

describe('parseBulkOpsQuery (contract C5)', () => {
  it('an empty address is the Shared product, page 1, 25 families, no filter', () => {
    expect(parse('')).toEqual(DEFAULT_BULK_OPS_QUERY)
    expect(DEFAULT_BULK_OPS_QUERY.limit).toBe(25)
  })

  it('reads every key', () => {
    expect(parse('scope=master&market=it&locale=IT&page=3&limit=50&q=%20DEMO-M%20&status=draft&types=JACKET,HELMET&brands=BrandA&listed=no')).toEqual({
      scope: { kind: 'master' }, market: 'IT', locale: 'it', page: 3, limit: 50, q: 'DEMO-M', status: 'DRAFT',
      types: ['JACKET', 'HELMET'], brands: ['BrandA'], listed: 'no',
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
