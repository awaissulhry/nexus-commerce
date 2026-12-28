/**
 * One number for our own stock: Stock › Overview, Valuation › Value now, "As of" today and the check beside the year-end say
 * the same pieces and the same euro. A piece in an own warehouse is a piece, also on a parent and on a deleted product.
 *
 *   a parent with 7 pieces of its own, two sizes with 5 in all, a deleted product with 3, one piece at Amazon = 15, never 16;
 *   the parent's row also shows a sum of its sizes (`totalStock` 12 here): no source reads it, so nothing counts twice.
 *
 * Real SQL (PGlite with the production schema); the real route plugin in a Fastify app.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { TEST_BUSINESS } from '../../test-support/business.js'
import { withWorkspace } from '../../lib/workspace-context.js'
import { filterFinancialPayload } from '../../lib/auth/field-filter.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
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

type Json = any
const inside = <T>(work: () => Promise<T>) => withWorkspace(TEST_BUSINESS, work)
const id: Record<string, string> = {}
let app: FastifyInstance
async function get(url: string): Promise<Json> {
  const response = await app.inject({ method: 'GET', url: `/api/stock${url}` })
  expect(response.statusCode, response.body).toBe(200)
  return response.json()
}
/** What the page Value now reads: every page of the list, `size` rows at a time. */
async function valueNowRows(size = 200): Promise<Json[]> {
  const rows: Json[] = []
  for (let page = 1; ; page++) {
    const answer = await get(`?every=1&locationType=WAREHOUSE&pageSize=${size}&page=${page}`)
    rows.push(...answer.items)
    if (page >= answer.totalPages) return rows
  }
}
const cents = (rows: Json[]) => rows.reduce((sum, r) => sum + r.quantity * Math.round(Number(r.product.costPrice ?? 0) * 100), 0)

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const db = database.client
    const place = async (type: string, code: string) => (await db.stockLocation.create({ data: { type, code, name: code } as never })).id
    id.main = await place('WAREHOUSE', 'TEST-ONE-MAIN')
    id.second = await place('WAREHOUSE', 'TEST-ONE-SECOND')
    id.fba = await place('AMAZON_FBA', 'TEST-ONE-FBA')
    const product = async (sku: string, costPrice: string | null, extra: Record<string, unknown> = {}) => (await db.product.create({ data: { sku, name: sku, basePrice: '99.00', costPrice, ...extra } as never })).id
    const level = (productId: string, locationId: string, quantity: number, reserved = 0) => db.stockLevel.create({ data: { productId, locationId, quantity, reserved, available: quantity - reserved } })
    id.parent = await product('TEST-ONE-JACKET', '40.00', { isParent: true, totalStock: 12 })
    id.m = await product('TEST-ONE-JACKET-M', '41.50', { parentId: id.parent, totalStock: 3 })
    id.l = await product('TEST-ONE-JACKET-L', null, { parentId: id.parent, totalStock: 2 })
    id.gone = await product('TEST-ONE-GONE', '10.05', { deletedAt: new Date(), totalStock: 3 })
    await level(id.parent, id.main, 7, 1)
    await level(id.m, id.main, 2)
    await level(id.m, id.second, 1)
    await level(id.l, id.main, 2)
    await level(id.gone, id.main, 3)
    await level(id.m, id.fba, 1)
  })
  app = Fastify()
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(TEST_BUSINESS, done) })
  const { default: stockRoutes } = await import('../../routes/stock.routes.js')
  await app.register(stockRoutes, { prefix: '/api' })
  await app.ready()
}, 180_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
})

const EURO = 7 * 4000 + 3 * 4150 + 3 * 1005

