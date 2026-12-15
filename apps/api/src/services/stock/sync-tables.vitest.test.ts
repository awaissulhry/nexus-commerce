/**
 * ISR v2 K (tables) — Stock sync's reads for rows with a photo and a name, and the variants under a product, through the
 * real routes on real SQL (PGlite):
 *   GET /stock/sync-control/products   `variants[]` with each variant's listings added up (same functions as the product)
 *   GET /stock/sync-control/listings   name, photo and variant words per row
 *   GET /inventory-sync/control-tower  the same, and the family's name and photo
 *   POST /stock/sync-control/actions   a variant's id in `masterIds` reaches that variant only; with its product: once
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_t, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() },
    getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}),
    getRedisRuntimeStatus: () => ({ configured: false, status: 'disabled' }),
    resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(), redis: { connection: null },
  }
})

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
let app: FastifyInstance
const id: Record<string, string> = {}

const get = async (url: string): Promise<any> => {
  const r = await app.inject({ method: 'GET', url })
  expect(r.statusCode, r.body).toBe(200)
  return r.json()
}
const act = async (body: Record<string, unknown>): Promise<any> => {
  const r = await app.inject({ method: 'POST', url: '/api/stock/sync-control/actions', payload: body })
  expect(r.statusCode, r.body).toBe(200)
  return r.json()
}
/** The listings whose stock sync is held now, as "SKU market". */
const held = () => inside(async () => {
  const rows = await (database.client as any).channelListing.findMany({ where: { syncPaused: true }, select: { marketplace: true, product: { select: { sku: true } } } })
  return rows.map((r: any) => `${r.product.sku} ${r.marketplace}`).sort()
})

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const db = database.client as any
    const main = (await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'ST-MAIN', name: 'Main' } })).id
    const make = async (sku: string, extra: Record<string, unknown> = {}) => { id[sku] = (await db.product.create({ data: { sku, name: `Name ${sku}`, basePrice: '10.00', ...extra } })).id }
    await make('JKT', { isParent: true, variationAxes: ['Colour', 'Size'], images: { create: { url: 'https://x.test/family.jpg', type: 'MAIN' } } })
    await make('JKT-L', { parentId: id.JKT, categoryAttributes: { variations: { Size: 'L', Colour: 'Black' } }, images: { create: { url: 'https://x.test/l.jpg', type: 'MAIN' } } })
    await make('JKT-M', { parentId: id.JKT })
    await make('JKT-F', { parentId: id.JKT, fulfillmentMethod: 'FBA' })
    await make('SOLO')
    for (const [sku, n] of [['JKT-L', 5], ['JKT-M', 3], ['SOLO', 2]] as const) await db.stockLevel.create({ data: { productId: id[sku], locationId: main, quantity: n, reserved: 0, available: n } })
    const list = (sku: string, marketplace: string, quantity: number, extra: Record<string, unknown> = {}) => db.channelListing.create({
      data: { productId: id[sku], channel: 'AMAZON', channelMarket: `AMAZON_${marketplace}`, region: marketplace, marketplace, isPublished: true, listingStatus: 'ACTIVE', followMasterQuantity: true, quantity, ...extra },
    })
    await list('JKT-L', 'IT', 5); await list('JKT-L', 'DE', 4)
    await list('JKT-M', 'IT', 3)
    await list('JKT-F', 'IT', 40, { fulfillmentMethod: 'FBA' })
    await list('SOLO', 'IT', 2)
  })
  app = Fastify({ logger: false })
  app.addHook('onRequest', (_req, _reply, done) => { withWorkspace(business, done) })
  await app.register((await import('../../routes/sync-control.routes.js')).default, { prefix: '/api' })
  await app.register((await import('../../routes/control-tower.routes.js')).default, { prefix: '/api' })
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() })
beforeEach(() => inside(async () => { await (database.client as any).channelListing.updateMany({ data: { syncPaused: false } }) }))

