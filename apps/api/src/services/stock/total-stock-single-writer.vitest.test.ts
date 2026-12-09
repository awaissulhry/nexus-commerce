/**
 * Stock breach #5 — only a stock movement writes Product.totalStock.
 *
 * Before: the nightly Amazon catalog refresh, POST /api/inventory/bulk-upload and five dead endpoints wrote
 * `Product.totalStock` straight from an Amazon number (the FBM quantity Nexus itself pushed, minus the buffer) or a
 * typed number (bulk-upload wiped it to 0 when the row had none). Now the cache has one writer
 * (applyStockMovementInTx → recomputeProductTotalStock, WAREHOUSE only):
 *   1. the catalog refresh keeps an existing product's totalStock and a new SKU starts at 0, with no movement;
 *   2. bulk-upload ignores `totalStock` on update and create;
 *   3. the removed endpoints answer 404.
 *
 * Real SQL (PGlite with the production schema); the route plugins and the cron body are the real ones; Amazon is mocked.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

vi.setConfig({ testTimeout: 60_000 })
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
vi.mock('../../lib/queue.js', () => ({
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: { connection: null },
  searchIndexQueue: null, readCacheQueue: null, readinessQueue: null,
  addJobSafely: vi.fn(async () => ({ enqueued: false })),
}))
vi.mock('../../lib/cron/clustered.js', () => ({ default: { schedule: vi.fn(), validate: () => true } }))
vi.mock('../../utils/cron-observability.js', () => ({ recordCronRun: async (_name: string, work: () => Promise<unknown>) => work() }))
const catalog = vi.hoisted(() => ({ items: [] as unknown[] }))
vi.mock('../../services/marketplaces/amazon.service.js', () => ({
  AmazonService: class {
    async isConfigured() { return true }
    async fetchActiveCatalog() { return catalog.items }
  },
}))

import { inventoryRoutes } from '../../routes/inventory.js'
import { syncRoutes } from '../../routes/sync.routes.js'
import { listingsRoutes } from '../../routes/listings.js'
import amazonRoutes from '../../routes/amazon.routes.js'
import { runCatalogRefresh } from '../../jobs/catalog-refresh.job.js'

const inside = <T>(work: () => Promise<T>) =>
  withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
let app: FastifyInstance
let warehouseId = ''

/** A product with 5 units at a WAREHOUSE level and the cache at 5 (what the movement writer keeps). */
const stocked = (sku: string) => inside(async () => {
  const db = database.client
  const { id } = await db.product.create({ data: { sku, name: sku, basePrice: '10.00', totalStock: 5 } })
  await db.stockLevel.create({ data: { locationId: warehouseId, productId: id, quantity: 5, reserved: 0, available: 5 } })
  return id
})
const cache = (sku: string) => inside(async () => (await database.client.product.findFirst({ where: { sku }, select: { totalStock: true } }))?.totalStock)
const movementCount = () => inside(() => database.client.stockMovement.count())

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    warehouseId = (await database.client.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-TS-WH', name: 'Test warehouse' } })).id
  })
  app = Fastify()
  app.addHook('preHandler', (_request, _reply, done) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, () => done()))
  await app.register(inventoryRoutes, { prefix: '/api' })
  await app.register(syncRoutes, { prefix: '/api' })
  await app.register(listingsRoutes)
  await app.register(amazonRoutes, { prefix: '/api/amazon' })
  await app.ready()
}, 180_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
})

describe('#5 — only stock movements write Product.totalStock', () => {
  it('the catalog refresh keeps an existing totalStock (Amazon says 99) and a new SKU starts at 0, with no movement', async () => {
    await stocked('TEST-TS-CRON')
    const before = await movementCount()
    catalog.items = [
      { sku: 'TEST-TS-CRON', asin: 'B0TSCRON', parentAsin: null, variationTheme: null, price: 20, quantity: 99, title: 'Cron kept', status: 'Active' },
      { sku: 'TEST-TS-CRON-NEW', asin: 'B0TSNEW', parentAsin: null, variationTheme: null, price: 20, quantity: 42, title: 'Cron new', status: 'Active' },
    ]
    await inside(() => runCatalogRefresh())
    expect(await cache('TEST-TS-CRON')).toBe(5)
    expect(await cache('TEST-TS-CRON-NEW')).toBe(0)
    expect(await movementCount()).toBe(before)
  })

  it('bulk-upload ignores totalStock: an update with 50 or with none keeps 5, a create with 50 starts at 0', async () => {
    await stocked('TEST-TS-UPLOAD')
    const post = (items: unknown[]) => app.inject({ method: 'POST', url: '/api/inventory/bulk-upload', payload: { items } })
    const first = await post([
      { sku: 'TEST-TS-UPLOAD', name: 'Upload kept', basePrice: 10, totalStock: 50 },
      { sku: 'TEST-TS-UPLOAD-NEW', name: 'Upload new', basePrice: 10, totalStock: 50 },
    ])
    expect(first.statusCode, first.body).toBe(200)
    expect(first.json().successful).toBe(2)
    expect(await cache('TEST-TS-UPLOAD')).toBe(5)
    expect(await cache('TEST-TS-UPLOAD-NEW')).toBe(0)
    const second = await post([{ sku: 'TEST-TS-UPLOAD', name: 'Upload kept', basePrice: 10 }])
    expect(second.statusCode, second.body).toBe(200)
    expect(await cache('TEST-TS-UPLOAD')).toBe(5)
  })

  it.each([
    ['GET', '/api/amazon/products'],
    ['POST', '/listings/sync-amazon-catalog'],
    ['POST', '/api/inventory/variants/stock'],
    ['POST', '/api/sync/amazon/catalog'],
    ['GET', '/api/sync/amazon/catalog/123'],
    ['POST', '/api/sync/amazon/catalog/123/retry'],
  ] as const)('%s %s is gone (404)', async (method, url) => {
    const response = await app.inject({ method, url, payload: method === 'POST' ? {} : undefined })
    expect(response.statusCode).toBe(404)
  })
})
