/**
 * PATCH /fulfillment/carriers/:code/preferences saves only the keys the server reads or the drawer edits
 * (includeInRateShop, autoTierEnabled, requireSignature). preferCheapest / preferFastest were never read and the
 * drawer no longer offers them: the route drops them, and leaves values already stored untouched (no data deleted).
 *
 * Real SQL (PGlite with the production schema) and the real route plugin.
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

describe('PATCH /fulfillment/carriers/:code/preferences', () => {
  let app: FastifyInstance
  const patch = async (payload: object) => {
    const response = await app.inject({ method: 'PATCH', url: '/api/fulfillment/carriers/SENDCLOUD/preferences', payload })
    return { status: response.statusCode, body: JSON.parse(response.body || '{}') }
  }
  const stored = () => inside(async () => (await database.client.carrier.findFirst({ where: { code: 'SENDCLOUD' } as never }))?.preferences)

  beforeAll(async () => {
    database = await formulaDatabase()
    await inside(async () => {
      await database.client.carrier.create({ data: {
        id: 'test-carrier-sc', code: 'SENDCLOUD', name: 'Sendcloud', isActive: true,
        preferences: { preferCheapest: true, includeInRateShop: true },
      } as never })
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

  it('drops preferCheapest / preferFastest, saves the read keys, and leaves stored values alone', async () => {
    const answer = await patch({ preferFastest: true, preferCheapest: false, autoTierEnabled: false, includeInRateShop: false, requireSignature: true })
    expect(answer.status).toBe(200)
    expect(await stored()).toEqual({ preferCheapest: true, includeInRateShop: false, autoTierEnabled: false, requireSignature: true })
    expect(answer.body.preferences).toEqual(await stored())
  })

  it('a single known key merges without touching the others', async () => {
    await patch({ includeInRateShop: true })
    expect(await stored()).toEqual({ preferCheapest: true, includeInRateShop: true, autoTierEnabled: false, requireSignature: true })
  })
})
