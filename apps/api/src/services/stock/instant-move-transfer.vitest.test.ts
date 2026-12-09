/**
 * Stock W2-5 — an instant move (POST /api/stock/transfer, each item of POST /api/stock/bulk-transfer) is also a transfer
 * order, born RECEIVED, written in the move's own transaction:
 *   - one RECEIVED transfer with one line (quantity = shipped = received), both ends, shippedAt = receivedAt, createdBy;
 *     a number from the transfer series; both movements point at it; one inventory.transfer_changed fact;
 *   - a refused move (not enough stock; out of Amazon FBA) writes no transfer and no movement;
 *   - a bulk move writes one transfer per item (each item is its own transaction, as before);
 *   - the Transfers list (GET /api/stock/transfer-orders) shows them; the old movement list still pairs both sides.
 *
 * Real SQL (PGlite with the production schema); the real route plugins in a Fastify app.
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
vi.mock('../advertising/ads-cache.js', () => ({
  cached: async (_key: string, _ttl: number, work: () => Promise<unknown>) => work(),
  peekCached: async () => undefined,
  putCached: () => undefined,
  flushAdsCache: async () => undefined,
}))
vi.mock('../product-read-cache.service.js', () => ({ productReadCacheService: { refresh: vi.fn(async () => undefined), refreshMany: vi.fn(async () => undefined), refreshInTransaction: vi.fn(async () => undefined) } }))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client

type Json = any
const loc = { main: '', second: '', third: '', fba: '' }
let app: FastifyInstance

async function call(method: 'GET' | 'POST', url: string, payload?: unknown): Promise<{ status: number; body: Json }> {
  const response = await app.inject({ method, url, ...(payload === undefined ? {} : { payload: payload as never }) })
  return { status: response.statusCode, body: response.json() }
}
const post = (url: string, payload: unknown) => call('POST', url, payload)
const transfersOf = (productId: string) =>
  inside(() => db().stockTransfer.findMany({ where: { lines: { some: { productId } } }, include: { lines: true }, orderBy: { createdAt: 'asc' } }))
const movesOf = (productId: string) =>
  inside(() => db().stockMovement.findMany({
    where: { productId, reason: { in: ['TRANSFER_OUT', 'TRANSFER_IN'] } },
    orderBy: { createdAt: 'asc' },
    select: { reason: true, change: true, locationId: true, referenceType: true, referenceId: true, fromLocationId: true, toLocationId: true },
  }))
const factsFor = (transferId: string) =>
  inside(async () => (await db().eventOutbox.findMany({ where: { type: 'inventory.transfer_changed' } }) as Json[])
    .filter((e) => JSON.stringify(e).includes(transferId)))

/** A product with `atMain` units at the main warehouse (and `atFba` in Amazon FBA). */
async function aProduct(atMain: number, atFba = 0) {
  return inside(async () => {
    const product = await db().product.create({ data: { sku: `TEST-W25-${randomUUID().slice(0, 8)}`, name: 'Test jacket', basePrice: '10.00', totalStock: atMain + atFba } as never })
    await db().stockLevel.create({ data: { productId: product.id, locationId: loc.main, quantity: atMain, reserved: 0, available: atMain } })
    if (atFba) await db().stockLevel.create({ data: { productId: product.id, locationId: loc.fba, quantity: atFba, reserved: 0, available: atFba } })
    return product.id
  })
}

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const warehouse = await db().warehouse.create({ data: { code: 'TEST-W25-WH', name: 'Main', isDefault: true } as never })
    loc.main = (await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-W25-MAIN', name: 'Main warehouse', warehouseId: warehouse.id } })).id
    loc.second = (await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-W25-SECOND', name: 'Second warehouse' } })).id
    loc.third = (await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-W25-THIRD', name: 'Third warehouse' } })).id
    loc.fba = (await db().stockLocation.create({ data: { type: 'AMAZON_FBA', code: 'TEST-W25-FBA', name: 'Amazon FBA' } })).id
  })
  app = Fastify()
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(business, done) })
  await app.register((await import('../../routes/stock.routes.js')).default, { prefix: '/api' })
  await app.register((await import('../../routes/stock-transfers.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
})

describe('Stock W2-5 — an instant move is a RECEIVED transfer', () => {
  it('POST /api/stock/transfer writes one RECEIVED transfer with its line, links both movements, publishes the fact, answers transferId', async () => {
    const p = await aProduct(10)
    const moved = await post('/api/stock/transfer', { productId: p, fromLocationId: loc.main, toLocationId: loc.second, quantity: 3, notes: 'TEST move' })
    expect(moved.status, JSON.stringify(moved.body)).toBe(200)
    // The old answer is kept (ok, out, in) and gains the transfer.
    expect(moved.body).toMatchObject({ ok: true, out: expect.any(Object), in: expect.any(Object), transferId: expect.any(String), transferNumber: expect.stringMatching(/^TR-\d{6}$/) })

    const [transfer, ...more] = await transfersOf(p)
    expect(more).toEqual([])
    expect(transfer).toMatchObject({
      id: moved.body.transferId, number: moved.body.transferNumber, status: 'RECEIVED',
      sourceLocationId: loc.main, destinationLocationId: loc.second, notes: 'TEST move', createdBy: 'manual-transfer',
      shippedAt: expect.any(Date), receivedAt: expect.any(Date), readyAt: null, closedAt: null, cancelledAt: null,
    })
    expect(transfer!.shippedAt!.getTime()).toBe(transfer!.receivedAt!.getTime())
    expect(transfer!.lines).toEqual([expect.objectContaining({ productId: p, variationId: null, quantity: 3, quantityShipped: 3, quantityReceived: 3, quantityLost: 0 })])

    expect(await movesOf(p)).toEqual([
      { reason: 'TRANSFER_OUT', change: -3, locationId: loc.main, referenceType: 'StockTransfer', referenceId: transfer!.id, fromLocationId: loc.main, toLocationId: loc.second },
      { reason: 'TRANSFER_IN', change: 3, locationId: loc.second, referenceType: 'StockTransfer', referenceId: transfer!.id, fromLocationId: loc.main, toLocationId: loc.second },
    ])
    const facts = await factsFor(transfer!.id)
    expect(facts).toHaveLength(1)
    expect(JSON.stringify(facts[0])).toContain('RECEIVED')
  })

  it('two moves take the next numbers of the one transfer series', async () => {
    const p = await aProduct(10)
    const first = await post('/api/stock/transfer', { productId: p, fromLocationId: loc.main, toLocationId: loc.second, quantity: 1 })
    const second = await post('/api/stock/transfer', { productId: p, fromLocationId: loc.main, toLocationId: loc.third, quantity: 1 })
    const n = (body: Json) => Number.parseInt(String(body.transferNumber).slice(3), 10)
    expect(n(second.body)).toBe(n(first.body) + 1)
  })

  it('a refused move — not enough stock, or out of Amazon FBA — writes no transfer and no movement', async () => {
    const p = await aProduct(2, 5)
    const short = await post('/api/stock/transfer', { productId: p, fromLocationId: loc.main, toLocationId: loc.second, quantity: 3 })
    expect(short.status).toBe(400)
    const fromFba = await post('/api/stock/transfer', { productId: p, fromLocationId: loc.fba, toLocationId: loc.second, quantity: 1 })
    expect(fromFba.status).toBe(400)
    expect(fromFba.body.code).toBe('PROTECTED_LOCATION')
    const bulkShort = await post('/api/stock/bulk-transfer', { toLocationId: loc.second, items: [{ productId: p, fromLocationId: loc.main, quantity: 9 }] })
    expect(bulkShort.body).toMatchObject({ succeeded: 0, failed: 1, transfers: [] })
    expect(await transfersOf(p)).toEqual([])
    expect(await movesOf(p)).toEqual([])
  })

  it('POST /api/stock/bulk-transfer writes one RECEIVED transfer per moved item, and none for a refused one', async () => {
    const a = await aProduct(6)
    const b = await aProduct(4)
    const bulk = await post('/api/stock/bulk-transfer', {
      toLocationId: loc.second,
      items: [
        { productId: a, fromLocationId: loc.main, quantity: 2 },
        { productId: b, fromLocationId: loc.main, quantity: 4 },
        { productId: b, fromLocationId: loc.main, quantity: 1 }, // nothing left: refused
      ],
    })
    expect(bulk.status, JSON.stringify(bulk.body)).toBe(200)
    expect(bulk.body).toMatchObject({ succeeded: 2, failed: 1, requested: 3 })
    expect(bulk.body.transfers).toHaveLength(2)
    const [ta] = await transfersOf(a)
    const tb = await transfersOf(b)
    expect(tb).toHaveLength(1)
    expect(bulk.body.transfers).toEqual([
      { productId: a, fromLocationId: loc.main, transferId: ta!.id },
      { productId: b, fromLocationId: loc.main, transferId: tb[0]!.id },
    ])
    expect(ta).toMatchObject({ status: 'RECEIVED', sourceLocationId: loc.main, destinationLocationId: loc.second, createdBy: 'bulk-transfer' })
    expect(tb[0]!.lines).toEqual([expect.objectContaining({ productId: b, quantity: 4, quantityShipped: 4, quantityReceived: 4 })])
    expect((await movesOf(b)).every((m) => m.referenceId === tb[0]!.id)).toBe(true)
  })

  it('the Transfers list shows instant moves (RECEIVED, nothing in transit); the old movement list still pairs both sides', async () => {
    const p = await aProduct(5)
    const moved = await post('/api/stock/transfer', { productId: p, fromLocationId: loc.main, toLocationId: loc.third, quantity: 2 })
    const list = await call('GET', `/api/stock/transfer-orders?status=RECEIVED&locationId=${loc.third}`)
    expect(list.status, JSON.stringify(list.body)).toBe(200)
    const items = (list.body.items ?? list.body.transfers) as Json[]
    const row = items.find((t) => t.id === moved.body.transferId)
    expect(row).toMatchObject({ status: 'RECEIVED', inTransit: 0, sourceLocation: { id: loc.main }, destinationLocation: { id: loc.third } })

    const old = await call('GET', '/api/stock/transfers?limit=200')
    const pair = (old.body.transfers as Json[]).find((t) => t.product?.id === p)
    const [out] = (await movesOf(p)).filter((m) => m.reason === 'TRANSFER_OUT')
    expect(out).toBeDefined()
    expect(pair).toMatchObject({ quantity: 2, siblingOutId: expect.any(String), from: { id: loc.main }, to: { id: loc.third } })
  })
})
