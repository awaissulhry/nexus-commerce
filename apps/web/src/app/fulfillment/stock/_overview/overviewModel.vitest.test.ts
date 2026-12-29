/** ISR v2 ST-2 — the Overview's rows, tiles, chips, Matrix/Cards, queries and the CSV (SK-4b: the status is the supply status). */
import { describe, expect, it } from 'vitest'
import { DEFAULT_OVERVIEW_PARAMS } from '../_lib/stockParams'
import { lookHrefs } from './overviewLinks'
import { UNITS_ON } from './parentUnitsModel'
import {
  FAMILY_NOT_COUNTABLE, lastMoveWords, rowWhere, rowWhereShort, NOT_READ, byProductQuery, cardChips, csvColumns,
  lookChips, matrixCellWords, matrixOf, matrixSupplyRow, overviewRows, sizeRows, productRows, productsQuery, sizeTitle,
  tagsOf, tilesOf, type ApiLevel, type ApiProduct, type ByProductAnswer, type StockKpis, familiesBySize,
} from './overviewModel'

const MAIN = { id: 'loc-main', code: 'IT-MAIN', name: 'Main', type: 'WAREHOUSE' }
const RIC = { id: 'loc-ric', code: 'IT-RICCIONE', name: 'Riccione', type: 'WAREHOUSE' }
const FBA = { id: 'loc-fba', code: 'AMAZON-IT-FBA', name: 'FBA IT', type: 'AMAZON_FBA' }

const level = (location: typeof MAIN, quantity: number, reserved = 0, extra: Partial<ApiLevel> = {}): ApiLevel => ({
  id: `${location.id}-${quantity}`, location, quantity, reserved, available: quantity - reserved, reorderThreshold: null,
  lastUpdatedAt: '2026-12-14T10:31:00Z', ...extra,
})

const product = (over: Partial<ApiProduct>): ApiProduct => ({
  id: 'p1', sku: 'MOSS-BAG-GRN-12', name: 'MOSS Tank Bag 12 L · Green', amazonAsin: null, isParent: false, parentId: null,
  abcClass: 'C', fulfillmentMethod: 'FBM', lowStockThreshold: 4, costPrice: 31.5, thumbnailUrl: null, childCount: 0,
  totalStock: 6, totalReserved: 3, totalAvailable: 3, inTransit: 0, fba: { onHand: 0, reserved: 0, available: 0 },
  poolSource: null, lastUpdatedAt: '2026-12-14T10:05:00Z', stockLevels: [level(MAIN, 6, 3)], ...over,
})

