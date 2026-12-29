/**
 * ISR v2 ST-17 — Stock › Locations, the pure part: the address, the rows (address from the Warehouse row, FBA and
 * Shopify read only), the switch-off guard, what an Edit sends (blank clears the address), Discover's honest words,
 * bins and the bin move.
 */
import { describe, expect, it } from 'vitest'
import { unbinnedWords,
  DEFAULT_LOCATIONS_PARAMS, binCover, binHeld, binRows, discoverWords, filterBins, filterLocations, locationChanges, locationHeld,
  locationRows, moveHeld, newLocationBody, parseLocationsParams, routesOf, serializeLocationsParams, shopifyRows, switchOffHeld, whereSplit,
  type ApiBin, type ApiLocation, type ApiWarehouse, type LocationForm,
} from './locationsModel'

const loc = (o: Partial<ApiLocation>): ApiLocation => ({
  id: o.code ?? 'x', code: 'X', name: 'X', type: 'WAREHOUSE', isActive: true, syncRoutes: [], feedsEveryMarket: true, warehouseId: null,
  skuCount: 0, totalQuantity: 0, totalReserved: 0, totalAvailable: 0, ...o,
})
const wh = (o: Partial<ApiWarehouse>): ApiWarehouse => ({
  id: 'w', code: 'X', name: 'X', addressLine1: null, addressLine2: null, postalCode: null, city: null, country: 'IT', isDefault: false, isActive: true,
  createdAt: '2026-10-02T09:00:00Z', ...o,
})

const LOCS: ApiLocation[] = [
  loc({ id: 'main', code: 'IT-MAIN', name: 'Main', warehouseId: 'w-main', totalQuantity: 1020, totalReserved: 78, totalAvailable: 942 }),
  loc({ id: 'ric', code: 'IT-RICCIONE', name: 'Riccione', warehouseId: 'w-ric', totalQuantity: 264, totalReserved: 18, totalAvailable: 246, feedsEveryMarket: false, syncRoutes: [{ channel: 'AMAZON', marketplace: 'IT' }, { channel: 'AMAZON', marketplace: 'DE' }, { channel: 'EBAY', marketplace: null }] }),
  loc({ id: 'fba', code: 'FBA-EU', name: 'FBA', type: 'AMAZON_FBA', totalQuantity: 912 }),
  loc({ id: 'old', code: 'IT-OLD-DEPOT', name: 'Old', warehouseId: 'w-old', isActive: false }),
  loc({ id: 'shop', code: 'SHOP-RICCIONE', name: 'Riccione shop', type: 'SHOPIFY_LOCATION', totalQuantity: 7 }),
]
const WHS: ApiWarehouse[] = [
  wh({ id: 'w-main', code: 'IT-MAIN', addressLine1: "Via dell'Industria 12", city: 'Rimini', isDefault: true }),
  wh({ id: 'w-ric', code: 'IT-RICCIONE', addressLine1: 'Viale Ceccarini 4', postalCode: '47838', city: 'Riccione' }),
  wh({ id: 'w-old', code: 'IT-OLD-DEPOT' }),
]
const form = (o: Partial<LocationForm> = {}): LocationForm => ({ code: 'IT-RICCIONE', name: 'Riccione', type: 'WAREHOUSE', street: 'Viale Ceccarini 4', postcode: '47838', city: 'Riccione', country: 'IT', isActive: true, ...o })

describe('the address', () => {
  it('round-trips, keeps keys that are not its own, drops defaults', () => {
    const s = { ...DEFAULT_LOCATIONS_PARAMS, view: 'bins' as const, at: 'IT-RICCIONE', bq: 'A-03', type: ['WAREHOUSE' as const], active: ['no' as const], page: 2, pageSize: 25 }
    const q = serializeLocationsParams(s, 'product=GALE-1&view=shopify')
    expect(q).toContain('product=GALE-1')
    expect(parseLocationsParams(q)).toEqual(s)
    expect(serializeLocationsParams(DEFAULT_LOCATIONS_PARAMS)).toBe('')
  })
  it('ignores unknown values', () => {
    const p = parseLocationsParams('view=nope&type=SHOPIFY_LOCATION,AMAZON_FBA&active=maybe&rows=7')
    expect(p).toMatchObject({ view: 'locations', type: ['AMAZON_FBA'], active: [], pageSize: 50 })
  })
})

