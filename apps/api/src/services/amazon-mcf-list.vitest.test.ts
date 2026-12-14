/**
 * Outbound v2 — the MCF list (listMCFShipments, GET behind stock.routes.ts) on real SQL (PGlite, production schema and
 * policies): every request keeps its old keys and gains the order (id, channel, market, number, buyer, tags) and the
 * order's lines (title · variant · photo). A live request tags the order MCF. Invented ids and names only.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({
  default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }),
}))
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

afterAll(async () => { await database?.close() })

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)

describe('Outbound v2 — MCF list rows', () => {
  beforeAll(async () => {
    database = await formulaDatabase()
    const db = database.client as any
    await inside(async () => {
      await db.product.create({ data: { id: 'test-p-mcf', sku: 'TEST-MCF-SKU', name: 'Test jacket', basePrice: '10.00', variantAttributes: { Color: 'Black', Size: 'L' } } })
      await db.productImage.create({ data: { productId: 'test-p-mcf', url: 'https://img.example.test/jacket.jpg', type: 'MAIN', isPrimary: true } })
      await db.order.create({ data: {
        id: 'test-order-mcf', channel: 'SHOPIFY', channelOrderId: '#TEST-1', marketplace: null, status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '10.00',
        customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: { countryCode: 'DE' },
        items: { create: [{ id: 'test-oi-mcf', sku: 'TEST-MCF-SKU', productId: 'test-p-mcf', quantity: 1, price: '10.00' }] },
      } })
      await db.mCFShipment.create({ data: { id: 'test-mcf-1', orderId: 'test-order-mcf', amazonFulfillmentOrderId: 'TEST-MCF-1', status: 'PROCESSING' } })
      // The cancel's answers (below): one Amazon refuses, one Amazon cancels and the hand-back fails.
      await db.mCFShipment.create({ data: { id: 'test-mcf-2', orderId: 'test-order-mcf', amazonFulfillmentOrderId: 'TEST-MCF-2', status: 'PLANNING' } })
    })
  }, 180_000)

  it('keeps every old key and adds the order with its tags and the order lines', async () => {
    const { listMCFShipments } = await import('./amazon-mcf.service.js')
    const row = (await inside(() => listMCFShipments({ status: 'all' }))).find((r) => r.id === 'test-mcf-1')!
    expect(row).toMatchObject({
      id: 'test-mcf-1', orderId: 'test-order-mcf', channelOrderId: '#TEST-1', channel: 'SHOPIFY', amazonFulfillmentOrderId: 'TEST-MCF-1', status: 'PROCESSING',
      order: { id: 'test-order-mcf', channel: 'SHOPIFY', marketplace: null, channelOrderId: '#TEST-1', customerName: 'Test Buyer', fulfilment: 'MCF', isBusinessOrder: false, isPrime: false },
      items: [{ sku: 'TEST-MCF-SKU', quantity: 1, title: 'Test jacket', variant: 'Black · L', thumbnailUrl: 'https://img.example.test/jacket.jpg' }],
    })
    expect(row.order).not.toHaveProperty('amazonMetadata')
  })

  it('Outbound v2 visual pass (B2) — mcfStatusCounts: per status; active / done / problem add up to the total', async () => {
    const db = database.client as any
    await inside(async () => {
      await db.mCFShipment.create({ data: { id: 'test-mcf-3', orderId: 'test-order-mcf', amazonFulfillmentOrderId: 'TEST-MCF-3', status: 'UNFULFILLABLE' } })
      await db.mCFShipment.create({ data: { id: 'test-mcf-4', orderId: 'test-order-mcf', amazonFulfillmentOrderId: 'TEST-MCF-4', status: 'COMPLETE' } })
    })
    try {
      const { mcfStatusCounts, listMCFShipments } = await import('./amazon-mcf.service.js')
      const counts = await inside(() => mcfStatusCounts())
      expect(counts).toEqual({
        byStatus: { PROCESSING: 1, PLANNING: 1, UNFULFILLABLE: 1, COMPLETE: 1 }, active: 2, done: 1, problem: 1, total: 4,
      })
      // `active` is the list's own active filter.
      expect((await inside(() => listMCFShipments({ status: 'active' }))).length).toBe(counts.active)
    } finally {
      await inside(() => db.mCFShipment.deleteMany({ where: { id: { in: ['test-mcf-3', 'test-mcf-4'] } } }))
    }
  })
})

describe('Outbound v2 — MCF cancel answers a code the screen can trust', () => {
  const adapter = (cancel: () => Promise<{ raw: unknown }>) => ({
    createFulfillmentOrder: async () => { throw new Error('not used') },
    getFulfillmentOrder: async () => { throw new Error('not used') },
    cancelFulfillmentOrder: cancel,
  }) as any

  it('isAmazonRefusal: a 4xx from SP-API, never a 429, a 5xx or a local error', async () => {
    const { isAmazonRefusal } = await import('./amazon-mcf.service.js')
    expect(isAmazonRefusal(new Error('HTTP 400 — {"errors":[{"code":"InvalidInput"}]}'))).toBe(true)
    expect(isAmazonRefusal(new Error('HTTP 409 — conflict'))).toBe(true)
    expect(isAmazonRefusal(new Error('HTTP 429 — QuotaExceeded'))).toBe(false)
    expect(isAmazonRefusal(new Error('HTTP 503 — unavailable'))).toBe(false)
    expect(isAmazonRefusal(new Error('MCF: SP-API not configured'))).toBe(false)
  })

  it('Amazon says no → AMAZON_REFUSED, the row unchanged', async () => {
    const { cancelMCFShipment, McfCancelError } = await import('./amazon-mcf.service.js')
    const err = await inside(() => cancelMCFShipment(adapter(async () => { throw new Error('HTTP 400 — already processing') }), 'TEST-MCF-2')).catch((e) => e)
    expect(err).toBeInstanceOf(McfCancelError)
    expect(err).toMatchObject({ code: 'AMAZON_REFUSED', message: 'HTTP 400 — already processing' })
    const row = await inside(() => (database.client as any).mCFShipment.findUnique({ where: { id: 'test-mcf-2' } }))
    expect(row.status).toBe('PLANNING')
  })

  it('not configured (nothing reached Amazon) stays a plain error with its message', async () => {
    const { cancelMCFShipment, McfCancelError, unconfiguredAdapter } = await import('./amazon-mcf.service.js')
    const err = await inside(() => cancelMCFShipment(unconfiguredAdapter, 'TEST-MCF-2')).catch((e) => e)
    expect(err).not.toBeInstanceOf(McfCancelError)
    expect(err.message).toBe('MCF: SP-API not configured')
  })

  it('Amazon cancelled, then Nexus could not mark it → HANDBACK_FAILED', async () => {
    const { cancelMCFShipment } = await import('./amazon-mcf.service.js')
    // The row goes away while Amazon answers: the update after Amazon's yes fails.
    const gone = adapter(async () => { await (database.client as any).mCFShipment.delete({ where: { id: 'test-mcf-2' } }); return { raw: {} } })
    const err = await inside(() => cancelMCFShipment(gone, 'TEST-MCF-2')).catch((e) => e)
    expect(err).toMatchObject({ code: 'HANDBACK_FAILED' })
  })
})
