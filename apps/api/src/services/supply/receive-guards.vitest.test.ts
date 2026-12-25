/**
 * Inbound A1 — a shipment that can no longer take stock refuses it, and a PO line's received count is written in the
 * receive transaction.
 *
 * Before, `receiveItems` never looked at the shipment: a cancelled, closed, binned or old FBA shipment still added (or,
 * for FBA, took) stock, a MANUFACTURING shipment whose work order had already booked the batch could book it again, and
 * a cancelled PO still took stock. The PO line count was a sum written after the commit. The KPIs, the QC queue and the
 * receive candidates also counted shipments in the bin, and the bin's hard delete erased shipments that had received
 * units (their receipts back stock movements).
 *
 * Real SQL (PGlite with the production schema); the real route plugin in a Fastify app.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
/** How many times the read behind the status rule fails. */
const busy = { reads: 0 }
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return {
    default: new Proxy({}, {
      get: (_target, property) => {
        const real = Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property)
        if (property !== 'inboundShipment' || busy.reads === 0) return real
        // The read of the status rule (it alone asks for the problems) finds no free connection.
        return new Proxy(real, { get: (target, name) => name !== 'findUnique' ? Reflect.get(target, name) : async (args: { include?: { discrepancies?: unknown } }) => {
          if (args.include?.discrepancies && busy.reads > 0) { busy.reads -= 1; throw new Error('Unable to start a transaction in the given time.') }
          return target.findUnique(args)
        } })
      },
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
const receive = (shipmentId: string, itemId: string, quantityReceived: number, extra: Record<string, unknown> = {}) =>
  call('POST', `/fulfillment/inbound/${shipmentId}/receive`, { items: [{ itemId, quantityReceived, ...extra }] })

/** A shipment with one 10-unit line of a new product (stock starts at 0). */
async function shipment(data: Record<string, unknown> = {}, lineData: Record<string, unknown> = {}) {
  return inside(async () => {
    const db = database.client
    made += 1
    const product = await db.product.create({ data: { sku: `TEST-SKU-GUARD-${made}`, name: `Test guard ${made}`, basePrice: '10.00' } })
    const s = await db.inboundShipment.create({
      data: {
        type: 'SUPPLIER', status: 'ARRIVED', reference: `TEST-GUARD-${made}`, warehouseId: ids.warehouse, ...data,
        items: { create: [{ productId: product.id, sku: product.sku, quantityExpected: 10, ...lineData }] },
      } as never,
      include: { items: true },
    })
    return { id: s.id, itemId: s.items[0].id, productId: product.id, sku: product.sku }
  })
}
const stock = (productId: string) => inside(async () => (await database.client.stockLevel.findFirst({ where: { productId, locationId: ids.location } }))?.quantity ?? 0)
const received = (itemId: string) => inside(async () => (await database.client.inboundShipmentItem.findUniqueOrThrow({ where: { id: itemId } })).quantityReceived)

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const db = database.client
    ids.warehouse = (await db.warehouse.create({ data: { code: 'IT-MAIN', name: 'Test main warehouse', isDefault: true } })).id
    ids.location = (await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'IT-MAIN', name: 'Test main warehouse', warehouseId: ids.warehouse } })).id
  })
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { (request as { authUser?: { id: string } }).authUser = { id: 'u-receive-guard' }; withWorkspace(business, done) })
  await app.register((await import('../../routes/fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
})

describe('inbound A1 — a shipment that can no longer take stock refuses it', () => {
  it.each([
    ['CANCELLED', 'FINISHED'],
    ['CLOSED', 'FINISHED'],
    ['RECONCILED', 'FINISHED'],
  ])('a %s shipment refuses a receive with 409 %s; nothing moves', async (status, code) => {
    const s = await shipment({ status })
    const r = await receive(s.id, s.itemId, 5)
    expect(r.status).toBe(409)
    expect(r.body.code).toBe(code)
    expect(await stock(s.productId)).toBe(0)
    expect(await received(s.itemId)).toBe(0)
  })

  it('a shipment in the bin refuses a receive (409 IN_BIN) and is no receive candidate', async () => {
    const s = await shipment({ deletedAt: new Date() })
    const r = await receive(s.id, s.itemId, 5)
    expect(r.status).toBe(409)
    expect(r.body.code).toBe('IN_BIN')
    expect(await stock(s.productId)).toBe(0)
    const candidates = await call('GET', `/fulfillment/inbound/receive-candidates?sku=${s.sku}`)
    expect(JSON.stringify(candidates.body)).not.toContain(s.id)
  })

  it('an old FBA shipment is read-only: receive and QC release refuse (409 FBA_MOVED), and a new FBA shipment is refused (400)', async () => {
    const s = await shipment({ type: 'FBA' })
    // Stock on the shelf that an old FBA "receive" used to take away.
    await inside(() => database.client.stockLevel.create({ data: { productId: s.productId, locationId: ids.location, quantity: 20, available: 20 } }))
    const r = await receive(s.id, s.itemId, 5)
    expect(r.status).toBe(409)
    expect(r.body.code).toBe('FBA_MOVED')
    expect(await stock(s.productId)).toBe(20)

    const held = await shipment({ type: 'FBA' }, { quantityReceived: 4, qcStatus: 'HOLD' })
    const release = await call('POST', `/fulfillment/inbound/${held.id}/items/${held.itemId}/release-hold`, {})
    expect(release.status).toBe(409)
    expect(release.body.code).toBe('FBA_MOVED')

    const create = await call('POST', '/fulfillment/inbound', { type: 'FBA', items: [{ sku: s.sku, quantityExpected: 1 }] })
    expect(create.status).toBe(400)
    expect(create.body.code).toBe('FBA_MOVED')
  })

  it('a MANUFACTURING shipment whose work order is completed refuses a receive: the batch is already in stock', async () => {
    const product = await inside(() => database.client.product.create({ data: { sku: 'TEST-SKU-GUARD-WO', name: 'Test WO', basePrice: '10.00' } }))
    const wo = await inside(() => database.client.workOrder.create({ data: { productId: product.id, quantity: 10, status: 'COMPLETED' } as never }))
    const s = await shipment({ type: 'MANUFACTURING', workOrderId: wo.id })
    const r = await receive(s.id, s.itemId, 10)
    expect(r.status).toBe(409)
    expect(r.body.code).toBe('WORK_ORDER_DONE')
    expect(await stock(s.productId)).toBe(0)
  })

  it('a cancelled PO takes no stock: its receipt refuses (409), and quick-receive refuses before it makes a receipt shipment', async () => {
    const po = await inside(() => database.client.purchaseOrder.create({
      data: { poNumber: 'TEST-PO-GUARD-CANCELLED', status: 'CANCELLED', items: { create: [{ sku: 'TEST-SKU-GUARD-POC', quantityOrdered: 10 }] } } as never,
      include: { items: true },
    }))
    const s = await shipment({ purchaseOrderId: po.id }, { purchaseOrderItemId: po.items[0].id })
    const r = await receive(s.id, s.itemId, 5)
    expect(r.status).toBe(409)
    expect(r.body.code).toBe('PO_CANCELLED')

    const before = await inside(() => database.client.inboundShipment.count({ where: { purchaseOrderId: po.id } }))
    const quick = await call('POST', `/fulfillment/purchase-orders/${po.id}/quick-receive`, { items: [{ purchaseOrderItemId: po.items[0].id, quantityReceived: 5 }] })
    expect(quick.status).toBe(409)
    expect(quick.body.code).toBe('PO_CANCELLED')
    expect(await inside(() => database.client.inboundShipment.count({ where: { purchaseOrderId: po.id } }))).toBe(before)
  })
})

describe('inbound A1 — the PO line count follows every receipt', () => {
  it('two shipments of one PO line add up on the PO line, and the PO turns PARTIAL then RECEIVED', async () => {
    const po = await inside(() => database.client.purchaseOrder.create({
      data: { poNumber: 'TEST-PO-GUARD-COUNT', status: 'ACKNOWLEDGED', items: { create: [{ sku: 'TEST-SKU-GUARD-POI', quantityOrdered: 10 }] } } as never,
      include: { items: true },
    }))
    const poi = po.items[0].id
    const a = await shipment({ purchaseOrderId: po.id }, { purchaseOrderItemId: poi, quantityExpected: 6 })
    const b = await shipment({ purchaseOrderId: po.id }, { purchaseOrderItemId: poi, quantityExpected: 4 })
    const poLine = () => inside(async () => (await database.client.purchaseOrderItem.findUniqueOrThrow({ where: { id: poi } })).quantityReceived)
    const poStatus = () => inside(async () => (await database.client.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).status)

    expect((await receive(a.id, a.itemId, 4)).status).toBe(200)
    expect(await poLine()).toBe(4)
    expect(await poStatus()).toBe('PARTIAL')
    expect((await receive(b.id, b.itemId, 4)).status).toBe(200)
    expect(await poLine()).toBe(8)
    // A correction down on one shipment lowers the PO line too.
    expect((await receive(a.id, a.itemId, 3)).status).toBe(200)
    expect(await poLine()).toBe(7)
    expect((await receive(a.id, a.itemId, 6)).status).toBe(200)
    expect(await poLine()).toBe(10)
    expect(await poStatus()).toBe('RECEIVED')
  })
})

describe('too many of one size and none of another', () => {
  it('the order stays partly received: the missing size is still to come', async () => {
    const po = await inside(() => database.client.purchaseOrder.create({
      data: { poNumber: 'TEST-PO-GUARD-MIX', status: 'ACKNOWLEDGED', items: { create: [{ sku: 'TEST-MIX-S', quantityOrdered: 10 }, { sku: 'TEST-MIX-M', quantityOrdered: 10 }] } } as never,
      include: { items: true },
    }))
    const of = (sku: string) => po.items.find((i: { sku: string }) => i.sku === sku)!.id
    const small = await shipment({ purchaseOrderId: po.id }, { purchaseOrderItemId: of('TEST-MIX-S') })
    const medium = await shipment({ purchaseOrderId: po.id }, { purchaseOrderItemId: of('TEST-MIX-M') })
    const status = () => inside(async () => (await database.client.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).status)
    expect((await receive(small.id, small.itemId, 20)).status).toBe(200)
    expect(await status()).toBe('PARTIAL')
    expect((await receive(medium.id, medium.itemId, 10)).status).toBe(200)
    expect(await status()).toBe('RECEIVED')
  })
})

describe('the pieces are booked, then the server is busy', () => {
  const statusOf = (id: string) => inside(async () => (await database.client.inboundShipment.findUniqueOrThrow({ where: { id } })).status)
  it('the status is tried again: the answer is yes and the shipment moves on', async () => {
    const s = await shipment()
    busy.reads = 1
    expect((await receive(s.id, s.itemId, 10)).status).toBe(200)
    expect(await statusOf(s.id)).toBe('RECEIVED')
  })
  it('it stays busy: the answer is still yes, for the pieces are in stock; the next look at the shipment puts the status right', async () => {
    const s = await shipment()
    busy.reads = 2
    const r = await receive(s.id, s.itemId, 10).finally(() => { busy.reads = 0 })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect(await stock(s.productId)).toBe(10)
    expect((await receive(s.id, s.itemId, 10)).status).toBe(200)
    expect(await statusOf(s.id)).toBe('RECEIVED')
    expect(await stock(s.productId)).toBe(10)
  })
})

describe('expected set to what came', () => {
  it('the shipment is received: nothing more is to come', async () => {
    const s = await shipment()
    expect((await receive(s.id, s.itemId, 6)).status).toBe(200)
    const { updateExpectedQuantity } = await import('./inbound-edit.js')
    const before = await inside(() => database.client.inboundShipment.findUniqueOrThrow({ where: { id: s.id } }))
    expect(before.status).toBe('PARTIALLY_RECEIVED')
    const done = await inside(() => updateExpectedQuantity({ shipmentId: s.id, itemId: s.itemId, expectedVersion: before.version, quantityExpected: 6 }))
    const after = await inside(() => database.client.inboundShipment.findUniqueOrThrow({ where: { id: s.id } }))
    expect([after.status, after.version]).toEqual(['RECEIVED', done.version])
  })
})

describe('inbound A1 — the bin counts nowhere', () => {
  it('KPIs and the QC queue leave out shipments in the bin', async () => {
    const before = (await call('GET', '/fulfillment/inbound/kpis')).body
    const binned = await shipment({ status: 'IN_TRANSIT', deletedAt: new Date(), expectedAt: new Date(Date.now() - 86400_000) }, { quantityReceived: 2, qcStatus: 'HOLD' })
    const after = (await call('GET', '/fulfillment/inbound/kpis')).body
    expect(after.inTransit).toBe(before.inTransit)
    expect(after.delayed).toBe(before.delayed)
    expect(after.qcQueueCount).toBe(before.qcQueueCount)
    const queue = await call('GET', '/fulfillment/inbound/qc-queue')
    expect(JSON.stringify(queue.body)).not.toContain(binned.itemId)
  })

  it('hard delete from the bin keeps a shipment that received units', async () => {
    const kept = await shipment({ deletedAt: new Date() }, { quantityReceived: 3 })
    const gone = await shipment({ deletedAt: new Date() })
    const r = await call('POST', '/fulfillment/inbound/bulk-hard-delete', { ids: [kept.id, gone.id] })
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ purged: 1, skipped: 1 })
    const left = await inside(() => database.client.inboundShipment.findMany({ where: { id: { in: [kept.id, gone.id] } }, select: { id: true } }))
    expect(left.map((x) => x.id)).toEqual([kept.id])
  })
})
