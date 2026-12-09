/**
 * Inbound A3 — a sent purchase order is Expected on Inbound at once.
 *
 * Before, a sent PO showed nowhere on Inbound until someone pressed "Receive" on the PO page, which made a new DRAFT
 * receipt shipment every time it was pressed (each one counted again as stock to come). Quick-receive made yet another
 * shipment per delivery. A revision deleted and re-made the PO lines, which cut every inbound line loose and reset the
 * PO's received count. Now the send makes one expected shipment (ensureExpectedShipment), every receive path uses it,
 * cancel / bin take it off Inbound, and a revision keeps the links and moves the expected quantities.
 *
 * Real SQL (PGlite with the production schema); the real route plugin in a Fastify app.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return {
    default: new Proxy({}, {
      get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property),
    }),
  }
})
vi.mock('../../lib/queue.js', () => {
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
vi.mock('../inbound-events.service.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../inbound-events.service.js')>()),
  publishInboundEvent: vi.fn(),
}))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)

type Json = any
const ids = { warehouse: '', location: '' }
let app: FastifyInstance
let made = 0

async function call(method: 'GET' | 'POST', url: string, payload?: unknown): Promise<{ status: number; body: Json }> {
  const response = await app.inject({ method, url: `/api${url}`, payload: payload as never })
  return { status: response.statusCode, body: response.json() }
}
vi.mock('../po-supplier-email.service.js', () => ({
  sendPoToSupplier: vi.fn(async () => ({ ok: true, token: '', ackUrl: '', emailDelivery: { sent: false, dryRun: true } })),
}))

/** A PO of two lines (6 and 4 units) of new products, at `status` (APPROVED: ready to send). */
async function purchaseOrder(status = 'APPROVED') {
  return inside(async () => {
    const db = database.client
    made += 1
    const a = await db.product.create({ data: { sku: `TEST-SKU-EXP-${made}-A`, name: `Test expected ${made} A`, basePrice: '10.00' } })
    const b = await db.product.create({ data: { sku: `TEST-SKU-EXP-${made}-B`, name: `Test expected ${made} B`, basePrice: '10.00' } })
    const po = await db.purchaseOrder.create({
      data: {
        poNumber: `TEST-PO-EXP-${made}`, status, warehouseId: ids.warehouse, expectedDeliveryDate: new Date('2027-01-15'),
        items: { create: [
          { productId: a.id, sku: a.sku, quantityOrdered: 6, unitCostCents: 500, lineOrder: 0 },
          { productId: b.id, sku: b.sku, quantityOrdered: 4, unitCostCents: 700, lineOrder: 1 },
        ] },
      } as never,
      include: { items: { orderBy: { lineOrder: 'asc' } } },
    })
    return { id: po.id, items: po.items.map((i) => ({ id: i.id, sku: i.sku, productId: i.productId! })) }
  })
}
const send = (poId: string) => call('POST', `/fulfillment/purchase-orders/${poId}/transition`, { transition: 'send' })
const shipmentsOf = (poId: string) => inside(() => database.client.inboundShipment.findMany({
  where: { purchaseOrderId: poId }, include: { items: { orderBy: { sku: 'asc' } } }, orderBy: { createdAt: 'asc' },
}))
const expectedLines = async (poId: string) => (await shipmentsOf(poId))
  .filter((s) => s.status !== 'CANCELLED' && !s.deletedAt)
  .flatMap((s) => s.items.map((i) => [i.sku.slice(-1), i.quantityExpected, i.quantityReceived]))
