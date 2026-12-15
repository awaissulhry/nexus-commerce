/**
 * I15 — GET /fulfillment/inbound/lots/:lot gives each line its product: title, variant and one photo (the variant's own,
 * else its parent's). A line whose product is unknown keeps its SKU and gets nulls.
 *
 * Real PostgreSQL in-process (PGlite), the real fulfilment routes through Fastify inject. Every id is invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return {
    default: new Proxy({}, {
      get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property),
    }),
  }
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
const db = () => database.client
let app: FastifyInstance

beforeAll(async () => {
  database = await formulaDatabase()
  await withWorkspace(business, async () => {
    await db().warehouse.create({ data: { id: 'lr-wh', code: 'LR-MAIN', name: 'Test main', isDefault: true } as never })
    await db().product.create({ data: { id: 'lr-parent', sku: 'TEST-LR', name: 'Test jacket', basePrice: 10, isParent: true } as never })
    await db().product.create({ data: { id: 'lr-m', sku: 'TEST-LR-M', name: 'Test jacket', basePrice: 10, parentId: 'lr-parent', categoryAttributes: { variations: { Size: 'M' } }, variantAttributes: { Color: 'Black', Taglia: 'XS' } } as never })
    await db().product.create({ data: { id: 'lr-l', sku: 'TEST-LR-L', name: 'Test jacket', basePrice: 10, parentId: 'lr-parent', variantAttributes: { Size: 'L', Color: 'Black' } } as never })
    await db().productImage.create({ data: { productId: 'lr-parent', url: 'https://img.test.invalid/parent.jpg', type: 'MAIN', isPrimary: true } as never })
    await db().productImage.create({ data: { productId: 'lr-m', url: 'https://img.test.invalid/m.jpg', type: 'MAIN', isPrimary: true } as never })
    await db().inboundShipment.create({
      data: {
        id: 'lr-ship', type: 'SUPPLIER', status: 'ARRIVED', warehouseId: 'lr-wh', reference: 'TEST-LR-1',
        items: { create: [
          { id: 'lr-i1', productId: 'lr-m', sku: 'TEST-LR-M', quantityExpected: 5, quantityReceived: 5, lotNumber: 'LOT-LR' },
          { id: 'lr-i2', productId: 'lr-l', sku: 'TEST-LR-L', quantityExpected: 5, quantityReceived: 4, lotNumber: 'LOT-LR' },
          { id: 'lr-i3', sku: 'TEST-LR-UNKNOWN', quantityExpected: 1, quantityReceived: 1, lotNumber: 'LOT-LR' },
          { id: 'lr-i4', productId: 'lr-m', sku: 'TEST-LR-M', quantityExpected: 2, quantityReceived: 2, lotNumber: 'LOT-OTHER' },
        ] },
      } as never,
    })
  })
  app = Fastify()
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(business, done) })
  await app.register((await import('./fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)

afterAll(async () => { await app?.close(); await database?.close() })

describe('lot recall lookup', () => {
  it('each line carries its product: own photo, else the parent photo, else nulls', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/fulfillment/inbound/lots/LOT-LR' })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.count).toBe(3)
    expect(body.items.map((i: any) => [i.itemId, i.productName, i.product])).toEqual([
      ['lr-i1', 'Test jacket', { title: 'Test jacket', variant: 'Black · M', thumbnailUrl: 'https://img.test.invalid/m.jpg' }],
      ['lr-i2', 'Test jacket', { title: 'Test jacket', variant: 'Black · L', thumbnailUrl: 'https://img.test.invalid/parent.jpg' }],
      ['lr-i3', null, { title: null, variant: null, thumbnailUrl: null }],
    ])
    expect(body.items[0].shipment).toMatchObject({ id: 'lr-ship', reference: 'TEST-LR-1' })
  })
})
