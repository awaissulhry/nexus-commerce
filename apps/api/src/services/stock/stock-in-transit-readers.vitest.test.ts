/**
 * Stock W2-7 — "In transit" is its own number (plan docs/fulfillment-redesign/stock/plan.md §2): units a Stock transfer
 * shipped and nobody received yet. Through the real routes:
 *   - a shipped transfer shows on the stock row (/stock/products), the KPIs (/stock/kpis) and the product drawer
 *     (/stock/product/:id, per transfer and destination); a parent row and drawer add up their variations;
 *   - partly received shows the rest; received, closed and cancelled show 0;
 *   - on hand / available / totalStock never include it (the units left the source and sit on no location);
 *   - inTransitByDestination (Replenishment's ATP) groups by destination warehouse;
 *   - a transfer forced (direct insert) to an Amazon FBA destination is never read: FBA-bound units travel as an FBA
 *     inbound shipment, which Replenishment counts as fbaInbound.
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
vi.mock('../product-read-cache.service.js', () => ({ productReadCacheService: { refresh: vi.fn(async () => undefined), refreshMany: vi.fn(async () => undefined), refreshInTransaction: vi.fn(async () => undefined) } }))
vi.mock('../advertising/ads-cache.js', () => ({
  cached: async (_key: string, _ttl: number, work: () => Promise<unknown>) => work(),
  peekCached: async () => undefined,
  putCached: () => undefined,
  flushAdsCache: async () => undefined,
}))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client

type Json = any
const loc = { main: '', second: '', third: '', fba: '' }
const ids = { a: '', b: '', c: '', d: '', e: '', parent: '', child: '', fbaOnly: '' }
const numbers = { partly: '', toThird: '', child: '' }
let app: FastifyInstance

async function call(method: 'GET' | 'POST', url: string, payload?: unknown): Promise<{ status: number; body: Json }> {
  const response = await app.inject({ method, url, ...(payload === undefined ? {} : { payload: payload as never }) })
  return { status: response.statusCode, body: response.json() }
}
async function get(url: string): Promise<Json> {
  const response = await call('GET', url)
  expect(response.status, JSON.stringify(response.body)).toBe(200)
  return response.body
}
async function post(url: string, payload: unknown = {}): Promise<Json> {
  const response = await call('POST', url, payload)
  expect(response.status, JSON.stringify(response.body)).toBe(url.endsWith('transfer-orders') ? 201 : 200)
  return response.body.transfer
}

/** A product with `onHand` units at the main warehouse (and a matching totalStock), optionally under a parent. */
async function aProduct(onHand: number, parentId?: string) {
  return inside(async () => {
    const tag = randomUUID().slice(0, 8)
    const product = await db().product.create({ data: { sku: `TEST-W27-${tag}`, name: 'Test jacket', basePrice: '10.00', costPrice: '4.00', totalStock: onHand, ...(parentId ? { parentId } : {}) } as never })
    await db().stockLevel.create({ data: { productId: product.id, locationId: loc.main, quantity: onHand, reserved: 0, available: onHand } })
    return product.id
  })
}

