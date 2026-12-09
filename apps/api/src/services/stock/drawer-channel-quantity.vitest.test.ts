/**
 * Breach #6 (plan W1-7) — the stock drawer's per-listing line is the quantity the push sends
 * (`listingQuantityVerdict`, as the Matrix and the cascade read it), not its own math:
 *
 *   · an order's HARD hold is already out of `StockLevel.available`: it is not subtracted a second time;
 *   · a SOFT hold never touches stock;
 *   · an Amazon listing is FBA only when the fail-closed guard says so (FBA stock, an FBA offer, an FBA flag),
 *     never "every Amazon listing"; an FBA line is read-only with no drift;
 *   · pinned, paused listings read as the push treats them.
 *
 * Real SQL (PGlite with the production schema); the real route plugin in a Fastify app.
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

async function lines(productId: string): Promise<Record<string, Json>> {
  const response = await app.inject({ method: 'GET', url: `/api/stock/product/${productId}` })
  expect(response.statusCode, response.body).toBe(200)
  return Object.fromEntries((response.json().atpPerChannel as Json[]).map((row) => [row.channelListingId, row]))
}

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const db = database.client
    ids.main = (await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'T-MAIN', name: 'Main', servesMarketplaces: ['IT'] } })).id
    ids.fba = (await db.stockLocation.create({ data: { type: 'AMAZON_FBA', code: 'T-FBA', name: 'FBA', servesMarketplaces: ['IT'] } })).id
    const product = async (sku: string) => (await db.product.create({ data: { sku, name: sku, basePrice: '10.00', costPrice: '2.00' } })).id
    const level = (productId: string, locationId: string, quantity: number) =>
      db.stockLevel.create({ data: { productId, locationId, quantity, reserved: 0, available: quantity } })
    const listing = async (id: string, productId: string, channel: 'EBAY' | 'AMAZON', marketplace: string, extra: Record<string, unknown>) =>
      (await db.channelListing.create({ data: {
        id, productId, channel, marketplace, region: marketplace, channelMarket: `${channel}_${marketplace}`,
        listingStatus: 'ACTIVE', followMasterQuantity: true, stockBuffer: 0, ...extra,
      } as never })).id

    // The shelf product: 10 on T-MAIN, no FBA stock.
    ids.shelf = await product('T-DRAWER-SHELF')
    await level(ids.shelf, ids.main, 10)
    ids.ebayOrder = (await db.order.create({ data: {
      channel: 'EBAY', channelOrderId: 'T-DRAWER-1', marketplace: 'IT', status: 'PENDING', currencyCode: 'EUR', totalPrice: '10.00',
      customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: { city: 'Testville' },
    } as never })).id
    ids.ebay = await listing('cl-t-ebay-it', ids.shelf, 'EBAY', 'IT', { stockBuffer: 1, quantity: 6 })
    ids.amazonFbm = await listing('cl-t-amazon-it', ids.shelf, 'AMAZON', 'IT', { fulfillmentMethod: 'FBM', quantity: 7 })

    // The FBA product: 4 on T-MAIN, 6 at Amazon FBA.
    ids.both = await product('T-DRAWER-FBA')
    await level(ids.both, ids.main, 4)
    await level(ids.both, ids.fba, 6)
    ids.amazonFba = await listing('cl-t-amazon-fba', ids.both, 'AMAZON', 'IT', { fulfillmentMethod: 'FBA', quantity: 6 })
    ids.paused = await listing('cl-t-ebay-paused', ids.both, 'EBAY', 'IT', { syncPaused: true, quantity: 9 })
    ids.pinned = await listing('cl-t-ebay-pinned', ids.both, 'EBAY', 'DE', { followMasterQuantity: false, quantity: 2 })
  })
  const levels = await import('../stock-level.service.js')
  // An eBay order's HARD hold of 3 (reserved 3, available 7) and a SOFT hold of 2 (touches nothing).
  await inside(() => levels.reserveStock({ productId: ids.shelf, locationId: ids.main, quantity: 3, orderId: ids.ebayOrder, reason: 'OPEN_ORDER', actor: 'test' }))
  await inside(() => levels.reserveStock({ productId: ids.shelf, locationId: ids.main, quantity: 2, reason: 'MANUAL_HOLD', kind: 'SOFT', actor: 'test' }))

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

describe('W1-7 — the drawer\'s per-listing quantity is the push\'s verdict', () => {
  it('the seed: one HARD hold of 3 (reserved 3), one SOFT hold of 2 (no effect)', async () => {
    const level = await inside(() => database.client.stockLevel.findFirstOrThrow({ where: { productId: ids.shelf, locationId: ids.main } }))
    expect([level.quantity, level.reserved, level.available]).toEqual([10, 3, 7])
  })

  it('an order\'s hold is taken once and a SOFT hold not at all: eBay sells 10 − 3 − buffer 1 = 6, no drift', async () => {
    // Before: available 7 − the eBay order's 3 again − buffer 1 = 3, a false drift of −3.
    expect((await lines(ids.shelf))[ids.ebay]).toMatchObject({
      state: 'FOLLOW', source: 'EXACT_MATCH', resolvedLocationCode: 'T-MAIN',
      onHand: 7, reservedForChannel: 0, stockBuffer: 1, available: 6, channelQuantity: 6, drift: 0,
    })
  })

  it('an Amazon listing with no FBA evidence is FBM and reads the warehouse', async () => {
    // Before: every Amazon listing read as FBA ('FBA', and the FBA rows or the default warehouse).
    expect((await lines(ids.shelf))[ids.amazonFbm]).toMatchObject({
      state: 'FOLLOW', fulfillmentMethod: 'FBM', source: 'EXACT_MATCH', onHand: 7, available: 7, drift: 0,
    })
  })

  it('an FBA listing is Amazon\'s number: read-only, no drift', async () => {
    expect((await lines(ids.both))[ids.amazonFba]).toMatchObject({
      state: 'FBA_EXCLUDED', fulfillmentMethod: 'FBA', source: 'AMAZON_FBA', onHand: 6, available: 6, drift: null, reservedForChannel: 0,
    })
  })

  it('a paused listing sends nothing (no drift); a pinned one sends its fixed number', async () => {
    const rows = await lines(ids.both)
    expect(rows[ids.paused]).toMatchObject({ state: 'PAUSED', available: 0, drift: null, onHand: 4 })
    expect(rows[ids.pinned]).toMatchObject({ state: 'PINNED', available: 2, drift: 0 })
  })
})
