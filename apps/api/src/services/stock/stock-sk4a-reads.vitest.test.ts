/**
 * ISR v2 K (SK-4a) — five small Stock reads (no schema change):
 *
 *   2  GET /stock/insights allocationGaps: own WAREHOUSE → WAREHOUSE only, filtered BEFORE the cap of 8.
 *   3  brand + variant words on GET /stock rows and GET /stock/by-product (variant-words.ts).
 *
 * Real SQL (PGlite with the production schema); the real route plugins in a Fastify app.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { brandOf, variantWords } from './variant-words.js'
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
const loc = { main: '', second: '', fba: '', shop: '' }
let app: FastifyInstance

const get = async (url: string): Promise<{ status: number; body: Json }> => {
  const response = await app.inject({ method: 'GET', url })
  return { status: response.statusCode, body: response.json() }
}

async function aProduct(levels: Array<[string, number]>, sku = `TEST-SK4A-${randomUUID().slice(0, 8)}`) {
  return inside(async () => {
    const product = await db().product.create({ data: { sku, name: 'Test jacket', basePrice: '10.00', totalStock: levels.reduce((s, [, q]) => s + q, 0) } as never })
    for (const [locationId, quantity] of levels) await db().stockLevel.create({ data: { productId: product.id, locationId, quantity, reserved: 0, available: quantity } })
    return product.id
  })
}

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    loc.main = (await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-SK4A-MAIN', name: 'Main warehouse' } })).id
    loc.second = (await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-SK4A-SECOND', name: 'Second warehouse' } })).id
    loc.fba = (await db().stockLocation.create({ data: { type: 'AMAZON_FBA', code: 'TEST-SK4A-FBA', name: 'Amazon FBA' } })).id
    loc.shop = (await db().stockLocation.create({ data: { type: 'SHOPIFY_LOCATION', code: 'TEST-SK4A-SHOP', name: 'Shopify' } })).id
  })
  app = Fastify()
  app.addHook('onRequest', (_request, _reply, done) => { withWorkspace(business, done) })
  await app.register((await import('../../routes/stock.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
})

describe('2 — Suggested moves: own warehouses only, before the cap', () => {
  it('ten FBA / Shopify gaps sort first, yet the one WAREHOUSE → WAREHOUSE gap is still returned; no gap touches FBA or Shopify', async () => {
    // SKUs that sort before the own one: before the fix they filled the cap of 8 with FBA / Shopify gaps.
    for (let i = 0; i < 10; i++) await aProduct([[i % 2 ? loc.fba : loc.shop, 100], [loc.main, 0]], `TEST-SK4A-A${i}`)
    const own = await aProduct([[loc.main, 100], [loc.second, 1], [loc.fba, 0]], 'TEST-SK4A-Z-OWN')
    const { status, body } = await get('/api/stock/insights')
    expect(status).toBe(200)
    const codes = new Set(['TEST-SK4A-MAIN', 'TEST-SK4A-SECOND'])
    for (const gap of body.allocationGaps) {
      expect(codes.has(gap.surplusLocation.code)).toBe(true)
      expect(codes.has(gap.deficitLocation.code)).toBe(true)
    }
    const mine = body.allocationGaps.find((g: Json) => g.productId === own)
    expect(mine).toMatchObject({ surplusLocation: { code: 'TEST-SK4A-MAIN', quantity: 100 }, deficitLocation: { code: 'TEST-SK4A-SECOND', quantity: 1 } })
    expect(mine.suggestedTransfer).toBeGreaterThan(0)
  })
})

describe('3 — brand and variant words on the stock reads', () => {
  it('variantWords: the child\'s values in the parent\'s axis order (synonyms matched); legacy store when the new one is empty', () => {
    expect(variantWords({ categoryAttributes: { variations: { Size: 'L', Colour: 'Black' } } }, { variationAxes: ['Color', 'Size'] })).toBe('Black · L')
    expect(variantWords({ categoryAttributes: {}, variantAttributes: { Size: 'M' } }, null)).toBe('M')
    expect(variantWords({ categoryAttributes: null, variantAttributes: null }, null)).toBeNull()
    expect(brandOf({ brand: ' ' }, { brand: 'Xavia' })).toBe('Xavia')
    expect(brandOf({ brand: 'Gale' }, { brand: 'Xavia' })).toBe('Gale')
    expect(brandOf({ brand: null }, null)).toBeNull()
  })

  it('GET /stock and /stock/by-product carry brand (own, else the parent\'s) and variantWords; the raw attribute bags stay out', async () => {
    const child = await inside(async () => {
      const parent = await db().product.create({ data: { sku: 'TEST-SK4A-PARENT', name: 'Gale jacket', basePrice: '10.00', isParent: true, brand: 'Gale', variationAxes: ['Color', 'Size'] } as never })
      const c = await db().product.create({ data: { sku: 'TEST-SK4A-GALE-BLK-L', name: 'Gale jacket', basePrice: '10.00', parentId: parent.id, totalStock: 4, categoryAttributes: { variations: { Size: 'L', Color: 'Black' } } } as never })
      await db().stockLevel.create({ data: { productId: c.id, locationId: loc.main, quantity: 4, reserved: 0, available: 4 } })
      return c.id
    })
    const plain = await aProduct([[loc.main, 2]], 'TEST-SK4A-PLAIN')
    const rows = await get('/api/stock?search=TEST-SK4A-GALE&pageSize=200')
    expect(rows.status).toBe(200)
    const row = rows.body.items.find((i: Json) => i.product.id === child)
    expect(row.product).toMatchObject({ brand: 'Gale', variantWords: 'Black · L', sku: 'TEST-SK4A-GALE-BLK-L' })
    expect(row.product).not.toHaveProperty('categoryAttributes')
    expect(row.product).not.toHaveProperty('variantAttributes')
    const byProduct = await get('/api/stock/by-product?search=TEST-SK4A-&pageSize=200')
    expect(byProduct.status).toBe(200)
    expect(byProduct.body.products.find((p: Json) => p.id === child)).toMatchObject({ brand: 'Gale', variantWords: 'Black · L' })
    expect(byProduct.body.products.find((p: Json) => p.id === plain)).toMatchObject({ brand: null, variantWords: null })
    expect(byProduct.body.products[0]).not.toHaveProperty('categoryAttributes')
  })
})
