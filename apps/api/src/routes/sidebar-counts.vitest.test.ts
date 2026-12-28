/**
 * Outbound T6 — the Outbound nav badge, through the real route plugins on real SQL (PGlite, production schema and
 * policies): GET /sidebar/counts → operations.shipQueue equals the Ship queue's Ready + Waiting for stock totals
 * (GET /fulfillment/outbound/pending-orders?tab=… counts.tabs) for the same orders. Snoozed, on hold, a live shipment,
 * shipped and Amazon-ships orders are left out; an order whose only shipment is in the bin is back in the queue.
 * orders.needsYou is the number of Orders › Needs you, channels.toSolve the number beside Channels.
 * Invented ids, names and dates only.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({
  default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }),
}))
vi.mock('../lib/queue.js', () => {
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
vi.mock('../services/advertising/ads-cache.js', () => ({
  cached: async (_key: string, _ttl: number, work: () => Promise<unknown>) => work(),
  peekCached: async () => undefined,
  putCached: () => undefined,
  flushAdsCache: async () => undefined,
}))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const NOW = new Date(Date.UTC(2026, 3, 10, 12))
const hours = (h: number) => new Date(NOW.getTime() + h * 3_600_000)

/**
 * test-p1 has 10 units at the own warehouse, test-p2 none. Orders: b-ready (p1), b-short (p2, PENDING), b-binned (p1,
 * its only shipment in the bin), b-snoozed, b-held (shipment ON_HOLD), b-live (shipment DRAFT), b-shipped (SHIPPED),
 * b-fba (AMAZON, Amazon ships, PENDING).
 */