describe('rows: product × own warehouse', () => {
  it('a product on two shelves is two rows; FBA, in transit and the pool ride on the first only', () => {
    const p = product({
      fulfillmentMethod: 'BOTH', inTransit: 2, fba: { onHand: 14, reserved: 0, available: 14 },
      poolSource: { lenderName: 'Riccione Moto srl', available: 27 },
      stockLevels: [level(MAIN, 9, 3, { reorderThreshold: 4 }), level(RIC, 4), level(FBA, 14)],
    })
    const rows = productRows(p, { locations: [] })
    expect(rows.map((r) => [r.locationCode, r.onHand, r.available, r.fba, r.inTransit, r.shared])).toEqual([
      ['IT-MAIN', 9, 6, 14, 2, 27],
      ['IT-RICCIONE', 4, 4, null, null, null],
    ])
    expect(rows[0]).toMatchObject({ reorderAt: 4, value: 283.5, countable: true, tags: ['FBM', 'FBA', 'Shared pool'] })
    expect(rows[1].reorderAt).toBe(4)
  })

  it('the Location chip keeps only its shelves; a product with none there drops out', () => {
    const p = product({ stockLevels: [level(MAIN, 9), level(RIC, 4)] })
    expect(productRows(p, { locations: ['IT-RICCIONE'] }).map((r) => r.locationCode)).toEqual(['IT-RICCIONE'])
    expect(productRows(product({ stockLevels: [level(MAIN, 1)] }), { locations: ['IT-RICCIONE'] })).toEqual([])
  })

  it('a product on no own shelf is one row with no pencil and says why', () => {
    const [row] = productRows(product({ stockLevels: [level(FBA, 3)], fba: { onHand: 3, reserved: 0, available: 3 } }), { locations: [] })
    expect(row).toMatchObject({ locationId: null, onHand: 0, fba: 3, countable: false })
    expect(row.notCountable).toMatch(/Not on an own warehouse shelf/)
  })

  it('a family is one row with no pencil', () => {
    const fam = product({
      id: 'fam', sku: 'GALE-JKT-BLK', name: 'GALE Touring Jacket · Black', isParent: true, childCount: 5, totalStock: 16,
      totalReserved: 5, totalAvailable: 11, costPrice: null, stockLevels: [level(MAIN, 0), level(FBA, 0)],
    })
    const [row] = productRows(fam, { locations: [] })
    expect(row).toMatchObject({ kind: 'parent', sizes: 5, onHand: 16, countable: false, notCountable: FAMILY_NOT_COUNTABLE, value: null, reorderAt: null })
    expect(row.locationCodes).toEqual(['IT-MAIN'])
  })

  it('a size is named from its SKU under the family', () => {
    expect(sizeTitle({ sku: 'GALE-JKT-BLK-XL', name: 'GALE Touring Jacket' }, 'GALE-JKT-BLK')).toBe('Size XL')
    expect(sizeTitle({ sku: 'OTHER-1', name: 'Other' }, 'GALE-JKT-BLK')).toBe('Other')
  })

  it('sorting moves a product as one; sizes are rows of their own, with the family photo when they have none', () => {
    const fam = product({ id: 'fam', sku: 'F', isParent: true, childCount: 2, totalStock: 3, thumbnailUrl: 'fam.jpg', stockLevels: [level(MAIN, 0)] })
    const big = product({ id: 'big', sku: 'B', totalStock: 40, stockLevels: [level(MAIN, 40)] })
    const kids = [product({ id: 'k1', sku: 'F-S', parentId: 'fam', stockLevels: [level(MAIN, 1)] }), product({ id: 'k2', sku: 'F-M', parentId: 'fam', thumbnailUrl: 'm.jpg', stockLevels: [level(MAIN, 2)] })]
    const heads = overviewRows([fam, big], { location: [], sort: 'product' })
    expect(heads.map((r) => r.id)).toEqual(['fam:-', 'big:loc-main'])
    expect(overviewRows([fam, big], { location: [], sort: 'on-hand' }).map((r) => r.id)).toEqual(['big:loc-main', 'fam:-'])
    const sizes = sizeRows(heads[0], kids, [])
    expect(sizes.map((r) => [r.id, r.title, r.thumbnailUrl])).toEqual([['k1:loc-main', 'Size S', 'fam.jpg'], ['k2:loc-main', 'Size M', 'm.jpg']])
    expect(sizeRows(heads[0], kids, ['OTHER'])).toEqual([])
  })

  it('tags: FBM, FBA, Shared pool', () => {
    expect(tagsOf({ fulfillmentMethod: 'FBA', poolSource: null })).toEqual(['FBA'])
    expect(tagsOf({ fulfillmentMethod: null, poolSource: { lenderName: 'X', available: 1 } })).toEqual(['Shared pool'])
  })

  it('the CSV labels own numbers as own and FBA as read only; its status is the supply status words (SK-4b)', () => {
    const cols = csvColumns((r) => `supply of ${r.sku}`)
    expect(cols.map((c) => c.header)).toContain('On hand (own)')
    expect(cols.map((c) => c.header)).toContain('Amazon FBA (read only)')
    expect(cols.map((c) => c.header)).not.toContain('Status')
    const [row] = productRows(product({}), { locations: [] })
    expect(cols.find((c) => c.header === 'Supply status')!.value(row)).toBe('supply of MOSS-BAG-GRN-12')
  })
})

