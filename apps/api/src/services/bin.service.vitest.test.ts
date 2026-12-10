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

async function send(method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown): Promise<{ status: number; body: Json }> {
  const response = await app.inject({ method, url, ...(payload === undefined ? {} : { payload: payload as never }) })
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
})
