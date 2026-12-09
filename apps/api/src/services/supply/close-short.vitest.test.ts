/**
 * Inbound close short — a shipment closed with units missing closes those units on the PO line too
 * (PurchaseOrderItem.quantityCancelled), so the PO is done and the shortfall stops counting as stock on order.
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
    const a = await db.product.create({ data: { sku: `TEST-SKU-CS-${made}-A`, name: `Test close short ${made} A`, basePrice: '10.00' } })
    const b = await db.product.create({ data: { sku: `TEST-SKU-CS-${made}-B`, name: `Test close short ${made} B`, basePrice: '10.00' } })
    const po = await db.purchaseOrder.create({
      data: {
        poNumber: `TEST-PO-CS-${made}`, status, warehouseId: ids.warehouse, expectedDeliveryDate: new Date('2027-01-15'),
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
  app.addHook('preHandler', (request, _reply, done) => { (request as { authUser?: { id: string } }).authUser = { id: 'u-close-short' }; withWorkspace(business, done) })
  await app.register((await import('../../routes/fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
})

const quick = (poId: string, lines: Array<[string, number]>) =>
  call('POST', `/fulfillment/purchase-orders/${poId}/quick-receive`, { items: lines.map(([purchaseOrderItemId, quantityReceived]) => ({ purchaseOrderItemId, quantityReceived })) })
const poItems = (poId: string) => inside(() => database.client.purchaseOrderItem.findMany({ where: { purchaseOrderId: poId }, orderBy: { lineOrder: 'asc' } }))
const close = (shipmentId: string, body: unknown = {}) => call('POST', `/fulfillment/inbound/${shipmentId}/close`, body)

describe('close short', () => {
  it('closes a partly received shipment; the missing units are closed on the PO line; the PO is received; nothing new is expected', async () => {
    const po = await purchaseOrder()
    await send(po.id)
    expect((await quick(po.id, [[po.items[0].id, 4], [po.items[1].id, 4]])).status).toBe(200)
    const [s] = await shipmentsOf(po.id)
    expect(s.status).toBe('PARTIALLY_RECEIVED')
    const r = await close(s.id, { reason: 'TEST supplier out of stock', expectedVersion: s.version })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect(r.body).toMatchObject({ status: 'CLOSED', short: [{ sku: po.items[0].sku, short: 2, cancelledOnPo: 2 }] })
    // R-6: one SHORT_SHIP problem for the short line, with the units and their cost (2 × 5.00).
    const problems = await inside(() => database.client.inboundDiscrepancy.findMany({ where: { inboundShipmentId: s.id } }))
    expect(problems.map((p) => ({ reasonCode: p.reasonCode, item: p.inboundShipmentItemId, qty: p.quantityImpact, cost: p.costImpactCents, status: p.status, expected: p.expectedValue, actual: p.actualValue })))
      .toEqual([{ reasonCode: 'SHORT_SHIP', item: s.items.find((i) => i.purchaseOrderItemId === po.items[0].id)!.id, qty: 2, cost: 1000, status: 'REPORTED', expected: '6', actual: '4' }])
    expect(problems[0].description).toBe('Closed short: TEST supplier out of stock')
    expect(r.body.short[0].problemId).toBe(problems[0].id)
    expect(r.body.closedAt).toBeTruthy()
    expect(r.body.notes).toContain('Closed short: TEST supplier out of stock')
    expect((await poItems(po.id)).map((i) => [i.quantityReceived, i.quantityCancelled])).toEqual([[4, 2], [4, 0]])
    expect(await inside(() => database.client.purchaseOrder.findUniqueOrThrow({ where: { id: po.id }, select: { status: true } }))).toEqual({ status: 'RECEIVED' })
    // The 2 units are not owed any more: no new expected shipment appears.
    const { ensureExpectedShipment } = await import('./inbound-shipment.service.js')
    await inside(() => database.client.$transaction((tx) => ensureExpectedShipment(tx as never, po.id)))
    expect(await shipmentsOf(po.id)).toHaveLength(1)
  })

  it('a short line that already has a SHORT_SHIP problem keeps it: never two', async () => {
    const po = await purchaseOrder()
    await send(po.id)
    await quick(po.id, [[po.items[0].id, 4], [po.items[1].id, 4]])
    const [s] = await shipmentsOf(po.id)
    const lineA = s.items.find((i) => i.purchaseOrderItemId === po.items[0].id)!
    const before = await call('POST', `/fulfillment/inbound/${s.id}/discrepancies`, { itemId: lineA.id, reasonCode: 'SHORT_SHIP', quantityImpact: 2, description: 'TEST reported by hand' })
    expect(before.status, JSON.stringify(before.body)).toBeLessThan(300)
    const r = await close(s.id)
    expect(r.status).toBe(200)
    const problems = await inside(() => database.client.inboundDiscrepancy.findMany({ where: { inboundShipmentId: s.id } }))
    expect(problems.map((p) => p.description)).toEqual(['TEST reported by hand'])
    expect(r.body.short[0].problemId).toBe(problems[0].id)
  })

  it('a shipment received in full closes as before, with nothing closed short', async () => {
    const po = await purchaseOrder()
    await send(po.id)
    await quick(po.id, [[po.items[0].id, 6], [po.items[1].id, 4]])
    const [s] = await shipmentsOf(po.id)
    const r = await close(s.id)
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ status: 'CLOSED', short: [] })
    expect(await inside(() => database.client.inboundDiscrepancy.count({ where: { inboundShipmentId: s.id } }))).toBe(0)
    expect((await poItems(po.id)).map((i) => i.quantityCancelled)).toEqual([0, 0])
  })

  it('refuses: nothing received, undecided held units, another version, a shipment not received yet', async () => {
    const po = await purchaseOrder()
    await send(po.id)
    const [s] = await shipmentsOf(po.id)
    expect((await close(s.id)).body.error).toMatch(/cannot|CLOSED/i)
    await inside(() => database.client.inboundShipment.update({ where: { id: s.id }, data: { status: 'ARRIVED' } }))
    await inside(() => database.client.inboundShipment.update({ where: { id: s.id }, data: { status: 'RECEIVING' } }))
    const empty = await close(s.id)
    expect([empty.status, empty.body.code]).toEqual([409, 'NOTHING_RECEIVED'])
    const lineA = s.items.find((i) => i.purchaseOrderItemId === po.items[0].id)!
    expect((await call('POST', `/fulfillment/inbound/${s.id}/receive`, { items: [{ itemId: lineA.id, quantityReceived: 3, qcStatus: 'HOLD' }] })).status).toBe(200)
    const held = await close(s.id)
    expect([held.status, held.body.code]).toEqual([409, 'QC_OPEN'])
    expect(held.body.lines).toEqual([expect.objectContaining({ sku: po.items[0].sku, held: 3, failed: 0 })])
    const stale = await close(s.id, { expectedVersion: -1 })
    expect([stale.status, stale.body.code]).toEqual([409, 'VERSION_MOVED'])
    expect((await poItems(po.id)).map((i) => i.quantityCancelled)).toEqual([0, 0])
    expect((await shipmentsOf(po.id))[0].status).not.toBe('CLOSED')
  })

  it('the general status route closes through the same rules (close short included)', async () => {
    const po = await purchaseOrder()
    await send(po.id)
    await quick(po.id, [[po.items[0].id, 6]])
    const [s] = await shipmentsOf(po.id)
    const r = await call('POST', `/fulfillment/inbound/${s.id}/transition`, { status: 'CLOSED' })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect((await poItems(po.id)).map((i) => [i.quantityReceived, i.quantityCancelled])).toEqual([[6, 0], [0, 4]])
  })

  it('a revision keeps the units closed short on the new line of that SKU', async () => {
    const po = await purchaseOrder()
    await send(po.id)
    await quick(po.id, [[po.items[0].id, 4], [po.items[1].id, 4]])
    await close((await shipmentsOf(po.id))[0].id)
    const after = [
      { productId: po.items[0].productId, supplierSku: null, sku: po.items[0].sku, quantityOrdered: 6, unitCostCents: 550, note: null },
      { productId: po.items[1].productId, supplierSku: null, sku: po.items[1].sku, quantityOrdered: 4, unitCostCents: 700, note: null },
    ]
    const rev = await inside(() => database.client.purchaseOrderRevision.create({ data: { purchaseOrderId: po.id, version: 1, snapshotJson: { before: after, after } } as never }))
    const applied = await call('POST', `/fulfillment/purchase-orders/${po.id}/revisions/${rev.id}/apply`)
    expect(applied.status, JSON.stringify(applied.body)).toBe(200)
    expect((await poItems(po.id)).map((i) => [i.quantityReceived, i.quantityCancelled])).toEqual([[4, 2], [4, 0]])
    expect(await shipmentsOf(po.id)).toHaveLength(1)
  })
})