describe('queries follow the address', () => {
  it('table: page, size, search, one location, ABC, fulfilment; the supply filter as ids= (SK-4b)', () => {
    const state = { ...DEFAULT_OVERVIEW_PARAMS, q: 'gale', location: ['IT-MAIN'], abc: ['A' as const, 'B' as const], fulfilment: ['FBA' as const], page: 2, pageSize: 50 }
    expect(productsQuery(state)).toBe('page=2&pageSize=50&search=gale&locationCode=IT-MAIN&abcClass=A%2CB&fulfillmentMethod=FBA')
    expect(productsQuery(state, undefined, 'p1,p2')).toBe('page=2&pageSize=50&search=gale&ids=p1%2Cp2&locationCode=IT-MAIN&abcClass=A%2CB&fulfillmentMethod=FBA')
    expect(productsQuery(DEFAULT_OVERVIEW_PARAMS, 'fam', 'p1')).toBe('parentId=fam&pageSize=200&ids=p1')
    // A family found by the SKU of a size: its sizes are searched too; found by its own name: all its sizes.
    const typed = { ...DEFAULT_OVERVIEW_PARAMS, q: 'GALE-BLK-L' }
    expect(productsQuery(typed, 'fam', null, true)).toBe('parentId=fam&pageSize=200&search=GALE-BLK-L')
    expect(productsQuery(typed, 'fam')).toBe('parentId=fam&pageSize=200')
    const found = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `f${i}`, bySize: true }) as ApiProduct)
    expect(familiesBySize([...found(2), { id: 'own' } as ApiProduct])).toEqual(['f0', 'f1'])
    expect(familiesBySize(found(6))).toEqual([])
    expect(productsQuery(DEFAULT_OVERVIEW_PARAMS, undefined, '')).toContain('ids=')
  })

  it('two locations read unfiltered (the rows keep only those); a family’s sizes ignore the search', () => {
    const state = { ...DEFAULT_OVERVIEW_PARAMS, q: 'gale', location: ['IT-MAIN', 'IT-RICCIONE'] }
    expect(productsQuery(state)).not.toContain('locationCode')
    expect(productsQuery(state, 'fam')).toBe('parentId=fam&pageSize=200')
  })

  it('Matrix/Cards page like the table and say which filters they cannot apply', () => {
    expect(byProductQuery({ ...DEFAULT_OVERVIEW_PARAMS, page: 3, pageSize: 100 })).toBe('page=3&pageSize=100')
    expect(byProductQuery({ ...DEFAULT_OVERVIEW_PARAMS, page: 3, pageSize: 100 }, 'p1')).toBe('page=3&pageSize=100&ids=p1')
    // 🔴 Matrix and Cards filter by ABC and fulfilment as the Table does ("apply in Table only for now" until 28 December 2026).
    const asked = new URLSearchParams(byProductQuery({ ...DEFAULT_OVERVIEW_PARAMS, abc: ['A', 'B'], fulfilment: ['FBM'] }))
    expect([asked.get('abcClass'), asked.get('fulfillmentMethod')]).toEqual(['A,B', 'FBM'])
  })
})

describe('tiles', () => {
  const kpis: StockKpis = {
    totalStockUnits: 1284, totalStockValue: 61420.4, totalReserved: 96, totalAvailable: 1188, fbaOnHand: 912, fbaAvailable: 900,
    shopifyMirror: { units: 11, locations: 2, asOf: null }, inTransitUnits: 24, inTransitTransfers: 2, stockouts: 14, critical: 9,
    low: 21, healthy: 142, totalSkus: 186, sharedSkus: 2, activeLocations: 6,
  }
  it('own tiles, then the three kept apart with a lock', () => {
    expect(tilesOf({ ...kpis, skusWithoutCost: 50 }).own.find((x) => x.id === 'value')!.hint).toBe('own stock · 50 without a cost')
    const t = tilesOf(kpis, ['IT-MAIN', 'IT-RICCIONE'])
    expect(t.own.map((x) => [x.label, x.value])).toEqual([
      ['On hand', '1,284'], ['Reserved', '96'], ['Available', '1,188'], ['In transit', '24'], ['Value at cost', '€61,420'],
    ])
    expect(t.own[0].hint).toBe('2 warehouses · IT-MAIN, IT-RICCIONE')
    expect(t.apart.every((x) => x.locked)).toBe(true)
    expect(t.apart.map((x) => x.value)).toEqual(['912', '11', '2'])
  })
  it('no answer → "—", never 0', () => {
    expect(tilesOf(null).own.every((x) => x.value === NOT_READ)).toBe(true)
  })
})

describe('needs a look', () => {
  const hrefs = { recallsOpen: '/r', pushFailures: '/p', unitsOnParents: '/u', unitsOnDeleted: '/d', stockoutRisk: '/s', allocationGaps: '/a', fbaChanges24h: '/f', countsOpen: '/c' }
  it('only what has something, worst first', () => {
    expect(lookChips({ recallsOpen: 1, pushFailures: 0, stockoutRisk: 5, countsOpen: null }, hrefs).map((c) => [c.label, c.count, c.tone]))
      .toEqual([['Recalled lot', 1, 'danger'], ['Stockout risk', 5, 'warning']])
  })
  it('units on a parent: a chip only when there are some', () => {
    expect(lookChips({ unitsOnParents: 0 }, hrefs)).toEqual([])
    expect(lookChips({ unitsOnParents: 10 }, hrefs)).toEqual([{ id: 'unitsOnParents', label: 'Units on a parent', count: 10, tone: 'warning', href: '/u' }])
    expect(lookHrefs().unitsOnParents).toBe('/fulfillment/stock?look=parent-units')
  })
  it('🔴 units on a deleted product have a chip and a list of their own: the list under a number holds what it counts', () => {
    expect(lookChips({ unitsOnParents: 7, unitsOnDeleted: 3 }, hrefs).map((c) => [c.label, c.count, c.href])).toEqual([['Units on a parent', 7, '/u'], ['Units on a deleted product', 3, '/d']])
    expect(lookHrefs().unitsOnDeleted).toBe('/fulfillment/stock?look=deleted-units')
    expect([UNITS_ON.parent.read, UNITS_ON.deleted.read].map((url) => new URLSearchParams(url.split('?')[1]).toString())).toEqual(['parents=1&locationType=WAREHOUSE&pageSize=200', 'deleted=1&locationType=WAREHOUSE&pageSize=200'])
    // They are here and no channel sells them: then "what the channels may sell" would be untrue.
    const hint = (k: object) => tilesOf({ totalStockUnits: 15, totalReserved: 0, totalAvailable: 15, ...k } as StockKpis).own.find((t) => t.id === 'available')!.hint
    expect([hint({}), hint({ unitsOnParents: 7 }), hint({ unitsOnDeleted: 3 })]).toEqual(['what the channels may sell', 'on hand less reserved', 'on hand less reserved'])
  })
})

