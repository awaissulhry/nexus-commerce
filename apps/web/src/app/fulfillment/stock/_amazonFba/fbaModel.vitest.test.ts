import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  NO_BRAND, clearedFba, fbaBrandOptions, fbaFiltersOn, fbaMarkets, fbaRows, fbaTiles, filterFbaRows, marketOf, onTheWayByProduct, ownWarehouses,
  parseFbaParams, phoneLine, readLead, readLineWords, readState, serializeFbaParams,
  type ApiLocation, type ApiProduct, type ApiShipment,
} from './fbaModel'

const loc = (over: Partial<ApiLocation>): ApiLocation => ({
  id: 'x', code: 'X', name: 'X', type: 'WAREHOUSE', isActive: true, servesMarketplaces: [], totalQuantity: 0, totalReserved: 0, totalAvailable: 0, ...over,
})
const LOCS: ApiLocation[] = [
  loc({ id: 'fde', code: 'AMAZON-DE-FBA', type: 'AMAZON_FBA', servesMarketplaces: ['DE'], totalAvailable: 442, totalReserved: 2 }),
  loc({ id: 'fit', code: 'AMAZON-IT-FBA', type: 'AMAZON_FBA', servesMarketplaces: ['APJ6JRA9NG5V4'], totalAvailable: 223 }),
  loc({ id: 'main', code: 'IT-MAIN', totalAvailable: 1000 }),
  loc({ id: 'ric', code: 'IT-RICCIONE', totalAvailable: 188 }),
  loc({ id: 'old', code: 'IT-OLD', isActive: false, totalAvailable: 9 }),
]
const lvl = (locationId: string, available: number, reserved = 0, at: string | null = null) => ({ id: `${locationId}-l`, locationId, quantity: available + reserved, reserved, available, lastUpdatedAt: at })
const P1: ApiProduct = { id: 'p1', sku: 'GALE-JKT-BLK-L', name: 'GALE Touring Jacket', amazonAsin: 'B0GALE', thumbnailUrl: null, brand: 'Gale', variantWords: 'Black · L', stockLevels: [lvl('fde', 12, 2, '2026-12-14T09:00:00Z'), lvl('main', 6)] }
const P2: ApiProduct = { id: 'p2', sku: 'AIREON-VEST-YEL-L', name: 'AIREON Hi-Vis Vest', amazonAsin: null, thumbnailUrl: null, stockLevels: [lvl('fit', 120, 0, '2026-12-14T10:30:00Z'), lvl('main', 10), lvl('ric', 5)] }
const P3: ApiProduct = { id: 'p3', sku: 'OWN-ONLY', name: 'Own only', amazonAsin: null, thumbnailUrl: null, stockLevels: [lvl('main', 3)] }
const SHIPS: ApiShipment[] = [
  { id: 's1', shipmentId: 'FBA1', status: 'SHIPPED', destinationFC: 'MXP5', items: [{ productId: 'p2', quantitySent: 24, quantityReceived: 0 }] },
  { id: 's2', shipmentId: 'FBA2', status: 'RECEIVING', destinationFC: 'DTM2', items: [{ productId: 'p1', quantitySent: 20, quantityReceived: 10 }] },
  { id: 's3', shipmentId: 'FBA3', status: 'WORKING', destinationFC: 'DTM2', items: [{ productId: 'p1', quantitySent: 99, quantityReceived: 0 }] },
  { id: 's4', shipmentId: 'FBA4', status: 'CLOSED', destinationFC: 'DTM2', items: [{ productId: 'p1', quantitySent: 5, quantityReceived: 0 }] },
]

