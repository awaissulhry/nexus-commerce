/**
 * ISR v2 K (SK-4b) — `ids=` on GET /api/stock/products and GET /api/stock/by-product (Lane F's NEED K): the supply
 * filter asks supply for the matching ids, then Stock for those rows.
 *
 *   /stock/products  only those leaf products and the families that hold one of them (top level); a family's sizes
 *                    (`parentId=`) keep only the sizes asked for; unknown ids match nothing; absent = unchanged
 *   /stock/by-product  only those products
 *   over 200 ids → 400 BAD_QUERY; old callers (no ids) unchanged
 *
 * Real SQL (PGlite with the production schema); the real route plugin in a Fastify app.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { STOCK_IDS_MAX, stockIdsParam } from './stock-status.js'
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
let app: FastifyInstance
const id = { single: '', other: '', parent: '', sizeS: '', sizeM: '' }

const get = async (url: string): Promise<{ status: number; body: Json }> => {
  const response = await app.inject({ method: 'GET', url })
  return { status: response.statusCode, body: response.json() }
}

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const make = (sku: string, extra: Record<string, unknown> = {}) =>
      db().product.create({ data: { sku, name: `Test ${sku}`, basePrice: '10.00', totalStock: 0, ...extra } as never })
    id.single = (await make('TEST-SK4B-SINGLE')).id
    id.other = (await make('TEST-SK4B-OTHER')).id
    id.parent = (await make('TEST-SK4B-FAM', { isParent: true })).id
    id.sizeS = (await make('TEST-SK4B-FAM-S', { parentId: id.parent })).id
    id.sizeM = (await make('TEST-SK4B-FAM-M', { parentId: id.parent })).id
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

const skus = (items: Json[]) => items.map((p: Json) => p.sku).sort()

describe('SK-4b — ids= on the Stock list reads', () => {
  it('stockIdsParam: absent → null, trimmed and once each, empty → [], over the cap → TOO_MANY', () => {
    expect(stockIdsParam(undefined)).toBeNull()
    expect(stockIdsParam(' a, b ,a,,')).toEqual(['a', 'b'])
    expect(stockIdsParam('')).toEqual([])
    expect(stockIdsParam(Array.from({ length: STOCK_IDS_MAX }, (_, i) => `p${i}`).join(','))).toHaveLength(STOCK_IDS_MAX)
    expect(stockIdsParam(Array.from({ length: STOCK_IDS_MAX + 1 }, (_, i) => `p${i}`).join(','))).toBe('TOO_MANY')
  })

  it('/stock/products: no ids = every top-level product as before', async () => {
    const { status, body } = await get('/api/stock/products?search=TEST-SK4B-&pageSize=200')
    expect(status).toBe(200)
    expect(skus(body.items)).toEqual(['TEST-SK4B-FAM', 'TEST-SK4B-OTHER', 'TEST-SK4B-SINGLE'])
  })

  it('/stock/products?ids=: the single asked for and the family holding a size asked for; unknown ids ignored; total follows', async () => {
    const { status, body } = await get(`/api/stock/products?ids=${id.single},${id.sizeM},no-such-id&pageSize=200`)
    expect(status).toBe(200)
    expect(skus(body.items)).toEqual(['TEST-SK4B-FAM', 'TEST-SK4B-SINGLE'])
    expect(body.total).toBe(2)
  })

  it("/stock/products?parentId=&ids=: the family's sizes keep only the sizes asked for", async () => {
    const { body } = await get(`/api/stock/products?parentId=${id.parent}&ids=${id.single},${id.sizeM}&pageSize=200`)
    expect(skus(body.items)).toEqual(['TEST-SK4B-FAM-M'])
    const all = await get(`/api/stock/products?parentId=${id.parent}&pageSize=200`)
    expect(skus(all.body.items)).toEqual(['TEST-SK4B-FAM-M', 'TEST-SK4B-FAM-S'])
  })

  it('/stock/products?ids= with only unknown ids, or an empty list, keeps nothing', async () => {
    expect((await get('/api/stock/products?ids=no-such-id')).body).toMatchObject({ items: [], total: 0 })
    expect((await get('/api/stock/products?ids=')).body).toMatchObject({ items: [], total: 0 })
  })

  it('/stock/by-product?ids=: only those products', async () => {
    const { status, body } = await get(`/api/stock/by-product?ids=${id.single},${id.sizeS}&pageSize=200`)
    expect(status).toBe(200)
    expect(skus(body.products)).toEqual(['TEST-SK4B-FAM-S', 'TEST-SK4B-SINGLE'])
    expect(body.total).toBe(2)
  })

  it('over 200 ids → 400 BAD_QUERY on both reads', async () => {
    const many = Array.from({ length: STOCK_IDS_MAX + 1 }, (_, i) => `p${i}`).join(',')
    for (const path of ['/api/stock/products', '/api/stock/by-product']) {
      const { status, body } = await get(`${path}?ids=${many}`)
      expect(status).toBe(400)
      expect(body).toMatchObject({ code: 'BAD_QUERY' })
    }
  })
})