describe('Matrix and Cards honour the Location chip (§6.2 #8)', () => {
  const answer: ByProductAnswer = {
    locations: [MAIN, RIC, FBA], total: 1, page: 1, pageSize: 100, totalPages: 1,
    products: [{
      id: 'p', sku: 'GALE-JKT-BLK-L', name: 'GALE Touring Jacket · Black · L', lowStockThreshold: 4, thumbnailUrl: null,
      stockLevels: [
        { id: 'a', locationId: 'loc-main', quantity: 9, reserved: 3, available: 6, lastUpdatedAt: null },
        { id: 'b', locationId: 'loc-ric', quantity: 4, reserved: 0, available: 4, lastUpdatedAt: null },
        { id: 'c', locationId: 'loc-fba', quantity: 14, reserved: 0, available: 14, lastUpdatedAt: null },
      ],
    }],
  }
  it('columns are own warehouses (the chip’s only), FBA apart, own available summed', () => {
    const all = matrixOf(answer, [])
    expect(all.locations.map((l) => l.code)).toEqual(['IT-MAIN', 'IT-RICCIONE'])
    expect(all.rows[0]).toMatchObject({ fba: 14, ownAvailable: 10 })
    expect(all.rows[0].cells['IT-RICCIONE']).toMatchObject({ available: 4, tone: 'warn' })
    const one = matrixOf(answer, ['IT-MAIN'])
    expect(one.locations.map((l) => l.code)).toEqual(['IT-MAIN'])
    expect(Object.keys(one.rows[0].cells)).toEqual(['IT-MAIN'])
  })
  it('cells and chips are labelled', () => {
    const m = matrixOf(answer, [])
    expect(matrixCellWords(m.rows[0].cells['IT-MAIN'])).toEqual({ main: '6', sub: 'of 9 · 3 res.' })
    expect(matrixCellWords(null)).toEqual({ main: '—', sub: 'not stocked here' })
    expect(cardChips(m.rows[0]).map((c) => c.label)).toEqual(['IT-MAIN 6 of 9', 'IT-RICCIONE 4 of 4', 'FBA 14'])
  })
  it('a Matrix / Cards row reads its supply status as one product, the same object each time (SK-4b)', () => {
    const m = matrixOf(answer, [])
    const row = matrixSupplyRow(m.rows[0])
    expect(row).toEqual({ id: 'p', kind: 'single', productId: 'p', sku: 'GALE-JKT-BLK-L', sizes: 0, shared: null, tags: [] })
    expect(matrixSupplyRow(m.rows[0])).toBe(row)
  })
})

describe('last move words (S01)', () => {
  const now = Date.parse('2026-12-14T12:00:00Z')
  it('today a clock, yesterday a word, else the day', () => {
    expect(lastMoveWords('2026-12-14T09:31:00Z', now)).toMatch(/^\d{2}:31$/)
    expect(lastMoveWords('2026-12-13T09:00:00Z', now)).toBe('Yesterday')
    expect(lastMoveWords('2026-12-09T09:00:00Z', now)).toBe('9 Dec')
    expect(lastMoveWords('2025-11-02T09:00:00Z', now)).toBe('2 Nov 2025')
    expect(lastMoveWords(null, now)).toBe('—')
  })
})

describe('the Location cell is never cut', () => {
  it('one code, or the first and +n; the full list for the title and the CSV', () => {
    expect(rowWhereShort({ locationCode: 'IT-MAIN', locationCodes: [] })).toBe('IT-MAIN')
    expect(rowWhereShort({ locationCode: null, locationCodes: ['IT-MAIN', 'IT-RICCIONE', 'IT-OVF'] })).toBe('IT-MAIN +2')
    expect(rowWhere({ locationCode: null, locationCodes: ['IT-MAIN', 'IT-RICCIONE'] })).toBe('IT-MAIN, IT-RICCIONE')
    expect(rowWhereShort({ locationCode: null, locationCodes: [] })).toBe('—')
  })
})
