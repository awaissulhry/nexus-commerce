/**
 * N7 — the Problems page list (GET /fulfillment/inbound/discrepancies) and its tiles (…/discrepancies/kpis).
 *
 * 🔴 WHAT THIS GUARDS.
 *   - Tabs follow board I-34 (open = REPORTED, ack, disputed, closed = RESOLVED + WAIVED, all) and every tab count uses the
 *     same filters; a binned shipment's problem shows nowhere.
 *   - Filters (reason, supplier, warehouse), search (reference, PO number, SKU, description), sorts (age, cost, qty,
 *     reported) and paging.
 *   - Each row carries shipment, PO number, supplier, the line with its product (title, variant, photo) and ageDays.
 *   - kpis: open count, money at stake per currency + unpriced, oldest open age, disputed, decided in the last 30 days.
 *   - A bad tab or sort is a 400.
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
const DAY = 86_400_000
const ago = (days: number) => new Date(Date.now() - days * DAY - 60_000)

beforeAll(async () => {
  database = await formulaDatabase()
  await scoped(async () => {
    await db().warehouse.create({ data: { id: 'pl-wh1', code: 'PL-ONE', name: 'Test one', isDefault: true } as never })
    await db().warehouse.create({ data: { id: 'pl-wh2', code: 'PL-TWO', name: 'Test two' } as never })
    await db().supplier.create({ data: { id: 'pl-sup1', name: 'Test Supplier One' } as never })
    await db().supplier.create({ data: { id: 'pl-sup2', name: 'Test Supplier Two' } as never })
    await db().purchaseOrder.create({ data: { id: 'pl-po1', poNumber: 'PO-PL-0001', status: 'PARTIAL', supplierId: 'pl-sup1', warehouseId: 'pl-wh1' } as never })
    await db().purchaseOrder.create({ data: { id: 'pl-po2', poNumber: 'PO-PL-0002', status: 'PARTIAL', supplierId: 'pl-sup2', warehouseId: 'pl-wh2' } as never })
    await db().product.create({ data: { id: 'pl-glove', sku: 'GLV-BLK-M', name: 'Test glove Black M', basePrice: 30, variantAttributes: { Color: 'Black', Size: 'M' } } as never })
    await db().productImage.create({ data: { productId: 'pl-glove', url: 'https://img.test/glove.jpg', type: 'MAIN' } as never })
    await db().inboundShipment.create({
      data: {
        id: 'pl-s1', type: 'SUPPLIER', status: 'PARTIALLY_RECEIVED', warehouseId: 'pl-wh1', purchaseOrderId: 'pl-po1', reference: 'DDT-PL-111', currencyCode: 'EUR',
        items: { create: [{ id: 'pl-line', productId: 'pl-glove', sku: 'GLV-BLK-M', quantityExpected: 10, quantityReceived: 8 }] },
      } as never,
    })
    await db().inboundShipment.create({ data: { id: 'pl-s2', type: 'SUPPLIER', status: 'ARRIVED', warehouseId: 'pl-wh2', purchaseOrderId: 'pl-po2', reference: 'DDT-PL-222', currencyCode: 'USD' } as never })
    await db().inboundShipment.create({ data: { id: 'pl-bin', type: 'SUPPLIER', status: 'ARRIVED', warehouseId: 'pl-wh1', reference: 'DDT-PL-BIN', deletedAt: ago(1) } as never })
    const problem = (id: string, data: Record<string, unknown>) =>
      db().inboundDiscrepancy.create({ data: { id, reasonCode: 'SHORT_SHIP', ...data } as never })
    await problem('pl-a', { inboundShipmentId: 'pl-s1', inboundShipmentItemId: 'pl-line', status: 'REPORTED', costImpactCents: 6000, quantityImpact: 2, reportedAt: ago(9), description: 'Two pairs missing' })
    await problem('pl-b', { inboundShipmentId: 'pl-s1', reasonCode: 'DAMAGED', status: 'REPORTED', costImpactCents: null, quantityImpact: 1, reportedAt: ago(3), description: 'Wet carton' })
    await problem('pl-c', { inboundShipmentId: 'pl-s2', status: 'ACKNOWLEDGED', costImpactCents: 1500, quantityImpact: 5, reportedAt: ago(5) })
    await problem('pl-d', { inboundShipmentId: 'pl-s2', reasonCode: 'QUALITY_ISSUE', status: 'DISPUTED', costImpactCents: 900, reportedAt: ago(20), resolvedAt: ago(2) })
    await problem('pl-e', { inboundShipmentId: 'pl-s1', status: 'RESOLVED', costImpactCents: 300, reportedAt: ago(40), resolvedAt: ago(35) })
    await problem('pl-f', { inboundShipmentId: 'pl-s2', status: 'WAIVED', reportedAt: ago(12), resolvedAt: ago(10) })
    await problem('pl-x', { inboundShipmentId: 'pl-bin', status: 'REPORTED', costImpactCents: 99_999, reportedAt: ago(30) })
  })
  app = Fastify()
  app.addHook('onRequest', (_request, _reply, done) => { withWorkspace(BUSINESS, done) })
  await app.register((await import('./fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() }, 60_000)

const get = async (url: string, status = 200) => {
  const res = await app.inject({ method: 'GET', url })
  expect(res.statusCode, res.body).toBe(status)
  return res.json()
}
const ids = (body: { items: Array<{ id: string }> }) => body.items.map((i) => i.id)
const LIST = '/api/fulfillment/inbound/discrepancies'

describe('N7 — Problems list', () => {
  it('🔴 tabs follow the board, every count uses the same filters, a binned shipment shows nowhere', async () => {
    const open = await get(LIST)
    expect(open.tab).toBe('open')
    expect(ids(open)).toEqual(['pl-a', 'pl-b']) // age: oldest first
    expect(open.tabCounts).toEqual({ open: 2, ack: 1, disputed: 1, closed: 2, all: 6 })
    expect(ids(await get(`${LIST}?tab=ack`))).toEqual(['pl-c'])
    expect(ids(await get(`${LIST}?tab=disputed`))).toEqual(['pl-d'])
    expect(ids(await get(`${LIST}?tab=closed`)).sort()).toEqual(['pl-e', 'pl-f'])
    const filtered = await get(`${LIST}?tab=all&supplierId=pl-sup2`)
    expect(ids(filtered).sort()).toEqual(['pl-c', 'pl-d', 'pl-f'])
    expect(filtered.tabCounts).toEqual({ open: 0, ack: 1, disputed: 1, closed: 1, all: 3 })
  })

  it('🔴 a row carries shipment, PO, supplier, the line with its product, and its age', async () => {
    const row = (await get(LIST)).items.find((i: { id: string }) => i.id === 'pl-a')
    expect(row).toMatchObject({
      id: 'pl-a', reasonCode: 'SHORT_SHIP', status: 'REPORTED', costImpactCents: 6000, ageDays: 9,
      shipment: { id: 'pl-s1', reference: 'DDT-PL-111', status: 'PARTIALLY_RECEIVED', currencyCode: 'EUR', warehouseId: 'pl-wh1' },
      purchaseOrder: { id: 'pl-po1', poNumber: 'PO-PL-0001' },
      supplier: { id: 'pl-sup1', name: 'Test Supplier One' },
      line: { id: 'pl-line', sku: 'GLV-BLK-M', product: { title: 'Test glove Black M', variant: 'Black · M', thumbnailUrl: 'https://img.test/glove.jpg' } },
    })
    expect((await get(LIST)).items.find((i: { id: string }) => i.id === 'pl-b').line).toBeNull()
  })

  it('filters by reason and warehouse; search by reference, PO number, SKU and description', async () => {
    expect(ids(await get(`${LIST}?tab=all&reason=DAMAGED`))).toEqual(['pl-b'])
    expect(ids(await get(`${LIST}?tab=all&warehouseId=pl-wh2`)).sort()).toEqual(['pl-c', 'pl-d', 'pl-f'])
    expect(ids(await get(`${LIST}?tab=all&q=ddt-pl-222`)).sort()).toEqual(['pl-c', 'pl-d', 'pl-f'])
    expect(ids(await get(`${LIST}?tab=all&q=PO-PL-0001`)).sort()).toEqual(['pl-a', 'pl-b', 'pl-e'])
    expect(ids(await get(`${LIST}?tab=all&q=GLV-BLK`))).toEqual(['pl-a'])
    expect(ids(await get(`${LIST}?tab=all&q=wet`))).toEqual(['pl-b'])
  })

  it('sorts by cost (no amount last), qty and newest; pages', async () => {
    expect(ids(await get(`${LIST}?tab=all&sort=cost`))).toEqual(['pl-a', 'pl-c', 'pl-d', 'pl-e', 'pl-f', 'pl-b'])
    expect(ids(await get(`${LIST}?tab=all&sort=qty`)).slice(0, 3)).toEqual(['pl-c', 'pl-a', 'pl-b'])
    expect(ids(await get(`${LIST}?tab=all&sort=reported`))[0]).toBe('pl-b')
    const page2 = await get(`${LIST}?tab=all&sort=reported&pageSize=4&page=2`)
    expect(page2).toMatchObject({ total: 6, page: 2, pageSize: 4, totalPages: 2 })
    expect(page2.items).toHaveLength(2)
  })

  it('a bad tab or sort is a 400', async () => {
    await get(`${LIST}?tab=nope`, 400)
    await get(`${LIST}?sort=nope`, 400)
  })
})

describe('N7 — Problems tiles', () => {
  it('🔴 open count, money at stake + unpriced, oldest open, disputed, decided in 30 days', async () => {
    expect(await get(`${LIST}/kpis`)).toEqual({
      openProblems: 3,
      atStake: [{ currencyCode: 'EUR', cents: 6000 }, { currencyCode: 'USD', cents: 1500 }],
      unpricedProblems: 1,
      oldestOpenDays: 9,
      disputed: 1,
      decidedLast30d: 2,
    })
  })
})
