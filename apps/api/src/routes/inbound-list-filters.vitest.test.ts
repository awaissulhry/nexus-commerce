/**
 * IB-3 (N11) — Inbound list filters: warehouse, supplier, ETA (ISR v2, Owner O6).
 *
 * 🔴 WHAT THIS GUARDS.
 *   - warehouseId / supplierId (`own` = own manufacturing) / eta, each a comma list, narrow GET /fulfillment/inbound.
 *   - The ETA parts use Rome days: late = before today and not received; today; week = the next 6 days; later; none.
 *   - The Arriving bar on /kpis counts the same parts (on-the-way shipments), so a part's number = its filtered list.
 *   - CONTROL: no new parameter = the list as before.
 *
 * Real PostgreSQL in-process (PGlite), the real routes through Fastify inject. Every id is invented.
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
import { dayStart } from '../services/supply/inbound-arrivals-tiles.js'

const BUSINESS = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const scoped = <T>(work: () => Promise<T>) => withWorkspace(BUSINESS, work)
const db = () => database.client
let app: FastifyInstance
const DAY = 86_400_000
const noon = (days: number) => new Date(dayStart(new Date()).getTime() + days * DAY + 12 * 3_600_000)

beforeAll(async () => {
  database = await formulaDatabase()
  await scoped(async () => {
    await db().warehouse.create({ data: { id: 'if-wh-a', code: 'IF-A', name: 'Test A', isDefault: true } as never })
    await db().warehouse.create({ data: { id: 'if-wh-b', code: 'IF-B', name: 'Test B' } as never })
    await db().supplier.create({ data: { id: 'if-sup-1', name: 'Test supplier one' } as never })
    await db().supplier.create({ data: { id: 'if-sup-2', name: 'Test supplier two' } as never })
    await db().purchaseOrder.create({ data: { id: 'if-po-1', poNumber: 'TEST-IF-PO-1', status: 'SUBMITTED', supplierId: 'if-sup-1', warehouseId: 'if-wh-a' } as never })
    await db().purchaseOrder.create({ data: { id: 'if-po-2', poNumber: 'TEST-IF-PO-2', status: 'SUBMITTED', supplierId: 'if-sup-2', warehouseId: 'if-wh-b' } as never })
    const ship = (id: string, data: Record<string, unknown>) => db().inboundShipment.create({
      data: { id, type: 'SUPPLIER', status: 'SUBMITTED', warehouseId: 'if-wh-a', reference: `TEST-${id}`, items: { create: [{ sku: 'SKU-IF', quantityExpected: 10 }] }, ...data } as never,
    })
    await ship('if-late', { purchaseOrderId: 'if-po-1', expectedAt: noon(-3) })
    await ship('if-late-done', { purchaseOrderId: 'if-po-1', expectedAt: noon(-3), status: 'RECEIVED' })
    await ship('if-today', { purchaseOrderId: 'if-po-2', warehouseId: 'if-wh-b', expectedAt: noon(0), status: 'IN_TRANSIT' })
    await ship('if-week', { purchaseOrderId: 'if-po-2', warehouseId: 'if-wh-b', expectedAt: noon(3) })
    await ship('if-later', { expectedAt: noon(20) })
    await ship('if-none', { type: 'MANUFACTURING' })
  })
  app = Fastify()
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(BUSINESS, done) })
  await app.register((await import('./fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() }, 60_000)

const ids = async (query: string) => {
  const res = await app.inject({ method: 'GET', url: `/api/fulfillment/inbound?pageSize=200${query}` })
  expect(res.statusCode, res.body).toBe(200)
  return (res.json().items as Array<{ id: string }>).map((s) => s.id).sort()
}

describe('IB-3 — warehouse, supplier and ETA filters', () => {
  it('CONTROL: no new parameter lists every live shipment', async () => {
    expect(await ids('')).toEqual(['if-late', 'if-late-done', 'if-later', 'if-none', 'if-today', 'if-week'])
  })

  it('🔴 warehouseId narrows to that warehouse (comma list = either)', async () => {
    expect(await ids('&warehouseId=if-wh-b')).toEqual(['if-today', 'if-week'])
    expect(await ids('&warehouseId=if-wh-a,if-wh-b')).toHaveLength(6)
  })

  it('🔴 supplierId narrows by the PO\'s supplier; own = own manufacturing', async () => {
    expect(await ids('&supplierId=if-sup-1')).toEqual(['if-late', 'if-late-done'])
    expect(await ids('&supplierId=own')).toEqual(['if-none'])
    expect(await ids('&supplierId=if-sup-2,own')).toEqual(['if-none', 'if-today', 'if-week'])
  })

  it('🔴 eta parts: late skips received shipments; today, week, later, none by Rome day; combined with the others', async () => {
    expect(await ids('&eta=late')).toEqual(['if-late'])
    expect(await ids('&eta=today')).toEqual(['if-today'])
    expect(await ids('&eta=week')).toEqual(['if-week'])
    expect(await ids('&eta=later')).toEqual(['if-later'])
    expect(await ids('&eta=none')).toEqual(['if-none'])
    expect(await ids('&eta=today,week&warehouseId=if-wh-b&status=IN_TRANSIT')).toEqual(['if-today'])
    expect(await ids('&eta=bogus')).toHaveLength(6) // an unknown part is ignored, not an empty list
  })

  it('🔴 the Arriving bar counts the same parts as the filtered list', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/fulfillment/inbound/kpis' })
    expect(res.statusCode, res.body).toBe(200)
    const { arriving, today } = res.json()
    expect(arriving.parts).toEqual({ late: 1, today: 1, week: 1, later: 1, none: 1 })
    expect(arriving.shipments).toBe(5)
    expect(arriving.units).toBe(50)
    expect(today).toMatchObject({ due: 1, arrived: 0, notHere: 1 })
  })
})
