/**
 * Inbound A4 PR 3 — every inbound write route sends one live event after it succeeds, and none when it refuses.
 *
 * 🔴 WHAT THIS GUARDS. Before, 10 write routes changed a shipment and sent nothing, so a second open screen stayed
 * stale until a reload: transition, photos, attachments, problem create / status / bulk status, bin, restore,
 * hard delete (costs already sent one from setInboundCosts). A close (also through transition) still sends exactly one event (closeShipment's own), not two.
 * The upload-photo route needs Cloudinary; it sends the same 'photos' event as the photos route tested here.
 *
 * Real PostgreSQL in-process (PGlite), the real fulfilment routes through Fastify inject; the event bus is spied.
 * Every id is invented.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() }, redis: { connection: null },
  }
})
const published = vi.hoisted(() => [] as Array<{ type: string; shipmentId?: string; reason?: string }>)
vi.mock('../services/inbound-events.service.js', () => ({
  publishInboundEvent: (event: { type: string; shipmentId?: string; reason?: string }) => { published.push(event) },
  subscribeInboundEvents: () => () => {},
}))

import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

const BUSINESS = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const scoped = <T>(work: () => Promise<T>) => withWorkspace(BUSINESS, work)
const db = () => database.client
let app: FastifyInstance

beforeAll(async () => {
  database = await formulaDatabase()
  await db().userProfile.create({ data: { id: 'le-user', displayName: 'Test user', email: 'le@test.invalid' } as never })
  await scoped(async () => {
    await db().warehouse.create({ data: { id: 'le-wh', code: 'LE-MAIN', name: 'Test main', isDefault: true } as never })
    await db().stockLocation.create({ data: { id: 'le-loc', code: 'LE-MAIN', name: 'Test main', type: 'WAREHOUSE', warehouseId: 'le-wh' } as never })
    await db().product.create({ data: { id: 'le-p', sku: 'LE-1', name: 'Test product', basePrice: 10 } as never })
    for (const [id, status] of [['le-a', 'DRAFT'], ['le-b', 'DRAFT'], ['le-c', 'DRAFT'], ['le-r', 'RECEIVED']] as const) {
      await db().inboundShipment.create({
        data: {
          id, type: 'SUPPLIER', status, warehouseId: 'le-wh', reference: `TEST-${id}`,
          items: { create: [{ id: `${id}-line`, productId: 'le-p', sku: 'LE-1', quantityExpected: 2, ...(status === 'RECEIVED' ? { quantityReceived: 2, quantityPassed: 2, qcStatus: 'PASS' } : {}) }] },
        } as never,
      })
    }
  })
  app = Fastify()
  app.addHook('onRequest', async (request) => { request.authUser = { id: 'le-user', roleKeys: [], permissionsVersion: 1 } as never })
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(BUSINESS, done) })
  await app.register((await import('./fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() }, 60_000)
beforeEach(() => { published.length = 0 })

const call = (method: 'POST' | 'PATCH', url: string, payload: Record<string, unknown> = {}) => app.inject({ method, url, payload })
const only = () => published.map(({ type, shipmentId, reason }) => ({ type, shipmentId, ...(reason ? { reason } : {}) }))

describe('Inbound A4 — live events from every write route', () => {
  it('🔴 costs, photos and attachments each send one updated event with their reason', async () => {
    expect((await call('PATCH', '/api/fulfillment/inbound/le-a/costs', { shippingCostCents: 500 })).statusCode).toBe(200)
    expect(only()).toEqual([{ type: 'inbound.updated', shipmentId: 'le-a', reason: 'costs' }])
    published.length = 0
    expect((await call('POST', '/api/fulfillment/inbound/le-a/items/le-a-line/photos', { url: 'https://example.invalid/p.jpg' })).statusCode).toBe(200)
    expect(only()).toEqual([{ type: 'inbound.updated', shipmentId: 'le-a', reason: 'photos' }])
    published.length = 0
    expect((await call('POST', '/api/fulfillment/inbound/le-a/attachments', { kind: 'INVOICE', url: 'https://example.invalid/i.pdf' })).statusCode).toBe(200)
    expect(only()).toEqual([{ type: 'inbound.updated', shipmentId: 'le-a', reason: 'attachment' }])
  })

  it('🔴 a refused write sends nothing', async () => {
    expect((await call('PATCH', '/api/fulfillment/inbound/le-none/costs', { shippingCostCents: 1 })).statusCode).toBe(404)
    expect((await call('POST', '/api/fulfillment/inbound/le-a/transition', { status: 'RECEIVED' })).statusCode).toBe(409)
    expect((await call('POST', '/api/fulfillment/inbound/le-a/attachments', { url: 'x' })).statusCode).toBe(400)
    expect(published).toEqual([])
  })

  it('🔴 a transition sends updated; a cancel sends cancelled; a close through transition sends one event only', async () => {
    expect((await call('POST', '/api/fulfillment/inbound/le-a/transition', { status: 'SUBMITTED' })).statusCode).toBe(200)
    expect(only()).toEqual([{ type: 'inbound.updated', shipmentId: 'le-a', reason: 'transition' }])
    published.length = 0
    expect((await call('POST', '/api/fulfillment/inbound/le-b/transition', { status: 'CANCELLED' })).statusCode).toBe(200)
    expect(only()).toEqual([{ type: 'inbound.cancelled', shipmentId: 'le-b' }])
    published.length = 0
    const closed = await call('POST', '/api/fulfillment/inbound/le-r/transition', { status: 'CLOSED' })
    expect(closed.statusCode, closed.body).toBe(200)
    expect(only()).toEqual([{ type: 'inbound.updated', shipmentId: 'le-r', reason: 'closed' }])
  })

  it('🔴 a problem create, a status change and a bulk status change each send one discrepancy event', async () => {
    const created = await call('POST', '/api/fulfillment/inbound/le-a/discrepancies', { reasonCode: 'DAMAGED', itemId: 'le-a-line', quantityImpact: 1 })
    expect(created.statusCode, created.body).toBe(200)
    expect(only()).toEqual([{ type: 'inbound.discrepancy', shipmentId: 'le-a' }])
    const did = created.json().id as string
    published.length = 0
    expect((await call('PATCH', `/api/fulfillment/inbound/discrepancies/${did}`, { status: 'ACKNOWLEDGED', fromStatus: 'REPORTED' })).statusCode).toBe(200)
    expect(only()).toEqual([{ type: 'inbound.discrepancy', shipmentId: 'le-a' }])
    published.length = 0
    expect((await call('PATCH', `/api/fulfillment/inbound/discrepancies/${did}`, { status: 'DISPUTED', fromStatus: 'REPORTED' })).statusCode).toBe(409)
    expect(published).toEqual([])
    const bulk = await call('POST', '/api/fulfillment/inbound/discrepancies/bulk-status', { status: 'DISPUTED', rows: [{ id: did, fromStatus: 'ACKNOWLEDGED' }] })
    expect(bulk.statusCode, bulk.body).toBe(200)
    expect(only()).toEqual([{ type: 'inbound.discrepancy', shipmentId: 'le-a' }])
  })

  it('🔴 bin, restore and hard delete send one updated event per shipment changed; the answers keep their shape', async () => {
    const binned = await call('POST', '/api/fulfillment/inbound/bulk-soft-delete', { ids: ['le-c', 'le-none'] })
    expect(binned.json()).toEqual({ ok: true, changed: 1, skipped: 0 }) // an unknown id is not counted (as before)
    expect(only()).toEqual([{ type: 'inbound.updated', shipmentId: 'le-c', reason: 'bin' }])
    published.length = 0
    expect((await call('POST', '/api/fulfillment/inbound/bulk-restore', { ids: ['le-c'] })).json()).toEqual({ ok: true, changed: 1, skipped: 0 })
    expect(only()).toEqual([{ type: 'inbound.updated', shipmentId: 'le-c', reason: 'restore' }])
    published.length = 0
    await call('POST', '/api/fulfillment/inbound/bulk-soft-delete', { ids: ['le-c'] })
    published.length = 0
    const purged = await call('POST', '/api/fulfillment/inbound/bulk-hard-delete', { ids: ['le-c'] })
    expect(purged.json()).toEqual({ ok: true, purged: 1, skipped: 0, dependents: { inboundShipments: 1 } })
    expect(only()).toEqual([{ type: 'inbound.updated', shipmentId: 'le-c', reason: 'deleted' }])
    published.length = 0
    expect((await call('POST', '/api/fulfillment/inbound/bulk-restore', { ids: ['le-a'] })).json()).toEqual({ ok: true, changed: 0, skipped: 1 })
    expect(published).toEqual([])
  })
})
