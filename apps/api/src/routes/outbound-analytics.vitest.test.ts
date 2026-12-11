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
      await database.client.userProfile.create({ data: { id: 'test-user-noname', email: 'noname@example.test' } as never })
      await database.client.userProfile.create({ data: { id: 'test-user-mailname', email: 'mail@example.test', displayName: 'mail@example.test' } as never })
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
      await make('nn', { carrierCode: 'MANUAL', packedBy: 'test-user-noname' })
      await make('mn', { carrierCode: 'MANUAL', packedBy: 'test-user-mailname' })
      await make('lm', { carrierCode: 'MANUAL', packedBy: 'legacy.packer@example.test' })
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
    expect(body.totals).toEqual({ shipped: 8, totalCostCents: 2250, avgCostCents: 563 })
    expect(body.cost).toEqual({
      bySource: [
        { source: 'SENDCLOUD_ESTIMATE', count: 2, totalCostCents: 1000, estimated: true },
        { source: 'UNKNOWN', count: 1, totalCostCents: 700, estimated: false },
        { source: 'BUY_SHIPPING_QUOTE', count: 1, totalCostCents: 550, estimated: false },
      ],
      estimatedCostCents: 1000,
      estimated: true,
      coverage: { withCost: 4, total: 8 },
    })
    const carriers = Object.fromEntries(body.byCarrier.map((c: { carrierCode: string }) => [c.carrierCode, c]))
    expect(carriers.SENDCLOUD).toMatchObject({ count: 3, totalCostCents: 1700, estimated: true })
    expect(carriers.AMAZON_BUY_SHIPPING).toMatchObject({ count: 1, totalCostCents: 550, estimated: false })
    expect(carriers.MANUAL).toMatchObject({ count: 4, costCount: 0, totalCostCents: 0, avgCostCents: null, estimated: false })
    expect(carriers.SENDCLOUD).toMatchObject({ costCount: 3, avgCostCents: 567 })
  })

  it('the leaderboard names the signed-in user; an old free-text value has no name', async () => {
    const body = JSON.parse((await app.inject({ method: 'GET', url: '/api/fulfillment/outbound/analytics?days=7' })).body)
    expect(body.byPicker[0]).toEqual(expect.objectContaining({ operator: 'test-user-anna', displayName: 'Anna Test', known: true, name: 'Anna Test', count: 2 }))
    const byOperator = Object.fromEntries(body.byPicker.map((p: { operator: string }) => [p.operator, p]))
    expect(byOperator['legacy free text']).toEqual(expect.objectContaining({ displayName: null, known: false, name: null, count: 1 }))
  })

  it('ov2 B1 — never sends an e-mail address: name only, null + known:false for an unknown id, known:true without a name', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/fulfillment/outbound/analytics?days=7' })
    expect(response.statusCode).toBe(200)
    expect(response.body).not.toContain('@')
    const body = JSON.parse(response.body)
    const byOperator = Object.fromEntries(body.byPicker.map((p: { operator: string }) => [p.operator, p]))
    expect(byOperator['test-user-anna']).toMatchObject({ displayName: 'Anna Test', known: true })
    // A user with no display name: known, but no name (never the e-mail).
    expect(byOperator['test-user-noname']).toMatchObject({ displayName: null, known: true, name: null })
    // A display name that is itself an e-mail is not a name.
    expect(byOperator['test-user-mailname']).toMatchObject({ displayName: null, known: true, name: null })
    // An old free-text value shaped like an e-mail goes out as an opaque key.
    const hidden = body.byPicker.filter((p: { operator: string }) => p.operator.startsWith('hidden-'))
    expect(hidden).toEqual([expect.objectContaining({ displayName: null, known: false, name: null, count: 1 })])
    expect(body.byPicker).toHaveLength(5)
  })
})

type Carrier = { carrierCode: string; count: number; costCount: number; avgCostCents: number | null }
type Insight = { kind: 'cost' | 'reliability'; message: string; carrierCode?: string }

/**
 * A shipment with no stored cost is unknown, not €0: the per-carrier average is over the shipments that carry a cost,
 * and the cheapest-carrier insight compares only carriers with at least 5 shipments AND at least 5 known costs.
 * Each case gets its own database with 6 shipments per carrier; `cost: null` = no stored cost.
 */