const stock = (productId: string) => inside(async () => (await database.client.stockLevel.findFirst({ where: { productId, locationId: ids.location } }))?.quantity ?? 0)

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const db = database.client
    ids.warehouse = (await db.warehouse.create({ data: { code: 'IT-MAIN', name: 'Test main warehouse', isDefault: true } })).id
    ids.location = (await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'IT-MAIN', name: 'Test main warehouse', warehouseId: ids.warehouse } })).id
  })
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { (request as { authUser?: { id: string } }).authUser = { id: 'u-po-expected' }; withWorkspace(business, done) })
  await app.register((await import('../../routes/fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
})

describe('a sent purchase order is Expected on Inbound at once', () => {
  it('send makes one SUBMITTED shipment with every line, ETA from the PO; sending again changes nothing', async () => {
    const po = await purchaseOrder()
    expect((await send(po.id)).status).toBe(200)
    const [s] = await shipmentsOf(po.id)
    expect(s).toMatchObject({ type: 'SUPPLIER', status: 'SUBMITTED', warehouseId: ids.warehouse })
    expect(s.expectedAt?.toISOString().slice(0, 10)).toBe('2027-01-15')
    expect(await expectedLines(po.id)).toEqual([['A', 6, 0], ['B', 4, 0]])
    expect(s.items[0]).toMatchObject({ unitCostCents: 500, purchaseOrderItemId: po.items[0].id })
    expect((await send(po.id)).status).toBe(200)
    expect(await shipmentsOf(po.id)).toHaveLength(1)
  })

  it('"Receive" on the PO opens that shipment, never a second one; an unsent PO is refused', async () => {
    const po = await purchaseOrder()
    await send(po.id)
    const r = await call('POST', `/fulfillment/purchase-orders/${po.id}/receive`)
    expect(r.status).toBe(200)
    expect(r.body.inboundShipmentId).toBe((await shipmentsOf(po.id))[0].id)
    expect(await shipmentsOf(po.id)).toHaveLength(1)
    const draft = await purchaseOrder('DRAFT')
    expect((await call('POST', `/fulfillment/purchase-orders/${draft.id}/receive`)).body.code).toBe('PO_NOT_SENT')
    expect(await shipmentsOf(draft.id)).toHaveLength(0)
  })

  it('a PO sent before Expected existed is repaired by "Receive" (one shipment, the units not yet covered)', async () => {
    const po = await purchaseOrder('SUBMITTED')
    expect(await shipmentsOf(po.id)).toHaveLength(0)
    await call('POST', `/fulfillment/purchase-orders/${po.id}/receive`)
    await call('POST', `/fulfillment/purchase-orders/${po.id}/receive`)
    expect(await expectedLines(po.id)).toEqual([['A', 6, 0], ['B', 4, 0]])
  })

  it('quick-receive receives on the expected lines (no new shipment); a retried key books once; a stale screen books nothing', async () => {
    const po = await purchaseOrder()
    await send(po.id)
    const first = await call('POST', `/fulfillment/purchase-orders/${po.id}/quick-receive`, { items: [{ purchaseOrderItemId: po.items[0].id, quantityReceived: 2 }], idempotencyKey: 'k1', trackingNumber: 'TEST-TRACK-1' })
    expect(first.status).toBe(200)
    await call('POST', `/fulfillment/purchase-orders/${po.id}/quick-receive`, { items: [{ purchaseOrderItemId: po.items[0].id, quantityReceived: 2, expectedReceived: 0 }], idempotencyKey: 'k1' })
    expect(await shipmentsOf(po.id)).toHaveLength(1)
    expect(await expectedLines(po.id)).toEqual([['A', 6, 2], ['B', 4, 0]])
    expect(await stock(po.items[0].productId)).toBe(2)
    expect((await shipmentsOf(po.id))[0]).toMatchObject({ trackingNumber: 'TEST-TRACK-1', status: 'PARTIALLY_RECEIVED' })
    const poLine = await inside(() => database.client.purchaseOrderItem.findUniqueOrThrow({ where: { id: po.items[0].id } }))
    expect(poLine.quantityReceived).toBe(2)
    // A screen that still shows 0 received: refused, nothing moves.
    const stale = await call('POST', `/fulfillment/purchase-orders/${po.id}/quick-receive`, { items: [{ purchaseOrderItemId: po.items[0].id, quantityReceived: 1, expectedReceived: 0 }] })
    expect(stale.status).toBe(409)
    expect(await stock(po.items[0].productId)).toBe(2)
  })

  it('the supplier declines: the expected shipment that received nothing is cancelled', async () => {
    const po = await purchaseOrder()
    await send(po.id)
    await inside(() => database.client.purchaseOrder.update({ where: { id: po.id }, data: { supplierAckToken: `test-token-${po.id}`, supplierAckExpiresAt: new Date(Date.now() + 86_400_000) } }))
    expect((await call('POST', `/po/ack/test-token-${po.id}/decline`, { reason: 'No stock' })).status).toBe(200)
    expect((await shipmentsOf(po.id)).map((s) => s.status)).toEqual(['CANCELLED'])
  })

  it('bin and restore: the idle expected shipment goes to the bin; the restored PO is expected again', async () => {
    const po = await purchaseOrder()
    await send(po.id)
    expect((await call('POST', '/fulfillment/purchase-orders/bulk-soft-delete', { ids: [po.id] })).status).toBe(200)
    expect(await expectedLines(po.id)).toEqual([])
    expect((await call('POST', '/fulfillment/purchase-orders/bulk-restore', { ids: [po.id] })).status).toBe(200)
    expect(await expectedLines(po.id)).toEqual([['A', 6, 0], ['B', 4, 0]])
  })

  it('a revision keeps the inbound links and the received count, and the expected line follows the new quantity', async () => {
    const po = await purchaseOrder()
    await send(po.id)
    await call('POST', `/fulfillment/purchase-orders/${po.id}/quick-receive`, { items: [{ purchaseOrderItemId: po.items[0].id, quantityReceived: 2 }] })
    const after = [
      { productId: po.items[0].productId, supplierSku: null, sku: po.items[0].sku, quantityOrdered: 9, unitCostCents: 500, note: null },
      { productId: po.items[1].productId, supplierSku: null, sku: po.items[1].sku, quantityOrdered: 1, unitCostCents: 700, note: null },
    ]
    const rev = await inside(() => database.client.purchaseOrderRevision.create({ data: { purchaseOrderId: po.id, version: 1, snapshotJson: { before: after, after } } as never }))
    expect((await call('POST', `/fulfillment/purchase-orders/${po.id}/revisions/${rev.id}/apply`)).status).toBe(200)
    const lines = (await shipmentsOf(po.id))[0].items
    const newItems = await inside(() => database.client.purchaseOrderItem.findMany({ where: { purchaseOrderId: po.id }, orderBy: { lineOrder: 'asc' } }))
    expect(lines.map((l) => l.purchaseOrderItemId)).toEqual(newItems.map((i) => i.id))
    expect(newItems.map((i) => i.quantityReceived)).toEqual([2, 0])
    // The shipment is receiving (not open any more), so the 3 extra A units go on a new expected shipment; B is lowered
    // to the 1 still ordered.
    expect(await expectedLines(po.id)).toEqual([['A', 6, 2], ['B', 1, 0], ['A', 3, 0]])
  })
})