/** A transfer of `quantity` units of one product from main to `to`, moved to IN_TRANSIT (shipped). */
async function shipped(productId: string, quantity: number, to = loc.second) {
  const draft = await post('/api/stock/transfer-orders', { sourceLocationId: loc.main, destinationLocationId: to, lines: [{ productId, quantity }] })
  const ready = await post(`/api/stock/transfer-orders/${draft.id}/ready`, { version: draft.version })
  return post(`/api/stock/transfer-orders/${draft.id}/ship`, { version: ready.version })
}
const receive = (transfer: Json, quantity: number) =>
  post(`/api/stock/transfer-orders/${transfer.id}/receive`, { version: transfer.version, lines: [{ lineId: transfer.lines[0].id, quantity }] })

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const warehouse = await db().warehouse.create({ data: { code: 'TEST-W27-WH', name: 'Main', isDefault: true } as never })
    loc.main = (await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-W27-MAIN', name: 'Main warehouse', warehouseId: warehouse.id } })).id
    loc.second = (await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-W27-SECOND', name: 'Second warehouse' } })).id
    loc.third = (await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-W27-THIRD', name: 'Third warehouse' } })).id
    loc.fba = (await db().stockLocation.create({ data: { type: 'AMAZON_FBA', code: 'TEST-W27-FBA', name: 'Amazon FBA' } })).id
  })
  app = Fastify()
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(business, done) })
  await app.register((await import('../../routes/stock-transfers.routes.js')).default, { prefix: '/api' })
  await app.register((await import('../../routes/stock.routes.js')).default, { prefix: '/api' })
  await app.ready()

  // A: 10 on hand; 4 shipped to the second warehouse, 1 of them received (3 still on the way); 2 more shipped to the third.
  ids.a = await aProduct(10)
  const partly = await receive(await shipped(ids.a, 4), 1)
  expect(partly).toMatchObject({ status: 'PARTLY_RECEIVED', inTransit: 3 })
  numbers.partly = partly.number
  numbers.toThird = (await shipped(ids.a, 2, loc.third)).number
  // B: 5 on hand, 3 shipped and all received → nothing in transit.
  ids.b = await aProduct(5)
  expect(await receive(await shipped(ids.b, 3), 3)).toMatchObject({ status: 'RECEIVED', inTransit: 0 })
  // C: 5 on hand, 2 shipped, closed with `return` → nothing in transit (the units went back).
  ids.c = await aProduct(5)
  const toClose = await shipped(ids.c, 2)
  expect(await post(`/api/stock/transfer-orders/${toClose.id}/close`, { version: toClose.version, mode: 'return' })).toMatchObject({ status: 'CLOSED', inTransit: 0 })
  // D: 5 on hand, a READY transfer cancelled → nothing in transit (it never left).
  ids.d = await aProduct(5)
  const draft = await post('/api/stock/transfer-orders', { sourceLocationId: loc.main, destinationLocationId: loc.second, lines: [{ productId: ids.d, quantity: 2 }] })
  const ready = await post(`/api/stock/transfer-orders/${draft.id}/ready`, { version: draft.version })
  expect(await post(`/api/stock/transfer-orders/${draft.id}/cancel`, { version: ready.version })).toMatchObject({ status: 'CANCELLED' })
  // E: 5 on hand, a DRAFT transfer only → nothing in transit.
  ids.e = await aProduct(5)
  await post('/api/stock/transfer-orders', { sourceLocationId: loc.main, destinationLocationId: loc.second, lines: [{ productId: ids.e, quantity: 2 }] })
  // A parent with one variation: 6 on hand, 5 shipped.
  ids.parent = await inside(async () => (await db().product.create({ data: { sku: `TEST-W27-PARENT-${randomUUID().slice(0, 8)}`, name: 'Parent', basePrice: '10.00', isParent: true, totalStock: 0 } as never })).id)
  ids.child = await aProduct(6, ids.parent)
  numbers.child = (await shipped(ids.child, 5)).number
  // A transfer forced to an Amazon FBA destination (the API refuses it): never read.
  ids.fbaOnly = await aProduct(0)
  await inside(async () => {
    const forced = await db().stockTransfer.create({ data: { number: 'TR-FORCED-FBA', sourceLocationId: loc.main, destinationLocationId: loc.fba, status: 'IN_TRANSIT', shippedAt: new Date() } as never })
    await db().stockTransferLine.create({ data: { transferId: forced.id, productId: ids.fbaOnly, quantity: 7, quantityShipped: 7 } as never })
  })
}, 180_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
})

