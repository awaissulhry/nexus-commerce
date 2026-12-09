/**
 * Stock W2-4 — old Inbound TRANSFER shipments become Stock transfers (`/api/stock/transfer-orders/inbound-cutover`):
 *   - the list shows only open TRANSFER rows (not a SUPPLIER row, not a closed or cancelled TRANSFER, not a binned one);
 *   - convert makes a DRAFT transfer from the chosen source to the row's destination with what is left, and closes the
 *     inbound row as Inbound closes one (CLOSED, closedAt, version + 1) with the cutover note appended;
 *   - a partly received row → only the rest; a second convert → 409; a stale version → 409; an FBA source → 409;
 *   - the closed row then refuses a receive.
 *
 * Real SQL (PGlite with the production schema); the real route plugin in a Fastify app. Every id is invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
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
vi.mock('../product-read-cache.service.js', () => ({ productReadCacheService: { refresh: vi.fn(async () => undefined), refreshMany: vi.fn(async () => undefined), refreshInTransaction: vi.fn(async () => undefined) } }))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client

type Json = any
const loc = { main: '', second: '', fba: '' }
let secondWarehouse = ''
let app: FastifyInstance

async function call(method: 'GET' | 'POST', url: string, payload?: unknown): Promise<{ status: number; body: Json }> {
  const response = await app.inject({ method, url, ...(payload === undefined ? {} : { payload: payload as never }) })
  return { status: response.statusCode, body: response.json() }
}
const convert = (id: string, payload: unknown) => call('POST', `/api/stock/transfer-orders/inbound-cutover/${id}`, payload)

async function aProduct() {
  return inside(async () => (await db().product.create({ data: { sku: `TEST-W24-${randomUUID().slice(0, 8)}`, name: 'Test jacket', basePrice: '10.00' } as never })).id)
}

/** An old inbound shipment as production holds them: destination = the second warehouse. */
async function anInbound(opts: { type?: string; status?: string; deletedAt?: Date; notes?: string; items: Array<{ productId: string | null; expected: number; received?: number; held?: number }> }) {
  return inside(async () => (await db().inboundShipment.create({
    data: {
      type: (opts.type ?? 'TRANSFER') as never, status: (opts.status ?? 'IN_TRANSIT') as never, warehouseId: secondWarehouse,
      reference: `TEST-W24-${randomUUID().slice(0, 6)}`, notes: opts.notes ?? null, deletedAt: opts.deletedAt ?? null,
      items: { create: opts.items.map((i, n) => ({ productId: i.productId, sku: `SKU-W24-${n}`, quantityExpected: i.expected, quantityReceived: i.received ?? 0, quantityHeld: i.held ?? 0 })) },
    },
  })).id)
}
const inboundRow = (id: string) => inside(() => db().inboundShipment.findUniqueOrThrow({ where: { id }, select: { status: true, closedAt: true, version: true, notes: true } }))
const movementCount = () => inside(() => db().stockMovement.count())

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const main = await db().warehouse.create({ data: { code: 'TEST-W24-WH1', name: 'Main', isDefault: true } as never })
    const second = await db().warehouse.create({ data: { code: 'TEST-W24-WH2', name: 'Second' } as never })
    secondWarehouse = second.id
    loc.main = (await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-W24-MAIN', name: 'Main warehouse', warehouseId: main.id } })).id
    loc.second = (await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-W24-SECOND', name: 'Second warehouse', warehouseId: second.id } })).id
    loc.fba = (await db().stockLocation.create({ data: { type: 'AMAZON_FBA', code: 'TEST-W24-FBA', name: 'Amazon FBA' } })).id
  })
  app = Fastify()
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(business, done) })
  await app.register((await import('../../routes/stock-transfers.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
})

describe('Stock W2-4 — Inbound TRANSFER cutover', () => {
  it('the list shows only open TRANSFER rows, with the destination and what is left per line', async () => {
    const p = await aProduct()
    const open = await anInbound({ status: 'ARRIVED', items: [{ productId: p, expected: 6, received: 2, held: 1 }] })
    const supplier = await anInbound({ type: 'SUPPLIER', items: [{ productId: p, expected: 3 }] })
    const closed = await anInbound({ status: 'CLOSED', items: [{ productId: p, expected: 3 }] })
    const cancelled = await anInbound({ status: 'CANCELLED', items: [{ productId: p, expected: 3 }] })
    const binned = await anInbound({ deletedAt: new Date(), items: [{ productId: p, expected: 3 }] })

    const listed = await call('GET', '/api/stock/transfer-orders/inbound-cutover')
    expect(listed.status, JSON.stringify(listed.body)).toBe(200)
    const ids = (listed.body.items as Json[]).map((i) => i.id)
    expect(ids).toContain(open)
    for (const other of [supplier, closed, cancelled, binned]) expect(ids).not.toContain(other)
    const row = (listed.body.items as Json[]).find((i) => i.id === open)
    expect(row).toMatchObject({ status: 'ARRIVED', destination: { id: loc.second, type: 'WAREHOUSE' }, left: 4 })
    expect(row.lines).toEqual([expect.objectContaining({ productId: p, variationId: null, expected: 6, received: 2, held: 1, failed: 0, left: 4 })])
  })

  it('convert: a DRAFT transfer of the rest, the inbound row closed as Inbound closes one, the note appended, nothing booked', async () => {
    const a = await aProduct()
    const b = await aProduct()
    const c = await aProduct()
    const id = await anInbound({ notes: 'Old note', items: [{ productId: a, expected: 5 }, { productId: b, expected: 4, received: 1 }, { productId: c, expected: 2, received: 2 }, { productId: null, expected: 3 }] })
    const before = await inboundRow(id)
    const moves = await movementCount()

    const done = await convert(id, { sourceLocationId: loc.main, version: before.version })
    expect(done.status, JSON.stringify(done.body)).toBe(201)
    const transfer = done.body.transfer
    expect(transfer).toMatchObject({ status: 'DRAFT', number: expect.stringMatching(/^TR-\d{6}$/), sourceLocationId: loc.main, destinationLocationId: loc.second })
    const lines = (transfer.lines as Json[]).map((l) => ({ productId: l.productId, variationId: l.variationId, quantity: l.quantity })).sort((x, y) => x.quantity - y.quantity)
    // a: 5 left; b: partly received → only the 3 left; c: fully received → no line; the line without a product → skipped.
    expect(lines).toEqual([{ productId: b, variationId: null, quantity: 3 }, { productId: a, variationId: null, quantity: 5 }])
    expect(done.body.skipped).toHaveLength(1)
    expect(done.body.inbound).toEqual({ id, status: 'CLOSED', version: before.version + 1 })

    // A — the same fields as Inbound's own close: CLOSED, closedAt set, version + 1.
    const after = await inboundRow(id)
    expect(after.status).toBe('CLOSED')
    expect(after.closedAt).toBeInstanceOf(Date)
    expect(after.version).toBe(before.version + 1)
    // C — the old notes kept, the cutover note appended on a new line.
    const day = new Date().toISOString().slice(0, 10)
    expect(after.notes).toBe(`Old note\nMoved to Stock › Transfers on ${day}; nothing was booked here. Converted to stock transfer ${transfer.number}.`)

    // Nothing moved: the transfer is a draft; the source goes down only when it ships.
    expect(await movementCount()).toBe(moves)
    expect(await inside(() => db().eventOutbox.count({ where: { type: 'inventory.transfer_changed' } }))).toBeGreaterThan(0)
  })

  it('a second convert → 409 NOT_OPEN, one transfer only', async () => {
    const p = await aProduct()
    const id = await anInbound({ items: [{ productId: p, expected: 2 }] })
    expect((await convert(id, { sourceLocationId: loc.main })).status).toBe(201)
    const again = await convert(id, { sourceLocationId: loc.main })
    expect(again).toMatchObject({ status: 409, body: { code: 'NOT_OPEN', status: 'CLOSED' } })
    expect(await inside(() => db().stockTransferLine.count({ where: { productId: p } }))).toBe(1)
  })

  it('a stale version → 409 STALE_VERSION, nothing written', async () => {
    const p = await aProduct()
    const id = await anInbound({ items: [{ productId: p, expected: 2 }] })
    const stale = await convert(id, { sourceLocationId: loc.main, version: 99 })
    expect(stale).toMatchObject({ status: 409, body: { code: 'STALE_VERSION' } })
    expect((await inboundRow(id)).status).toBe('IN_TRANSIT')
    expect(await inside(() => db().stockTransferLine.count({ where: { productId: p } }))).toBe(0)
  })

  it('an FBA source, the destination itself, a SUPPLIER row and a missing source are refused; the row stays open', async () => {
    const p = await aProduct()
    const id = await anInbound({ items: [{ productId: p, expected: 2 }] })
    expect(await convert(id, { sourceLocationId: loc.fba })).toMatchObject({ status: 409, body: { code: 'PROTECTED_LOCATION' } })
    expect(await convert(id, { sourceLocationId: loc.second })).toMatchObject({ status: 400, body: { code: 'SAME_LOCATION' } })
    expect(await convert(id, {})).toMatchObject({ status: 400, body: { code: 'BAD_INPUT' } })
    const supplier = await anInbound({ type: 'SUPPLIER', items: [{ productId: p, expected: 2 }] })
    expect(await convert(supplier, { sourceLocationId: loc.main })).toMatchObject({ status: 409, body: { code: 'NOT_A_TRANSFER' } })
    expect(await convert('no-such-row', { sourceLocationId: loc.main })).toMatchObject({ status: 404, body: { code: 'NOT_FOUND' } })
    expect((await inboundRow(id)).status).toBe('IN_TRANSIT')
    expect(await inside(() => db().stockTransferLine.count({ where: { productId: p } }))).toBe(0)
  })

  it('nothing left (all received) → 409 NOTHING_LEFT, the row stays open', async () => {
    const p = await aProduct()
    const id = await anInbound({ status: 'PARTIALLY_RECEIVED', items: [{ productId: p, expected: 2, received: 2 }] })
    expect(await convert(id, { sourceLocationId: loc.main })).toMatchObject({ status: 409, body: { code: 'NOTHING_LEFT' } })
    expect((await inboundRow(id)).status).toBe('PARTIALLY_RECEIVED')
  })

  it('the converted row then refuses a receive, and no stock moves', async () => {
    const p = await aProduct()
    const id = await anInbound({ items: [{ productId: p, expected: 4 }] })
    expect((await convert(id, { sourceLocationId: loc.main })).status).toBe(201)
    const item = await inside(() => db().inboundShipmentItem.findFirstOrThrow({ where: { inboundShipmentId: id }, select: { id: true } }))
    const moves = await movementCount()
    const { receiveItems } = await import('../inbound.service.js')
    await expect(inside(() => receiveItems({ shipmentId: id, items: [{ itemId: item.id, quantityReceived: 4 }] }))).rejects.toMatchObject({ code: 'TRANSFER_MOVED' })
    expect(await movementCount()).toBe(moves)
    expect(await inside(() => db().inboundShipmentItem.findUniqueOrThrow({ where: { id: item.id }, select: { quantityReceived: true } }))).toEqual({ quantityReceived: 0 })
  })
})
