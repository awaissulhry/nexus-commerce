/**
 * IB-7 — the server gaps the ISR v2 Inbound screens found. Each addition is optional: an old caller sees what it saw.
 *
 * 🔴 WHAT THIS GUARDS.
 *   1. GET /suppliers/:id/scorecard carries fillRate: units received ÷ units expected over received/reconciled/closed
 *      shipments (an open shipment does not count).
 *   2. …and spend.eurCents: a USD PO × its shipment's rate; a USD PO with no rate stays in USD under `unconverted`
 *      (never a made-up rate). The old spend.totalCents is unchanged.
 *   3. GET /inbound/:id names the supplier (supplierName and purchaseOrder.supplier).
 *   4. GET /inbound/sku-lookup finds a product straight from the database: exact SKU first, then prefix, sellable only,
 *      with productId; an empty query finds nothing.
 *   5. POST /inbound/:id/transition with a stale expectedVersion → 409 VERSION_MOVED and nothing moves; the right one
 *      moves; without it as before; a cancel's reason is on the history row.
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
const DAY = 86400_000

beforeAll(async () => {
  database = await formulaDatabase()
  await scoped(async () => {
    await db().warehouse.create({ data: { id: 'g7-wh', code: 'G7-MAIN', name: 'Test main', isDefault: true } as never })
    await db().supplier.create({ data: { id: 'g7-sup', name: 'Test Gear Co.', defaultCurrency: 'USD', leadTimeDays: 30 } as never })
    const created = new Date(Date.now() - 20 * DAY)
    // PO 1 (USD, rate on its shipment): received 18 of 20.
    await db().purchaseOrder.create({ data: { id: 'g7-po1', poNumber: 'TEST-G7-1', supplierId: 'g7-sup', status: 'RECEIVED', totalCents: 10000, currencyCode: 'USD', createdAt: created } as never })
    await db().inboundShipment.create({
      data: {
        id: 'g7-s1', type: 'SUPPLIER', status: 'RECEIVED', warehouseId: 'g7-wh', purchaseOrderId: 'g7-po1', currencyCode: 'USD', exchangeRate: '0.9',
        arrivedAt: new Date(Date.now() - 5 * DAY), expectedAt: new Date(Date.now() - 4 * DAY),
        items: { create: [{ sku: 'G7-A', quantityExpected: 12, quantityReceived: 12 }, { sku: 'G7-B', quantityExpected: 8, quantityReceived: 6 }] },
      } as never,
    })
    // PO 2 (USD, no rate anywhere): its shipment is closed, 10 of 10.
    await db().purchaseOrder.create({ data: { id: 'g7-po2', poNumber: 'TEST-G7-2', supplierId: 'g7-sup', status: 'RECEIVED', totalCents: 5000, currencyCode: 'USD', createdAt: created } as never })
    await db().inboundShipment.create({
      data: {
        id: 'g7-s2', type: 'SUPPLIER', status: 'CLOSED', warehouseId: 'g7-wh', purchaseOrderId: 'g7-po2', currencyCode: 'USD',
        arrivedAt: new Date(Date.now() - 3 * DAY), items: { create: [{ sku: 'G7-C', quantityExpected: 10, quantityReceived: 10 }] },
      } as never,
    })
    // PO 3 (EUR): its shipment is still receiving (not in the fill rate).
    await db().purchaseOrder.create({ data: { id: 'g7-po3', poNumber: 'TEST-G7-3', supplierId: 'g7-sup', status: 'SUBMITTED', totalCents: 2000, currencyCode: 'EUR', createdAt: created } as never })
    await db().inboundShipment.create({
      data: {
        id: 'g7-s3', type: 'SUPPLIER', status: 'RECEIVING', warehouseId: 'g7-wh', purchaseOrderId: 'g7-po3',
        items: { create: [{ sku: 'G7-D', quantityExpected: 50, quantityReceived: 1 }] },
      } as never,
    })
    // Moves (item 5).
    for (const id of ['v', 'c', 'n']) {
      await db().inboundShipment.create({ data: { id: `g7-m${id}`, type: 'SUPPLIER', status: 'SUBMITTED', warehouseId: 'g7-wh', version: 3 } as never })
    }
    // Products (item 4).
    await db().product.create({ data: { id: 'g7-p-par', sku: 'G7JKT', name: 'Test Jacket', isParent: true, basePrice: 10 } as never })
    await db().product.create({ data: { id: 'g7-p-m', sku: 'G7JKT-M', name: 'Test Jacket M', parentId: 'g7-p-par', basePrice: 10 } as never })
    await db().product.create({ data: { id: 'g7-p-l', sku: 'G7JKT-L', name: 'Test Jacket L', parentId: 'g7-p-par', basePrice: 10 } as never })
    await db().product.create({ data: { id: 'g7-p-x', sku: 'g7jkt-m-x', name: 'Test Jacket M extra', basePrice: 10 } as never })
    await db().product.create({ data: { id: 'g7-p-gone', sku: 'G7JKT-S', name: 'Gone', basePrice: 10, deletedAt: new Date() } as never })
  })
  app = Fastify()
  app.addHook('onRequest', (_request, _reply, done) => { withWorkspace(BUSINESS, done) })
  await app.register((await import('./fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() }, 60_000)

const get = (url: string) => app.inject({ method: 'GET', url })
const move = (id: string, payload: Record<string, unknown>) => app.inject({ method: 'POST', url: `/api/fulfillment/inbound/${id}/transition`, payload })

describe('IB-7 supplier scorecard', () => {
  it('🔴 1 · fill rate over received and closed shipments only: 28 of 30', async () => {
    const res = await get('/api/fulfillment/suppliers/g7-sup/scorecard?windowDays=90')
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json().fillRate).toEqual({ shipmentCount: 2, unitsExpected: 30, unitsReceived: 28, percent: (28 / 30) * 100 })
  })

  it('🔴 2 · spend in euro × the shipment rate; no rate → kept in USD, never converted; the total never adds dollars to euros', async () => {
    const spend = (await get('/api/fulfillment/suppliers/g7-sup/scorecard?windowDays=90')).json().spend
    expect(spend).toMatchObject({ totalCents: 15000, currencyCode: 'USD', poCount: 3, eurCents: 9000 + 2000 })
    expect(spend.byCurrency).toEqual([{ currencyCode: 'USD', totalCents: 15000, poCount: 2 }, { currencyCode: 'EUR', totalCents: 2000, poCount: 1 }])
    expect(spend.unconverted).toEqual([{ currencyCode: 'USD', cents: 5000, poCount: 1 }])
  })
})

describe('IB-7 shipment detail', () => {
  it('🔴 3 · names the PO supplier', async () => {
    const body = (await get('/api/fulfillment/inbound/g7-s1')).json()
    expect(body.supplierName).toBe('Test Gear Co.')
    expect(body.purchaseOrder.supplier).toEqual({ id: 'g7-sup', name: 'Test Gear Co.' })
    expect((await get('/api/fulfillment/inbound/g7-mv')).json().supplierName).toBeNull()
  })
})

describe('IB-7 SKU lookup', () => {
  it('🔴 4 · exact SKU first, then prefix; no parent, no deleted; productId; empty query → nothing', async () => {
    const items = (await get('/api/fulfillment/inbound/sku-lookup?q=g7jkt-m')).json().items
    expect(items.map((i: { sku: string; exact: boolean }) => [i.sku, i.exact])).toEqual([['G7JKT-M', true], ['g7jkt-m-x', false]])
    expect(items[0]).toMatchObject({ id: 'g7-p-m', productId: 'g7-p-m', name: 'Test Jacket M', isParent: false })
    const all = (await get('/api/fulfillment/inbound/sku-lookup?q=G7JKT&limit=2')).json().items
    expect(all.map((i: { sku: string }) => i.sku)).toEqual(['G7JKT-L', 'G7JKT-M'])
    expect((await get('/api/fulfillment/inbound/sku-lookup?q=%20')).json().items).toEqual([])
  })
})

describe('IB-7 transition', () => {
  it('🔴 5 · stale expectedVersion → 409 VERSION_MOVED, nothing moves; right one moves; absent as before; cancel reason kept', async () => {
    const stale = await move('g7-mv', { status: 'IN_TRANSIT', expectedVersion: 2 })
    expect(stale.statusCode, stale.body).toBe(409)
    expect(stale.json()).toMatchObject({ code: 'VERSION_MOVED', version: 3 })
    expect((await scoped(() => db().inboundShipment.findUnique({ where: { id: 'g7-mv' } })))?.status).toBe('SUBMITTED')

    const right = await move('g7-mv', { status: 'IN_TRANSIT', expectedVersion: 3 })
    expect(right.statusCode, right.body).toBe(200)
    expect(right.json()).toMatchObject({ status: 'IN_TRANSIT', version: 4 })

    const old = await move('g7-mn', { status: 'IN_TRANSIT' })
    expect(old.statusCode, old.body).toBe(200)
    expect((await move('g7-mn', { status: 'IN_TRANSIT', expectedVersion: 'x' })).statusCode).toBe(400)

    const cancel = await move('g7-mc', { status: 'CANCELLED', reason: '  Supplier out of stock  ' })
    expect(cancel.statusCode, cancel.body).toBe(200)
    const history = (await get('/api/fulfillment/inbound/g7-mc')).json().history
    expect(history[0]).toMatchObject({ action: 'status', reason: 'Supplier out of stock', after: { status: 'CANCELLED' } })
  })
})