describe('rows', () => {
  const rows = locationRows(LOCS, WHS, new Map([['main', 72], ['ric', 14]]))
  it('lists warehouses then FBA, never a Shopify location; the address comes from the Warehouse row', () => {
    expect(rows.map((r) => r.code)).toEqual(['IT-MAIN', 'IT-RICCIONE', 'IT-OLD-DEPOT', 'FBA-EU'])
    expect(rows[1].address).toBe('Viale Ceccarini 4, 47838 Riccione')
    expect(rows[0]).toMatchObject({ isDefault: true, bins: 72, createdAt: '2026-10-02T09:00:00Z' })
  })
  it('FBA is read only and not a sync source; a switched-off warehouse feeds nothing', () => {
    const fba = rows.find((r) => r.code === 'FBA-EU')!
    expect(fba).toMatchObject({ editable: false, bins: null, routes: { kind: 'none', words: 'not a sync source' } })
    expect(rows.find((r) => r.code === 'IT-OLD-DEPOT')!.routes.kind).toBe('off')
    expect(routesOf(LOCS[1]).words).toBe('Amazon IT · Amazon DE · eBay')
    expect(routesOf(LOCS[0]).words).toBe('every market')
  })
  it('a warehouse copy lent by another business (not in our warehouses) is read only', () => {
    const lent = locationRows([loc({ id: 'lent', code: 'LENT', warehouseId: 'w-other' })], WHS, null)
    expect(lent[0].editable).toBe(false)
  })
  it('filters by search (code, name, address), type and active', () => {
    expect(filterLocations(rows, { ...DEFAULT_LOCATIONS_PARAMS, q: 'ceccarini' }).map((r) => r.code)).toEqual(['IT-RICCIONE'])
    expect(filterLocations(rows, { ...DEFAULT_LOCATIONS_PARAMS, type: ['AMAZON_FBA'] }).map((r) => r.code)).toEqual(['FBA-EU'])
    expect(filterLocations(rows, { ...DEFAULT_LOCATIONS_PARAMS, active: ['no'] }).map((r) => r.code)).toEqual(['IT-OLD-DEPOT'])
  })
  it('where the units are: own units by warehouse, FBA and the mirror apart, never added', () => {
    const w = whereSplit(LOCS)
    expect(w).toMatchObject({ own: 1284, fba: 912, mirror: 7 })
    expect(w.parts.map((p) => p.code)).toEqual(['IT-MAIN', 'IT-RICCIONE'])
  })
})

describe('the location form', () => {
  const rows = locationRows(LOCS, WHS, null)
  const ric = rows.find((r) => r.code === 'IT-RICCIONE')!
  it('refuses a switch-off while units remain (the server says the same)', () => {
    expect(switchOffHeld(ric, form({ isActive: false }))).toBe('IT-RICCIONE still holds 264 units — move or count them out first.')
    expect(locationHeld(form({ isActive: false }), ric)).toContain('move or count them out first')
    const old = rows.find((r) => r.code === 'IT-OLD-DEPOT')!
    expect(switchOffHeld({ ...old, isActive: true }, { ...form(), isActive: false })).toBeNull()
  })
  it('an Edit sends only what changed; a blank address field clears it; the name goes with the warehouse', () => {
    expect(locationHeld(form(), ric)).toBe('Nothing changed.')
    expect(locationChanges(form({ street: '', name: 'Riccione shop floor' }), ric)).toEqual({
      any: true, warehouse: { name: 'Riccione shop floor', addressLine1: null }, location: null,
    })
    const main = rows.find((r) => r.code === 'IT-MAIN')!
    expect(locationChanges({ ...form(), code: 'IT-MAIN', name: 'Main', street: "Via dell'Industria 12", postcode: '', city: 'Rimini', isActive: false }, main).location).toEqual({ isActive: false })
  })
  it('New location: a code to the server rule, a name, the address only when typed', () => {
    expect(locationHeld({ ...form(), code: 'it main' }, null)).toBe('The code takes letters, digits and dashes, up to 30.')
    expect(locationHeld({ ...form(), code: 'IT-NEW', name: ' ' }, null)).toBe('Type a name.')
    expect(newLocationBody({ ...form(), code: 'it-new', street: '', postcode: '', city: '', country: '' })).toEqual({ code: 'IT-NEW', name: 'Riccione', type: 'WAREHOUSE', isActive: true })
  })
})

