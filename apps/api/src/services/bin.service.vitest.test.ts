/**
 * Bin routes (`/api/stock/bins…` → bin.service): a refusal answers 400 / 404 / 409 with a code and a plain sentence,
 * never 500. Create, duplicate code, unknown ids, a move to a switched-off bin, a move of more units than the bin holds,
 * deactivating a bin that still holds units, and a good move that shifts the per-bin units.
 *
 * Real SQL (PGlite with the production schema); the real route plugin in a Fastify app.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../lib/queue.js', () => {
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

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
type Json = any
const ids = { wh: '', other: '', product: '', level: '' }
let app: FastifyInstance

async function send(method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown, user?: string): Promise<{ status: number; body: Json }> {
  const response = await app.inject({ method, url, ...(payload === undefined ? {} : { payload: payload as never }), headers: user ? { 'x-test-user': user } : {} })
  return { status: response.statusCode, body: response.json() }
}
const binUnits = (binId: string) => inside(async () => (await database.client.stockBinQuantity.findFirst({ where: { binId, stockLevelId: ids.level } }))?.quantity ?? 0)

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const db = database.client
    ids.wh = (await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-BIN-WH', name: 'Bin warehouse' } })).id
    ids.other = (await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-BIN-OTHER', name: 'Other warehouse' } })).id
    ids.product = (await db.product.create({ data: { sku: 'TEST-SKU-BIN', name: 'Bin jacket', basePrice: '10.00', totalStock: 10 } })).id
    ids.level = (await db.stockLevel.create({ data: { productId: ids.product, locationId: ids.wh, quantity: 10, reserved: 0, available: 10 } })).id
  })
  app = Fastify()
  // What the session hook leaves on the request in production; no header = no session (coarse API key).
  app.addHook('onRequest', async (request) => {
    const user = request.headers['x-test-user']
    if (typeof user === 'string' && user) request.authUser = { id: user, roleKeys: [], permissionsVersion: 1 } as never
  })
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(business, done) })
  await app.register((await import('../routes/stock.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
})

describe('bin routes answer 4xx with a code for every expected refusal', () => {
  const bins = { a: '', b: '', off: '', far: '' }

  it('POST /api/stock/bins: creates a bin; a duplicate code is 409; no code 400; unknown location 404', async () => {
    const a = await send('POST', '/api/stock/bins', { locationId: ids.wh, code: ' A-01 ', zone: 'A' })
    expect(a.status).toBe(200)
    expect(a.body).toMatchObject({ locationId: ids.wh, code: 'A-01', zone: 'A', isActive: true })
    bins.a = a.body.id
    expect(await send('POST', '/api/stock/bins', { locationId: ids.wh, code: 'A-01' })).toEqual({ status: 409, body: { error: 'Bin code A-01 already exists in this location.', code: 'BIN_CODE_TAKEN' } })
    expect(await send('POST', '/api/stock/bins', { locationId: ids.wh, code: '  ' })).toEqual({ status: 400, body: { error: 'A bin needs a location and a code.', code: 'MISSING_FIELDS' } })
    expect(await send('POST', '/api/stock/bins', { locationId: 'nope', code: 'X-01' })).toEqual({ status: 404, body: { error: 'Location not found', code: 'NO_LOCATION' } })
    // The same code in another location is fine.
    bins.far = (await send('POST', '/api/stock/bins', { locationId: ids.other, code: 'A-01' })).body.id
    bins.b = (await send('POST', '/api/stock/bins', { locationId: ids.wh, code: 'B-01' })).body.id
    bins.off = (await send('POST', '/api/stock/bins', { locationId: ids.wh, code: 'C-01' })).body.id
    expect(bins.far && bins.b && bins.off).toBeTruthy()
    expect((await send('POST', `/api/stock/bins/${bins.off}/deactivate`)).body).toMatchObject({ id: bins.off, isActive: false })
    await inside(() => database.client.stockBinQuantity.create({ data: { stockLevelId: ids.level, binId: bins.a, quantity: 5 } }))
  })

  it('unknown bin or location ids answer 404', async () => {
    const noBin = { status: 404, body: { error: 'Bin not found', code: 'NO_BIN' } }
    expect(await send('PATCH', '/api/stock/bins/nope', { name: 'x' })).toEqual(noBin)
    expect(await send('POST', '/api/stock/bins/nope/deactivate')).toEqual(noBin)
    expect(await send('POST', '/api/stock/bins/move', { productId: ids.product, fromBinId: bins.a, toBinId: 'nope', quantity: 1 })).toEqual(noBin)
    expect(await send('GET', '/api/stock/bins?locationId=nope')).toEqual({ status: 404, body: { error: 'Location not found', code: 'NO_LOCATION' } })
    expect((await send('GET', `/api/stock/bins?locationId=${ids.wh}`)).body.items.map((bin: Json) => bin.code)).toEqual(['A-01', 'B-01'])
  })

  it('POST /api/stock/bins/move: refuses a switched-off target, more units than the bin holds, and bad input; nothing moves', async () => {
    const move = (body: Record<string, unknown>) => send('POST', '/api/stock/bins/move', { productId: ids.product, fromBinId: bins.a, toBinId: bins.b, quantity: 1, ...body })
    expect(await move({ toBinId: bins.off })).toEqual({ status: 409, body: { error: 'Bin C-01 is switched off: pick an active bin.', code: 'BIN_INACTIVE' } })
    expect(await move({ quantity: 6 })).toEqual({ status: 409, body: { error: 'Bin A-01 holds 5 units of this product; 6 asked.', code: 'NOT_ENOUGH_UNITS' } })
    expect(await move({ fromBinId: bins.b, toBinId: bins.a })).toEqual({ status: 409, body: { error: 'Bin B-01 holds 0 units of this product; 1 asked.', code: 'NOT_ENOUGH_UNITS' } })
    expect((await move({ quantity: 0 })).body.code).toBe('INVALID_QUANTITY')
    expect((await move({ toBinId: bins.a })).body.code).toBe('SAME_BIN')
    expect((await move({ toBinId: bins.far })).status).toBe(400)
    expect(await move({ productId: undefined })).toMatchObject({ status: 400, body: { code: 'MISSING_FIELDS' } })
    expect(await binUnits(bins.a)).toBe(5)
    expect(await binUnits(bins.b)).toBe(0)
  })

  it('a good move shifts the units; a bin that still holds units is not deactivated (409)', async () => {
    const moved = await send('POST', '/api/stock/bins/move', { productId: ids.product, fromBinId: bins.a, toBinId: bins.b, quantity: 3 })
    expect(moved.status).toBe(200)
    expect(moved.body).toMatchObject({ change: 0, binId: bins.b, referenceType: 'BinTransfer' })
    expect(await binUnits(bins.a)).toBe(2)
    expect(await binUnits(bins.b)).toBe(3)
    expect(await send('POST', `/api/stock/bins/${bins.a}/deactivate`)).toEqual({ status: 409, body: { error: 'Bin A-01 still holds 2 units: move them out first.', code: 'BIN_HOLDS_UNITS' } })
    expect((await send('PATCH', `/api/stock/bins/${bins.a}`, { name: 'Top shelf' })).body).toMatchObject({ id: bins.a, name: 'Top shelf' })
  })

  it('GET /api/stock/bins: each bin carries its units, its product count and its top 3 products by units', async () => {
    // Bin A: 2 of the jacket (from the move above) + 4 more products; bin B: 3 of the jacket.
    await inside(async () => {
      const db = database.client
      for (const [sku, units] of [['TEST-SKU-BIN-P1', 7], ['TEST-SKU-BIN-P2', 1], ['TEST-SKU-BIN-P3', 4], ['TEST-SKU-BIN-P4', 4]] as const) {
        const product = await db.product.create({ data: { sku, name: `Product ${sku.slice(-2)}`, basePrice: '10.00', totalStock: units } })
        const level = await db.stockLevel.create({ data: { productId: product.id, locationId: ids.wh, quantity: units, reserved: 0, available: units } })
        await db.stockBinQuantity.create({ data: { stockLevelId: level.id, binId: bins.a, quantity: units } })
      }
      // An emptied row counts for nothing.
      const empty = await db.product.create({ data: { sku: 'TEST-SKU-BIN-P5', name: 'Product P5', basePrice: '10.00' } })
      const level = await db.stockLevel.create({ data: { productId: empty.id, locationId: ids.wh, quantity: 0, reserved: 0, available: 0 } })
      await db.stockBinQuantity.create({ data: { stockLevelId: level.id, binId: bins.a, quantity: 0 } })
    })
    const listed = await send('GET', `/api/stock/bins?locationId=${ids.wh}&activeOnly=0`)
    expect(listed.status).toBe(200)
    expect(listed.body.items.map((bin: Json) => [bin.code, bin.units, bin.productCount, bin.products.map((p: Json) => `${p.sku}:${p.units}`)])).toEqual([
      ['A-01', 18, 5, ['TEST-SKU-BIN-P1:7', 'TEST-SKU-BIN-P3:4', 'TEST-SKU-BIN-P4:4']],
      ['B-01', 3, 1, ['TEST-SKU-BIN:3']],
      ['C-01', 0, 0, []],
    ])
    expect(listed.body.items[1].products[0]).toEqual({ productId: ids.product, sku: 'TEST-SKU-BIN', name: 'Bin jacket', units: 3 })
  })

  it('GET /api/stock/bins/by-product: one product\'s units in each active bin of the location (Move picker)', async () => {
    const picker = (query: string) => send('GET', `/api/stock/bins/by-product?${query}`)
    const jacket = await picker(`productId=${ids.product}&locationId=${ids.wh}`)
    expect(jacket).toEqual({ status: 200, body: { items: [
      { binId: bins.a, code: 'A-01', name: 'Top shelf', zone: 'A', units: 2 },
      { binId: bins.b, code: 'B-01', name: null, zone: null, units: 3 },
    ] } })
    // The other location's bins are not this location's; a product with no bin units gives an empty list.
    expect((await picker(`productId=${ids.product}&locationId=${ids.other}`)).body).toEqual({ items: [] })
    expect(await picker(`productId=${ids.product}`)).toEqual({ status: 400, body: { error: 'Choose a product and a location.', code: 'MISSING_FIELDS' } })
    expect(await picker(`productId=${ids.product}&locationId=nope`)).toEqual({ status: 404, body: { error: 'Location not found', code: 'NO_LOCATION' } })
  })

  it('PATCH /api/stock/bins/:id { isActive: true } switches a bin back on; isActive false is refused (deactivate has its own route)', async () => {
    expect(await send('PATCH', `/api/stock/bins/${bins.off}`, { isActive: false })).toEqual({ status: 400, body: { error: 'A bin is switched off with POST /stock/bins/:id/deactivate.', code: 'USE_DEACTIVATE' } })
    expect(await send('PATCH', '/api/stock/bins/nope', { isActive: true })).toEqual({ status: 404, body: { error: 'Bin not found', code: 'NO_BIN' } })
    const back = await send('PATCH', `/api/stock/bins/${bins.off}`, { isActive: true })
    expect(back.status).toBe(200)
    expect(back.body).toMatchObject({ id: bins.off, code: 'C-01', isActive: true })
    expect((await send('GET', `/api/stock/bins?locationId=${ids.wh}`)).body.items.map((bin: Json) => bin.code)).toEqual(['A-01', 'B-01', 'C-01'])
    // An active bin again takes a move.
    expect((await send('POST', '/api/stock/bins/move', { productId: ids.product, fromBinId: bins.b, toBinId: bins.off, quantity: 1 })).status).toBe(200)
    expect(await binUnits(bins.off)).toBe(1)
  })
})

describe('bins live only in own warehouses, with a capacity of empty or a whole number ≥ 0', () => {
  const notOwn = { status: 409, body: { error: 'Bins are made only in your own warehouses.', code: 'BIN_LOCATION_NOT_OWN_WAREHOUSE' } }
  const badCapacity = { status: 400, body: { error: 'The capacity must be empty or a whole number from 0 up.', code: 'INVALID_FIELD' } }

  it('POST /api/stock/bins at an FBA, Shopify, channel-reserved or shared-copy location: 409, no bin made', async () => {
    const at = await inside(async () => {
      const db = database.client
      const copy = await db.warehouse.create({ data: { code: 'TEST-BIN-COPY', name: 'Lender copy', sharedFromLocationId: 'lender-location' } as never })
      return {
        fba: (await db.stockLocation.create({ data: { type: 'AMAZON_FBA', code: 'TEST-BIN-FBA', name: 'FBA' } })).id,
        shopify: (await db.stockLocation.create({ data: { type: 'SHOPIFY_LOCATION', code: 'TEST-BIN-SHOP', name: 'Shopify shop' } })).id,
        reserved: (await db.stockLocation.create({ data: { type: 'CHANNEL_RESERVED', code: 'TEST-BIN-RES', name: 'Reserved' } })).id,
        shared: (await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-BIN-COPY', name: 'Lender copy', warehouseId: copy.id } })).id,
      }
    })
    for (const locationId of Object.values(at)) {
      expect(await send('POST', '/api/stock/bins', { locationId, code: 'N-01' })).toEqual(notOwn)
    }
    expect(await inside(() => database.client.stockBin.count({ where: { locationId: { in: Object.values(at) } } }))).toBe(0)
  })

  it('capacity: negative, a fraction or text is 400 on create and on PATCH; null and 0 are kept', async () => {
    for (const capacity of [-1, 1.5, '3']) {
      expect(await send('POST', '/api/stock/bins', { locationId: ids.wh, code: 'CAP-BAD', capacity })).toEqual(badCapacity)
    }
    expect(await inside(() => database.client.stockBin.count({ where: { code: 'CAP-BAD' } }))).toBe(0)
    const zero = await send('POST', '/api/stock/bins', { locationId: ids.wh, code: 'CAP-0', capacity: 0 })
    expect(zero).toMatchObject({ status: 200, body: { code: 'CAP-0', capacity: 0 } })
    for (const capacity of [-5, 2.5, 'ten']) {
      expect(await send('PATCH', `/api/stock/bins/${zero.body.id}`, { capacity })).toEqual(badCapacity)
    }
    expect((await send('PATCH', `/api/stock/bins/${zero.body.id}`, { capacity: 40 })).body).toMatchObject({ capacity: 40 })
    expect((await send('PATCH', `/api/stock/bins/${zero.body.id}`, { capacity: null })).body).toMatchObject({ capacity: null })
  })
})

describe('a bin move names the signed-in user, never the body', () => {
  const SIGNED_IN = 'user-signed-in'
  const SOMEONE_ELSE = 'someone-else'

  it('🔴 body actor of someone else → the movement names the signed-in user; without a session the system label', async () => {
    const from = (await send('POST', '/api/stock/bins', { locationId: ids.wh, code: 'ACT-FROM' })).body.id
    const to = (await send('POST', '/api/stock/bins', { locationId: ids.wh, code: 'ACT-TO' })).body.id
    await inside(() => database.client.stockBinQuantity.create({ data: { stockLevelId: ids.level, binId: from, quantity: 4 } }))
    const move = (user?: string) => send('POST', '/api/stock/bins/move', { productId: ids.product, fromBinId: from, toBinId: to, quantity: 1, actor: SOMEONE_ELSE }, user)

    const signedIn = await move(SIGNED_IN)
    expect(signedIn.status).toBe(200)
    expect(signedIn.body.actor).toBe(SIGNED_IN)
    const anonymous = await move()
    expect(anonymous.status).toBe(200)
    expect(anonymous.body.actor).toBe('bin-move')
    const rows = await inside(() => database.client.stockMovement.findMany({ where: { referenceType: 'BinTransfer', binId: to }, select: { actor: true } }))
    expect(rows.map((row) => row.actor).sort()).toEqual(['bin-move', SIGNED_IN])
  })
})
