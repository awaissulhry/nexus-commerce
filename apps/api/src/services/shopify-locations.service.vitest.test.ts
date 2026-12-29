/**
 * Shopify locations keep the operator's on/off.
 *
 *   Discover (`POST /api/stock/shopify-locations/discover`): a location Nexus already has keeps its isActive (its name
 *   still refreshes); only a new one takes Shopify's own active flag.
 *   On/off (`PATCH /api/stock/shopify-locations/:id`): only a SHOPIFY_LOCATION row; switching off passes the same
 *   units-held guard as the Locations tab; unknown id 404.
 *   The Locations tab (`PATCH /api/stock/locations/:id`) refuses a Shopify location: it has its own tab.
 *
 * Real SQL (PGlite with the production schema); the real route plugin; Shopify's GraphQL answer is a stand-in.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

const shopify = vi.hoisted(() => ({ nodes: [] as Array<Record<string, unknown>>, shops: [{ id: 'conn-shopify-test' }] as Array<{ id: string; workspaceId?: string }>, asked: [] as string[] }))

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
vi.mock('./shopify/admin-client.js', async (importOriginal) => ({
  ...await importOriginal<any>(),
  shopifyAdmin: async (id: string) => ({ graphql: async () => (shopify.asked.push(id), { locations: { nodes: shopify.nodes, pageInfo: { hasNextPage: false, endCursor: null } } }) }),
}))
vi.mock('./connection-resolver.service.js', async (importOriginal) => ({
  ...await importOriginal<any>(),
  listActiveConnections: async () => shopify.shops,
}))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
type Json = any
const ids = { off: '', on: '', stocked: '', empty: '', warehouse: '', product: '' }
let app: FastifyInstance

async function send(method: 'POST' | 'PATCH', url: string, payload?: unknown): Promise<{ status: number; body: Json }> {
  const response = await app.inject({ method, url, ...(payload === undefined ? {} : { payload: payload as never }) })
  return { status: response.statusCode, body: response.json() }
}
const byExternal = (externalLocationId: string) =>
  inside(() => database.client.stockLocation.findFirst({ where: { externalChannel: 'SHOPIFY', externalLocationId } }))
const node = (id: number, name: string, isActive: boolean) => ({ id: `gid://shopify/Location/${id}`, name, isActive, address: { city: 'Milano' } })

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const db = database.client
    const shop = (code: string, externalLocationId: string, isActive: boolean) =>
      db.stockLocation.create({ data: { type: 'SHOPIFY_LOCATION', code, name: code, isActive, externalChannel: 'SHOPIFY', externalLocationId } })
    ids.off = (await shop('SHOPIFY-OFF', '101', false)).id
    ids.on = (await shop('SHOPIFY-ON', '102', true)).id
    ids.stocked = (await shop('SHOPIFY-STOCKED', '103', true)).id
    ids.empty = (await shop('SHOPIFY-EMPTY', '104', true)).id
    ids.warehouse = (await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-SL-WH', name: 'Own warehouse' } })).id
    ids.product = (await db.product.create({ data: { sku: 'TEST-SKU-SL', name: 'Shop jacket', basePrice: '10.00', totalStock: 2 } })).id
    await db.stockLevel.create({ data: { productId: ids.product, locationId: ids.stocked, quantity: 2, reserved: 0, available: 2 } })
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

describe('Shopify discover keeps the operator on/off', () => {
  it('a location the operator switched off stays off (its name refreshes); new locations take Shopify\'s flag', async () => {
    shopify.nodes = [
      node(101, 'Milano store', true), // operator switched it off in Nexus; Shopify says active
      node(102, 'SHOPIFY-ON', false), // operator has it on; Shopify says inactive → stays on
      node(201, 'Bologna store', true),
      node(202, 'Closed pop-up', false),
    ]
    const out = await send('POST', '/api/stock/shopify-locations/discover')
    expect(out.status).toBe(200)
    expect(out.body).toMatchObject({ total: 4, created: 2, updated: 1, unchanged: 1, errors: [] })
    expect(await byExternal('101')).toMatchObject({ id: ids.off, isActive: false, name: 'Milano store' })
    expect(await byExternal('102')).toMatchObject({ id: ids.on, isActive: true })
    expect(await byExternal('201')).toMatchObject({ type: 'SHOPIFY_LOCATION', name: 'Bologna store', isActive: true })
    expect(await byExternal('202')).toMatchObject({ type: 'SHOPIFY_LOCATION', name: 'Closed pop-up', isActive: false })
  })
})

describe('Shopify on/off acts only on Shopify locations and keeps the switch-off guards', () => {
  it('refuses a non-Shopify location (409), an unknown id (404) and a missing flag (400)', async () => {
    expect(await send('PATCH', `/api/stock/shopify-locations/${ids.warehouse}`, { isActive: false })).toEqual({
      status: 409, body: { error: 'TEST-SL-WH is not a Shopify location: switch it on the Locations tab.', code: 'NOT_SHOPIFY_LOCATION' },
    })
    expect(await send('PATCH', '/api/stock/shopify-locations/nope', { isActive: true })).toEqual({ status: 404, body: { error: 'Location not found', code: 'NO_LOCATION' } })
    expect((await send('PATCH', `/api/stock/shopify-locations/${ids.empty}`, {})).status).toBe(400)
    expect((await inside(() => database.client.stockLocation.findUniqueOrThrow({ where: { id: ids.warehouse } }))).isActive).toBe(true)
  })

  it('a Shopify location that still holds units is not switched off (409); an empty one switches off and on', async () => {
    expect(await send('PATCH', `/api/stock/shopify-locations/${ids.stocked}`, { isActive: false })).toEqual({
      status: 409, body: { error: 'SHOPIFY-STOCKED still holds 2 units: move or count them out first. A location is switched off only at 0.' },
    })
    expect((await byExternal('103'))?.isActive).toBe(true)
    expect(await send('PATCH', `/api/stock/shopify-locations/${ids.empty}`, { isActive: false })).toEqual({ status: 200, body: { id: ids.empty, isActive: false } })
    expect(await send('PATCH', `/api/stock/shopify-locations/${ids.empty}`, { isActive: true })).toEqual({ status: 200, body: { id: ids.empty, isActive: true } })
  })

  it('PATCH /api/stock/locations/:id refuses a Shopify location: it is switched in its own tab', async () => {
    expect(await send('PATCH', `/api/stock/locations/${ids.empty}`, { isActive: false })).toEqual({
      status: 409, body: { error: 'Shopify locations are switched in their own tab.', code: 'SHOPIFY_LOCATION_OWN_TAB' },
    })
    expect(await send('PATCH', `/api/stock/locations/${ids.empty}`, { name: 'Renamed' })).toMatchObject({ status: 409, body: { code: 'SHOPIFY_LOCATION_OWN_TAB' } })
    expect(await byExternal('104')).toMatchObject({ name: 'SHOPIFY-EMPTY', isActive: true })
  })
})

describe('🔴 a shop that another business lends', () => {
  const FOUND = [node(901, 'Magazzino di un altro', true)]
  it('two businesses: only the own shop is read; without an own shop nothing is, and the page knows why before the press', async () => {
    const other = { workspaceId: 'business-b', actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
    const shops = shopify.shops, nodes = shopify.nodes
    const { discoverShopifyLocations, discoveryHeld } = await import('./shopify-locations.service.js')
    shopify.nodes = FOUND; shopify.asked.length = 0
    try {
      // Business B sees the shop of A, that A shares with it.
      shopify.shops = [{ id: 'shop-of-a', workspaceId: LEGACY_WORKSPACE_ID }]
      const words = 'This business has no Shopify shop of its own. The places of a shared shop stay in the business that owns it.'
      expect(await withWorkspace(other, () => discoveryHeld())).toBe(words)
      expect(await withWorkspace(other, () => discoverShopifyLocations())).toMatchObject({ total: 0, created: 0, errors: [{ error: words }] })
      // Named by its number it is still not of B.
      expect(await withWorkspace(other, () => discoverShopifyLocations('shop-of-a'))).toMatchObject({ total: 0, errors: [{ error: words }] })
      expect(shopify.asked).toEqual([])
      // With a shop of its own beside the lent one, B reads its own; A reads its own.
      shopify.shops = [{ id: 'shop-of-a', workspaceId: LEGACY_WORKSPACE_ID }, { id: 'shop-of-b', workspaceId: 'business-b' }]
      expect(await withWorkspace(other, () => discoveryHeld())).toBeNull()
      shopify.nodes = []
      await withWorkspace(other, () => discoverShopifyLocations()); await inside(() => discoverShopifyLocations())
      expect(shopify.asked).toEqual(['shop-of-b', 'shop-of-a'])
      const page = await app.inject({ method: 'GET', url: '/api/stock/shopify-locations' })
      expect(page.json().discoverHeld).toBeNull()
    } finally { shopify.shops = shops; shopify.nodes = nodes }
  })
})
