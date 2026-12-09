/**
 * Outbound T3 (S3 / D6) — GET /api/fulfillment/outbound/analytics tells the truth: cost totals split by where each cost
 * came from (Shipment.costSource), the Sendcloud part marked as an estimate, how many shipped shipments carry a cost,
 * the leaderboard by the signed-in user's name, and a shipment in the bin left out.
 *
 * Real SQL (PGlite with the production schema) and the real route plugin; fake ids only.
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
const HOUR = 3_600_000

describe('Outbound T3 — analytics: cost by source, Sendcloud estimated, coverage, names', () => {
  let app: FastifyInstance

  beforeAll(async () => {
    database = await formulaDatabase()
    await inside(async () => {
      await database.client.userProfile.create({ data: { id: 'test-user-anna', email: 'anna@example.test', displayName: 'Anna Test' } as never })
      const shipped = new Date(Date.now() - 2 * HOUR)
      const make = async (key: string, data: Record<string, unknown>) => {
        await database.client.order.create({
          data: {
            id: `test-order-${key}`, channel: 'EBAY', channelOrderId: `TEST-${key}`, marketplace: 'IT', status: 'SHIPPED', currencyCode: 'EUR',
            totalPrice: '20.00', customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: {}, purchaseDate: new Date(Date.now() - 30 * HOUR),
          } as never,
        })
        await database.client.shipment.create({
          data: { orderId: `test-order-${key}`, status: 'SHIPPED', shippedAt: shipped, currencyCode: 'EUR', ...data } as never,
        })
      }
      await make('bs', { carrierCode: 'AMAZON_BUY_SHIPPING', costCents: 550, costSource: 'BUY_SHIPPING_QUOTE', packedBy: 'test-user-anna', packedAt: shipped })
      await make('sc1', { carrierCode: 'SENDCLOUD', costCents: 490, costSource: 'SENDCLOUD_ESTIMATE', pickedBy: 'test-user-anna' })
      await make('sc2', { carrierCode: 'SENDCLOUD', costCents: 510, costSource: 'SENDCLOUD_ESTIMATE', packedBy: 'legacy free text' })
      await make('old', { carrierCode: 'SENDCLOUD', costCents: 700, costSource: null })
      await make('none', { carrierCode: 'MANUAL' })
      await make('bin', { carrierCode: 'SENDCLOUD', costCents: 9900, costSource: 'SENDCLOUD_ESTIMATE', deletedAt: new Date(), packedBy: 'test-user-anna' })
    })
    app = Fastify()
    app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(business, done) })
    const { default: fulfillmentRoutes } = await import('./fulfillment.routes.js')
    await app.register(fulfillmentRoutes, { prefix: '/api' })
    await app.ready()
  }, 180_000)

  afterAll(async () => {
    await app?.close()
    await database?.close()
  })

  it('splits cost by source, marks the Sendcloud part estimated, counts coverage, leaves the bin out', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/fulfillment/outbound/analytics?days=7' })
    expect(response.statusCode).toBe(200)
    const body = JSON.parse(response.body)
    expect(body.totals).toEqual({ shipped: 5, totalCostCents: 2250, avgCostCents: 563 })
    expect(body.cost).toEqual({
      bySource: [
        { source: 'SENDCLOUD_ESTIMATE', count: 2, totalCostCents: 1000, estimated: true },
        { source: 'UNKNOWN', count: 1, totalCostCents: 700, estimated: false },
        { source: 'BUY_SHIPPING_QUOTE', count: 1, totalCostCents: 550, estimated: false },
      ],
      estimatedCostCents: 1000,
      estimated: true,
      coverage: { withCost: 4, total: 5 },
    })
    const carriers = Object.fromEntries(body.byCarrier.map((c: { carrierCode: string }) => [c.carrierCode, c]))
    expect(carriers.SENDCLOUD).toMatchObject({ count: 3, totalCostCents: 1700, estimated: true })
    expect(carriers.AMAZON_BUY_SHIPPING).toMatchObject({ count: 1, totalCostCents: 550, estimated: false })
    expect(carriers.MANUAL).toMatchObject({ count: 1, totalCostCents: 0, estimated: false })
  })

  it('the leaderboard names the signed-in user; an old free-text value has no name', async () => {
    const body = JSON.parse((await app.inject({ method: 'GET', url: '/api/fulfillment/outbound/analytics?days=7' })).body)
    expect(body.byPicker).toEqual([
      expect.objectContaining({ operator: 'test-user-anna', name: 'Anna Test', count: 2 }),
      expect.objectContaining({ operator: 'legacy free text', name: null, count: 1 }),
    ])
  })
})