describe('amazon fba address', () => {
  it('reads view, search, market and on the way; writes back only what differs and keeps the window keys', () => {
    const s = parseFbaParams('view=aged&q=gale&market=de,it&onTheWay=1&page=2&pageSize=100&product=X')
    expect(s).toEqual({ view: 'aged', q: 'gale', market: ['DE', 'IT'], brand: [], onTheWay: true, none: false, state: null, page: 2, pageSize: 100 })
    expect(serializeFbaParams(s, 'product=X')).toBe('product=X&view=aged&q=gale&market=DE%2CIT&onTheWay=1&page=2&pageSize=100')
    expect(serializeFbaParams(parseFbaParams('view=nope&pageSize=7'))).toBe('')
    // The kind of difference belongs to FBA vs Nexus alone.
    expect(serializeFbaParams(parseFbaParams('view=recon&state=missing'))).toBe('view=recon&state=missing')
    expect(serializeFbaParams(parseFbaParams('state=missing'))).toBe('')
    expect(fbaFiltersOn(s)).toBe(3)
    expect(clearedFba(s)).toMatchObject({ view: 'aged', q: '', market: [], onTheWay: false, page: 1 })
  })
})

describe('markets and rows', () => {
  const markets = fbaMarkets(LOCS)
  const own = ownWarehouses(LOCS)
  const way = onTheWayByProduct(SHIPS)
  const rows = fbaRows([P1, P2, P3, P1], markets, new Set(own.map((l) => l.id)), way)

  it('names each FBA location by its market (marketplace ids too); the one EU pool reads Amazon EU', () => {
    expect(markets.map((m) => [m.code, m.label])).toEqual([['DE', 'Amazon DE'], ['IT', 'Amazon IT']])
    expect(marketOf({ code: 'AMAZON-EU-FBA', name: 'Amazon EU', servesMarketplaces: ['IT', 'DE'] })).toEqual({ code: 'EU', label: 'Amazon EU' })
    expect(own.map((l) => l.code)).toEqual(['IT-MAIN', 'IT-RICCIONE'])
  })

  it('counts on the way only for shipped / in transit / receiving, sent − received; drafts and closed are not', () => {
    expect([...way.entries()]).toEqual([['p2', 24], ['p1', 10]])
  })

  it('makes one row per product at Amazon, Amazon’s numbers per market, ours apart (never added)', () => {
    expect(rows.map((r) => r.sku)).toEqual(['AIREON-VEST-YEL-L', 'GALE-JKT-BLK-L'])
    const gale = rows[1]
    expect(gale.cells).toEqual({ DE: { available: 12, reserved: 2 } })
    expect(gale.allFba).toBe(12)
    expect(gale.ours).toBe(6)
    expect(gale.onTheWay).toBe(10)
    expect(rows[0]).toMatchObject({ allFba: 120, ours: 15, onTheWay: 24 })
    expect(phoneLine(rows[0], markets)).toBe('IT 120 · +24 on the way · ours 15 apart')
  })

  it('filters by SKU / ASIN, market and on the way', () => {
    expect(filterFbaRows(rows, { q: 'b0gale', market: [], onTheWay: false }).map((r) => r.id)).toEqual(['p1'])
    expect(filterFbaRows(rows, { q: '', market: ['IT'], onTheWay: false }).map((r) => r.id)).toEqual(['p2'])
    expect(filterFbaRows(rows, { q: '', market: ['ES'], onTheWay: false })).toEqual([])
    // None left: over all markets, or in the picked ones only.
    const empty = rows.map((r) => (r.id === 'p2' ? { ...r, allFba: 0, cells: Object.fromEntries(Object.entries(r.cells).map(([k, c]) => [k, { ...c, available: 0 }])) } : r))
    expect(filterFbaRows(empty, { q: '', market: [], onTheWay: false, none: true }).map((r) => r.id)).toEqual(['p2'])
    expect(serializeFbaParams(parseFbaParams('none=1'), '')).toBe('none=1')
  })

  it('SK-4a: brand and variant words from the read (absent on an older API = none); the Brand chip filters', () => {
    expect(rows[1]).toMatchObject({ brand: 'Gale', variantWords: 'Black · L' })
    expect(rows[0]).toMatchObject({ brand: null, variantWords: null })
    expect(fbaBrandOptions(rows)).toEqual([{ value: 'Gale', label: 'Gale' }, { value: NO_BRAND, label: 'No brand' }])
    expect(filterFbaRows(rows, { q: '', market: [], onTheWay: false, brand: ['Gale'] }).map((r) => r.id)).toEqual(['p1'])
    expect(filterFbaRows(rows, { q: '', market: [], onTheWay: false, brand: [NO_BRAND] }).map((r) => r.id)).toEqual(['p2'])
    const s = { ...parseFbaParams(''), brand: ['Gale', NO_BRAND] }
    expect(parseFbaParams(serializeFbaParams(s))).toEqual(s)
    expect(fbaFiltersOn(s)).toBe(1)
    expect(clearedFba(s).brand).toEqual([])
  })

  it('tiles keep FBA and own stock apart', () => {
    const t = fbaTiles(markets, own, rows, way)
    expect(t).toEqual({ available: 665, reserved: 2, onTheWay: 34, ours: 1188, skus: 2, markets: 2, ownCodes: ['IT-MAIN', 'IT-RICCIONE'] })
  })
})

