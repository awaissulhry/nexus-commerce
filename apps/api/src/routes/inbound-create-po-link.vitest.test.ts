/**
 * IB-2 — Inbound create / status fixes (ISR v2).
 *
 * 🔴 WHAT THIS GUARDS.
 *   - IB-2a: create with a SENT PO → 409 EXPECTED_EXISTS naming its expected shipment; no second shipment, so the PO's
 *     units are expected once. A PO not sent → 400 PO_NOT_SENT. A line over its PO line's open units → 409 OVER_PO.
 *     createdById = the signed-in user, never the body.
 *   - IB-2b: Mark arrived stamps arrivedAt (kept when already set).
 *   - IB-2c: the late-shipment sweep writes one 'late-flag' history row with its flag, and only once.
 *
 * Real PostgreSQL in-process (PGlite), the real routes through Fastify inject. Every id is invented.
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

import { readFileSync } from 'node:fs'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

const BUSINESS = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const scoped = <T>(work: () => Promise<T>) => withWorkspace(BUSINESS, work)
const db = () => database.client
const SIGNED_IN = 'user-signed-in'
let app: FastifyInstance
const id = { warehouse: 'ic-wh', location: 'ic-loc', product: 'ic-product' }

beforeAll(async () => {
  database = await formulaDatabase()
  await scoped(async () => {
    await db().warehouse.create({ data: { id: id.warehouse, code: 'IC-MAIN', name: 'Test main', isDefault: true } as never })
    await db().stockLocation.create({ data: { id: id.location, code: 'IC-MAIN', name: 'Test main', type: 'WAREHOUSE', warehouseId: id.warehouse } as never })
    await db().product.create({ data: { id: id.product, sku: 'SKU-IC', name: 'Test jacket', basePrice: 20 } as never })
  })
  app = Fastify()
  app.addHook('onRequest', async (request) => {
    const user = request.headers['x-test-user']
    if (typeof user === 'string' && user) request.authUser = { id: user, roleKeys: [], permissionsVersion: 1 } as never
  })
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(BUSINESS, done) })
  await app.register((await import('./fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() }, 60_000)

const post = (url: string, payload: Record<string, unknown>) => app.inject({ method: 'POST', url, payload, headers: { 'x-test-user': SIGNED_IN } })

async function po(key: string, status: string, ordered = 6) {
  return scoped(() => db().purchaseOrder.create({
    data: {
      id: `ic-po-${key}`, poNumber: `TEST-PO-IC-${key}`, status, warehouseId: id.warehouse,
      items: { create: [{ id: `ic-poi-${key}`, productId: id.product, sku: 'SKU-IC', quantityOrdered: ordered, unitCostCents: 500, lineOrder: 0 }] },
    } as never,
  }))
}
const shipmentsOf = (poId: string) => scoped(() => db().inboundShipment.findMany({ where: { purchaseOrderId: poId, deletedAt: null } }))

describe('IB-2a — create never makes a second shipment for a sent PO', () => {
  it('🔴 sent PO → 409 EXPECTED_EXISTS with its expected shipment; still exactly one shipment', async () => {
    await po('sent', 'SUBMITTED')
    const res = await post('/api/fulfillment/inbound', { type: 'SUPPLIER', purchaseOrderId: 'ic-po-sent', items: [{ sku: 'SKU-IC', productId: id.product, quantityExpected: 6, purchaseOrderItemId: 'ic-poi-sent' }] })
    expect(res.statusCode, res.body).toBe(409)
    const body = res.json()
    expect(body.code).toBe('EXPECTED_EXISTS')
    const ships = await shipmentsOf('ic-po-sent')
    expect(ships).toHaveLength(1)
    expect(body.shipmentId).toBe(ships[0].id)
    // Asked again: the same shipment, still one.
    const again = await post('/api/fulfillment/inbound', { type: 'SUPPLIER', purchaseOrderId: 'ic-po-sent' })
    expect([again.statusCode, again.json().shipmentId]).toEqual([409, ships[0].id])
    expect(await shipmentsOf('ic-po-sent')).toHaveLength(1)
  })

  it('🔴 PO not sent → 400 PO_NOT_SENT, nothing made', async () => {
    await po('draft', 'DRAFT')
    const res = await post('/api/fulfillment/inbound', { type: 'SUPPLIER', purchaseOrderId: 'ic-po-draft' })
    expect([res.statusCode, res.json().code]).toEqual([400, 'PO_NOT_SENT'])
    expect(await shipmentsOf('ic-po-draft')).toHaveLength(0)
  })

  it('🔴 a line over its PO line\'s open units → 409 OVER_PO; within → made, createdById from the session', async () => {
    await po('over', 'SUBMITTED', 6) // its expected shipment covers all 6 once ensured
    await post('/api/fulfillment/inbound', { type: 'SUPPLIER', purchaseOrderId: 'ic-po-over' })
    const over = await post('/api/fulfillment/inbound', { type: 'SUPPLIER', items: [{ sku: 'SKU-IC', productId: id.product, quantityExpected: 1, purchaseOrderItemId: 'ic-poi-over' }] })
    expect([over.statusCode, over.json().code, over.json().open]).toEqual([409, 'OVER_PO', 0])

    const plain = await post('/api/fulfillment/inbound', { type: 'SUPPLIER', reference: 'TEST-IC-PLAIN', createdById: 'someone-else', items: [{ sku: 'SKU-IC', productId: id.product, quantityExpected: 3 }] })
    expect(plain.statusCode, plain.body).toBe(200)
    expect(plain.json().createdById).toBe(SIGNED_IN)
  })
})

describe('IB-2b — Mark arrived stamps the arrival', () => {
  it('🔴 IN_TRANSIT → ARRIVED sets arrivedAt; a date already set is kept', async () => {
    const fresh = await scoped(() => db().inboundShipment.create({ data: { id: 'ic-arr', type: 'SUPPLIER', status: 'IN_TRANSIT', warehouseId: id.warehouse } as never }))
    const set = new Date('2026-11-02T08:00:00Z')
    await scoped(() => db().inboundShipment.create({ data: { id: 'ic-arr-kept', type: 'SUPPLIER', status: 'IN_TRANSIT', warehouseId: id.warehouse, arrivedAt: set } as never }))
    expect(fresh.arrivedAt).toBeNull()
    const res = await post('/api/fulfillment/inbound/ic-arr/transition', { status: 'ARRIVED' })
    expect(res.statusCode, res.body).toBe(200)
    const after = await scoped(() => db().inboundShipment.findUniqueOrThrow({ where: { id: 'ic-arr' } }))
    expect(after.status).toBe('ARRIVED')
    expect(after.arrivedAt).not.toBeNull()
    expect((await post('/api/fulfillment/inbound/ic-arr-kept/transition', { status: 'ARRIVED' })).statusCode).toBe(200)
    expect((await scoped(() => db().inboundShipment.findUniqueOrThrow({ where: { id: 'ic-arr-kept' } }))).arrivedAt?.toISOString()).toBe(set.toISOString())
  })
})

describe('IB-2c — a late flag is one history row', () => {
  it('🔴 the sweep flags a late shipment with one late-flag row; a second sweep adds nothing', async () => {
    await scoped(() => db().inboundShipment.create({ data: { id: 'ic-late', type: 'SUPPLIER', status: 'IN_TRANSIT', warehouseId: id.warehouse, expectedAt: new Date(Date.now() - 10 * 86400_000) } as never }))
    const { runLateShipmentFlagSweep } = await import('../jobs/late-shipment-flag.job.js')
    await scoped(() => runLateShipmentFlagSweep())
    await scoped(() => runLateShipmentFlagSweep())
    const rows = await scoped(() => db().auditLog.findMany({ where: { entityType: 'InboundShipment', entityId: 'ic-late', action: 'late-flag' } }))
    expect(rows).toHaveLength(1)
    expect(rows[0].after).toMatchObject({ daysLate: 10 })
    const flags = await scoped(() => db().inboundDiscrepancy.findMany({ where: { inboundShipmentId: 'ic-late', reasonCode: 'LATE_ARRIVAL' } }))
    expect(flags).toHaveLength(1)
  })
})

describe('IB-5 — a create tap has one key: a retry never makes a second shipment', () => {
  const tap = (key: string, reference: string) => ({ type: 'SUPPLIER', reference, idempotencyKey: key, items: [{ sku: 'SKU-IC', productId: id.product, quantityExpected: 2 }] })
  const made = (reference: string) => scoped(() => db().inboundShipment.count({ where: { reference } }))

  // The test database is built from schema.prisma, which cannot hold a partial unique index: apply the migration's own.
  beforeAll(async () => {
    const sql = readFileSync(new URL('../../../../packages/database/prisma/migrations/20261214h_inbound_create_key/migration.sql', import.meta.url), 'utf8')
    const index = sql.slice(sql.indexOf('CREATE UNIQUE INDEX'))
    expect(index).toContain('WHERE "createKey" IS NOT NULL')
    await database.db.exec(index)
  })

  it('🔴 the same key again (first answer lost) returns the first shipment; one row', async () => {
    const first = await post('/api/fulfillment/inbound', tap('tap-ib5-a', 'TEST-IB5-A'))
    expect(first.statusCode, first.body).toBe(200)
    const retry = await post('/api/fulfillment/inbound', tap('tap-ib5-a', 'TEST-IB5-A'))
    expect(retry.statusCode, retry.body).toBe(200)
    expect(retry.json().id).toBe(first.json().id)
    expect(retry.json().items).toHaveLength(1)
    expect(await made('TEST-IB5-A')).toBe(1)
  })

  it('🔴 two tries with one key at the same moment: one shipment, both answers name it', async () => {
    const [a, b] = await Promise.all([
      post('/api/fulfillment/inbound', tap('tap-ib5-b', 'TEST-IB5-B')),
      post('/api/fulfillment/inbound', tap('tap-ib5-b', 'TEST-IB5-B')),
    ])
    expect([a.statusCode, b.statusCode]).toEqual([200, 200])
    expect(a.json().id).toBe(b.json().id)
    expect(await made('TEST-IB5-B')).toBe(1)
  })

  it('🔴 a new tap (new key) makes a new shipment; no key keeps the old behaviour', async () => {
    await post('/api/fulfillment/inbound', tap('tap-ib5-c1', 'TEST-IB5-C'))
    await post('/api/fulfillment/inbound', tap('tap-ib5-c2', 'TEST-IB5-C'))
    const noKey = { type: 'SUPPLIER', reference: 'TEST-IB5-C', items: [] }
    await post('/api/fulfillment/inbound', noKey)
    await post('/api/fulfillment/inbound', noKey)
    expect(await made('TEST-IB5-C')).toBe(4)
  })
})