function carrierSet(title: string, rows: Array<{ carrier: string; cost: number | null; late?: boolean }>, check: (body: { byCarrier: Carrier[]; insights: Insight[] }) => void) {
  describe(title, () => {
    let app: FastifyInstance

    beforeAll(async () => {
      database = await formulaDatabase()
      await inside(async () => {
        const shipped = new Date(Date.now() - 2 * HOUR)
        let n = 0
        for (const row of rows) {
          n++
          await database.client.order.create({
            data: {
              id: `test-order-set-${n}`, channel: 'EBAY', channelOrderId: `TEST-SET-${n}`, marketplace: 'IT', status: 'SHIPPED', currencyCode: 'EUR',
              totalPrice: '20.00', customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: {},
              purchaseDate: new Date(Date.now() - 30 * HOUR),
              shipByDate: new Date(shipped.getTime() + (row.late ? -HOUR : HOUR)),
            } as never,
          })
          await database.client.shipment.create({
            data: {
              orderId: `test-order-set-${n}`, status: 'SHIPPED', shippedAt: shipped, currencyCode: 'EUR', carrierCode: row.carrier,
              ...(row.cost != null ? { costCents: row.cost, costSource: 'BUY_SHIPPING_QUOTE' } : {}),
            } as never,
          })
        }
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

    it('per-carrier average over known costs; insights compare only costed carriers', async () => {
      const response = await app.inject({ method: 'GET', url: '/api/fulfillment/outbound/analytics?days=7' })
      expect(response.statusCode).toBe(200)
      check(JSON.parse(response.body))
    })
  })
}

const six = (carrier: string, cost: (i: number) => number | null, late = false) =>
  Array.from({ length: 6 }, (_, i) => ({ carrier, cost: cost(i), late }))

carrierSet(
  'Outbound analytics — MANUAL with no costs is never cheapest; reliability still fires for it',
  [
    ...six('MANUAL', () => null, true),
    ...six('SENDCLOUD', (i) => (i < 5 ? 450 : null)),
    ...six('AMAZON_BUY_SHIPPING', () => 700),
  ],
  (body) => {
    const carriers = Object.fromEntries(body.byCarrier.map((c) => [c.carrierCode, c]))
    expect(carriers.MANUAL).toMatchObject({ count: 6, costCount: 0, avgCostCents: null })
    // Partly costed: 5 of 6 carry a cost → average over the 5 (450), not over all 6 (375).
    expect(carriers.SENDCLOUD).toMatchObject({ count: 6, costCount: 5, avgCostCents: 450 })
    expect(carriers.AMAZON_BUY_SHIPPING).toMatchObject({ count: 6, costCount: 6, avgCostCents: 700 })
    const cost = body.insights.filter((i) => i.kind === 'cost')
    expect(cost).toHaveLength(1)
    expect(cost[0]).toMatchObject({ carrierCode: 'AMAZON_BUY_SHIPPING' })
    expect(cost[0].message).toContain('AMAZON_BUY_SHIPPING → SENDCLOUD')
    expect(cost.some((i) => i.message.includes('MANUAL'))).toBe(false)
    expect(body.insights.filter((i) => i.kind === 'reliability')).toEqual([
      expect.objectContaining({ carrierCode: 'MANUAL' }),
    ])
  },
)

carrierSet(
  'Outbound analytics — a carrier with fewer than 5 known costs is not compared, however cheap',
  [
    ...six('MANUAL', (i) => (i < 4 ? 100 : null)),
    ...six('SENDCLOUD', () => 450),
    ...six('AMAZON_BUY_SHIPPING', () => 700),
  ],
  (body) => {
    const carriers = Object.fromEntries(body.byCarrier.map((c) => [c.carrierCode, c]))
    expect(carriers.MANUAL).toMatchObject({ count: 6, costCount: 4, avgCostCents: 100 })
    const cost = body.insights.filter((i) => i.kind === 'cost')
    expect(cost).toHaveLength(1)
    expect(cost[0].message).toContain('AMAZON_BUY_SHIPPING → SENDCLOUD')
    expect(cost.some((i) => i.message.includes('MANUAL'))).toBe(false)
  },
)
