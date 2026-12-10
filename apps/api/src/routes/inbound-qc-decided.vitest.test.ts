/**
 * N9 — Quality check › Decided (GET /fulfillment/inbound/qc-decided).
 *
 * 🔴 WHAT THIS GUARDS.
 *   - Every pass and scrap after receiving shows, newest first, with action, units, from, reason, when, who, the stock
 *     movement, the line with its product, the shipment, the PO number and the supplier.
 *   - Who: a user id shows the display name (else the e-mail); an old label shows as is.
 *   - Filters (action, from), search (SKU, reference, PO number, reason), the day window (default 30) and paging;
 *     per-action counts and unit totals use the same filters; a binned shipment's decisions show nowhere.
 *   - A bad action, from or days is a 400.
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
const ago = (days: number) => new Date(Date.now() - days * DAY)

beforeAll(async () => {
  database = await formulaDatabase()
  await db().userProfile.create({ data: { id: 'qd-user-sara', displayName: 'Sara M.', email: 'sara@test.invalid' } as never })
  await db().userProfile.create({ data: { id: 'qd-user-noname', displayName: '', email: 'luca@test.invalid' } as never })
  await scoped(async () => {
    await db().warehouse.create({ data: { id: 'qd-wh', code: 'QD-MAIN', name: 'Test main', isDefault: true } as never })
    await db().supplier.create({ data: { id: 'qd-sup', name: 'Test Supplier One' } as never })
    await db().purchaseOrder.create({ data: { id: 'qd-po', poNumber: 'PO-QD-0412', status: 'PARTIAL', supplierId: 'qd-sup', warehouseId: 'qd-wh' } as never })
    await db().product.create({ data: { id: 'qd-jkt', sku: 'JKT-BLK-S', name: 'Test jacket Black S', basePrice: 100, variantAttributes: { Color: 'Black', Size: 'S' } } as never })
    await db().inboundShipment.create({
      data: {
        id: 'qd-s1', type: 'SUPPLIER', status: 'RECEIVING', warehouseId: 'qd-wh', purchaseOrderId: 'qd-po', reference: 'DDT-QD-1',
        items: { create: [
          { id: 'qd-l1', productId: 'qd-jkt', sku: 'JKT-BLK-S', quantityExpected: 10, quantityReceived: 10 },
          { id: 'qd-l2', sku: 'GLV-RED-M', quantityExpected: 4, quantityReceived: 4 },
        ] },
      } as never,
    })
    await db().inboundShipment.create({
      data: { id: 'qd-bin', type: 'SUPPLIER', status: 'RECEIVING', warehouseId: 'qd-wh', reference: 'DDT-QD-BIN', deletedAt: ago(1), items: { create: [{ id: 'qd-lb', sku: 'BIN-SKU', quantityExpected: 1, quantityReceived: 1 }] } } as never,
    })
    const act = (id: string, data: Record<string, unknown>) => db().inboundQcAction.create({ data: { id, ...data } as never })
    await act('qd-a1', { inboundShipmentItemId: 'qd-l1', action: 'RELEASE', fromBucket: 'HELD', quantity: 4, actor: 'qd-user-sara', stockMovementId: 'mv-1', createdAt: ago(1) })
    await act('qd-a2', { inboundShipmentItemId: 'qd-l2', action: 'SCRAP', fromBucket: 'FAILED', quantity: 2, reason: 'Palm seam open', actor: 'qd-user-noname', createdAt: ago(2) })
    await act('qd-a3', { inboundShipmentItemId: 'qd-l1', action: 'SCRAP', fromBucket: 'PASSED', quantity: 1, reason: 'Shell cracked', actor: 'qc-queue-release', stockMovementId: 'mv-3', createdAt: ago(3) })
    await act('qd-a4', { inboundShipmentItemId: 'qd-l1', action: 'RELEASE', fromBucket: 'FAILED', quantity: 3, createdAt: ago(45) })
    await act('qd-ab', { inboundShipmentItemId: 'qd-lb', action: 'RELEASE', fromBucket: 'HELD', quantity: 1, createdAt: ago(1) })
  })
  app = Fastify()
  app.addHook('onRequest', (_request, _reply, done) => { withWorkspace(BUSINESS, done) })
  await app.register((await import('./fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() }, 60_000)

const URL_ = '/api/fulfillment/inbound/qc-decided'
const get = async (query = '', status = 200) => {
  const res = await app.inject({ method: 'GET', url: `${URL_}${query}` })
  expect(res.statusCode, res.body).toBe(status)
  return res.json()
}
const ids = (body: { items: Array<{ id: string }> }) => body.items.map((i) => i.id)

describe('N9 — Quality check › Decided', () => {
  it('🔴 last 30 days, newest first, binned hidden; counts and unit totals', async () => {
    const body = await get()
    expect(ids(body)).toEqual(['qd-a1', 'qd-a2', 'qd-a3'])
    expect(body.counts).toEqual({ passed: 1, scrapped: 2, all: 3 })
    expect(body.totals).toEqual({ passed: 4, scrapped: 3 })
    expect(ids(await get('?days=all'))).toEqual(['qd-a1', 'qd-a2', 'qd-a3', 'qd-a4'])
  })

  it('🔴 a row carries everything the board shows; who = display name, else e-mail, else the old label', async () => {
    const body = await get()
    const [a1, a2, a3] = body.items
    expect(a1).toMatchObject({
      id: 'qd-a1', action: 'passed', quantity: 4, from: 'HELD', reason: null, stockMovementId: 'mv-1',
      decidedBy: { id: 'qd-user-sara', name: 'Sara M.' },
      line: { id: 'qd-l1', sku: 'JKT-BLK-S', product: { title: 'Test jacket Black S', variant: 'Black · S', thumbnailUrl: null } },
      shipment: { id: 'qd-s1', reference: 'DDT-QD-1', type: 'SUPPLIER', status: 'RECEIVING' },
      purchaseOrder: { id: 'qd-po', poNumber: 'PO-QD-0412' },
      supplier: { id: 'qd-sup', name: 'Test Supplier One' },
    })
    expect(typeof a1.decidedAt).toBe('string')
    expect(a2).toMatchObject({ action: 'scrapped', from: 'FAILED', reason: 'Palm seam open', decidedBy: { name: 'luca@test.invalid' }, line: { product: { title: null } } })
    expect(a3).toMatchObject({ action: 'scrapped', from: 'PASSED', decidedBy: { id: 'qc-queue-release', name: 'qc-queue-release' } })
    expect((await get('?days=all')).items[3].decidedBy).toBeNull()
  })

  it('filters by action and from; search by SKU, reference, PO number and reason; pages', async () => {
    const scrapped = await get('?action=scrapped')
    expect(ids(scrapped)).toEqual(['qd-a2', 'qd-a3'])
    expect(scrapped.counts).toEqual({ passed: 1, scrapped: 2, all: 3 })
    expect(ids(await get('?from=PASSED'))).toEqual(['qd-a3'])
    expect(ids(await get('?q=glv-red'))).toEqual(['qd-a2'])
    expect(ids(await get('?q=DDT-QD-1')).length).toBe(3)
    expect(ids(await get('?q=PO-QD-0412')).length).toBe(3)
    expect(ids(await get('?q=cracked'))).toEqual(['qd-a3'])
    const page2 = await get('?pageSize=2&page=2')
    expect(page2).toMatchObject({ total: 3, page: 2, totalPages: 2 })
    expect(ids(page2)).toEqual(['qd-a3'])
  })

  it('a bad action, from or days is a 400', async () => {
    await get('?action=nope', 400)
    await get('?from=NOPE', 400)
    await get('?days=5', 400)
  })
})
