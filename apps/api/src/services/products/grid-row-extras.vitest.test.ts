/**
 * The products grid (2026-12-24), on real SQL (PGlite): the search finds a main product through one of its sizes and says
 * which; a size's row carries its own words; the numbers on the chips never count the chip that is pressed, and each
 * "missing" number is exactly what its chip then shows. Ids invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { KpiTile, ProductsGridRequest } from '@nexus/shared/products-grid'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, addJobSafely: vi.fn() }))
vi.mock('../advertising/ads-cache.js', () => ({ cached: async (_k: string, _t: number, work: () => Promise<unknown>) => work(), peekCached: async () => undefined, putCached: () => undefined, flushAdsCache: async () => undefined }))

import { gridRequestToListQuery, type GridLookups } from './products-grid.contract.js'
import { listProducts } from './list-products.service.js'
import { gridNumbers, withGridExtras } from './grid-row-extras.js'

const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const LOOKUPS: GridLookups = { tagIdsByName: new Map(), familyIdsByCode: new Map(), stageIdsByCode: new Map() } as never
const body = (over: { tile?: KpiTile; search?: string; brand?: string; groupKeys?: string[]; startRow?: number } = {}): ProductsGridRequest => ({
  request: {
    startRow: over.startRow ?? 0, endRow: (over.startRow ?? 0) + 100, sortModel: [], groupKeys: over.groupKeys ?? [], rowGroupCols: [], valueCols: [],
    filterModel: {
      ...(over.search ? { product: { filterType: 'text', type: 'contains', filter: over.search } } : {}),
      ...(over.brand ? { brand: { filterType: 'set', values: [over.brand] } } : {}),
    },
  },
  context: { tile: over.tile ?? null, familyId: null, salesDays: 7, filters: { stock: [], fulfillment: [], families: [], workflowStages: [], missingChannels: [], variationMapping: [] } },
} as ProductsGridRequest)
/** What the route does with one request. */
const grid = (request: ProductsGridRequest) => inside(async () => {
  const { query } = gridRequestToListQuery(request, LOOKUPS)
  const result = await listProducts({ ...query, asOf: new Date() })
  if (result.status !== 200) throw new Error('no answer')
  return { total: result.body.total, stats: await gridNumbers(request, LOOKUPS, result.body.stats, result.admitted), rows: await withGridExtras(result.body.products as Array<{ id: string; parentId: string | null }>, query.parentId ? undefined : query.search) }
})

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const db = database.client
    const product = (id: string, data: Record<string, unknown> = {}) => db.product.create({ data: { id, sku: id.toUpperCase(), name: id, basePrice: '10.00', status: 'ACTIVE', brand: 'Acme', description: 'Words', ...data } as never })
    await product('jacket', { sku: 'T-JACKET', name: 'Jacket', isParent: true, variationAxes: ['Colour', 'Size'] })
    await product('jacket-l', { sku: 'T-JACKET-BK-L', name: 'Jacket black L', parentId: 'jacket', gtin: '4006381333931', categoryAttributes: { variations: { size: 'L', color: 'Black' } } })
    await product('jacket-m', { sku: 'T-JACKET-BK-M', name: 'Jacket black M', parentId: 'jacket', categoryAttributes: { variations: { size: 'M', color: 'Black' } } })
    await product('jacket-gone', { sku: 'T-JACKET-BK-ZZ', name: 'Jacket black ZZ', parentId: 'jacket', deletedAt: new Date() })
    await product('glove', { sku: 'T-GLOVE', name: 'Glove', brand: null, description: '' })
    await product('boot', { sku: 'T-BOOT', name: 'Boot', status: 'DRAFT', brand: 'Other' })
    await db.productImage.create({ data: { productId: 'jacket', url: 'https://example.test/1.jpg', type: 'MAIN', sortOrder: 0 } as never })
    const wh = await db.warehouse.create({ data: { code: 'T-WH', name: 'Test', isDefault: true, addressLine1: 'x', city: 'x', postalCode: '0', country: 'IT' } as never })
    const location = await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'T-LOC', name: 'Test', warehouseId: wh.id } as never })
    await db.stockLevel.create({ data: { locationId: location.id, productId: 'jacket-m', quantity: 4, reserved: 0, available: 4 } })
  })
}, 240_000)
afterAll(async () => { await database?.close() })

describe('the search finds a size', () => {
  it('by its SKU: the main product comes, and says which size it was', async () => {
    const answer = await grid(body({ search: 't-jacket-bk-m' }))
    expect(answer.rows).toMatchObject([{ id: 'jacket', foundSize: { id: 'jacket-m', sku: 'T-JACKET-BK-M', more: 0 } }])
  })
  it('by its barcode', async () => {
    expect((await grid(body({ search: '4006381333931' }))).rows).toMatchObject([{ id: 'jacket', foundSize: { sku: 'T-JACKET-BK-L' } }])
  })
  it('several sizes: the first, and how many more', async () => {
    expect((await grid(body({ search: 'JACKET-BK' }))).rows).toMatchObject([{ id: 'jacket', foundSize: { sku: 'T-JACKET-BK-L', more: 1 } }])
  })
  it('words of the main product itself say nothing about a size', async () => {
    expect((await grid(body({ search: 'jacket' }))).rows[0]).not.toHaveProperty('foundSize')
  })
  it('a deleted size is not found, and nobody else’s list changes', async () => {
    expect((await grid(body({ search: 'BK-ZZ' }))).total).toBe(0)
    const plain = await inside(() => listProducts({ search: 'T-JACKET-BK-M' }))
    expect(plain.status === 200 && plain.body.total).toBe(0)
  })
})

describe('a size’s row', () => {
  it('carries its own words, in the family’s order', async () => {
    const rows = (await grid(body({ groupKeys: ['jacket'] }))).rows as Array<{ id: string; variant?: string }>
    expect(Object.fromEntries(rows.map(r => [r.id, r.variant]))).toEqual({ 'jacket-l': 'Black · L', 'jacket-m': 'Black · M' })
  })
})

describe('the numbers on the chips', () => {
  const all = { total: 3, active: 2, outOfStock: 2, missing: { photos: 2, description: 1, brand: 1 } }
  it('are the same whichever chip is pressed', async () => {
    for (const tile of [null, 'active', 'out-of-stock', 'attention', 'no-description', 'no-brand'] as const) expect((await grid(body({ tile }))).stats).toMatchObject(all)
  })
  it('each one is what its chip then shows', async () => {
    const total = async (tile: KpiTile) => (await grid(body({ tile }))).total
    expect([await total(null), await total('active'), await total('out-of-stock'), await total('attention'), await total('no-description'), await total('no-brand')])
      .toEqual([all.total, all.active, all.outOfStock, all.missing.photos, all.missing.description, all.missing.brand])
  })
  it('follow the other filters', async () => {
    expect((await grid(body({ brand: 'Other' }))).stats).toMatchObject({ total: 1, active: 0, missing: { photos: 1, description: 0, brand: 0 } })
  })
  it('say the same whether the list hands over what it counted or not', async () => {
    const request = body({ brand: 'Other' })
    expect(await inside(() => gridNumbers(request, LOOKUPS, null))).toMatchObject((await grid(request)).stats)
  })
  it('a later block and an opened family do not count again', async () => {
    expect((await grid(body({ startRow: 100 }))).stats.missing).toBeUndefined()
    expect((await grid(body({ groupKeys: ['jacket'] }))).stats.missing).toBeUndefined()
  })
})
