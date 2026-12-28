/**
 * MCP full control 08 S3 — the stock reads, for the stock page and for Claude.
 *
 *   Routes: they keep their answers now that their reads live in `services/stock/stock-read.service.ts`. Written
 *   against the routes BEFORE the move and unchanged after it: the stock list (`GET /api/stock`), the locations
 *   (`GET /api/stock/locations`), one product's stock (`GET /api/stock/product/:id`), transfers, reservations and the
 *   cycle counts (`GET /api/fulfillment/cycle-counts`, `/:id`). (Also checked once by hand on 2026-10-01: the full
 *   answers of 18 requests, ids and times normalised, were byte-identical before and after the move.)
 *   Tools: Claude's eight stock reads, through the one door (call-tool.ts), on the same rows; none writes anything.
 *   Step 3 (cases): the product read carries each product's case sizes and the sealed cases of each size each level shows.
 *
 * Real SQL (PGlite with the production schema); the real route plugins in a Fastify app.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { FEATURES } from '@nexus/shared/permissions'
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
const ids = { main: '', second: '', fba: '', jacket: '', gloves: '', count: '', reservation: '' }
let app: FastifyInstance

async function get(url: string): Promise<{ status: number; body: Json }> {
  const response = await app.inject({ method: 'GET', url })
  return { status: response.statusCode, body: response.json() }
}

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const db = database.client
    ids.main = (await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-MAIN', name: 'Main warehouse', servesMarketplaces: ['IT'] } })).id
    ids.second = (await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-SECOND', name: 'Second warehouse' } })).id
    ids.fba = (await db.stockLocation.create({ data: { type: 'AMAZON_FBA', code: 'TEST-FBA', name: 'Amazon FBA' } })).id
    const product = (sku: string, name: string) => db.product.create({ data: { sku, name, basePrice: '19.90', costPrice: '4.20', lowStockThreshold: 2 } })
    ids.jacket = (await product('TEST-SKU-S3-JACKET', 'Test jacket')).id
    ids.gloves = (await product('TEST-SKU-S3-GLOVES', 'Test gloves')).id
    for (const [productId, locationId, quantity] of [[ids.jacket, ids.main, 10], [ids.jacket, ids.fba, 5], [ids.gloves, ids.main, 0]] as const) {
      await db.stockLevel.create({ data: { productId, locationId, quantity, reserved: 0, available: quantity } })
    }
    await db.syncChannelPolicy.create({ data: { channel: 'EBAY', marketplace: 'IT', pushesPaused: true, newListingDefaultMode: 'FOLLOW' } })
  })
  const levels = await import('../stock-level.service.js')
  const cycleCounts = await import('../cycle-count.service.js')
  await inside(() => levels.transferStock({ productId: ids.jacket, fromLocationId: ids.main, toLocationId: ids.second, quantity: 2, notes: 'TEST transfer' }))
  ids.reservation = (await inside(() => levels.reserveStock({ productId: ids.jacket, locationId: ids.main, quantity: 1, reason: 'MANUAL_HOLD', actor: 'test' }))).id
  ids.count = (await inside(() => cycleCounts.createCycleCount({ locationId: ids.main, notes: 'TEST count' }))).id
  await inside(() => cycleCounts.startCycleCount(ids.count))
  const items = await inside(() => database.client.cycleCountItem.findMany({ where: { cycleCountId: ids.count }, orderBy: { sku: 'asc' } }))
  await inside(() => cycleCounts.recordCount({ itemId: items.find((i) => i.productId === ids.jacket)!.id, countedQuantity: 6 }))

  app = Fastify()
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(business, done) })
  const { default: stockRoutes } = await import('../../routes/stock.routes.js')
  const { default: fulfillmentRoutes } = await import('../../routes/fulfillment.routes.js')
  await app.register(stockRoutes, { prefix: '/api' })
  await app.register(fulfillmentRoutes, { prefix: '/api' })
  await app.ready()
}, 180_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
})

describe('08 S3 — the stock read routes answer as before', () => {
  it('GET /api/stock: leaf stock rows with product and location, filtered by location and status, paged', async () => {
    const all = await get('/api/stock')
    expect(all.status).toBe(200)
    expect(all.body).toMatchObject({ total: 4, page: 1, pageSize: 50, totalPages: 1 })
    expect(all.body.items.map((r: Json) => [r.product.sku, r.location.code, r.quantity, r.reserved, r.available])).toEqual([
      ['TEST-SKU-S3-GLOVES', 'TEST-MAIN', 0, 0, 0],
      ['TEST-SKU-S3-JACKET', 'TEST-SECOND', 2, 0, 2],
      ['TEST-SKU-S3-JACKET', 'TEST-FBA', 5, 0, 5],
      ['TEST-SKU-S3-JACKET', 'TEST-MAIN', 8, 1, 7],
    ])
    expect(Object.keys(all.body.items[0]).sort()).toEqual([
      'available', 'id', 'lastSyncedAt', 'lastUpdatedAt', 'location', 'product', 'quantity', 'reorderQuantity', 'reorderThreshold',
      'reserved', 'syncStatus', 'variation',
    ])
    expect(all.body.items[0].product).toMatchObject({ costPrice: 4.2, basePrice: 19.9, thumbnailUrl: null, parentProduct: null })
    const out = await get('/api/stock?status=OUT_OF_STOCK&locationCode=TEST-MAIN')
    expect(out.body.items.map((r: Json) => r.product.sku)).toEqual(['TEST-SKU-S3-GLOVES'])
    expect((await get('/api/stock?locationCode=NOPE')).body).toEqual({ items: [], total: 0, page: 1, pageSize: 50, totalPages: 0 })
    expect((await get('/api/stock?locationType=AMAZON_FBA&search=jacket')).body.items.map((r: Json) => r.location.code)).toEqual(['TEST-FBA'])
    expect((await get('/api/stock?page=2&pageSize=3')).body).toMatchObject({ total: 4, page: 2, pageSize: 3, totalPages: 2, items: [{ quantity: 8 }] })
  })

  it('GET /api/stock/locations: every location with its totals and the channels and markets it feeds', async () => {
    // Only for this read (the rows' routes stay empty for the other tests): a channel, a market on any channel, one
    // channel's market (eBay's own market id), a whole channel written 'CHANNEL:*', a duplicate and a malformed token.
    await inside(() => database.client.stockLocation.update({ where: { id: ids.second }, data: { syncRoutes: ['shopify', 'DE', 'EBAY:EBAY_IT', 'AMAZON:*', 'de', 'A:B:C'] } }))
    const { status, body } = await get('/api/stock/locations')
    await inside(() => database.client.stockLocation.update({ where: { id: ids.second }, data: { syncRoutes: [] } }))
    expect(status).toBe(200)
    expect(body).toEqual({
      locations: [
        { id: ids.fba, code: 'TEST-FBA', name: 'Amazon FBA', type: 'AMAZON_FBA', isActive: true, servesMarketplaces: [], syncRoutes: [], feedsEveryMarket: true, warehouseId: null, skuCount: 1, totalQuantity: 5, totalReserved: 0, totalAvailable: 5 },
        { id: ids.main, code: 'TEST-MAIN', name: 'Main warehouse', type: 'WAREHOUSE', isActive: true, servesMarketplaces: ['IT'], syncRoutes: [], feedsEveryMarket: true, warehouseId: null, skuCount: 2, totalQuantity: 8, totalReserved: 1, totalAvailable: 7 },
        {
          id: ids.second, code: 'TEST-SECOND', name: 'Second warehouse', type: 'WAREHOUSE', isActive: true, servesMarketplaces: [],
          syncRoutes: [
            { channel: 'SHOPIFY', marketplace: null },
            { channel: null, marketplace: 'DE' },
            { channel: 'EBAY', marketplace: 'IT' },
            { channel: 'AMAZON', marketplace: null },
          ],
          feedsEveryMarket: false,
          warehouseId: null, skuCount: 1, totalQuantity: 2, totalReserved: 0, totalAvailable: 2,
        },
      ],
    })
  })

  it('GET /api/stock/product/:id: levels, movements, reservations, costing and the rest; 404 when unknown', async () => {
    const { status, body } = await get(`/api/stock/product/${ids.jacket}`)
    expect(status).toBe(200)
    expect(Object.keys(body).sort()).toEqual([
      'atp', 'atpPerChannel', 'channelListings', 'costing', 'family', 'inTransit', 'lentUsage', 'lots', 'movements', 'poolSource', 'product',
      'reservations', 'salesVelocity', 'serialCounts', 'serials', 'stockLevels',
    ])
    expect(body.product).toMatchObject({ id: ids.jacket, sku: 'TEST-SKU-S3-JACKET', basePrice: 19.9, costPrice: 4.2, thumbnailUrl: null })
    expect(body.stockLevels.map((l: Json) => [l.location.code, l.quantity, l.reserved, l.available, l.activeReservations])).toEqual([
      ['TEST-MAIN', 8, 1, 7, 1], ['TEST-FBA', 5, 0, 5, 0], ['TEST-SECOND', 2, 0, 2, 0],
    ])
    expect(body.movements.map((m: Json) => [m.reason, m.change])).toEqual(expect.arrayContaining([['TRANSFER_OUT', -2], ['TRANSFER_IN', 2]]))
    expect(body.reservations).toEqual([expect.objectContaining({ id: ids.reservation, quantity: 1, reason: 'MANUAL_HOLD', location: { id: ids.main, code: 'TEST-MAIN' }, usedBy: null })])
    expect(body).toMatchObject({ poolSource: null, lentUsage: [], family: null, lots: [], serials: [], serialCounts: {}, channelListings: [], atpPerChannel: [] })
    // Plan §2 (W1-6): available = own WAREHOUSE (MAIN 7 + SECOND 2); the FBA 5 is no longer summed in (was 14).
    expect(body.salesVelocity).toMatchObject({ last30Units: 0, avgDailyUnits: 0, daysOfStock: null, totalAvailable: 9, dailyHistory: [] })
    // Stock breach #21: the transfer MAIN → SECOND no longer makes a cost layer at the destination (layers belong to
    // the product; a move books no COGS and adds no layer). Before, this pinned a 2-unit TRANSFER_IN layer at SECOND.
    expect(body.costing).toMatchObject({ method: 'WAC', layers: [] })
    expect((await get('/api/stock/product/nope')).status).toBe(404)
    expect((await get('/api/stock/product/nope')).body).toEqual({ error: 'Product not found' })
  })

  it('GET /api/stock/transfers: one row per transfer, both sides named', async () => {
    const { status, body } = await get('/api/stock/transfers')
    expect(status).toBe(200)
    expect(body.count).toBe(1)
    expect(body.transfers).toEqual([expect.objectContaining({
      quantity: 2, notes: 'TEST transfer', status: 'COMPLETED',
      from: { id: ids.main, code: 'TEST-MAIN', name: 'Main warehouse', type: 'WAREHOUSE' },
      to: { id: ids.second, code: 'TEST-SECOND', name: 'Second warehouse', type: 'WAREHOUSE' },
      product: { id: ids.jacket, sku: 'TEST-SKU-S3-JACKET', name: 'Test jacket', amazonAsin: null, thumbnailUrl: null },
    })])
    expect(Object.keys(body.transfers[0]).sort()).toEqual(['actor', 'createdAt', 'from', 'id', 'notes', 'product', 'quantity', 'siblingOutId', 'startedAt', 'status', 'to'])
  })

  it('GET /api/stock/reservations: rows with status, location and product; filtered by status', async () => {
    const { status, body } = await get('/api/stock/reservations?status=active')
    expect(status).toBe(200)
    expect(body).toMatchObject({ count: 1, status: 'active' })
    expect(body.reservations).toEqual([expect.objectContaining({
      id: ids.reservation, quantity: 1, reason: 'MANUAL_HOLD', status: 'active', orderId: null,
      location: { id: ids.main, code: 'TEST-MAIN', name: 'Main warehouse', type: 'WAREHOUSE' },
      stockLevel: { quantity: 8, reserved: 1, available: 7 },
      product: { id: ids.jacket, sku: 'TEST-SKU-S3-JACKET', name: 'Test jacket', amazonAsin: null, thumbnailUrl: null },
    })])
    expect((await get('/api/stock/reservations?status=released')).body).toEqual({ reservations: [], count: 0, total: 0, nextCursor: null, status: 'released' })
  })

  it('GET /api/fulfillment/cycle-counts and /:id: the counts with item totals, one count with its items; 404 when unknown', async () => {
    const list = await get('/api/fulfillment/cycle-counts')
    expect(list.status).toBe(200)
    expect(list.body.success).toBe(true)
    expect(list.body.counts).toEqual([expect.objectContaining({
      id: ids.count, status: 'IN_PROGRESS', notes: 'TEST count', totalItems: 2,
      itemTotals: { PENDING: 1, COUNTED: 1, RECONCILED: 0, IGNORED: 0 },
      location: { id: ids.main, code: 'TEST-MAIN', name: 'Main warehouse' },
    })])
    expect(list.body.counts[0]).not.toHaveProperty('items')
    expect((await get('/api/fulfillment/cycle-counts?status=COMPLETED')).body).toEqual({ success: true, counts: [] })
    const one = await get(`/api/fulfillment/cycle-counts/${ids.count}`)
    expect(one.status).toBe(200)
    expect(one.body.count.items.map((i: Json) => [i.sku, i.expectedQuantity, i.countedQuantity, i.variance, i.status, i.productName, i.lots])).toEqual([
      ['TEST-SKU-S3-GLOVES', 0, null, null, 'PENDING', 'Test gloves', []],
      ['TEST-SKU-S3-JACKET', 8, 6, -2, 'COUNTED', 'Test jacket', []],
    ])
    expect(await get('/api/fulfillment/cycle-counts/nope')).toEqual({ status: 404, body: { error: 'Cycle count not found' } })
  })
})

// ── Claude's stock reads ───────────────────────────────────────────────────────────────────────────────

describe("08 S3 — Claude's stock reads", () => {
  const claude = {
    kind: 'user' as const, userId: 'u-s3', label: 'S3 test', via: 'claude' as const, workspace: business,
    permissions: { isOwner: false, permissions: new Set<string>(Object.values(FEATURES)) },
  }
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<Json> => {
    const { callTool } = await import('../agents/call-tool.js')
    return (await inside(() => callTool(claude, name, args))).visible
  }
  const ledger = () => inside(async () => ({
    levels: await database.client.stockLevel.findMany({ orderBy: { id: 'asc' }, select: { id: true, quantity: true, reserved: true, available: true } }),
    movements: await database.client.stockMovement.count(),
    reservations: await database.client.stockReservation.count(),
  }))
  let before: Awaited<ReturnType<typeof ledger>>
  beforeAll(async () => {
    // The door loads every tool of Claude: seconds on a busy machine, so it is not in the time of a test.
    await import('../agents/call-tool.js')
    before = await ledger()
  }, 180_000)

  it('stock-levels: per location with who owns the number (FBA read-only), totals, holds and the stock source', async () => {
    const out = await call('stock-levels', { productId: ids.jacket })
    expect(out.ok).toBe(true)
    expect(out.data.locations.map((l: Json) => [l.code, l.type, l.managedBy, l.readOnly, l.quantity, l.reserved, l.available])).toEqual([
      ['TEST-MAIN', 'WAREHOUSE', 'nexus', false, 8, 1, 7],
      ['TEST-FBA', 'AMAZON_FBA', 'amazon-fba', true, 5, 0, 5],
      ['TEST-SECOND', 'WAREHOUSE', 'nexus', false, 2, 0, 2],
    ])
    expect(out.data).toMatchObject({
      sku: 'TEST-SKU-S3-JACKET', stockSource: { kind: 'own' }, totals: { onHand: 15, reserved: 1, available: 14, fbaOnHand: 5 },
      reservations: [{ quantity: 1, reason: 'MANUAL_HOLD', location: 'TEST-MAIN', orderId: null }],
      note: expect.stringContaining('Amazon-managed'),
    })
    expect(JSON.stringify(out)).not.toMatch(/costPrice|weightedAvgCostCents|unitCostCents/)
    expect(await call('stock-levels', { productId: 'nope' })).toEqual({ ok: false, error: 'Product not found' })
  })

  it('stock-search: by band, location and own threshold; pages follow nextCursor with no row twice; a changed cursor is refused', async () => {
    const rows = (out: Json) => out.data.items.map((r: Json) => `${r.sku}@${r.location.code}`)
    expect(rows(await call('stock-search', { band: 'out' }))).toEqual(['TEST-SKU-S3-GLOVES@TEST-MAIN'])
    expect(rows(await call('stock-search', { location: 'TEST-FBA' }))).toEqual(['TEST-SKU-S3-JACKET@TEST-FBA'])
    expect(rows(await call('stock-search', { belowThreshold: true }))).toEqual(['TEST-SKU-S3-GLOVES@TEST-MAIN', 'TEST-SKU-S3-JACKET@TEST-SECOND'])
    expect((await call('stock-search', { query: 'gloves' })).data.items[0]).toMatchObject({ band: 'out', belowThreshold: true, location: { managedBy: 'nexus' } })
    const seen: string[] = []
    let cursor: string | undefined
    for (let page = 0; page < 6; page++) {
      const out = await call('stock-search', { limit: 1, ...(cursor ? { cursor } : {}) })
      seen.push(...rows(out))
      cursor = out.data.nextCursor ?? undefined
      if (!cursor) break
    }
    expect(seen).toEqual(['TEST-SKU-S3-GLOVES@TEST-MAIN', 'TEST-SKU-S3-JACKET@TEST-FBA', 'TEST-SKU-S3-JACKET@TEST-MAIN', 'TEST-SKU-S3-JACKET@TEST-SECOND'])
    const first = await call('stock-search', { limit: 1 })
    const other = await call('stock-search', { limit: 1, band: 'low', cursor: first.data.nextCursor })
    expect(other).toMatchObject({ ok: false, error: expect.stringContaining('cursor') })
  })

  it('stock-movements: the ledger newest first; transfers name from and to; one product; paged', async () => {
    const transfers = await call('stock-movements', { kind: 'transfers' })
    expect(transfers.data.items.map((m: Json) => [m.reason, m.change, m.from, m.to, m.sku]).sort()).toEqual([
      ['TRANSFER_IN', 2, 'TEST-MAIN', 'TEST-SECOND', 'TEST-SKU-S3-JACKET'],
      ['TRANSFER_OUT', -2, 'TEST-MAIN', 'TEST-SECOND', 'TEST-SKU-S3-JACKET'],
    ])
    expect((await call('stock-movements', { productId: ids.gloves })).data.items).toEqual([])
    const all = (await call('stock-movements', { productId: ids.jacket })).data.items.map((m: Json) => m.id)
    const paged: string[] = []
    let cursor: string | undefined
    for (let page = 0; page < 10; page++) {
      const out = await call('stock-movements', { productId: ids.jacket, limit: 1, ...(cursor ? { cursor } : {}) })
      paged.push(...out.data.items.map((m: Json) => m.id))
      cursor = out.data.nextCursor ?? undefined
      if (!cursor) break
    }
    expect(paged).toEqual(all)
    expect(all.length).toBeGreaterThanOrEqual(2)
  })

  it('stock-locations: every location, who owns its number, routes and totals; the channel sync policies', async () => {
    const out = await call('stock-locations')
    expect(out.data.locations.map((l: Json) => [l.code, l.managedBy, l.readOnly, l.onHand, l.syncRoutes])).toEqual([
      ['TEST-FBA', 'amazon-fba', true, 5, []], ['TEST-MAIN', 'nexus', false, 8, []], ['TEST-SECOND', 'nexus', false, 2, []],
    ])
    expect(out.data.syncPolicies).toEqual([{ channel: 'EBAY', market: 'IT', account: 'every account', pushesPaused: true, newListingsStart: 'following stock' }])
  })

  it('stock-reservations and cycle-counts: the holds; the counts, one count with its variance, and what is due', async () => {
    expect((await call('stock-reservations')).data).toMatchObject({ status: 'active', count: 1, reservations: [{ quantity: 1, status: 'active', product: { sku: 'TEST-SKU-S3-JACKET' } }] })
    expect((await call('stock-reservations', { status: 'released' })).data.count).toBe(0)
    const counts = await call('cycle-counts')
    expect(counts.data.counts).toEqual([expect.objectContaining({ id: ids.count, status: 'IN_PROGRESS', totalItems: 2, items: { PENDING: 1, COUNTED: 1, RECONCILED: 0, IGNORED: 0 } })])
    const one = await call('cycle-counts', { countId: ids.count })
    expect(one.data.items.map((i: Json) => [i.sku, i.expected, i.counted, i.variance, i.status])).toEqual([
      ['TEST-SKU-S3-GLOVES', 0, null, null, 'PENDING'], ['TEST-SKU-S3-JACKET', 8, 6, -2, 'COUNTED'],
    ])
    expect(one.data.location).toMatchObject({ code: 'TEST-MAIN', managedBy: 'nexus' })
    expect((await call('cycle-counts', { dueAt: 'TEST-MAIN' })).data.dueForCount.products.map((p: Json) => p.sku).sort()).toEqual(['TEST-SKU-S3-GLOVES', 'TEST-SKU-S3-JACKET'])
    expect(await call('cycle-counts', { countId: 'nope' })).toEqual({ ok: false, error: 'Cycle count not found' })
  })

  it('shared-stock and fba-inventory: own stock by SKU; the FBA mirror, read-only', async () => {
    const shared = await call('shared-stock', { sku: 'TEST-SKU-S3' })
    expect(shared.data).toMatchObject({ lending: [], borrowing: [], oversold: [] })
    expect(shared.data.products.map((p: Json) => [p.sku, p.sellsFrom, p.own.onHand])).toEqual([['TEST-SKU-S3-GLOVES', 'own', 0], ['TEST-SKU-S3-JACKET', 'own', 10]])
    const fba = await call('fba-inventory', { productId: ids.jacket })
    expect(fba.data.items).toEqual([expect.objectContaining({ sku: 'TEST-SKU-S3-JACKET', quantity: 5, location: expect.objectContaining({ code: 'TEST-FBA', managedBy: 'amazon-fba', readOnly: true }) })])
    expect(fba.data).toMatchObject({ byFulfilmentCentre: [], restock: [], note: expect.stringContaining('no tool changes it') })
    expect((await call('fba-inventory')).data).toMatchObject({ items: [expect.objectContaining({ quantity: 5 })], byFulfilmentCentre: [], aged: [], unfulfillable: [] })
  })

  it('none of the reads changed a stock level, a movement or a hold', async () => {
    expect(await ledger()).toEqual(before)
  })
})


// ── Step 3: the stock editor reads case sizes and sealed cases ──────────────────────────────────────────

describe('Step 3 — GET /api/stock/product/:id carries the case sizes and the sealed cases of each size each level shows', () => {
  const box = { parent: '', red: '', blue: '', single: '' }
  const levelId = async (productId: string, locationId: string) =>
    (await database.client.stockLevel.findFirstOrThrow({ where: { productId, locationId }, select: { id: true } })).id

  beforeAll(async () => {
    await inside(async () => {
      const db = database.client
      const product = (sku: string, extra: Record<string, unknown> = {}) => db.product.create({ data: { sku, name: sku, basePrice: '9.00', ...extra } })
      box.parent = (await product('TEST-SKU-S3C-PARENT', { isParent: true })).id
      box.red = (await product('TEST-SKU-S3C-RED', { parentId: box.parent })).id
      box.blue = (await product('TEST-SKU-S3C-BLUE', { parentId: box.parent })).id
      box.single = (await product('TEST-SKU-S3C-SINGLE')).id
      for (const [productId, locationId, quantity] of [[box.red, ids.main, 27], [box.red, ids.fba, 12], [box.blue, ids.main, 5], [box.single, ids.main, 30]] as const) {
        await db.stockLevel.create({ data: { productId, locationId, quantity, reserved: 0, available: quantity } })
      }
      const red6 = (await db.productCaseSize.create({ data: { productId: box.red, unitsPerCase: 6 } })).id
      const red12 = (await db.productCaseSize.create({ data: { productId: box.red, unitsPerCase: 12, caseLengthCm: '60.0', caseWeightKg: '14.50' } })).id
      const single10 = (await db.productCaseSize.create({ data: { productId: box.single, unitsPerCase: 10 } })).id
      // Stored counts written straight (the keeper's job in production): red 1×12 + 2×6 fit 27; single 5 stored but only
      // 3 fit 30 at 10 / case (a sale between a pool door and its settle) — a reader clamps. Blue has no case size.
      await db.stockCaseCount.create({ data: { stockLevelId: await levelId(box.red, ids.main), caseSizeId: red12, cases: 1 } })
      await db.stockCaseCount.create({ data: { stockLevelId: await levelId(box.red, ids.main), caseSizeId: red6, cases: 2 } })
      await db.stockCaseCount.create({ data: { stockLevelId: await levelId(box.single, ids.main), caseSizeId: single10, cases: 5 } })
    })
  })

  it('a single product: product.caseSizes and stockLevels[].cases, clamped by the units', async () => {
    const { status, body } = await get(`/api/stock/product/${box.single}`)
    expect(status).toBe(200)
    expect(body.product.caseSizes).toEqual([10])
    expect(body.stockLevels.map((l: Json) => [l.location.code, l.quantity, l.cases])).toEqual([['TEST-MAIN', 30, [{ unitsPerCase: 10, cases: 3 }]]])
  })

  it('a product with no case size: caseSizes [] and no sealed cases anywhere', async () => {
    const { body } = await get(`/api/stock/product/${ids.jacket}`)
    expect(body.product.caseSizes).toEqual([])
    expect(body.stockLevels.map((l: Json) => l.cases)).toEqual([[], [], []])
  })

  it('a family: children[].caseSizes (biggest first) and children[].stockLevels[].cases per size (0 at FBA, [] without a case size)', async () => {
    const { status, body } = await get(`/api/stock/product/${box.parent}?family=true`)
    expect(status).toBe(200)
    expect(body.product.caseSizes).toEqual([])
    expect(body.family.children.map((c: Json) => [c.sku, c.caseSizes, c.stockLevels.map((l: Json) => [l.locationCode, l.quantity, l.cases])])).toEqual([
      ['TEST-SKU-S3C-BLUE', [], [['TEST-MAIN', 5, []]]],
      ['TEST-SKU-S3C-RED', [12, 6], [
        ['TEST-MAIN', 27, [{ unitsPerCase: 12, cases: 1 }, { unitsPerCase: 6, cases: 2 }]],
        ['TEST-FBA', 12, [{ unitsPerCase: 12, cases: 0 }, { unitsPerCase: 6, cases: 0 }]],
      ]],
    ])
    expect(Object.keys(body.family.children[0].stockLevels[0]).sort()).toEqual([
      'available', 'cases', 'lastUpdatedAt', 'locationCode', 'locationId', 'locationType', 'quantity', 'reserved', 'syncStatus',
    ])
  })
})


// ── Holds carry the order line: variant, channel + market, the channel's order number, fulfilment Tag ─────────────

describe('GET /api/stock/reservations — order holds carry the order line (variant, channel, number, fulfilment)', () => {
  const hold = { fba: '', fbm: '', mcf: '', shopify: '', pool: '' }
  const BUYER = { customerName: 'Paolo Buyer', customerEmail: 'paolo.buyer@example.com', customerId: 'cust-secret-42',
    shippingAddress: { street: 'Via Segreta 7', city: 'Milano', postalCode: '20100', country: 'IT' } }

  beforeAll(async () => {
    await inside(async () => {
      const db = database.client
      await db.customer.create({ data: { id: 'cust-secret-42', email: 'paolo.buyer@example.com' } })
      const parent = (await db.product.create({ data: { sku: 'TEST-SKU-OL-PARENT', name: 'OL jacket', basePrice: '9.00', isParent: true } })).id
      // The store wins; the stale legacy Taglia key (an axis the store holds) never shows beside it. (JSONB keeps its own key
      // order — shorter keys first — so the label reads "M · Black", as every reader of this store does.)
      const child = (await db.product.create({ data: {
        sku: 'TEST-SKU-OL-BLACK-M', name: 'OL jacket Black M', basePrice: '9.00', parentId: parent,
        categoryAttributes: { variations: { Color: 'Black', Size: 'M' } }, variantAttributes: { Taglia: 'XS' },
      } })).id
      const level = (await db.stockLevel.create({ data: { productId: child, locationId: ids.second, quantity: 20, reserved: 0, available: 20 } })).id
      const order = (channel: 'AMAZON' | 'EBAY' | 'SHOPIFY', channelOrderId: string, extra: Record<string, unknown> = {}) =>
        db.order.create({ data: { channel, channelOrderId, totalPrice: '49.90', ...BUYER, ...extra } })
      const fba = await order('AMAZON', '171-0000001-0000001', { marketplace: 'DE', fulfillmentMethod: 'FBA', ebayMetadata: { buyer: { username: 'secret-ebay-user' } } })
      const fbm = await order('AMAZON', '171-0000002-0000002', { marketplace: 'IT', fulfillmentMethod: 'FBM' })
      const mcf = await order('EBAY', '12-34567-89012', { marketplace: 'IT' })
      await db.mCFShipment.create({ data: { orderId: mcf.id, amazonFulfillmentOrderId: 'TEST-MCF-OL-1', status: 'PROCESSING' } })
      // A cancelled MCF request on the FBM order leaves the parcel to the business: still FBM.
      await db.mCFShipment.create({ data: { orderId: fbm.id, amazonFulfillmentOrderId: 'TEST-MCF-OL-2', status: 'CANCELLED' } })
      const shopify = await order('SHOPIFY', '5550001001', { marketplace: 'GLOBAL',
        shopifyMetadata: { id: 5550001001, name: '#1001', email: 'paolo.buyer@example.com', customer: { first_name: 'Paolo' } } })
      const expiresAt = new Date(Date.now() + 86_400_000)
      const reserve = (orderId: string | null, extra: Record<string, unknown> = {}) =>
        db.stockReservation.create({ data: { stockLevelId: level, quantity: 1, reason: 'PENDING_ORDER', orderId, expiresAt, ...extra } })
      hold.fba = (await reserve(fba.id)).id
      hold.fbm = (await reserve(fbm.id)).id
      hold.mcf = (await reserve(mcf.id)).id
      hold.shopify = (await reserve(shopify.id)).id
      hold.pool = (await reserve(null, { consumerWorkspaceId: 'borrower-ws', consumerOrderRef: 'borrower-order-1' })).id
    })
  })

  it('each order hold names its variant and order line; a pool hold has order null; no buyer data in the answer', async () => {
    const { status, body } = await get('/api/stock/reservations?status=active&limit=200')
    expect(status).toBe(200)
    const byId = new Map(body.reservations.map((r: Json) => [r.id, r]))
    const row = (id: string) => byId.get(id) as Json
    expect(row(hold.fba)).toMatchObject({ variant: 'M · Black', order: { channel: 'AMAZON', channelLabel: 'Amazon', marketplace: 'DE', number: '171-0000001-0000001', fulfilment: 'FBA' } })
    expect(row(hold.fbm).order).toEqual({ channel: 'AMAZON', channelLabel: 'Amazon', marketplace: 'IT', number: '171-0000002-0000002', fulfilment: 'FBM' })
    expect(row(hold.mcf).order).toEqual({ channel: 'EBAY', channelLabel: 'eBay', marketplace: 'IT', number: '12-34567-89012', fulfilment: 'MCF' })
    expect(row(hold.shopify).order).toEqual({ channel: 'SHOPIFY', channelLabel: 'Shopify', marketplace: 'GLOBAL', number: '#1001', fulfilment: 'Shopify' })
    expect(row(hold.pool)).toMatchObject({ orderId: null, variant: 'M · Black', order: null })
    // The older hold (single product, no order) keeps its shape: no variant, no order.
    expect(row(ids.reservation)).toMatchObject({ variant: null, order: null })
    const text = JSON.stringify(body)
    expect(text).not.toMatch(/customerName|customerEmail|customerId|shippingAddress|shopifyMetadata|ebayMetadata/)
    expect(text).not.toMatch(/Paolo|paolo\.buyer|cust-secret-42|Via Segreta|secret-ebay-user|borrower-order-1|XS/)
  })

  it('stock-reservations (Claude) passes variant and order through, with no buyer data', async () => {
    const claude = {
      kind: 'user' as const, userId: 'u-ol', label: 'OL test', via: 'claude' as const, workspace: business,
      permissions: { isOwner: false, permissions: new Set<string>(Object.values(FEATURES)) },
    }
    const { callTool } = await import('../agents/call-tool.js')
    const out: Json = (await inside(() => callTool(claude, 'stock-reservations', { limit: 100 }))).visible
    const shopify = out.data.reservations.find((r: Json) => r.id === hold.shopify)
    expect(shopify).toMatchObject({ variant: 'M · Black', order: { number: '#1001', fulfilment: 'Shopify', marketplace: 'GLOBAL' } })
    expect(out.data.reservations.find((r: Json) => r.id === hold.pool).order).toBeNull()
    expect(JSON.stringify(out)).not.toMatch(/customerName|customerEmail|shippingAddress|Paolo|paolo\.buyer|Via Segreta/)
  })
})


// ── Holds name their source (a transfer, an FBA send); the product read carries its ABC class ─────────────────────

describe('Holds carry their source (transfer / FBA send) and the product read its ABC class', () => {
  const hs = { transferProduct: '', fbaProduct: '', transferId: '', transferNumber: '', transferHold: '', plan: '', fbaHold: '', s1: '', s2: '', manualHold: '' }
  const claude = {
    kind: 'user' as const, userId: 'u-hs', label: 'HS test', via: 'claude' as const, workspace: business,
    permissions: { isOwner: false, permissions: new Set<string>(Object.values(FEATURES)) },
  }
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<Json> => {
    const { callTool } = await import('../agents/call-tool.js')
    return (await inside(() => callTool(claude, name, args))).visible
  }

  beforeAll(async () => {
    const levels = await import('../stock-level.service.js')
    const transfers = await import('./stock-transfer.service.js')
    await inside(async () => {
      const db = database.client
      hs.transferProduct = (await db.product.create({ data: { sku: 'TEST-SKU-HS-TRANSFER', name: 'HS transfer', basePrice: '9.00', abcClass: 'B' } })).id
      hs.fbaProduct = (await db.product.create({ data: { sku: 'TEST-SKU-HS-FBA', name: 'HS fba', basePrice: '9.00' } })).id
      for (const productId of [hs.transferProduct, hs.fbaProduct]) {
        await db.stockLevel.create({ data: { productId, locationId: ids.main, quantity: 10, reserved: 0, available: 10 } })
      }
    })
    // A real transfer, made ready through its service: the service holds the line at the source.
    const made = await inside(() => transfers.createTransfer({
      sourceLocationId: ids.main, destinationLocationId: ids.second, lines: [{ productId: hs.transferProduct, quantity: 3 }], actor: 'TEST',
    }))
    hs.transferId = made.id
    await inside(() => transfers.readyTransfer(made.id, { actor: 'TEST' }))
    await inside(async () => {
      const db = database.client
      const transfer = await db.stockTransfer.findUniqueOrThrow({ where: { id: hs.transferId }, select: { number: true } })
      hs.transferNumber = transfer.number
      hs.transferHold = (await db.stockReservation.findFirstOrThrow({ where: { reason: 'TRANSFER', releasedAt: null, stockLevel: { productId: hs.transferProduct } }, select: { id: true } })).id
    })
    // An FBA send, seeded as send.service.ts leaves it: an FBA_SEND hold, the plan line holding it, and the plan's two shipments.
    hs.fbaHold = (await inside(() => levels.reserveStock({ productId: hs.fbaProduct, locationId: ids.main, quantity: 4, reason: 'FBA_SEND', kind: 'HARD', actor: 'test' }))).id
    await inside(async () => {
      const db = database.client
      hs.plan = (await db.fbaInboundPlanV2.create({ data: { name: 'TEST HS plan', status: 'ACTIVE', sourceLocationId: ids.main } })).id
      await db.fbaInboundPlanLine.create({ data: { planRowId: hs.plan, productId: hs.fbaProduct, msku: 'TEST-SKU-HS-FBA', quantity: 4, reservationId: hs.fbaHold } })
      hs.s1 = (await db.fBAShipment.create({ data: { shipmentId: 'FBA15HSTEST1', destinationFC: 'MXP5', planRowId: hs.plan, status: 'SHIPPED' } })).id
      hs.s2 = (await db.fBAShipment.create({ data: { shipmentId: 'FBA15HSTEST2', destinationFC: 'BLQ1', planRowId: hs.plan, status: 'WORKING' } })).id
    })
    // A person's hold (with a note): no source.
    hs.manualHold = (await inside(() => levels.reserveStock({ productId: hs.fbaProduct, locationId: ids.main, quantity: 1, reason: 'QUARANTINE', actor: 'test', note: 'dented box' }))).id
  })

  const transferSource = () => ({ kind: 'transfer', transferId: hs.transferId, number: hs.transferNumber, status: 'READY' })
  const fbaSource = () => ({
    kind: 'fbaSend', planId: hs.plan,
    shipments: [{ id: hs.s1, shipmentId: 'FBA15HSTEST1', status: 'SHIPPED' }, { id: hs.s2, shipmentId: 'FBA15HSTEST2', status: 'WORKING' }],
  })

  it('GET /api/stock/reservations: a transfer hold names its TR number, an FBA hold its plan and shipments, other holds null', async () => {
    const { status, body } = await get('/api/stock/reservations?status=active&limit=200')
    expect(status).toBe(200)
    const byId = new Map(body.reservations.map((r: Json) => [r.id, r]))
    const row = (id: string) => byId.get(id) as Json
    expect(hs.transferNumber).toMatch(/^TR-\d{6}$/)
    expect(row(hs.transferHold)).toMatchObject({ reason: 'TRANSFER', quantity: 3, source: transferSource() })
    expect(row(hs.fbaHold)).toMatchObject({ reason: 'FBA_SEND', quantity: 4, source: fbaSource() })
    expect(row(hs.manualHold)).toMatchObject({ reason: 'QUARANTINE', source: null })
    expect(row(ids.reservation).source).toBeNull()
  })

  it('GET /api/stock/product/:id: the holds carry their source and the product its ABC class', async () => {
    const transfer = await get(`/api/stock/product/${hs.transferProduct}`)
    expect(transfer.status).toBe(200)
    expect(transfer.body.product).toMatchObject({ id: hs.transferProduct, abcClass: 'B' })
    expect(transfer.body.reservations).toEqual([expect.objectContaining({ id: hs.transferHold, source: transferSource() })])
    const fba = await get(`/api/stock/product/${hs.fbaProduct}`)
    expect(fba.body.product.abcClass).toBeNull()
    const byId = new Map(fba.body.reservations.map((r: Json) => [r.id, r]))
    expect((byId.get(hs.fbaHold) as Json).source).toEqual(fbaSource())
    expect((byId.get(hs.manualHold) as Json).source).toBeNull()
  })

  it('Claude: stock-reservations passes source; stock-levels passes abcClass', async () => {
    const out = await call('stock-reservations', { limit: 100 })
    const byId = new Map(out.data.reservations.map((r: Json) => [r.id, r]))
    expect((byId.get(hs.transferHold) as Json).source).toEqual(transferSource())
    expect((byId.get(hs.fbaHold) as Json).source).toEqual(fbaSource())
    expect((byId.get(hs.manualHold) as Json).source).toBeNull()
    expect((await call('stock-levels', { productId: hs.transferProduct })).data).toMatchObject({ sku: 'TEST-SKU-HS-TRANSFER', abcClass: 'B' })
    expect((await call('stock-levels', { productId: hs.fbaProduct })).data.abcClass).toBeNull()
  })
})

// ── Holds paging: newest first, cursor pages with no overlap, total on page 1 ─────────────────────────

describe('GET /api/stock/reservations — cursor paging with total on the first page', () => {
  const made: string[] = [] // newest first
  const claude = {
    kind: 'user' as const, userId: 'u-hp', label: 'HP test', via: 'claude' as const, workspace: business,
    permissions: { isOwner: false, permissions: new Set<string>(Object.values(FEATURES)) },
  }
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<Json> => {
    const { callTool } = await import('../agents/call-tool.js')
    return (await inside(() => callTool(claude, name, args))).visible
  }

  beforeAll(async () => {
    await inside(async () => {
      const db = database.client
      const productId = (await db.product.create({ data: { sku: 'TEST-SKU-HP', name: 'HP product', basePrice: '5.00' } })).id
      const level = (await db.stockLevel.create({ data: { productId, locationId: ids.second, quantity: 20, reserved: 0, available: 20 } })).id
      // Five consumed holds; the middle two share one createdAt, so the id breaks the tie.
      const times = ['2026-01-05T10:00:00Z', '2026-01-04T10:00:00Z', '2026-01-04T10:00:00Z', '2026-01-03T10:00:00Z', '2026-01-02T10:00:00Z']
      const rows = []
      for (const at of times) {
        rows.push(await db.stockReservation.create({ data: {
          stockLevelId: level, quantity: 1, reason: 'MANUAL_HOLD', createdAt: new Date(at),
          expiresAt: new Date('2026-02-01T00:00:00Z'), consumedAt: new Date('2026-01-10T00:00:00Z'),
        } }))
      }
      rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1))
      made.push(...rows.map((r) => r.id))
    })
  })

  it('pages of 2 walk all five newest first with no overlap; total only on page 1; count = page length', async () => {
    const one = (await get('/api/stock/reservations?status=consumed&limit=2')).body
    expect(one).toMatchObject({ count: 2, total: 5, status: 'consumed' })
    expect(typeof one.nextCursor).toBe('string')
    const two = (await get(`/api/stock/reservations?status=consumed&limit=2&cursor=${one.nextCursor}`)).body
    expect(two.count).toBe(2)
    expect(two).not.toHaveProperty('total')
    const three = (await get(`/api/stock/reservations?status=consumed&limit=2&cursor=${two.nextCursor}`)).body
    expect(three).toMatchObject({ count: 1, nextCursor: null })
    const seen = [...one.reservations, ...two.reservations, ...three.reservations].map((r: Json) => r.id)
    expect(seen).toEqual(made)
    expect(new Set(seen).size).toBe(5)
  })

  it('a bad cursor is a 400, not a 500', async () => {
    const { status, body } = await get('/api/stock/reservations?status=consumed&cursor=not-a-cursor')
    expect(status).toBe(400)
    expect(body.error).toMatch(/cursor/)
  })

  it('stock-reservations (Claude) takes cursor and returns total and nextCursor', async () => {
    const one = await call('stock-reservations', { status: 'consumed', limit: 3 })
    expect(one.data).toMatchObject({ status: 'consumed', count: 3, total: 5 })
    expect(one.data).not.toHaveProperty('note')
    const two = await call('stock-reservations', { status: 'consumed', limit: 3, cursor: one.data.nextCursor })
    expect(two.data).toMatchObject({ count: 2, nextCursor: null })
    expect(two.data).not.toHaveProperty('total')
    expect([...one.data.reservations, ...two.data.reservations].map((r: Json) => r.id)).toEqual(made)
    const bad = await call('stock-reservations', { status: 'consumed', cursor: 'not-a-cursor' })
    expect(bad.ok).toBe(false)
  })
})
