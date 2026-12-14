/**
 * Outbound v2 (ov2/rules-list) — PATCH and DELETE /api/fulfillment/shipping-rules/:id of a rule that no longer exists
 * answer 404 with words, never Prisma's "Invalid `prisma…` invocation" text. A rule that exists still changes.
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

describe('shipping rules — a rule that is gone', () => {
  let app: FastifyInstance

  beforeAll(async () => {
    database = await formulaDatabase()
    await withWorkspace(business, () => database.client.shippingRule.create({ data: { id: 'test-rule-1', name: 'Test rule', priority: 10 } as never }))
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

  it('PATCH of a missing rule: 404 "This rule no longer exists."', async () => {
    const response = await app.inject({ method: 'PATCH', url: '/api/fulfillment/shipping-rules/test-rule-gone', payload: { priority: 20 } })
    expect(response.statusCode).toBe(404)
    expect(response.json()).toEqual({ error: 'This rule no longer exists.' })
    expect(response.body).not.toMatch(/prisma|invocation/i)
  })

  it('DELETE of a missing rule: 404 in the same words', async () => {
    const response = await app.inject({ method: 'DELETE', url: '/api/fulfillment/shipping-rules/test-rule-gone' })
    expect(response.statusCode).toBe(404)
    expect(response.json()).toEqual({ error: 'This rule no longer exists.' })
  })

  it('a rule that exists still changes, then is deleted; a second delete is the 404', async () => {
    const patched = await app.inject({ method: 'PATCH', url: '/api/fulfillment/shipping-rules/test-rule-1', payload: { priority: 30 } })
    expect(patched.statusCode).toBe(200)
    expect(patched.json()).toMatchObject({ id: 'test-rule-1', priority: 30 })
    expect((await app.inject({ method: 'DELETE', url: '/api/fulfillment/shipping-rules/test-rule-1' })).statusCode).toBe(200)
    expect((await app.inject({ method: 'DELETE', url: '/api/fulfillment/shipping-rules/test-rule-1' })).statusCode).toBe(404)
  })
})
