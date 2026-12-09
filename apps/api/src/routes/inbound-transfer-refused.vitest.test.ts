/**
 * Stock breach #4 — an Inbound TRANSFER added units at the destination and took none at a source (the shipment has no
 * source column), so every received unit was counted twice. Moves between own warehouses now live in Stock › Transfers.
 *
 * 🔴 WHAT THIS GUARDS.
 *   - POST /fulfillment/inbound with type TRANSFER → 400 TRANSFER_MOVED, no shipment is made.
 *   - Receiving an old TRANSFER shipment → 409 TRANSFER_MOVED, no StockMovement, no InboundReceipt, the line unchanged.
 *   - Releasing a QC hold on an old TRANSFER shipment → 409 TRANSFER_MOVED, stock unchanged, the hold stays.
 *   - CONTROL: a SUPPLIER shipment is still created and received (stock rises by what arrived).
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
const id = { warehouse: 'w4-wh', location: 'w4-loc', product: 'w4-product' }

beforeAll(async () => {
  database = await formulaDatabase()
  await scoped(async () => {
    await db().warehouse.create({ data: { id: id.warehouse, code: 'W4-MAIN', name: 'Test main', isDefault: true } as never })
    await db().stockLocation.create({ data: { id: id.location, code: 'W4-MAIN', name: 'Test main', type: 'WAREHOUSE', warehouseId: id.warehouse } as never })
    await db().product.create({ data: { id: id.product, sku: 'SKU-W4', name: 'Test jacket', basePrice: 20 } as never })
  })
  app = Fastify()
  app.addHook('onRequest', (_request, _reply, done) => { withWorkspace(BUSINESS, done) })
  await app.register((await import('./fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() }, 60_000)

const post = (url: string, payload: Record<string, unknown>) => app.inject({ method: 'POST', url, payload })
const onHand = async () =>
  (await scoped(() => db().stockLevel.findFirst({ where: { productId: id.product, locationId: id.location }, select: { quantity: true } })))?.quantity ?? 0
const movements = () => scoped(() => db().stockMovement.count({ where: { productId: id.product } }))

/** An old TRANSFER shipment as production holds them (made before this fix). */
async function oldTransfer(key: string, line: { quantityReceived?: number; qcStatus?: string } = {}) {
  return scoped(() => db().inboundShipment.create({
    data: {
      id: `w4-${key}`, type: 'TRANSFER', status: 'ARRIVED', warehouseId: id.warehouse, reference: `TEST-${key}`,
      items: { create: [{ id: `w4-${key}-item`, productId: id.product, sku: 'SKU-W4', quantityExpected: 5, quantityReceived: line.quantityReceived ?? 0, qcStatus: line.qcStatus ?? null }] },
    },
  }))
}

describe('Stock breach #4 — Inbound TRANSFER is refused', () => {
  it('🔴 create: TRANSFER → 400 TRANSFER_MOVED and no shipment is made', async () => {
    const before = await scoped(() => db().inboundShipment.count())
    const res = await post('/api/fulfillment/inbound', { type: 'TRANSFER', warehouseId: id.warehouse, items: [{ productId: id.product, sku: 'SKU-W4', quantityExpected: 3 }] })
    expect(res.statusCode, res.body).toBe(400)
    expect(res.json()).toMatchObject({ code: 'TRANSFER_MOVED' })
    expect(res.json().error).toMatch(/Stock › Transfers/)
    expect(await scoped(() => db().inboundShipment.count())).toBe(before)
  })

  it('🔴 receive on an old TRANSFER → 409, nothing moves, no receipt, the line unchanged', async () => {
    await oldTransfer('recv')
    const [stockBefore, movesBefore] = [await onHand(), await movements()]
    const res = await post('/api/fulfillment/inbound/w4-recv/receive', { items: [{ itemId: 'w4-recv-item', quantityReceived: 5 }] })
    expect(res.statusCode, res.body).toBe(409)
    expect(res.json()).toMatchObject({ code: 'TRANSFER_MOVED' })
    expect(await onHand()).toBe(stockBefore)
    expect(await movements()).toBe(movesBefore)
    expect(await scoped(() => db().inboundReceipt.count({ where: { inboundShipmentItemId: 'w4-recv-item' } }))).toBe(0)
    expect(await scoped(() => db().inboundShipmentItem.findUniqueOrThrow({ where: { id: 'w4-recv-item' }, select: { quantityReceived: true } })))
      .toEqual({ quantityReceived: 0 })
    expect(await scoped(() => db().inboundShipment.findUniqueOrThrow({ where: { id: 'w4-recv' }, select: { status: true } }))).toEqual({ status: 'ARRIVED' })
  })

  it('🔴 QC release on an old TRANSFER → 409, stock unchanged, the hold stays', async () => {
    await oldTransfer('qc', { quantityReceived: 5, qcStatus: 'HOLD' })
    const [stockBefore, movesBefore] = [await onHand(), await movements()]
    const res = await post('/api/fulfillment/inbound/w4-qc/items/w4-qc-item/release-hold', {})
    expect(res.statusCode, res.body).toBe(409)
    expect(res.json()).toMatchObject({ code: 'TRANSFER_MOVED' })
    expect(await onHand()).toBe(stockBefore)
    expect(await movements()).toBe(movesBefore)
    expect(await scoped(() => db().inboundShipmentItem.findUniqueOrThrow({ where: { id: 'w4-qc-item' }, select: { qcStatus: true } })))
      .toEqual({ qcStatus: 'HOLD' })
  })

  it('CONTROL — a SUPPLIER shipment is still created and received: stock +4', async () => {
    const created = await post('/api/fulfillment/inbound', { type: 'SUPPLIER', warehouseId: id.warehouse, items: [{ productId: id.product, sku: 'SKU-W4', quantityExpected: 4 }] })
    expect(created.statusCode, created.body).toBeLessThan(300)
    const shipment = await scoped(() => db().inboundShipment.findFirstOrThrow({ where: { type: 'SUPPLIER' }, include: { items: true } }))
    const before = await onHand()
    const res = await post(`/api/fulfillment/inbound/${shipment.id}/receive`, { items: [{ itemId: shipment.items[0].id, quantityReceived: 4 }] })
    expect(res.statusCode, res.body).toBe(200)
    expect(await onHand()).toBe(before + 4)
  })
})