describe('Stock sync › By product: the variants', () => {
  it('each variant has its own photo (else the family\'s), name and words, and its listings added up', async () => {
    const { products } = await get('/api/stock/sync-control/products')
    const jkt = products.find((p: any) => p.sku === 'JKT')
    expect(jkt.variants.map((v: any) => [v.sku, v.name, v.variant, v.imageUrl, v.pool, v.listingCount, v.intendedTotal, v.liveTotal, v.rollup.driftCount])).toEqual([
      ['JKT-F', 'Name JKT-F', null, 'https://x.test/family.jpg', 0, 1, 0, 0, 0],
      ['JKT-L', 'Name JKT-L', 'Black · L', 'https://x.test/l.jpg', 5, 2, 10, 9, 1],
      ['JKT-M', 'Name JKT-M', null, 'https://x.test/family.jpg', 3, 1, 3, 3, 0],
    ])
    for (const key of ['listingCount', 'intendedTotal', 'liveTotal']) expect(jkt.variants.reduce((n: number, v: any) => n + v[key], 0)).toBe(jkt[key])
    expect(jkt.variants.every((v: any) => v.actionable && !v.own)).toBe(true)
  })
  it('a product without variants has no line under it', async () => {
    const { products } = await get('/api/stock/sync-control/products')
    expect(products.find((p: any) => p.sku === 'SOLO')).toMatchObject({ variants: [], intendedTotal: 2, liveTotal: 2 })
  })
  it('a filter narrows the variants and their sums, as it narrows the product', async () => {
    const { products } = await get('/api/stock/sync-control/products?market=DE')
    expect(products.map((p: any) => [p.sku, p.listingCount, p.liveTotal, p.variants.map((v: any) => [v.sku, v.listingCount, v.liveTotal])])).toEqual([['JKT', 1, 4, [['JKT-L', 1, 4]]]])
  })
  it('the product\'s own page gives the same variants', async () => {
    const list = (await get('/api/stock/sync-control/products')).products.find((p: any) => p.sku === 'JKT')
    const one = (await get(`/api/stock/sync-control/products?masterId=${id.JKT}`)).products[0]
    expect(one.variants).toEqual(list.variants)
  })
})

describe('a ticked product, a ticked variant, both', () => {
  it('the variant only', async () => {
    expect((await act({ action: 'PAUSE', masterIds: [id['JKT-L']] })).updated).toBe(2)
    expect(await held()).toEqual(['JKT-L DE', 'JKT-L IT'])
  })
  it('the product only: every non-FBA listing of it', async () => {
    expect((await act({ action: 'PAUSE', masterIds: [id.JKT] })).updated).toBe(3)
    expect(await held()).toEqual(['JKT-L DE', 'JKT-L IT', 'JKT-M IT'])
  })
  it('both: each listing once', async () => {
    expect((await act({ action: 'PAUSE', masterIds: [id.JKT, id['JKT-L']] })).updated).toBe(3)
    expect(await held()).toEqual(['JKT-L DE', 'JKT-L IT', 'JKT-M IT'])
  })
  it('with a filter on: only the listings the filter shows', async () => {
    expect((await act({ action: 'PAUSE', masterIds: [id['JKT-L']], scope: { markets: ['IT'] } })).updated).toBe(1)
    expect(await held()).toEqual(['JKT-L IT'])
  })
  it('an FBA-only variant: nothing is written', async () => {
    expect((await act({ action: 'PAUSE', masterIds: [id['JKT-F']] }))).toMatchObject({ updated: 0, skippedFba: 1 })
    expect(await held()).toEqual([])
  })
})

describe('the other tables\' rows', () => {
  it('By listing: name, photo and words beside the same numbers', async () => {
    const { rows } = await get('/api/stock/sync-control/listings?q=JKT-L')
    expect(rows.map((r: any) => [r.marketplace, r.name, r.variant, r.imageUrl, r.liveQty])).toEqual([
      ['DE', 'Name JKT-L', 'Black · L', 'https://x.test/l.jpg', 4], ['IT', 'Name JKT-L', 'Black · L', 'https://x.test/l.jpg', 5],
    ])
  })
  it('Push health: the same, and the family\'s name and photo', async () => {
    const { rows } = await get('/api/inventory-sync/control-tower')
    expect(rows.find((r: any) => r.sku === 'JKT-M')).toMatchObject({ name: 'Name JKT-M', imageUrl: 'https://x.test/family.jpg', parentSku: 'JKT', parentName: 'Name JKT', parentImageUrl: 'https://x.test/family.jpg' })
    expect(rows.find((r: any) => r.sku === 'SOLO')).toMatchObject({ name: 'Name SOLO', imageUrl: null, parentName: null, parentImageUrl: null })
  })
})