async function seed() {
  const db = database.client
  await inside(async () => {
    await db.warehouse.create({ data: { id: 'test-wh-1', code: 'TEST-WH', name: 'Test warehouse', isDefault: true, addressLine1: 'Via Magazzino 1', city: 'Testville', postalCode: '00000', country: 'IT' } as never })
    const wh = (await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-LOC-WH', name: 'Own warehouse' } })).id
    for (const id of ['test-p1', 'test-p2']) {
      await db.product.create({ data: { id, sku: id.toUpperCase(), name: id, basePrice: '10.00', totalStock: 0 } as never })
    }
    await db.stockLevel.create({ data: { id: 'test-sl-p1-wh', locationId: wh, productId: 'test-p1', quantity: 10, reserved: 0, available: 10 } })

    const orders: Array<[string, Record<string, unknown>, string]> = [
      ['b-ready', {}, 'test-p1'],
      ['b-short', { status: 'PENDING' }, 'test-p2'],
      ['b-binned', {}, 'test-p1'],
      ['b-snoozed', { shipSnoozedUntil: hours(4), shipSnoozedBy: 'test-user-0' }, 'test-p1'],
      ['b-held', {}, 'test-p1'],
      ['b-live', {}, 'test-p1'],
      ['b-shipped', { status: 'SHIPPED' }, 'test-p1'],
      ['b-fba', { channel: 'AMAZON', status: 'PENDING' }, 'test-p1'],
    ]
    for (const [id, data, productId] of orders) {
      await db.order.create({ data: {
        id, channel: 'SHOPIFY', channelOrderId: `TEST-${id.toUpperCase()}`, marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '10.00',
        customerName: `Buyer ${id}`, customerEmail: `${id}@example.test`, purchaseDate: hours(-48), shipByDate: hours(6), shippingAddress: { countryCode: 'IT' }, ...data,
        items: { create: [{ id: `item-${id}`, sku: `TEST-SKU-${id}`, productId, quantity: 1, price: '10.00' }] },
      } as never })
    }
    const shipment = (id: string, orderId: string, extra: Record<string, unknown>) =>
      db.shipment.create({ data: { id, orderId, warehouseId: 'test-wh-1', carrierCode: 'MANUAL', ...extra } as never })
    await shipment('test-ship-binned', 'b-binned', { status: 'DRAFT', deletedAt: hours(-2) })
    await shipment('test-ship-held', 'b-held', { status: 'ON_HOLD', heldAt: hours(-1), heldReason: 'Address check' })
    await shipment('test-ship-live', 'b-live', { status: 'DRAFT' })
  })
}

describe('Outbound T6 — GET /sidebar/counts operations.shipQueue', () => {
  let app: FastifyInstance
  const get = async (url: string) => {
    const response = await app.inject({ method: 'GET', url: `/api${url}` })
    return { status: response.statusCode, body: JSON.parse(response.body) }
  }

  beforeAll(async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
    database = await formulaDatabase()
    await seed()
    app = Fastify()
    app.addHook('preHandler', (request, _reply, done) => {
      // As the workspace hook leaves a request: the person, what they may do in this business, and the business.
      Object.assign(request, { authUser: { id: 'test-user-1' }, __rbacResolved: { isOwner: true, permissions: new Set() } })
      withWorkspace(business, done)
    })
    const { default: fulfillmentRoutes } = await import('./fulfillment.routes.js')
    const { default: marketplacesRoutes } = await import('./marketplaces.routes.js')
    await app.register(fulfillmentRoutes, { prefix: '/api' })
    await app.register(marketplacesRoutes, { prefix: '/api' })
    await app.register((await import('./orders-desk.routes.js')).default, { prefix: '/api' })
    await app.register((await import('./channel-desk.routes.js')).default, { prefix: '/api' })
    // A channel whose sign-in ended.
    await inside(() => database.client.channelConnection.create({ data: { channelType: 'EBAY', managedBy: 'oauth', isActive: true, isPrimary: true, accountLabel: 'Shop', authStatus: 'needs_reauth' } as never }))
    await app.ready()
    // The first answer loads every tool of Claude (the approvals count): seconds, on a busy machine more than a test may take.
    await get('/sidebar/counts')
  }, 180_000)

  afterAll(async () => {
    vi.useRealTimers()
    await app?.close()
    await database?.close()
  })

  it('equals the Ship queue Ready + Waiting totals; snoozed, held, live shipment, shipped and Amazon-ships left out', async () => {
    const queue = await get('/fulfillment/outbound/pending-orders?tab=ready')
    expect(queue.status).toBe(200)
    expect(queue.body.counts.tabs).toEqual({ ready: 2, waiting: 1, unpaid: 0, held: 1, snoozed: 1 })

    const { status, body } = await get('/sidebar/counts')
    expect(status).toBe(200)
    expect(body.operations.shipQueue).toBe(queue.body.counts.tabs.ready + queue.body.counts.tabs.waiting)
    expect(body.operations.shipQueue).toBe(3) // b-ready, b-binned (its shipment is in the bin), b-short
  })

  it('channels.toSolve is the number beside Channels: problems and ended sign-ins', async () => {
    const { body } = await get('/sidebar/counts')
    const { body: desk } = await get('/channel-desk/accounts')
    expect(desk.toSolve).toBeGreaterThan(0)
    expect(body.channels).toEqual({ toSolve: desk.toSolve })
  })

  it('counts only what the menu shows', async () => {
    const { body } = await get('/sidebar/counts')
    expect(Object.keys(body).sort()).toEqual(['approvals', 'catalog', 'channels', 'listings', 'messages', 'operations', 'orders', 'returns', 'reviews'])
  })

  it('orders.needsYou is the number of Needs you: the open orders that wait for a person, never one Amazon ships', async () => {
    const { body } = await get('/sidebar/counts')
    const { body: needs } = await get('/orders/needs-you')
    expect(needs.count).toBeGreaterThan(0)
    expect(body.orders.needsYou).toBe(needs.count)
    expect(needs.rows.map((r: { number: string }) => r.number)).toContain('TEST-B-SHORT')
    expect(needs.rows.map((r: { number: string }) => r.number)).not.toContain('TEST-B-FBA')
    expect(Object.keys(body.operations)).toEqual(['shipQueue'])
  })

  it('Products and Listings count what their pages show: a deleted product, its listings and an eBay listing shell are left out (2026-12-24)', async () => {
    const before = (await get('/sidebar/counts')).body
    await inside(async () => {
      const db = database.client
      const product = (id: string, extra: Record<string, unknown>) => db.product.create({ data: { id, sku: id.toUpperCase(), name: id, basePrice: '10.00', ...extra } as never })
      await product('test-in-bin', { deletedAt: hours(-1), reviewStatus: 'PENDING_REVIEW' })
      await product('test-shell', { productType: 'EBAY_LISTING_SHELL' })
      await product('test-live', {})
      for (const productId of ['test-in-bin', 'test-live']) {
        await db.channelListing.create({ data: { productId, channel: 'EBAY', marketplace: 'IT', region: 'IT', channelMarket: 'EBAY_IT', platformAttributes: {} } as never })
      }
    })
    const after = (await get('/sidebar/counts')).body
    expect(after.catalog).toEqual({ products: before.catalog.products + 1 })
    expect(after.listings.total).toBe(before.listings.total + 1)
    expect(after.listings.byChannel.EBAY).toEqual({ total: 1, markets: { IT: 1 } })
  })
})