describe('Shopify Discover', () => {
  it('says the errors, never "complete" on a failure', () => {
    const w = discoverWords({ total: 2, created: 0, updated: 0, unchanged: 1, errors: [{ externalLocationId: 'gid://shopify/Location/2', error: 'no inventory permission (403)' }] })
    expect(w).toMatchObject({ title: 'Discover: 2 found · 0 new · 1 error', tone: 'warning' })
    expect(w.lines).toEqual(['gid://shopify/Location/2: no inventory permission (403)'])
    expect(discoverWords({ total: 0, created: 0, updated: 0, unchanged: 0, errors: [{ externalLocationId: '*', error: 'No Shopify account' }] }).lines).toEqual(['No Shopify account'])
  })
})

describe('bins', () => {
  const bin = (o: Partial<ApiBin>): ApiBin => ({ id: o.code ?? 'b', locationId: 'main', code: 'A', name: null, zone: null, binType: null, capacity: null, isActive: true, units: 0, productCount: 0, products: [], ...o })
  const rows = binRows([
    bin({ id: 'z', code: 'Z-99-9', name: 'returns overflow', zone: 'Z', isActive: false }),
    bin({ id: 'a2', code: 'A-03-2', name: 'jackets', zone: 'A', units: 9, productCount: 1, products: [{ productId: 'p1', sku: 'GALE-JKT-BLK-L', name: 'Gale', units: 9 }] }),
    bin({ id: 'a1', code: 'A-03-1', name: 'A-03-1', zone: 'A', units: 12, productCount: 3 }),
  ])
  it('active first, by zone and code; the name shows only when it says more than the code', () => {
    expect(rows.map((r) => [r.code, r.where])).toEqual([['A-03-1', 'A'], ['A-03-2', 'A · jackets'], ['Z-99-9', 'Z · returns overflow']])
  })
  it('search finds a bin or a SKU in it', () => {
    expect(filterBins(rows, 'gale-jkt').map((r) => r.code)).toEqual(['A-03-2'])
  })
  it('counts the units without a bin', () => {
    expect(binCover(23, rows)).toEqual({ inBins: 21, onHand: 23, loose: 2 })
  })
  it('a bin needs a code; capacity is whole units; Edit with no change is held', () => {
    expect(binHeld({ code: '', name: '', zone: '', capacity: '' }, null)).toBe('Type a bin code.')
    expect(binHeld({ code: 'B-1', name: '', zone: '', capacity: '2.5' }, null)).toBe('The capacity is a whole number of units.')
    expect(binHeld({ code: 'A-03-2', name: 'jackets', zone: 'A', capacity: '' }, rows[1])).toBe('Nothing changed.')
  })
  it('a move needs two different bins and no more units than the bin holds', () => {
    const m = { productId: 'p1', fromBinId: 'a2', toBinId: 'a1', units: '4' }
    expect(moveHeld(m, 9)).toBeNull()
    expect(moveHeld({ ...m, toBinId: 'a2' }, 9)).toBe('Pick a different bin to move to.')
    expect(moveHeld({ ...m, units: '10' }, 9)).toBe('The bin holds 9 units of this product.')
    expect(moveHeld({ ...m, units: '0' }, 9)).toBe('Type the units, a whole number above 0.')
  })
})

describe('Shopify locations', () => {
  it('each says when Shopify last sent a number of it, or that none came', () => {
    const shop = (name: string, lastReportAt?: string | null) => ({ id: name, code: name, name, externalLocationId: '1', isActive: true, skuCount: 1, totalQuantity: 2, lastReportAt })
    const when = { now: Date.parse('2026-12-14T10:00:00Z'), timeZone: 'Europe/Rome' }
    expect(shopifyRows([shop('A', '2026-12-14T08:20:00Z'), shop('B', null), shop('C')], when).map((r) => r.reported)).toEqual(['Last number today 09:20', 'No number from Shopify yet', 'No number from Shopify yet'])
  })
})

describe('SKUs with no bin (SK-4a)', () => {
  it('shows the first few, most loose first as the server sends them, and how many more', () => {
    const item = (sku: string, loose: number) => ({ productId: sku, variationId: null, sku, name: null, onHand: loose, inBins: 0, loose })
    const items = Array.from({ length: 10 }, (_, i) => item(`SKU-${i}`, 10 - i))
    expect(unbinnedWords(items)).toEqual({ shown: items.slice(0, 8), more: 2 })
    expect(unbinnedWords(items.slice(0, 2))).toEqual({ shown: items.slice(0, 2), more: 0 })
  })
})