describe('the read line', () => {
  const status = (configured: boolean, enabled: boolean) => ({ amazonFbaCron: { configured, enabled, lastReconciliationAt: null, lastReconciliationDelta: null } })
  it('says off, no account, or on; never claims a read time it does not have', () => {
    expect(readState(null)).toBe('unknown')
    expect(readState(status(false, false))).toBe('noAccount')
    expect(readState(status(true, false))).toBe('off')
    expect(readState(status(true, true))).toBe('on')
    const now = Date.parse('2026-12-14T10:42:00Z')
    expect(readLead('2026-12-14T10:30:00Z', now, () => '10:30')).toBe('Last change read from Amazon 12 min ago (10:30)')
    expect(readLead(null, now, () => '')).toBe('No change read from Amazon yet')
  })
})

describe('read only', () => {
  it('the one press asks for a fresh read; no file of the page sends anything else or names a write route', () => {
    const dir = __dirname
    const files = [...readdirSync(dir).filter((f) => /\.(ts|tsx)$/.test(f) && !f.includes('.vitest.')), path.join('..', 'amazon-fba', 'page.tsx')]
    for (const f of files) {
      const code = readFileSync(path.join(dir, f), 'utf8')
      const writes = code.match(/fetch\([^\n]*method:\s*['"](POST|PATCH|PUT|DELETE)[^\n]*/g) ?? []
      expect(writes, f).toEqual(f === 'AskAmazon.tsx' ? [expect.stringContaining('FBA_READS.readNow')] : [])
      expect(code, f).not.toMatch(/Coming later|Not connected/)
      expect(code, f).not.toMatch(/sendCommand|\/stock\/sync['"`]|adjust-location|bulk-transfer/)
    }
  })
})

describe('the read line words', () => {
  const o = { lead: 'Last change read from Amazon 12 min ago (10:30)', lastAt: '10:30' }
  it('with no account but numbers held, says they are the last numbers and do not refresh', () => {
    const w = readLineWords('noAccount', { ...o, hasLevels: true, phone: false })
    expect(w.head + w.tail).toBe('No Amazon seller account connected. These are the last numbers Nexus holds; they do not refresh until one is connected.')
    expect(readLineWords('noAccount', { ...o, hasLevels: true, phone: true })).toEqual({ head: 'No Amazon account:', tail: ' last numbers held, not refreshing' })
  })
  it('says "appear after the first read" only when Nexus holds no FBA numbers', () => {
    expect(readLineWords('noAccount', { ...o, hasLevels: false, phone: false }).tail).toMatch(/appear after the first read/)
    expect(readLineWords('on', { ...o, hasLevels: true, phone: false }).tail).toBe(' · every 15 min · reads only, never sends a quantity')
  })
})
