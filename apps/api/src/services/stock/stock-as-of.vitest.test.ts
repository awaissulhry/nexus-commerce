/**
 * W2-6 — on hand at the end of a past day (GET /api/stock/as-of) and the movement ledger's filters and paging
 * (GET /api/stock/movements). docs/fulfillment-redesign/stock/plan.md §2, §4 row W2-6.
 *
 * Real SQL (PGlite with the production schema); the real route plugin in a Fastify app. The day is a Rome day:
 * 2026-11-10 ends at 2026-11-10T23:00:00Z (UTC+1 in November).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({
  default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }),
}))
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

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)

type Json = any
const ids: Record<string, string> = {}
let app: FastifyInstance

async function get(url: string, status = 200): Promise<Json> {
  const response = await app.inject({ method: 'GET', url })
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
const byProduct = (items: Json[], id: string) => items.find((i: Json) => i.productId === id)

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const db = database.client
    const location = async (type: string, code: string) => (await db.stockLocation.create({ data: { type, code, name: code } })).id
    ids.main = await location('WAREHOUSE', 'T-MAIN')
    ids.second = await location('WAREHOUSE', 'T-SECOND')
    ids.fba = await location('AMAZON_FBA', 'T-FBA')
    const product = async (sku: string) => (await db.product.create({ data: { sku, name: `Name ${sku}`, basePrice: '10.00', totalStock: 0 } })).id
    const level = (productId: string, locationId: string, quantity: number) =>
      db.stockLevel.create({ data: { productId, locationId, quantity, reserved: 0, available: quantity } })
    let balance = 0
    const move = (productId: string, locationId: string, change: number, at: string, reason = 'MANUAL_ADJUSTMENT') => {
      balance += change
      return db.stockMovement.create({ data: { productId, locationId, change, balanceAfter: balance, reason: reason as any, createdAt: new Date(at) } })
    }

    // A — main: 30 today; +20 (Nov 1), −5 at 23:30 Rome on Nov 10 (still the day), +15 at 00:30 Rome on Nov 11.
    //     second: 7 today; +10 (Nov 5), −3 (Nov 20). FBA: 40 today; +40 (Nov 2).
    ids.a = await product('ASOF-A')
    await level(ids.a, ids.main, 30); await level(ids.a, ids.second, 7); await level(ids.a, ids.fba, 40)
    await move(ids.a, ids.main, 20, '2026-11-01T09:00:00Z', 'INBOUND_RECEIVED')
    await move(ids.a, ids.main, -5, '2026-11-10T22:30:00Z', 'ORDER_PLACED')
    await move(ids.a, ids.main, 15, '2026-11-10T23:30:00Z', 'INBOUND_RECEIVED')
    await move(ids.a, ids.second, 10, '2026-11-05T09:00:00Z', 'INBOUND_RECEIVED')
    await move(ids.a, ids.second, -3, '2026-11-20T09:00:00Z', 'WRITE_OFF')
    await move(ids.a, ids.fba, 40, '2026-11-02T09:00:00Z', 'FBA_TRANSFER_IN')
    // B — 12 on the shelf the ledger never saw (a level from before the ledger): a gap.
    ids.b = await product('ASOF-B')
    await level(ids.b, ids.main, 12)
    // C — empty today; +5 and −5 after the day: 0 then, exact.
    ids.c = await product('ASOF-C')
    await level(ids.c, ids.main, 0)
    await move(ids.c, ids.main, 5, '2026-11-15T09:00:00Z', 'INBOUND_RECEIVED')
    await move(ids.c, ids.main, -5, '2026-11-16T09:00:00Z', 'ORDER_PLACED')
    // D — only at Amazon FBA (9, no movements).
    ids.d = await product('ASOF-D')
    await level(ids.d, ids.fba, 9)
  })

  app = Fastify()
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(business, done) })
  const { default: stockRoutes } = await import('../../routes/stock.routes.js')
  await app.register(stockRoutes, { prefix: '/api' })
  await app.ready()
}, 180_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
})

describe('GET /api/stock/as-of', () => {
  it('walks back from today: movements after the end of the day are undone, those on it are kept', async () => {
    const body = await get('/api/stock/as-of?date=2026-11-10')
    expect(body.asOf).toBe('2026-11-10T23:00:00.000Z')
    expect(body.timeZone).toBe('Europe/Rome')
    const a = byProduct(body.items, ids.a)
    expect(a.onHand).toBe(25)
    expect(a.locations).toEqual([
      expect.objectContaining({ locationId: ids.main, code: 'T-MAIN', onHand: 15 }),
      expect.objectContaining({ locationId: ids.second, code: 'T-SECOND', onHand: 10 }),
    ])
    expect(a.exact).toBe(true)
    expect(byProduct(body.items, ids.c)).toMatchObject({ onHand: 0, exact: true })
  })

  it('a day before any movement: A had nothing yet', async () => {
    const body = await get('/api/stock/as-of?date=2026-10-31')
    expect(byProduct(body.items, ids.a)).toMatchObject({ onHand: 0, exact: true })
  })

  it('own WAREHOUSE only by default: FBA is not added and an FBA-only product is not listed', async () => {
    const body = await get('/api/stock/as-of?date=2026-11-10')
    const a = byProduct(body.items, ids.a)
    expect(a).not.toHaveProperty('fba')
    expect(a.locations.map((l: Json) => l.locationId)).not.toContain(ids.fba)
    expect(byProduct(body.items, ids.d)).toBeUndefined()
  })

  it('includeFba=1: FBA comes back apart and never in onHand', async () => {
    const body = await get('/api/stock/as-of?date=2026-11-10&includeFba=1')
    const a = byProduct(body.items, ids.a)
    expect(a.onHand).toBe(25)
    expect(a.fba).toEqual({ onHand: 40, locations: [expect.objectContaining({ locationId: ids.fba, onHand: 40 })] })
    expect(byProduct(body.items, ids.d)).toMatchObject({ onHand: 0, locations: [], fba: { onHand: 9 }, exact: false })
  })

  it('reports a gap when the ledger cannot explain today\'s quantity', async () => {
    const body = await get('/api/stock/as-of?date=2026-11-10')
    expect(byProduct(body.items, ids.b)).toMatchObject({ onHand: 12, exact: false })
    expect(body.gaps).toEqual({
      count: 1, scope: 'page',
      products: [{ productId: ids.b, sku: 'ASOF-B', levels: [{ locationId: ids.main, code: 'T-MAIN', type: 'WAREHOUSE', quantity: 12, ledgerSum: 0, unexplained: 12 }] }],
    })
  })

  it('filters by location and by product', async () => {
    const second = await get(`/api/stock/as-of?date=2026-11-10&locationId=${ids.second}`)
    expect(second.items.map((i: Json) => i.productId)).toEqual([ids.a])
    expect(second.items[0]).toMatchObject({ onHand: 10 })
    const one = await get(`/api/stock/as-of?date=2026-11-10&productId=${ids.c}`)
    expect(one.items.map((i: Json) => i.productId)).toEqual([ids.c])
    expect(one.nextCursor).toBeNull()
  })

  it('pages with cursor and limit: every product once, in id order', async () => {
    const seen: string[] = []
    let cursor: string | null = null
    for (let i = 0; i < 10; i++) {
      const body: Json = await get(`/api/stock/as-of?date=2026-11-10&includeFba=1&limit=1${cursor ? `&cursor=${cursor}` : ''}`)
      seen.push(...body.items.map((x: Json) => x.productId))
      cursor = body.nextCursor
      if (!cursor) break
    }
    expect(seen).toEqual([ids.a, ids.b, ids.c, ids.d].sort())
  })

  it('refuses a missing, impossible or future date', async () => {
    expect((await get('/api/stock/as-of', 400)).code).toBe('INVALID_QUERY')
    await get('/api/stock/as-of?date=2026-02-30', 400)
    await get('/api/stock/as-of?date=10-11-2026', 400)
    await get('/api/stock/as-of?date=2999-01-01', 400)
  })
})

describe('GET /api/stock/movements', () => {
  it('keeps the old answer: { movements, count }, newest first, raw rows plus product and location', async () => {
    const body = await get('/api/stock/movements')
    expect(body.count).toBe(8)
    expect(body.movements).toHaveLength(8)
    expect(body.nextCursor).toBeNull()
    const times = body.movements.map((m: Json) => m.createdAt)
    expect([...times].sort().reverse()).toEqual(times)
    expect(body.movements[0]).toMatchObject({ productId: ids.a, change: -3, reason: 'WRITE_OFF', product: { sku: 'ASOF-A' }, location: { code: 'T-SECOND', type: 'WAREHOUSE' } })
  })

  it('filters by product, location, reasons, dates and SKU text', async () => {
    const ofC = await get(`/api/stock/movements?productId=${ids.c}`)
    expect(ofC.movements.map((m: Json) => m.change)).toEqual([-5, 5])
    const atFba = await get(`/api/stock/movements?locationId=${ids.fba}`)
    expect(atFba.movements.map((m: Json) => m.reason)).toEqual(['FBA_TRANSFER_IN'])
    const reasons = await get('/api/stock/movements?reason=WRITE_OFF,ORDER_PLACED')
    expect(reasons.count).toBe(3)
    // 2026-11-10 in Rome: the −5 at 23:30 local is in, the +15 at 00:30 on the 11th is not.
    const day = await get('/api/stock/movements?from=2026-11-10&to=2026-11-10')
    expect(day.movements.map((m: Json) => m.change)).toEqual([-5])
    const fromTo = await get('/api/stock/movements?from=2026-11-15&to=2026-11-30')
    expect(fromTo.count).toBe(3)
    const text = await get('/api/stock/movements?q=asof-c')
    expect(text.movements.every((m: Json) => m.productId === ids.c)).toBe(true)
    expect(text.count).toBe(2)
    expect((await get('/api/stock/movements?q=nothing-matches')).count).toBe(0)
  })

  it('pages with a cursor: no row twice, none missed, same order as one page', async () => {
    const whole = (await get('/api/stock/movements?limit=500')).movements.map((m: Json) => m.id)
    const paged: string[] = []
    let cursor: string | null = null
    for (let i = 0; i < 10; i++) {
      const body: Json = await get(`/api/stock/movements?limit=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
      expect(body.count).toBeLessThanOrEqual(3)
      paged.push(...body.movements.map((m: Json) => m.id))
      cursor = body.nextCursor
      if (!cursor) break
    }
    expect(paged).toEqual(whole)
  })

  it('refuses an unknown reason, a bad date and a bad cursor', async () => {
    expect((await get('/api/stock/movements?reason=NOPE', 400)).error).toMatch(/NOPE/)
    await get('/api/stock/movements?from=2026-13-01', 400)
    await get('/api/stock/movements?cursor=bm9wZQ', 400)
  })

  // Seeds its own product (runs last, so the counts above stay as they are). The rows carry what the writers store:
  // consumeWithFefo puts lotId on an outbound row; inbound receive points the new Lot back at its movement
  // (originStockMovementId) and leaves lotId null; moveStockBetweenBins writes binId.
  it('each row names its lot and bin: own lot, the lot a receive created, a bin code, or both null', async () => {
    const seeded = await inside(async () => {
      const db = database.client
      const productId = (await db.product.create({ data: { sku: 'ASOF-LOT', name: 'Lot jacket', basePrice: '10.00', totalStock: 0 } })).id
      const bin = await db.stockBin.create({ data: { locationId: ids.main, code: 'A-01-03' } })
      const row = (change: number, at: string, reason: string, extra: Record<string, unknown> = {}) =>
        db.stockMovement.create({ data: { productId, locationId: ids.main, change, balanceAfter: 0, reason: reason as any, createdAt: new Date(at), ...extra } })
      const receive = await row(10, '2026-11-03T09:00:00Z', 'INBOUND_RECEIVED')
      const lot = await db.lot.create({ data: { productId, lotNumber: 'LOT-2026-11', expiresAt: new Date('2027-05-31T00:00:00Z'), unitsReceived: 10, unitsRemaining: 8, originStockMovementId: receive.id } })
      const outbound = await row(-2, '2026-11-04T09:00:00Z', 'ORDER_PLACED', { lotId: lot.id })
      const binMove = await row(0, '2026-11-05T09:00:00Z', 'TRANSFER_OUT', { binId: bin.id })
      const plain = await row(1, '2026-11-06T09:00:00Z', 'MANUAL_ADJUSTMENT')
      return { productId, lot, bin, receive: receive.id, outbound: outbound.id, binMove: binMove.id, plain: plain.id }
    })
    const body = await get(`/api/stock/movements?productId=${seeded.productId}`)
    const row = (id: string) => body.movements.find((m: Json) => m.id === id)
    const lot = { id: seeded.lot.id, lotNumber: 'LOT-2026-11', expiresAt: '2027-05-31T00:00:00.000Z' }
    expect(row(seeded.outbound)).toMatchObject({ lotId: seeded.lot.id, lot, bin: null })
    expect(row(seeded.receive)).toMatchObject({ lotId: null, lot, bin: null })
    expect(row(seeded.binMove)).toMatchObject({ lot: null, bin: { id: seeded.bin.id, code: 'A-01-03' } })
    expect(row(seeded.plain)).toMatchObject({ lot: null, bin: null })
    expect(row(seeded.plain)).not.toHaveProperty('lotsOriginated')
  })

  it('page 1 carries total (every filtered row) while count stays the page length; a cursor page has no total', async () => {
    const first = await get(`/api/stock/movements?productId=${ids.a}&limit=2`)
    expect(first.count).toBe(2)
    expect(first.total).toBe(6)
    const reasons = await get('/api/stock/movements?reason=WRITE_OFF&limit=1')
    expect(reasons).toMatchObject({ count: 1, total: 1 })
    expect((await get('/api/stock/movements?q=nothing-matches')).total).toBe(0)
    const second = await get(`/api/stock/movements?productId=${ids.a}&limit=2&cursor=${encodeURIComponent(first.nextCursor)}`)
    expect(second.count).toBe(2)
    expect(second).not.toHaveProperty('total')
  })
})

describe('GET /api/stock/movements/export.csv', () => {
  const lines = (body: string) => body.replace(/^﻿/, '').split('\r\n').filter(Boolean)
  const HEADER = 'Date,SKU,Product,Location,Reason,Change,Before,After,Lot,Lot expiry,Bin,Reference type,Reference id,Order,Shipment,Return,Actor,Notes'

  it('sends a CSV file with a BOM: the header, then the list\'s rows for the same filter in the same order', async () => {
    const response = await app.inject({ method: 'GET', url: `/api/stock/movements/export.csv?productId=${ids.a}` })
    expect(response.statusCode, response.body).toBe(200)
    expect(response.headers['content-type']).toBe('text/csv; charset=utf-8')
    expect(response.headers['content-disposition']).toMatch(/^attachment; filename="stock-movements-\d{4}-\d{2}-\d{2}\.csv"$/)
    expect(response.body.startsWith('﻿')).toBe(true)
    const [header, ...rows] = lines(response.body)
    expect(header).toBe(HEADER)
    const list = (await get(`/api/stock/movements?productId=${ids.a}`)).movements
    expect(rows).toHaveLength(list.length)
    expect(rows.map(r => r.split(',')[0])).toEqual(list.map((m: Json) => m.createdAt))
    expect(rows[0]).toBe('2026-11-20T09:00:00.000Z,ASOF-A,Name ASOF-A,T-SECOND,WRITE_OFF,-3,,37,,,,,,,,,,')

    const reasons = await app.inject({ method: 'GET', url: '/api/stock/movements/export.csv?reason=WRITE_OFF,ORDER_PLACED' })
    const listed = await get('/api/stock/movements?reason=WRITE_OFF,ORDER_PLACED')
    expect(lines(reasons.body)).toHaveLength(listed.total + 1)
  })

  it('writes the lot, bin, references and actor as stored, and makes a formula cell safe', async () => {
    const seeded = await inside(async () => {
      const db = database.client
      const productId = (await db.product.create({ data: { sku: 'ASOF-CSV', name: 'Csv jacket', basePrice: '10.00', totalStock: 0 } })).id
      const receive = await db.stockMovement.create({ data: {
        productId, locationId: ids.main, change: 4, balanceAfter: 4, quantityBefore: 0, reason: 'INBOUND_RECEIVED' as any,
        createdAt: new Date('2026-11-07T09:00:00Z'), referenceType: 'InboundShipment', referenceId: 'IS-9', actor: 'ops@example.test', notes: '=SUM(A1)',
      } })
      await db.lot.create({ data: { productId, lotNumber: 'LOT-CSV', expiresAt: new Date('2027-01-31T00:00:00Z'), unitsReceived: 4, unitsRemaining: 4, originStockMovementId: receive.id } })
      return { productId }
    })
    const response = await app.inject({ method: 'GET', url: `/api/stock/movements/export.csv?productId=${seeded.productId}` })
    expect(lines(response.body)).toEqual([
      HEADER,
      "2026-11-07T09:00:00.000Z,ASOF-CSV,Csv jacket,T-MAIN,INBOUND_RECEIVED,4,0,4,LOT-CSV,2027-01-31T00:00:00.000Z,,InboundShipment,IS-9,,,,ops@example.test,'=SUM(A1)",
    ])
  })

  it('refuses above the cap with the count, before building any row; a bad filter is a 400 too', async () => {
    const { exportStockMovements, MovementsExportTooLarge } = await import('./stock-movement-query.service.js')
    const refused = await inside(() => exportStockMovements({ productId: ids.a }, { maxRows: 2 })).catch((e: unknown) => e)
    expect(refused).toBeInstanceOf(MovementsExportTooLarge)
    expect((refused as Error).message).toMatch(/^6 movements match; at most 2 can be exported/)
    expect((refused as any).count).toBe(6)
    const fits = await inside(() => exportStockMovements({ productId: ids.a }, { maxRows: 6 }))
    expect(fits.rows).toBe(6)
    expect((await get('/api/stock/movements/export.csv?reason=NOPE', 400)).error).toMatch(/NOPE/)
  })
})
