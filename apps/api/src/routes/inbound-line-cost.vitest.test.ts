/**
 * Inbound A5 PR 2 — the line's cost becomes the cost layer's cost; an estimated cost is never silent.
 *
 * 🔴 WHAT THIS GUARDS.
 *   - EUR line at 12.00 → the layer is 12.00 (before: Product.costPrice).
 *   - A line without its own cost uses the PO line's cost.
 *   - USD 10.00 at rate 0.9 → the layer is 9.00 EUR.
 *   - USD without a rate → the layer at Product.costPrice AND the receipt notes, the answer (costEstimated), the
 *     movement notes and a 'cost-estimated' history row say so (lead 12-10).
 *   - A QC release books the same line cost; an estimated release says costEstimated on its taken entry.
 *   - costVarianceCents = (line cost − PO line cost) × units received.
 *   - A line with no cost anywhere → Product.costPrice, as before, and no estimate mark.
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
const NOTE = 'Cost estimated: no USD rate to EUR, used the product cost price'

beforeAll(async () => {
  database = await formulaDatabase()
  await scoped(async () => {
    await db().warehouse.create({ data: { id: 'lc-wh', code: 'LC-MAIN', name: 'Test main', isDefault: true } as never })
    await db().stockLocation.create({ data: { id: 'lc-loc', code: 'LC-MAIN', name: 'Test main', type: 'WAREHOUSE', warehouseId: 'lc-wh' } as never })
    await db().supplier.create({ data: { id: 'lc-sup', name: 'Test supplier' } as never })
    for (const k of ['a', 'b', 'c', 'd', 'e']) await db().product.create({ data: { id: `lc-${k}`, sku: `LC-${k.toUpperCase()}`, name: `Test ${k}`, basePrice: 30, costPrice: 5 } as never })
    await db().purchaseOrder.create({
      data: {
        id: 'lc-po', poNumber: 'TEST-PO-LC', supplierId: 'lc-sup', status: 'SUBMITTED',
        items: { create: [{ id: 'lc-poi-a', productId: 'lc-a', sku: 'LC-A', quantityOrdered: 10, unitCostCents: 1000 }, { id: 'lc-poi-b', productId: 'lc-b', sku: 'LC-B', quantityOrdered: 10, unitCostCents: 1500 }] },
      } as never,
    })
    const ship = (id: string, currencyCode: string, exchangeRate: number | null, items: Array<Record<string, unknown>>) =>
      db().inboundShipment.create({ data: { id, type: 'SUPPLIER', status: 'ARRIVED', warehouseId: 'lc-wh', reference: `TEST-${id}`, currencyCode, exchangeRate, items: { create: items } } as never })
    await ship('lc-eur', 'EUR', null, [
      { id: 'lc-l-a', productId: 'lc-a', sku: 'LC-A', quantityExpected: 10, unitCostCents: 1200, purchaseOrderItemId: 'lc-poi-a' },
      { id: 'lc-l-b', productId: 'lc-b', sku: 'LC-B', quantityExpected: 10, purchaseOrderItemId: 'lc-poi-b' },
      { id: 'lc-l-e', productId: 'lc-e', sku: 'LC-E', quantityExpected: 10 },
    ])
    await ship('lc-usd', 'USD', 0.9, [{ id: 'lc-l-c', productId: 'lc-c', sku: 'LC-C', quantityExpected: 10, unitCostCents: 1000 }])
    await ship('lc-norate', 'USD', null, [{ id: 'lc-l-d', productId: 'lc-d', sku: 'LC-D', quantityExpected: 10, unitCostCents: 1000 }])
    // Stock review of #3198 — a PO has its own currency. A USD PO on a EUR shipment; a EUR PO on a USD shipment.
    for (const k of ['f', 'g']) await db().product.create({ data: { id: `lc-${k}`, sku: `LC-${k.toUpperCase()}`, name: `Test ${k}`, basePrice: 30, costPrice: 5 } as never })
    await db().purchaseOrder.create({ data: { id: 'lc-po-usd', poNumber: 'TEST-PO-LC-USD', supplierId: 'lc-sup', status: 'SUBMITTED', currencyCode: 'USD', items: { create: [{ id: 'lc-poi-f', productId: 'lc-f', sku: 'LC-F', quantityOrdered: 10, unitCostCents: 2000 }] } } as never })
    await db().purchaseOrder.create({ data: { id: 'lc-po-eur', poNumber: 'TEST-PO-LC-EUR', supplierId: 'lc-sup', status: 'SUBMITTED', currencyCode: 'EUR', items: { create: [{ id: 'lc-poi-g', productId: 'lc-g', sku: 'LC-G', quantityOrdered: 10, unitCostCents: 1100 }] } } as never })
    await ship('lc-mix', 'EUR', null, [{ id: 'lc-l-f', productId: 'lc-f', sku: 'LC-F', quantityExpected: 10, unitCostCents: 1800, purchaseOrderItemId: 'lc-poi-f' }, { id: 'lc-l-f2', productId: 'lc-f', sku: 'LC-F', quantityExpected: 10, purchaseOrderItemId: 'lc-poi-f' }])
    await ship('lc-usd-eurpo', 'USD', null, [{ id: 'lc-l-g', productId: 'lc-g', sku: 'LC-G', quantityExpected: 10, purchaseOrderItemId: 'lc-poi-g' }])
  })
  app = Fastify()
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(BUSINESS, done) })
  await app.register((await import('./fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() }, 60_000)

const receive = (shipmentId: string, item: Record<string, unknown>) => app.inject({ method: 'POST', url: `/api/fulfillment/inbound/${shipmentId}/receive`, payload: { items: [item] } })
const layerCents = async (productId: string) =>
  (await scoped(() => db().stockCostLayer.findMany({ where: { productId }, orderBy: { createdAt: 'asc' } }))).map((l) => ({ cents: Math.round(Number(l.unitCost) * 100), units: l.unitsReceived }))

describe('Inbound A5 — line cost into the cost layer', () => {
  it("🔴 a EUR line's own cost is the layer cost, and the variance against the PO line is written", async () => {
    const res = await receive('lc-eur', { itemId: 'lc-l-a', quantityReceived: 4, qcStatus: 'PASS' })
    expect(res.statusCode, res.body).toBe(200)
    expect(await layerCents('lc-a')).toEqual([{ cents: 1200, units: 4 }])
    expect((await scoped(() => db().inboundShipmentItem.findUnique({ where: { id: 'lc-l-a' } })))?.costVarianceCents).toBe(800)
    expect(res.json().costEstimated).toEqual([])
  })

  it("a line without its own cost uses the PO line's cost; a line with no cost anywhere keeps costPrice", async () => {
    expect((await receive('lc-eur', { itemId: 'lc-l-b', quantityReceived: 2, qcStatus: 'PASS' })).statusCode).toBe(200)
    expect(await layerCents('lc-b')).toEqual([{ cents: 1500, units: 2 }])
    const res = await receive('lc-eur', { itemId: 'lc-l-e', quantityReceived: 1, qcStatus: 'PASS' })
    expect(await layerCents('lc-e')).toEqual([{ cents: 500, units: 1 }])
    expect(res.json().costEstimated).toEqual([])
  })

  it('🔴 a USD line is converted to EUR with the exchange rate', async () => {
    expect((await receive('lc-usd', { itemId: 'lc-l-c', quantityReceived: 3, qcStatus: 'PASS' })).statusCode).toBe(200)
    expect(await layerCents('lc-c')).toEqual([{ cents: 900, units: 3 }])
  })

  it('🔴 USD without a rate: costPrice, and the receipt, the answer, the movement and the history say it is estimated', async () => {
    const res = await receive('lc-norate', { itemId: 'lc-l-d', quantityReceived: 2, qcStatus: 'PASS', notes: 'Pallet 1' })
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json().costEstimated).toEqual(['lc-l-d'])
    expect(await layerCents('lc-d')).toEqual([{ cents: 500, units: 2 }])
    const [receipt] = await scoped(() => db().inboundReceipt.findMany({ where: { inboundShipmentItemId: 'lc-l-d' } }))
    expect(receipt.notes).toBe(`Pallet 1\n${NOTE}`)
    const movement = await scoped(() => db().stockMovement.findUnique({ where: { id: receipt.stockMovementId! } }))
    expect(movement?.notes).toContain(NOTE)
    const read = await app.inject({ method: 'GET', url: '/api/fulfillment/inbound/lc-norate' })
    expect(read.json().history.find((h: { action: string }) => h.action === 'cost-estimated')).toMatchObject({ action: 'cost-estimated', reason: NOTE, after: { itemId: 'lc-l-d', units: 2 } })
  })

  it('🔴 a QC release books the same line cost; an estimated release is marked on its taken entry', async () => {
    expect((await receive('lc-usd', { itemId: 'lc-l-c', quantityReceived: 5, qcStatus: 'HOLD' })).statusCode).toBe(200)
    const released = await app.inject({ method: 'POST', url: '/api/fulfillment/inbound/lc-usd/items/lc-l-c/release-hold', payload: {} })
    expect(released.statusCode, released.body).toBe(200)
    expect(await layerCents('lc-c')).toEqual([{ cents: 900, units: 3 }, { cents: 900, units: 2 }])
    expect(released.json().taken[0].costEstimated).toBeUndefined()

    expect((await receive('lc-norate', { itemId: 'lc-l-d', quantityReceived: 3, qcStatus: 'HOLD' })).statusCode).toBe(200)
    const estimated = await app.inject({ method: 'POST', url: '/api/fulfillment/inbound/lc-norate/items/lc-l-d/release-hold', payload: {} })
    expect(estimated.statusCode, estimated.body).toBe(200)
    expect(estimated.json().taken[0]).toMatchObject({ quantity: 1, costEstimated: true })
    const rows = await scoped(() => db().auditLog.count({ where: { entityId: 'lc-norate', action: 'cost-estimated' } }))
    expect(rows).toBe(2)
  })

  it('🔴 a PO in another currency is never mixed: a EUR PO is used as is; a USD PO on a EUR shipment is an estimate with no variance', async () => {
    expect((await receive('lc-usd-eurpo', { itemId: 'lc-l-g', quantityReceived: 2, qcStatus: 'PASS' })).statusCode).toBe(200)
    expect(await layerCents('lc-g')).toEqual([{ cents: 1100, units: 2 }])

    const own = await receive('lc-mix', { itemId: 'lc-l-f', quantityReceived: 1, qcStatus: 'PASS' })
    expect(own.statusCode, own.body).toBe(200)
    expect((await scoped(() => db().inboundShipmentItem.findUnique({ where: { id: 'lc-l-f' } })))?.costVarianceCents).toBeNull()
    const fromPo = await receive('lc-mix', { itemId: 'lc-l-f2', quantityReceived: 2, qcStatus: 'PASS' })
    expect(fromPo.json().costEstimated).toEqual(['lc-l-f2'])
    expect(await layerCents('lc-f')).toEqual([{ cents: 1800, units: 1 }, { cents: 500, units: 2 }])
    const [receipt] = await scoped(() => db().inboundReceipt.findMany({ where: { inboundShipmentItemId: 'lc-l-f2' } }))
    expect(receipt.notes).toBe('Cost estimated: PO in USD, shipment in EUR, used the product cost price')
  })
})