describe('own stock is one number', () => {
  it('🔴 Overview, Value now, As of today and the check of the year-end: 15 pieces and the same euro', async () => {
    const kpis = await get('/kpis')
    const now = await valueNowRows()
    const today = new Date().toISOString().slice(0, 10)
    const asOf = await get(`/as-of?date=${today}&limit=500`)
    const { readYearEndCheck } = await import('../year-end-check.js')
    const check = await inside(() => readYearEndCheck())
    expect({
      overview: kpis.totalStockUnits, valueNow: now.reduce((sum, r) => sum + r.quantity, 0),
      asOf: asOf.items.reduce((sum: number, r: Json) => sum + r.onHand, 0), yearEnd: check.reduce((sum, r) => sum + r.shelf, 0),
    }).toEqual({ overview: 15, valueNow: 15, asOf: 15, yearEnd: 15 })
    expect({
      overview: Math.round(kpis.totalStockValue * 100), valueNow: cents(now), yearEnd: check.reduce((sum, r) => sum + r.shelf * (r.typedCents ?? 0), 0),
    }).toEqual({ overview: EURO, valueNow: EURO, yearEnd: EURO })
    // One product with pieces has no cost: both pages say so, and neither calls it €0.
    expect(kpis.skusWithoutCost).toBe(1)
    expect([kpis.totalStockUnits, kpis.fbaOnHand]).toEqual([kpis.totalReserved + kpis.totalAvailable, 1])
  })

  it('🔴 what is on a parent and what is on a deleted product: each number has its list, and the list holds what it counts', async () => {
    const kpis = await get('/kpis')
    const list = async (which: string) => (await get(`?${which}=1&locationType=WAREHOUSE`)).items.map((r: Json) => [r.product.sku, r.quantity, r.product.deleted])
    expect([kpis.unitsOnParents, await list('parents')]).toEqual([7, [['TEST-ONE-JACKET', 7, false]]])
    expect([kpis.unitsOnDeleted, await list('deleted')]).toEqual([3, [['TEST-ONE-GONE', 3, true]]])
    // They sell nowhere, so they are in no state: M is critical, L is critical.
    expect([kpis.totalSkus, kpis.stockouts, kpis.critical]).toEqual([2, 0, 2])
  })

  it('a deleted parent is counted and listed once, as deleted', async () => {
    await inside(() => database.client.product.update({ where: { id: id.parent }, data: { deletedAt: new Date() } }))
    try {
      expect(await get('/kpis')).toMatchObject({ totalStockUnits: 15, unitsOnParents: 0, unitsOnDeleted: 10 })
      expect((await get('?parents=1&locationType=WAREHOUSE')).total).toBe(0)
      expect((await get('?deleted=1&locationType=WAREHOUSE')).total).toBe(2)
    } finally { await inside(() => database.client.product.update({ where: { id: id.parent }, data: { deletedAt: null } })) }
  })

  it('GET /api/stock without the new word answers as before: no parent, and no word about deleted', async () => {
    const plain = await get('?locationType=WAREHOUSE&pageSize=200')
    expect(plain.items.map((r: Json) => r.product.sku).sort()).toEqual(['TEST-ONE-GONE', 'TEST-ONE-JACKET-L', 'TEST-ONE-JACKET-M', 'TEST-ONE-JACKET-M'])
    for (const row of plain.items) for (const word of ['deleted', 'deletedAt']) expect(row.product).not.toHaveProperty(word)
  })

  it('read in pages, no row stands on two of them or on none, also when all rows are of one moment', async () => {
    const at = new Date('2026-12-01T10:00:00Z')
    await inside(() => database.client.stockLevel.updateMany({ data: { lastUpdatedAt: at } }))
    const rows = await valueNowRows(1)
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length)
    expect(rows.reduce((sum, r) => sum + r.quantity, 0)).toBe(15)
  })

  it('who may not see costs gets the pieces and no money', async () => {
    const without = { isOwner: false, permissions: new Set(['inventory.view']) } as never
    const kpis = filterFinancialPayload(await get('/kpis'), without, '/api/stock/kpis') as Json
    expect(kpis).toMatchObject({ totalStockUnits: 15, unitsOnParents: 7, unitsOnDeleted: 3 })
    expect(kpis).not.toHaveProperty('totalStockValue')
    const rows = filterFinancialPayload(await get('?every=1&locationType=WAREHOUSE'), without, '/api/stock') as Json
    for (const row of rows.items) expect(row.product).not.toHaveProperty('costPrice')
  })
})
