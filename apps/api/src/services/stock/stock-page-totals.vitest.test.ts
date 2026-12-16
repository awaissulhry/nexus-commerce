/**
 * Breaches #7 and #8 — the stock page signs the numbers contract (docs/fulfillment-redesign/stock/plan.md §2).
 *
 *   #7  A row's on hand / reserved / available, the KPIs and the drawer are own WAREHOUSE shelves only. Amazon FBA
 *       and the Shopify mirror come back apart (`fba`, `mirror`, `fbaOnHand`) and are never summed in.
 *   #8  The status filter is judged per PRODUCT (its own on hand), not per location: an empty FBA row no longer
 *       makes a product with 50 on the shelf "out of stock". LOW is measured against the product's own threshold.
 *       Owner D1: a product stocked only at FBA is out of stock on own shelves. A parent shows only when a variation
 *       beneath it is in that status.
 *
 * Real SQL (PGlite with the production schema); the real route plugin in a Fastify app. Pooled products: the unit
 * test stock-status.vitest.test.ts and the real-PostgreSQL stock-pool-orders.vitest.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({
  default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }),
}))
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() },
    getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}),
    getRedisRuntimeStatus: () => ({ configured: false, status: 'disabled' }),
    resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(),
    redis: { connection: null },
  }
})
vi.mock('../advertising/ads-cache.js', () => ({
  cached: async (_key: string, _ttl: number, work: () => Promise<unknown>) => work(),
  peekCached: async () => undefined,
  putCached: () => undefined,
  flushAdsCache: async () => undefined,
}))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)

type Json = any
const ids: Record<string, string> = {}
let app: FastifyInstance

async function get(url: string): Promise<Json> {
  const response = await app.inject({ method: 'GET', url })
  expect(response.statusCode, response.body).toBe(200)
  return response.json()
}
const skus = (rows: Array<{ sku: string }>) => rows.map((r) => r.sku).sort()

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const db = database.client
    const location = async (type: string, code: string) => (await db.stockLocation.create({ data: { type, code, name: code } })).id
    ids.main = await location('WAREHOUSE', 'T-MAIN')
    ids.second = await location('WAREHOUSE', 'T-SECOND')
    ids.fba = await location('AMAZON_FBA', 'T-FBA')
    ids.shopify = await location('SHOPIFY_LOCATION', 'T-SHOPIFY')
    // `totalStock` is the cache of own WAREHOUSE on hand (recomputeProductTotalStock); seeded to match the levels.
    const product = async (sku: string, totalStock: number, extra: Record<string, unknown> = {}) =>
      (await db.product.create({ data: { sku, name: sku, basePrice: '10.00', costPrice: '2.00', totalStock, lowStockThreshold: 10, ...extra } })).id
    const level = (productId: string, locationId: string, quantity: number, reserved = 0) =>
      db.stockLevel.create({ data: { productId, locationId, quantity, reserved, available: quantity - reserved } })

    // A: 50 on the shelf (5 held) + 3 in the second warehouse, an EMPTY FBA row, 7 at the Shopify mirror.
    ids.a = await product('T-A-SHELF', 53)
    await level(ids.a, ids.main, 50, 5); await level(ids.a, ids.second, 3); await level(ids.a, ids.fba, 0); await level(ids.a, ids.shopify, 7)
    // B: no stock rows at all.
    ids.b = await product('T-B-NOROWS', 0)
    // C: 18 on the shelf, threshold 20 → LOW (the old fixed "≤ 15" rule said IN_STOCK).
    ids.c = await product('T-C-LOW', 18, { lowStockThreshold: 20 })
    await level(ids.c, ids.main, 18)
    // D: only at Amazon FBA (50) → out of stock on own shelves (Owner D1).
    ids.d = await product('T-D-FBAONLY', 0)
    await level(ids.d, ids.fba, 50, 2)
    // E: 3 on the shelf → CRITICAL.
    ids.e = await product('T-E-CRIT', 3)
    await level(ids.e, ids.main, 3)
    // P: a parent with one empty and one stocked variation; Q: a parent whose only variation is in stock.
    ids.p = await product('T-P-PARENT', 0, { isParent: true })
    ids.p1 = await product('T-P1-EMPTY', 0, { parentId: ids.p })
    await level(ids.p1, ids.fba, 4)
    ids.p2 = await product('T-P2-STOCKED', 40, { parentId: ids.p })
    await level(ids.p2, ids.main, 40, 1); await level(ids.p2, ids.shopify, 2)
    ids.q = await product('T-Q-PARENT', 0, { isParent: true })
    ids.q1 = await product('T-Q1-STOCKED', 40, { parentId: ids.q })
    await level(ids.q1, ids.main, 40)
    // An inactive Shopify location: its 11 units are left out of the KPI strip's Shopify mirror.
    ids.shopifyOff = (await db.stockLocation.create({ data: { type: 'SHOPIFY_LOCATION', code: 'T-SHOPIFY-OFF', name: 'T-SHOPIFY-OFF', isActive: false } })).id
    await level(ids.q1, ids.shopifyOff, 11)
  })

  app = Fastify()
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(business, done) })
  const { default: stockRoutes } = await import('../../routes/stock.routes.js')
  await app.register(stockRoutes, { prefix: '/api' })
  await app.ready()
}, 180_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
})

describe('#7 — one meaning per number on the stock page', () => {
  it('GET /api/stock/products: a row is own WAREHOUSE; FBA and the mirror come back apart', async () => {
    const { items } = await get('/api/stock/products?pageSize=50')
    const a = items.find((r: Json) => r.id === ids.a)
    expect(a).toMatchObject({
      totalStock: 53, totalReserved: 5, totalAvailable: 48,
      fba: { onHand: 0, reserved: 0, available: 0 }, mirror: { onHand: 7 },
      fbaStock: 0,
      fbmStock: 53, // W1-9 (Owner D2): FBM = own WAREHOUSE (was 60 = warehouse 53 + Shopify mirror 7)
    })
    expect(a).not.toHaveProperty('ownStock')
    expect(items.find((r: Json) => r.id === ids.d)).toMatchObject({ totalStock: 0, totalReserved: 0, totalAvailable: 0, fba: { onHand: 50, reserved: 2, available: 48 }, fbaStock: 50 })
    // A parent adds up its variations' own shelves; FBA and the mirror apart.
    expect(items.find((r: Json) => r.id === ids.p)).toMatchObject({ totalStock: 40, totalReserved: 1, totalAvailable: 39, fba: { onHand: 4 }, mirror: { onHand: 2 }, fbaStock: 4 })
  })

  it('GET /api/stock/kpis: reserved and available are own WAREHOUSE; FBA apart', async () => {
    const kpis = await get('/api/stock/kpis')
    expect(kpis).toMatchObject({
      totalStockUnits: 53 + 18 + 3 + 40 + 40,
      totalReserved: 5 + 1,
      totalAvailable: 48 + 18 + 3 + 39 + 40,
      fbaOnHand: 54, fbaAvailable: 52,
      // per product: B, D, P1 out · E critical · C low · A, P2, Q1 in stock
      stockouts: 3, critical: 1, low: 1, healthy: 3, totalSkus: 8,
    })
  })

  it('GET /api/stock/kpis: every own tile counts the same shelves — units left on a parent row are in none of them', async () => {
    const before = await get('/api/stock/kpis')
    expect(before.unitsOnParents).toBe(0)
    const left = await inside(() => database.client.stockLevel.create({ data: { productId: ids.q, locationId: ids.main, quantity: 10, reserved: 2, available: 8 } }))
    try {
      // They are named apart, and one list shows them; the plain list still leaves them out.
      expect((await get('/api/stock/kpis')).unitsOnParents).toBe(10)
      const parents = await get('/api/stock?parents=1&locationType=WAREHOUSE')
      expect(parents.items.map((r: any) => [r.product.id, r.location.id, r.quantity, r.reserved])).toEqual([[ids.q, ids.main, 10, 2]])
      expect((await get('/api/stock?pageSize=200')).items.some((r: any) => r.product.id === ids.q)).toBe(false)
      const { totalStockUnits, totalReserved, totalAvailable } = await get('/api/stock/kpis')
      expect({ totalStockUnits, totalReserved, totalAvailable })
        .toEqual({ totalStockUnits: before.totalStockUnits, totalReserved: before.totalReserved, totalAvailable: before.totalAvailable })
      expect(totalAvailable).toBe(totalStockUnits - totalReserved)
    } finally {
      await inside(() => database.client.stockLevel.delete({ where: { id: left.id } }))
    }
  })

  it('GET /api/stock/kpis: says how many products with units have no cost (none, or 0); the sum stays', async () => {
    const before = await get('/api/stock/kpis')
    expect(before.skusWithoutCost).toBe(0)
    await inside(() => database.client.product.updateMany({ where: { id: { in: [ids.b, ids.c] } }, data: { costPrice: 0 } }))
    await inside(() => database.client.product.update({ where: { id: ids.e }, data: { costPrice: null } }))
    try {
      // B has no units: nothing of it is missing from the value.
      expect(await get('/api/stock/kpis')).toMatchObject({ skusWithoutCost: 2, totalStockValue: before.totalStockValue - (18 + 3) * 2 })
    } finally {
      await inside(() => database.client.product.updateMany({ where: { id: { in: [ids.b, ids.c, ids.e] } }, data: { costPrice: '2.00' } }))
    }
  })

  it('GET /api/stock/kpis: the Shopify mirror comes back apart, active locations only, never in own units', async () => {
    const kpis = await get('/api/stock/kpis')
    // A 7 + P2 2 at the active T-SHOPIFY; Q1's 11 at the inactive one are left out.
    expect(kpis.shopifyMirror).toMatchObject({ units: 7 + 2, locations: 1 })
    expect(typeof kpis.shopifyMirror.asOf).toBe('string')
    expect(Number.isNaN(Date.parse(kpis.shopifyMirror.asOf))).toBe(false)
    expect(kpis.totalStockUnits).toBe(53 + 18 + 3 + 40 + 40)
  })

  it('GET /api/stock/product/:id: the drawer\'s available and its family totals are own WAREHOUSE', async () => {
    const drawer = await get(`/api/stock/product/${ids.a}`)
    expect(drawer.salesVelocity.totalAvailable).toBe(48)
    const family = (await get(`/api/stock/product/${ids.p}?family=true`)).family
    expect(family).toMatchObject({ totalStock: 40, totalReserved: 1, totalAvailable: 39 })
    expect(family.children.map((c: Json) => [c.sku, c.totalStock, c.totalAvailable])).toEqual([['T-P1-EMPTY', 0, 0], ['T-P2-STOCKED', 40, 39]])
  })
})

describe('#8 — status per product', () => {
  it('GET /api/stock/products?status=: per product, D1, threshold, parents only through a matching variation', async () => {
    expect(skus((await get('/api/stock/products?status=OUT_OF_STOCK&pageSize=50')).items)).toEqual(['T-B-NOROWS', 'T-D-FBAONLY', 'T-P-PARENT'])
    expect(skus((await get('/api/stock/products?status=CRITICAL&pageSize=50')).items)).toEqual(['T-E-CRIT'])
    expect(skus((await get('/api/stock/products?status=LOW&pageSize=50')).items)).toEqual(['T-C-LOW'])
    expect(skus((await get('/api/stock/products?status=IN_STOCK&pageSize=50')).items)).toEqual(['T-A-SHELF', 'T-P-PARENT', 'T-Q-PARENT'])
    // Inside a parent, its variations filter the same way.
    expect(skus((await get(`/api/stock/products?parentId=${ids.p}&status=OUT_OF_STOCK`)).items)).toEqual(['T-P1-EMPTY'])
  })

  it('GET /api/stock/by-product?status=: the same rule', async () => {
    expect(skus((await get('/api/stock/by-product?status=OUT_OF_STOCK&pageSize=50')).products)).toEqual(['T-B-NOROWS', 'T-D-FBAONLY', 'T-P1-EMPTY'])
    expect(skus((await get('/api/stock/by-product?status=LOW&pageSize=50')).products)).toEqual(['T-C-LOW'])
    expect(skus((await get('/api/stock/by-product?status=IN_STOCK&pageSize=50')).products)).toEqual(['T-A-SHELF', 'T-P2-STOCKED', 'T-Q1-STOCKED'])
  })
})
