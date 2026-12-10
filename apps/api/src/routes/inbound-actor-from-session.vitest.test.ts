/**
 * Inbound trust fix — "who did it" comes from the signed-in user, never from the request body.
 *
 * 🔴 WHAT THIS GUARDS.
 *   - Receive with a body actor / receivedById of someone else → the receipt and the shipment name the signed-in user.
 *   - Scrap at QC with a body actor of someone else → the supplier problem it writes names the signed-in user.
 *   - CONTROL: without a session (coarse API key) the body is still ignored and the service's system label is used.
 *
 * Real PostgreSQL in-process (PGlite), the real fulfilment routes through Fastify inject. Every id is invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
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

import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

const BUSINESS = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const scoped = <T>(work: () => Promise<T>) => withWorkspace(BUSINESS, work)
const db = () => database.client
const SIGNED_IN = 'user-signed-in'
const SOMEONE_ELSE = 'someone-else'
let app: FastifyInstance
const id = { warehouse: 'ia-wh', location: 'ia-loc', product: 'ia-product' }

beforeAll(async () => {
  database = await formulaDatabase()
  await scoped(async () => {
    await db().warehouse.create({ data: { id: id.warehouse, code: 'IA-MAIN', name: 'Test main', isDefault: true } as never })
    await db().stockLocation.create({ data: { id: id.location, code: 'IA-MAIN', name: 'Test main', type: 'WAREHOUSE', warehouseId: id.warehouse } as never })
    await db().product.create({ data: { id: id.product, sku: 'SKU-IA', name: 'Test jacket', basePrice: 20 } as never })
  })
  app = Fastify()
  // What the session hook leaves on the request in production; no header = no session (coarse API key).
  app.addHook('onRequest', async (request) => {
    const user = request.headers['x-test-user']
    if (typeof user === 'string' && user) request.authUser = { id: user, roleKeys: [], permissionsVersion: 1 } as never
  })
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(BUSINESS, done) })
  await app.register((await import('./fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() }, 60_000)

const post = (url: string, payload: Record<string, unknown>, user?: string) =>
  app.inject({ method: 'POST', url, payload, headers: user ? { 'x-test-user': user } : {} })

async function supplierShipment(key: string, line: { quantityReceived?: number; quantityHeld?: number } = {}) {
  return scoped(() => db().inboundShipment.create({
    data: {
      id: `ia-${key}`, type: 'SUPPLIER', status: 'ARRIVED', warehouseId: id.warehouse, reference: `TEST-${key}`,
      items: { create: [{
        id: `ia-${key}-item`, productId: id.product, sku: 'SKU-IA', quantityExpected: 5,
        quantityReceived: line.quantityReceived ?? 0,
        ...(line.quantityHeld ? { quantityHeld: line.quantityHeld, qcStatus: 'HOLD' } : {}),
      }] },
    } as never,
  }))
}
const receipts = (key: string) => scoped(() => db().inboundReceipt.findMany({ where: { inboundShipmentItemId: `ia-${key}-item` } }))
const shipment = (key: string) => scoped(() => db().inboundShipment.findUnique({ where: { id: `ia-${key}` } }))

describe('Inbound actions name the signed-in user, never the body', () => {
  it('🔴 receive: body actor + receivedById of someone else → receipt and shipment name the signed-in user', async () => {
    await supplierShipment('recv')
    const res = await post('/api/fulfillment/inbound/ia-recv/receive', {
      items: [{ itemId: 'ia-recv-item', quantityReceived: 2 }], actor: SOMEONE_ELSE, receivedById: SOMEONE_ELSE,
    }, SIGNED_IN)
    expect(res.statusCode, res.body).toBe(200)
    const rows = await receipts('recv')
    expect(rows).toHaveLength(1)
    expect(rows[0].receivedBy).toBe(SIGNED_IN)
    expect((await shipment('recv'))?.receivedById).toBe(SIGNED_IN)
  })

  it('🔴 receive without a session: the body is still ignored, the system label is used', async () => {
    await supplierShipment('anon')
    const res = await post('/api/fulfillment/inbound/ia-anon/receive', {
      items: [{ itemId: 'ia-anon-item', quantityReceived: 1 }], actor: SOMEONE_ELSE, receivedById: SOMEONE_ELSE,
    })
    expect(res.statusCode, res.body).toBe(200)
    const rows = await receipts('anon')
    expect(rows[0].receivedBy).toBe('inbound-receive')
    expect((await shipment('anon'))?.receivedById ?? null).toBeNull()
  })

  it('🔴 scrap: body actor of someone else → the supplier problem names the signed-in user', async () => {
    await supplierShipment('scrap', { quantityReceived: 2, quantityHeld: 2 })
    const res = await post('/api/fulfillment/inbound/ia-scrap/items/ia-scrap-item/scrap', {
      reason: 'Torn seam', actor: SOMEONE_ELSE, from: 'HELD', quantity: 1,
    }, SIGNED_IN)
    expect(res.statusCode, res.body).toBe(200)
    const problems = await scoped(() => db().inboundDiscrepancy.findMany({ where: { inboundShipmentId: 'ia-scrap' } }))
    expect(problems.length).toBeGreaterThan(0)
    expect(problems.every((p: { reportedBy: string | null }) => p.reportedBy === SIGNED_IN)).toBe(true)
  })
})
