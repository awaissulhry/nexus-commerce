import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PRODUCT_PARAMS, cellNumbers, familyKeyOfRow, filterChildren, parseProductParams, productExportQuery, productFiltersOn,
  scopedFamily, serializeProductParams, variantMatrix, whyNumber,
} from './syncProductModel'
import type { Row } from './syncModel'

const row = (o: Partial<Row>): Row => ({ lane: 'LISTING', sku: 'GALE-L', productId: 'p', channel: 'AMAZON', marketplace: 'IT', mode: 'FOLLOW', intendedQty: 7, liveQty: 7, buffer: 1, routedLocations: ['IT-MAIN', 'IT-RICCIONE'], ...o })

describe('Product sync page (ST-14, S17)', () => {
  it('keeps every filter in the URL (Lane and Family too), 25 rows by default', () => {
    expect(parseProductParams('')).toEqual(DEFAULT_PRODUCT_PARAMS)
    const q = 'q=2563&channel=EBAY&market=IT&mode=PINNED&lane=SHARED&family=EBAY:EBAY_IT:2563&drift=1&page=2&pageSize=100'
    const s = parseProductParams(q)
    expect(s).toMatchObject({ q: '2563', channels: ['EBAY'], markets: ['IT'], modes: ['PINNED'], lanes: ['SHARED'], families: ['EBAY:EBAY_IT:2563'], drift: true, page: 2, pageSize: 100 })
    expect(decodeURIComponent(serializeProductParams(s))).toBe(q)
    expect(productFiltersOn(s)).toBe(7)
    expect(scopedFamily(s)).toBe('EBAY:EBAY_IT:2563')
    expect(scopedFamily(parseProductParams('family=a,b'))).toBeNull()
  })

  it('filters the rows: one family is the server’s, several narrow here; search SKU or item id', () => {
    const rows = [row({}), row({ channel: 'EBAY', marketplace: 'EBAY_IT', itemId: '2563', lane: 'SHARED' }), row({ sku: 'GALE-S', liveQty: 9 })]
    const f = (q: string) => filterChildren(rows, parseProductParams(q)).map((r) => `${r.sku}/${r.channel}`)
    expect(f('market=IT')).toEqual(['GALE-L/AMAZON', 'GALE-L/EBAY', 'GALE-S/AMAZON'])
    expect(f('lane=SHARED')).toEqual(['GALE-L/EBAY'])
    expect(f('q=2563')).toEqual(['GALE-L/EBAY'])
    expect(f('drift=1')).toEqual(['GALE-S/AMAZON'])
    expect(f(`family=${familyKeyOfRow(rows[1]!)},AMAZON:XX`)).toEqual(['GALE-L/EBAY'])
    expect(productExportQuery('m1', parseProductParams('lane=SHARED&q=x'))).toBe('masterId=m1&lane=SHARED&q=x')
  })

  it('variants × where they sell: Amazon EU one column, FBA and shared their own; the first listing per cell', () => {
    const m = variantMatrix([
      row({ marketplace: 'IT' }), row({ marketplace: 'DE', intendedQty: 7, liveQty: 6 }), row({ marketplace: 'DE', mode: 'FBA', liveQty: 12, intendedQty: null }),
      row({ channel: 'EBAY', marketplace: 'EBAY_IT', lane: 'SHARED', mode: 'PINNED', intendedQty: 5, liveQty: 5 }), row({ channel: 'SHOPIFY', marketplace: 'GLOBAL', sku: 'GALE-S' }),
    ])
    expect(m.columns.map((c) => c.label)).toEqual(['Amazon DE FBA', 'Amazon EU', 'eBay IT shared', 'Shopify'])
    expect(m.rows.map((r) => r.sku)).toEqual(['GALE-L', 'GALE-S'])
    // DE sorts before IT: the EU cell shows the first listing (one number for all EU markets).
    expect(cellNumbers(m.rows[0]!.cells['AMAZON:EU']!)).toBe('7 → 6')
    expect(cellNumbers(m.rows[0]!.cells['AMAZON:DE:FBA']!)).toBe('12')
    expect(m.rows[1]!.cells['AMAZON:EU']).toBeUndefined()
  })

  it('why this number: routed available − buffer = shows; otherwise the mode’s own help', () => {
    const w = whyNumber(row({}))
    expect(w.title).toBe('Why 7 on Amazon EU · GALE-L')
    expect(w.terms).toEqual([{ label: 'Available (IT-MAIN, IT-RICCIONE)', value: 8 }, { label: 'Buffer', value: 1, op: '−' }])
    expect(w.result).toEqual({ value: 7, label: 'Amazon EU shows' })
    expect(whyNumber(row({ intendedQty: 0, buffer: 2 })).terms![0]!.value).toBe('≤ 2')
    const pinned = whyNumber(row({ mode: 'PINNED' }))
    expect(pinned.terms).toBeNull()
    expect(pinned.sentence).toBeTruthy()
  })
})
