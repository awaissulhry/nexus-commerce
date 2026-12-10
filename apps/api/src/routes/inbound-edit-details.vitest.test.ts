/**
 * Inbound A5 PR 1 — a shipment's details and a line's expected quantity can be edited after create (issue 14).
 *
 * 🔴 WHAT THIS GUARDS.
 *   - N1 PATCH /fulfillment/inbound/:id edits details, bumps the version, writes one 'details' history row with only
 *     what changed and the user; the shipment read shows it in `history`.
 *   - An old version → 409 VERSION_MOVED and nothing written; a closed or binned shipment → 409 NOT_EDITABLE.
 *   - N2 PATCH …/items/:itemId edits expected qty with a history row; below received → 409 BELOW_RECEIVED; above what
 *     the PO line still has open (the PO line is covered once, A3) → 409 OVER_PO.
 *   - Claude's update-inbound-shipment (details) runs the same service: same checks, a 'details' row from 'claude'.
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
import { SUPPLY_CHANGE_TOOLS } from '../services/agents/tools/supply.tools.js'

const BUSINESS = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const scoped = <T>(work: () => Promise<T>) => withWorkspace(BUSINESS, work)
const db = () => database.client
let app: FastifyInstance
const USER = 'ed-user'

beforeAll(async () => {
  database = await formulaDatabase()
  await db().userProfile.create({ data: { id: USER, displayName: 'Edit tester', email: 'ed@test.invalid' } as never })
  await scoped(async () => {
    await db().warehouse.create({ data: { id: 'ed-wh', code: 'ED-MAIN', name: 'Test main', isDefault: true } as never })
    await db().supplier.create({ data: { id: 'ed-sup', name: 'Test supplier' } as never })
    await db().product.create({ data: { id: 'ed-p', sku: 'ED-1', name: 'Test product', basePrice: 10 } as never })
    await db().purchaseOrder.create({
      data: { id: 'ed-po', poNumber: 'TEST-PO-ED', supplierId: 'ed-sup', status: 'SUBMITTED', items: { create: [{ id: 'ed-poi', productId: 'ed-p', sku: 'ED-1', quantityOrdered: 10 }] } } as never,
    })
    await db().inboundShipment.create({
      data: {
        id: 'ed-s', type: 'SUPPLIER', status: 'SUBMITTED', warehouseId: 'ed-wh', purchaseOrderId: 'ed-po', reference: 'TEST-ED', version: 3,
        items: { create: [{ id: 'ed-line', productId: 'ed-p', sku: 'ED-1', quantityExpected: 6, quantityReceived: 2, purchaseOrderItemId: 'ed-poi' }] },
      } as never,
    })
    // The PO's other shipment covers 3 of the 10, so this line may expect at most 7.
    await db().inboundShipment.create({
      data: {
        id: 'ed-other', type: 'SUPPLIER', status: 'SUBMITTED', warehouseId: 'ed-wh', purchaseOrderId: 'ed-po', reference: 'TEST-ED-2',
        items: { create: [{ id: 'ed-other-line', productId: 'ed-p', sku: 'ED-1', quantityExpected: 3, purchaseOrderItemId: 'ed-poi' }] },
      } as never,
    })
    await db().inboundShipment.create({ data: { id: 'ed-closed', type: 'SUPPLIER', status: 'CLOSED', warehouseId: 'ed-wh', reference: 'TEST-ED-C' } as never })
    await db().inboundShipment.create({ data: { id: 'ed-bin', type: 'SUPPLIER', status: 'DRAFT', warehouseId: 'ed-wh', reference: 'TEST-ED-B', deletedAt: new Date() } as never })
  })
  app = Fastify()
  app.addHook('onRequest', async (request) => { request.authUser = { id: USER, roleKeys: [], permissionsVersion: 1 } as never })
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(BUSINESS, done) })
  await app.register((await import('./fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() }, 60_000)

const patch = (url: string, payload: Record<string, unknown>) => app.inject({ method: 'PATCH', url, payload })
const shipment = (id: string) => scoped(() => db().inboundShipment.findUnique({ where: { id }, include: { items: true } }))
const rows = (id: string, action: string) =>
  scoped(() => db().auditLog.findMany({ where: { entityType: 'InboundShipment', entityId: id, action }, orderBy: { createdAt: 'asc' } }))

describe('Inbound A5 — edit details and expected qty', () => {
  it('🔴 N1 edits the details, bumps the version and writes one history row with only what changed', async () => {
    const res = await patch('/api/fulfillment/inbound/ed-s', { expectedVersion: 3, carrierCode: ' BRT ', trackingNumber: 'TRK-1', expectedAt: '2026-12-20', reference: 'TEST-ED' })
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json()).toMatchObject({ version: 4, changed: ['carrierCode', 'trackingNumber', 'expectedAt'] })
    expect(await shipment('ed-s')).toMatchObject({ carrierCode: 'BRT', trackingNumber: 'TRK-1', version: 4 })
    const [row] = await rows('ed-s', 'details')
    expect(row).toMatchObject({ userId: USER, before: { carrierCode: null, trackingNumber: null, expectedAt: null }, metadata: { source: 'page' } })
    expect(row.after).toMatchObject({ carrierCode: 'BRT', trackingNumber: 'TRK-1' })
    const read = await app.inject({ method: 'GET', url: '/api/fulfillment/inbound/ed-s' })
    expect(read.json().history[0]).toMatchObject({ action: 'details', by: { id: USER, name: 'Edit tester' } })
  })

  it('🔴 an old version, a closed and a binned shipment are refused and nothing is written', async () => {
    const old = await patch('/api/fulfillment/inbound/ed-s', { expectedVersion: 3, carrierCode: 'DHL' })
    expect(old.statusCode).toBe(409)
    expect(old.json()).toMatchObject({ code: 'VERSION_MOVED', version: 4 })
    expect((await shipment('ed-s'))?.carrierCode).toBe('BRT')
    expect((await patch('/api/fulfillment/inbound/ed-closed', { expectedVersion: 1, notes: 'x' })).json()).toMatchObject({ code: 'NOT_EDITABLE' })
    expect((await patch('/api/fulfillment/inbound/ed-bin', { expectedVersion: 1, notes: 'x' })).json()).toMatchObject({ code: 'NOT_EDITABLE' })
    expect((await patch('/api/fulfillment/inbound/ed-none', { expectedVersion: 1, notes: 'x' })).statusCode).toBe(404)
    expect((await patch('/api/fulfillment/inbound/ed-s', { carrierCode: 'DHL' })).statusCode).toBe(400)
    expect(await rows('ed-s', 'details')).toHaveLength(1)
  })

  it('🔴 N2 edits expected qty within what the PO line has open; below received or over the PO is refused', async () => {
    const below = await patch('/api/fulfillment/inbound/ed-s/items/ed-line', { expectedVersion: 4, quantityExpected: 1 })
    expect(below.statusCode).toBe(409)
    expect(below.json()).toMatchObject({ code: 'BELOW_RECEIVED', received: 2 })
    const over = await patch('/api/fulfillment/inbound/ed-s/items/ed-line', { expectedVersion: 4, quantityExpected: 8 })
    expect(over.statusCode).toBe(409)
    expect(over.json()).toMatchObject({ code: 'OVER_PO', open: 7 })
    expect((await shipment('ed-s'))?.items[0].quantityExpected).toBe(6)

    const ok = await patch('/api/fulfillment/inbound/ed-s/items/ed-line', { expectedVersion: 4, quantityExpected: 7 })
    expect(ok.statusCode, ok.body).toBe(200)
    expect(ok.json()).toMatchObject({ version: 5, quantityExpected: 7 })
    expect((await shipment('ed-s'))?.items[0].quantityExpected).toBe(7)
    const [row] = await rows('ed-s', 'expected-qty')
    expect(row).toMatchObject({ userId: USER, before: { itemId: 'ed-line', quantityExpected: 6 }, after: { quantityExpected: 7 } })
  })

  it("🔴 Claude's update-inbound-shipment edits details through the same service and history", async () => {
    const tool = SUPPLY_CHANGE_TOOLS.find((t) => t.name === 'update-inbound-shipment')!
    const ctx = { userId: USER, can: () => true } as never
    const done = await scoped(() => tool.execute({ action: 'details', shipmentId: 'ed-s', notes: 'Pallets on Monday' } as never, ctx))
    expect(done.ok, JSON.stringify(done)).toBe(true)
    expect((await shipment('ed-s'))).toMatchObject({ notes: 'Pallets on Monday', version: 6 })
    const written = await rows('ed-s', 'details')
    expect(written).toHaveLength(2)
    expect(written[1]).toMatchObject({ userId: USER, after: { notes: 'Pallets on Monday' }, metadata: { source: 'claude' } })
    const closed = await scoped(() => tool.execute({ action: 'details', shipmentId: 'ed-closed', notes: 'x' } as never, ctx))
    expect(closed.ok).toBe(false)
  })
})