describe('Stock W2-7 — in transit on the stock page', () => {
  it('GET /api/stock/products: inTransit per row (partly received = the rest; received / closed / cancelled / draft = 0); a parent sums its variations', async () => {
    const { items } = await get('/api/stock/products?pageSize=200')
    const row = (id: string) => items.find((r: Json) => r.id === id)
    expect(row(ids.a)).toMatchObject({ inTransit: 5 }) // 3 to the second warehouse + 2 to the third
    expect(row(ids.b)).toMatchObject({ inTransit: 0 })
    expect(row(ids.c)).toMatchObject({ inTransit: 0 })
    expect(row(ids.d)).toMatchObject({ inTransit: 0 })
    expect(row(ids.e)).toMatchObject({ inTransit: 0 })
    expect(row(ids.fbaOnly)).toMatchObject({ inTransit: 0 })
    expect(row(ids.parent)).toMatchObject({ inTransit: 5 })
    const children = await get(`/api/stock/products?parentId=${ids.parent}`)
    expect(children.items.find((r: Json) => r.id === ids.child)).toMatchObject({ inTransit: 5 })
  })

  it('on hand / available never include in transit: A has 10 − 6 shipped at main + 1 received at second', async () => {
    const { items } = await get('/api/stock/products?pageSize=200')
    // 10 − 4 − 2 = 4 at main, 1 received at the second warehouse; the 5 in transit are on no shelf.
    expect(items.find((r: Json) => r.id === ids.a)).toMatchObject({ totalStock: 5, totalReserved: 0, totalAvailable: 5, inTransit: 5 })
    expect(items.find((r: Json) => r.id === ids.parent)).toMatchObject({ totalStock: 1, totalAvailable: 1, inTransit: 5 })
    const levels = await inside(() => db().stockLevel.findMany({ where: { productId: ids.a }, select: { locationId: true, quantity: true, available: true } }))
    expect(levels.find((l) => l.locationId === loc.main)).toMatchObject({ quantity: 4, available: 4 })
    expect(levels.find((l) => l.locationId === loc.second)).toMatchObject({ quantity: 1, available: 1 })
    expect(levels.find((l) => l.locationId === loc.third)).toBeUndefined()
    const product = await inside(() => db().product.findUniqueOrThrow({ where: { id: ids.a }, select: { totalStock: true } }))
    expect(product.totalStock).toBe(5)
  })

  it('GET /api/stock/kpis: inTransitUnits and inTransitTransfers; the unit totals leave them out', async () => {
    const kpis = await get('/api/stock/kpis')
    expect(kpis).toMatchObject({ inTransitUnits: 3 + 2 + 5, inTransitTransfers: 3 })
    const levels = await inside(() => db().stockLevel.aggregate({ where: { location: { type: 'WAREHOUSE' } }, _sum: { quantity: true, available: true } }))
    expect(kpis.totalStockUnits).toBe(levels._sum.quantity)
    expect(kpis.totalAvailable).toBe(levels._sum.available)
  })

  it('GET /api/stock/product/:id: inTransit with one line per transfer and destination; a parent shows its variations', async () => {
    const drawer = await get(`/api/stock/product/${ids.a}`)
    expect(drawer.inTransit.units).toBe(5)
    expect(drawer.inTransit.lines).toEqual([
      { transferId: expect.any(String), number: numbers.partly, status: 'PARTLY_RECEIVED', destination: { id: loc.second, code: 'TEST-W27-SECOND', name: 'Second warehouse' }, units: 3, shippedAt: expect.any(String) },
      { transferId: expect.any(String), number: numbers.toThird, status: 'IN_TRANSIT', destination: { id: loc.third, code: 'TEST-W27-THIRD', name: 'Third warehouse' }, units: 2, shippedAt: expect.any(String) },
    ])
    expect(drawer.salesVelocity.totalAvailable).toBe(5) // own WAREHOUSE available (4 main + 1 second), the 5 in transit not added
    expect((await get(`/api/stock/product/${ids.b}`)).inTransit).toEqual({ units: 0, lines: [] })
    expect((await get(`/api/stock/product/${ids.fbaOnly}`)).inTransit).toEqual({ units: 0, lines: [] })

    const parent = await get(`/api/stock/product/${ids.parent}?family=true`)
    expect(parent.inTransit).toMatchObject({ units: 5, lines: [{ number: numbers.child, units: 5, destination: { id: loc.second } }] })
    expect(parent.family.children.find((c: Json) => c.id === ids.child)).toMatchObject({ inTransit: 5, totalStock: 1 })
    expect((await get(`/api/stock/product/${ids.parent}`)).inTransit.units).toBe(5)
  })
})

