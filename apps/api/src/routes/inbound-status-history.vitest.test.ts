/**
 * Inbound A4 PR 2 — every status change of an inbound shipment writes one AuditLog row, and the shipment read shows it.
 *
 * 🔴 WHAT THIS GUARDS.
 *   - A manual transition writes exactly one 'status' row (before / after, the signed-in user, source 'transition').
 *   - A refused transition writes none.
 *   - The automatic move after a receive (ARRIVED → RECEIVED) writes one row with source 'auto' and no user.
 *   - A close writes one row with source 'close' and the close note as the reason.
 *   - GET /fulfillment/inbound/:id returns `history`, newest first, with the person's display name.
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
let app: FastifyInstance
const USER = 'sh-user'

beforeAll(async () => {
  database = await formulaDatabase()
  await db().userProfile.create({ data: { id: USER, displayName: 'Sara M.', email: 'sara-sh@test.invalid' } as never })
  await scoped(async () => {
    await db().warehouse.create({ data: { id: 'sh-wh', code: 'SH-MAIN', name: 'Test main', isDefault: true } as never })
    await db().stockLocation.create({ data: { id: 'sh-loc', code: 'SH-MAIN', name: 'Test main', type: 'WAREHOUSE', warehouseId: 'sh-wh' } as never })
    await db().product.create({ data: { id: 'sh-p', sku: 'SH-1', name: 'Test product', basePrice: 10 } as never })
    await db().inboundShipment.create({ data: { id: 'sh-draft', type: 'SUPPLIER', status: 'DRAFT', warehouseId: 'sh-wh', reference: 'TEST-SH-D' } as never })
    await db().inboundShipment.create({ data: { id: 'sh-exp', type: 'SUPPLIER', status: 'SUBMITTED', warehouseId: 'sh-wh', reference: 'TEST-SH-E' } as never })
    await db().inboundShipment.create({
      data: {
        id: 'sh-arr', type: 'SUPPLIER', status: 'ARRIVED', warehouseId: 'sh-wh', reference: 'TEST-SH-A',
        items: { create: [{ id: 'sh-line', productId: 'sh-p', sku: 'SH-1', quantityExpected: 3 }] },
      } as never,
    })
  })
  app = Fastify()
  app.addHook('onRequest', async (request) => {
    request.authUser = { id: USER, roleKeys: [], permissionsVersion: 1 } as never
  })
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(BUSINESS, done) })
  await app.register((await import('./fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() }, 60_000)

const post = (url: string, payload: Record<string, unknown>) => app.inject({ method: 'POST', url, payload })
const rows = (shipmentId: string) =>
  scoped(() => db().auditLog.findMany({ where: { entityType: 'InboundShipment', entityId: shipmentId, action: 'status' }, orderBy: { createdAt: 'asc' } }))

describe('Inbound A4 — status history', () => {
  it('🔴 a manual transition writes one row with the user; a refused one writes none', async () => {
    const ok = await post('/api/fulfillment/inbound/sh-draft/transition', { status: 'SUBMITTED' })
    expect(ok.statusCode, ok.body).toBe(200)
    const refused = await post('/api/fulfillment/inbound/sh-draft/transition', { status: 'CLOSED' })
    expect(refused.statusCode).toBe(409)
    const written = await rows('sh-draft')
    expect(written).toHaveLength(1)
    expect(written[0]).toMatchObject({ userId: USER, before: { status: 'DRAFT' }, after: { status: 'SUBMITTED' }, metadata: { source: 'transition' } })
  })

  it('🔴 an expected shipment can be marked arrived at once: nobody has to say "in transit" first', async () => {
    const ok = await post('/api/fulfillment/inbound/sh-exp/transition', { status: 'ARRIVED' })
    expect(ok.statusCode, ok.body).toBe(200)
    expect(ok.json()).toMatchObject({ status: 'ARRIVED' })
    expect(ok.json().arrivedAt).toBeTruthy()
    // Pressed twice (another tab): refused in words a person reads, not in status codes.
    const again = await post('/api/fulfillment/inbound/sh-exp/transition', { status: 'ARRIVED' })
    expect(again.statusCode).toBe(409)
    expect(again.json().error).toBe('This shipment is already arrived.')
    const back = await post('/api/fulfillment/inbound/sh-exp/transition', { status: 'IN_TRANSIT' })
    expect(back.json().error).toBe('This shipment is arrived now. It cannot be set to in transit.')
  })

  it('🔴 the automatic move after a receive writes one row with source auto', async () => {
    const res = await post('/api/fulfillment/inbound/sh-arr/receive', { items: [{ itemId: 'sh-line', quantityReceived: 3, qcStatus: 'PASS' }] })
    expect(res.statusCode, res.body).toBe(200)
    const written = await rows('sh-arr')
    expect(written).toHaveLength(1)
    expect(written[0]).toMatchObject({ userId: null, before: { status: 'ARRIVED' }, after: { status: 'RECEIVED' }, metadata: { source: 'auto' } })
  })

  it('🔴 an undone receipt puts the status back: a shipment and its purchase order with units missing are not "received"', async () => {
    await scoped(async () => {
      await db().supplier.create({ data: { id: 'sh-sup', name: 'Test supplier' } as never })
      await db().purchaseOrder.create({ data: { id: 'sh-po', poNumber: 'PO-SH-1', supplierId: 'sh-sup', warehouseId: 'sh-wh', status: 'SUBMITTED', items: { create: [{ id: 'sh-poi', productId: 'sh-p', sku: 'SH-1', quantityOrdered: 3, unitCostCents: 100 }] } } as never })
      await db().inboundShipment.create({ data: { id: 'sh-undo', type: 'SUPPLIER', status: 'ARRIVED', warehouseId: 'sh-wh', reference: 'TEST-SH-U', purchaseOrderId: 'sh-po', items: { create: [{ id: 'sh-ul', productId: 'sh-p', sku: 'SH-1', quantityExpected: 3, purchaseOrderItemId: 'sh-poi' }] } } as never })
    })
    const states = async () => scoped(async () => [
      (await db().inboundShipment.findUniqueOrThrow({ where: { id: 'sh-undo' } })).status,
      (await db().purchaseOrder.findUniqueOrThrow({ where: { id: 'sh-po' } })).status,
    ])
    const book = (expectedReceived: number, quantityReceived: number, idempotencyKey: string) =>
      post('/api/fulfillment/inbound/sh-undo/receive', { items: [{ itemId: 'sh-ul', quantityReceived, expectedReceived, qcStatus: 'PASS', idempotencyKey }] })
    expect((await book(0, 2, 'k1')).statusCode).toBe(200)
    expect((await book(2, 3, 'k2')).statusCode).toBe(200)
    expect(await states()).toEqual(['RECEIVED', 'RECEIVED'])
    const undo = await book(3, 2, 'undo:k2')
    expect(undo.statusCode, undo.body).toBe(200)
    expect(await states()).toEqual(['PARTIALLY_RECEIVED', 'PARTIAL'])
    // The answer was lost and the undo is sent again: nothing moves twice.
    await book(3, 2, 'undo:k2')
    expect(await states()).toEqual(['PARTIALLY_RECEIVED', 'PARTIAL'])
    // An undo that is refused (the line moved meanwhile) takes nothing back, so no status either.
    await scoped(() => db().purchaseOrder.update({ where: { id: 'sh-po' }, data: { status: 'RECEIVED' } }))
    expect((await book(3, 1, 'undo:late')).statusCode).toBe(409)
    expect(await states()).toEqual(['PARTIALLY_RECEIVED', 'RECEIVED'])
    await scoped(() => db().purchaseOrder.update({ where: { id: 'sh-po' }, data: { status: 'PARTIAL' } }))
    expect((await book(2, 0, 'undo:k1')).statusCode).toBe(200)
    expect(await states()).toEqual(['ARRIVED', 'SUBMITTED'])
    expect((await rows('sh-undo')).map((r: { after: unknown }) => (r.after as { status: string }).status)).toEqual(['PARTIALLY_RECEIVED', 'RECEIVED', 'PARTIALLY_RECEIVED', 'ARRIVED'])
  })

  it('🔴 a close writes one row with its note; the read shows the history newest first with the name', async () => {
    const res = await post('/api/fulfillment/inbound/sh-arr/close', { reason: 'All counted' })
    expect(res.statusCode, res.body).toBe(200)
    const written = await rows('sh-arr')
    expect(written).toHaveLength(2)
    expect(written[1]).toMatchObject({ userId: USER, before: { status: 'RECEIVED' }, after: { status: 'CLOSED' }, metadata: { source: 'close', reason: 'Closed: All counted' } })

    const read = await app.inject({ method: 'GET', url: '/api/fulfillment/inbound/sh-arr' })
    expect(read.statusCode, read.body).toBe(200)
    const history = read.json().history
    expect(history.map((h: { after: { status: string } }) => h.after.status)).toEqual(['CLOSED', 'RECEIVED'])
    expect(history[0]).toMatchObject({ action: 'status', source: 'close', reason: 'Closed: All counted', by: { id: USER, name: 'Sara M.' } })
    expect(history[1].by).toBeNull()
  })
})
