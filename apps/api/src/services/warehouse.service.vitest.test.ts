/**
 * PATCH /api/stock/warehouses/:id (warehouse.service): edit a warehouse's name, address, postcode, city, country and
 * default flag. Exactly one default stays — making one the default clears the others in the same transaction, and the
 * only default is never unset (409 ONE_DEFAULT_NEEDED) — so defaultStockLocation keeps naming one place. The carrier
 * fields are not this route's; a shared warehouse copy is refused; a rename carries to the warehouse's location.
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
const ids = { main: '', second: '', bare: '', shared: '', mainLocation: '', secondLocation: '' }
let app: FastifyInstance

async function patch(id: string, payload: unknown): Promise<{ status: number; body: Json }> {
  const response = await app.inject({ method: 'PATCH', url: `/api/stock/warehouses/${id}`, payload: payload as never })
  return { status: response.statusCode, body: response.json() }
}
const defaults = () => inside(async () => (await database.client.warehouse.findMany({ where: { isDefault: true }, select: { code: true }, orderBy: { code: 'asc' } })).map((w) => w.code))
const defaultLocation = async () => {
  const { defaultStockLocation } = await import('./default-stock-location.js')
  return inside(() => defaultStockLocation())
}

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const db = database.client
    ids.main = (await db.warehouse.create({ data: { code: 'TEST-WH-MAIN', name: 'Main', isDefault: true, provinceCode: 'IT-RN', pickupPhone: '+390541123456' } })).id
    ids.second = (await db.warehouse.create({ data: { code: 'TEST-WH-SECOND', name: 'Second' } })).id
    ids.bare = (await db.warehouse.create({ data: { code: 'TEST-WH-BARE', name: 'No location' } })).id
    ids.shared = (await db.warehouse.create({ data: { code: 'SHARED-TEST', name: 'Lent', sharedFromLocationId: 'loc-of-another-business' } })).id
    ids.mainLocation = (await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-WH-MAIN', name: 'Main', warehouseId: ids.main } })).id
    ids.secondLocation = (await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-WH-SECOND', name: 'Second', warehouseId: ids.second } })).id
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

describe('PATCH /api/stock/warehouses/:id', () => {
  it('edits name, address, postcode, city and country; the carrier fields stay; the rename carries to its location', async () => {
    const saved = await patch(ids.second, { name: ' Bologna ', addressLine1: ' Via Roma 1 ', addressLine2: '', postcode: '40121', city: 'Bologna', country: 'it' })
    expect(saved.status).toBe(200)
    expect(saved.body.warehouse).toMatchObject({ id: ids.second, name: 'Bologna', addressLine1: 'Via Roma 1', addressLine2: null, postalCode: '40121', city: 'Bologna', country: 'IT', isDefault: false })
    expect((await patch(ids.second, { postalCode: '40122', postcode: 'ignored' })).body.warehouse.postalCode).toBe('40122')
    expect((await inside(() => database.client.stockLocation.findUniqueOrThrow({ where: { id: ids.secondLocation } }))).name).toBe('Bologna')
    // Fields this route does not own are ignored, never written.
    expect((await patch(ids.main, { city: 'Rimini', provinceCode: 'IT-BO', pickupPhone: '+391', sendcloudSenderId: 9 } as never)).body.warehouse)
      .toMatchObject({ city: 'Rimini', provinceCode: 'IT-RN', pickupPhone: '+390541123456', sendcloudSenderId: null })
  })

  it('refuses bad input (400), an unknown warehouse (404) and another business\'s shared address (409)', async () => {
    expect(await patch(ids.second, { name: '  ' })).toEqual({ status: 400, body: { error: 'A warehouse needs a name.', code: 'MISSING_FIELDS' } })
    expect(await patch(ids.second, { country: 'Italy' })).toEqual({ status: 400, body: { error: 'country must be a two-letter country code, e.g. IT.', code: 'INVALID_FIELD' } })
    expect(await patch(ids.second, { city: 5 })).toEqual({ status: 400, body: { error: 'city must be text.', code: 'INVALID_FIELD' } })
    expect(await patch(ids.second, { isDefault: 'yes' })).toEqual({ status: 400, body: { error: 'isDefault must be true or false.', code: 'INVALID_FIELD' } })
    expect(await patch('nope', { city: 'x' })).toEqual({ status: 404, body: { error: 'Warehouse not found', code: 'NO_WAREHOUSE' } })
    expect(await patch(ids.shared, { city: 'x' })).toEqual({ status: 409, body: { error: 'This warehouse is another business\'s shared address: it is edited there.', code: 'SHARED_WAREHOUSE' } })
  })

  it('exactly one default: unsetting the only one is refused; choosing another clears the first in one go', async () => {
    expect(await defaults()).toEqual(['TEST-WH-MAIN'])
    expect((await defaultLocation())?.code).toBe('TEST-WH-MAIN')
    expect(await patch(ids.main, { isDefault: false })).toEqual({ status: 409, body: { error: 'A business needs one default warehouse: make another warehouse the default instead.', code: 'ONE_DEFAULT_NEEDED' } })
    // A warehouse without an active stock location cannot be the default (stock would have nowhere to go).
    expect(await patch(ids.bare, { isDefault: true })).toEqual({ status: 409, body: { error: 'Only an active warehouse with an active stock location can be the default.', code: 'DEFAULT_NEEDS_ACTIVE_LOCATION' } })
    expect(await defaults()).toEqual(['TEST-WH-MAIN'])

    expect((await patch(ids.second, { isDefault: true })).body.warehouse).toMatchObject({ id: ids.second, isDefault: true })
    expect(await defaults()).toEqual(['TEST-WH-SECOND'])
    expect((await defaultLocation())?.code).toBe('TEST-WH-SECOND')
    // The shared copy was never a default and stays untouched; setting the default again is a no-op.
    expect((await patch(ids.second, { isDefault: true })).status).toBe(200)
    expect((await patch(ids.main, { isDefault: false })).status).toBe(200)
    expect(await defaults()).toEqual(['TEST-WH-SECOND'])
  })
})