describe('Stock W2-7 — the readers', () => {
  it('inTransitByDestination groups by destination warehouse, product and variation; filters by product and location', async () => {
    const { inTransitByDestination } = await import('./stock-transfer.service.js')
    const { default: prisma } = await import('../../db.js')
    const all = await inside(() => inTransitByDestination(prisma, { productIds: [ids.a, ids.b, ids.c, ids.d, ids.e, ids.child, ids.fbaOnly] }))
    const sorted = [...all].sort((x, y) => `${x.productId}${x.destinationLocationId}`.localeCompare(`${y.productId}${y.destinationLocationId}`))
    expect(sorted).toEqual([
      { destinationLocationId: loc.second, productId: ids.a, variationId: null, units: 3 },
      { destinationLocationId: loc.third, productId: ids.a, variationId: null, units: 2 },
      { destinationLocationId: loc.second, productId: ids.child, variationId: null, units: 5 },
    ].sort((x, y) => `${x.productId}${x.destinationLocationId}`.localeCompare(`${y.productId}${y.destinationLocationId}`)))
    expect(await inside(() => inTransitByDestination(prisma, { productIds: [ids.a], locationIds: [loc.third] })))
      .toEqual([{ destinationLocationId: loc.third, productId: ids.a, variationId: null, units: 2 }])
    expect(await inside(() => inTransitByDestination(prisma, { productIds: [] }))).toEqual([])
  })

  it('a transfer forced to an Amazon FBA destination is not returned by any reader', async () => {
    const { inTransitByDestination, inTransitByProduct, inTransitTotals } = await import('./stock-transfer.service.js')
    const { default: prisma } = await import('../../db.js')
    expect(await inside(() => inTransitByDestination(prisma, { locationIds: [loc.fba] }))).toEqual([])
    expect(await inside(() => inTransitByDestination(prisma))).not.toContainEqual(expect.objectContaining({ productId: ids.fbaOnly }))
    expect(await inside(() => inTransitByProduct(prisma, [ids.fbaOnly]))).toEqual([])
    expect(await inside(() => inTransitByProduct(prisma, [ids.a, ids.b]))).toEqual([{ productId: ids.a, variationId: null, units: 5 }])
    expect(await inside(() => inTransitTotals(prisma))).toEqual({ units: 10, transfers: 3 })
  })

  it('Replenishment B8: resolveAtp counts the in-transit units as incoming at their destination, never as on hand; the FBA-forced one not at all', async () => {
    const { resolveAtp } = await import('../atp.service.js')
    const { default: prisma } = await import('../../db.js')
    const products = await inside(() => prisma.product.findMany({ where: { id: { in: [ids.a, ids.fbaOnly] } }, select: { id: true, sku: true } }))
    const atp = await inside(() => resolveAtp({ products }))
    const a = atp.get(ids.a)!
    expect(a.transferInTransit).toBe(5)
    expect([...a.transfersInTransit].sort((x, y) => x.destinationLocationId.localeCompare(y.destinationLocationId)))
      .toEqual([{ destinationLocationId: loc.second, units: 3 }, { destinationLocationId: loc.third, units: 2 }].sort((x, y) => x.destinationLocationId.localeCompare(y.destinationLocationId)))
    expect(a.inboundWithinLeadTime).toBeGreaterThanOrEqual(5)
    const levels = await inside(() => prisma.stockLevel.findMany({ where: { productId: ids.a, location: { type: { in: ['WAREHOUSE', 'AMAZON_FBA'] } } }, select: { quantity: true } }))
    expect(a.totalQuantity, 'on hand is the StockLevel sum; the units on the road are in none').toBe(levels.reduce((sum, l) => sum + l.quantity, 0))
    expect(atp.get(ids.fbaOnly)!.transferInTransit).toBe(0)
  })
})
