/**
 * Outbound B1 — the pick list's line builder moved out of the route into services/fulfillment/pick-lines.ts. This holds
 * GET /api/fulfillment/pick-list to the exact answer it gave before the move (the expected body below was first run
 * against the route on origin/main, unchanged), and holds a pick batch's per-order lines to the same builder.
 * Real SQL (PGlite with the production schema and policies).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({
  default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }),
}))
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

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)

describe('pick list lines (B1 factoring) — same answer as before the move', () => {
  let app: FastifyInstance
  const get = (url: string) => app.inject({ method: 'GET', url: `/api${url}` })

  beforeAll(async () => {
    database = await formulaDatabase()
    const c = database.client as any
    await inside(async () => {
      await c.warehouse.create({ data: { id: 'test-wh-a', code: 'TEST-A', name: 'Test warehouse A', isDefault: true } })
      await c.warehouse.create({ data: { id: 'test-wh-b', code: 'TEST-B', name: 'Test warehouse B' } })
      await c.stockLocation.create({ data: { id: 'test-loc-a2', type: 'WAREHOUSE', code: 'A-SHELF-1', name: 'A shelf 1', warehouseId: 'test-wh-a' } })
      await c.stockLocation.create({ data: { id: 'test-loc-b1', type: 'WAREHOUSE', code: 'B-SHELF-1', name: 'B shelf 1', warehouseId: 'test-wh-b' } })
      await c.product.create({ data: { id: 'test-p-jacket', sku: 'TEST-JACKET', name: 'Test jacket', basePrice: 100, weightValue: '1.2', weightUnit: 'kg' } })
      await c.product.create({ data: { id: 'test-p-glove', sku: 'TEST-GLOVE', name: 'Test glove', basePrice: 20 } })
      // One location per warehouse. Jacket only in warehouse A, glove only in warehouse B.
      await c.stockLevel.create({ data: { id: 'test-sl-2', locationId: 'test-loc-a2', productId: 'test-p-jacket', quantity: 5, reserved: 2, available: 3 } })
      await c.stockLevel.create({ data: { id: 'test-sl-3', locationId: 'test-loc-b1', productId: 'test-p-glove', quantity: 8, reserved: 0, available: 8 } })
      const order = (key: string) => c.order.create({
        data: { id: `test-order-${key}`, channel: 'EBAY', channelOrderId: `TEST-${key}`, marketplace: 'IT', status: 'PROCESSING', totalPrice: '20.00', customerName: `Buyer ${key}`, customerEmail: 'buyer@example.test', shippingAddress: { CountryCode: 'IT' } },
      })
      await order('1'); await order('2'); await order('3')
      await c.shipment.create({ data: { id: 'test-s-1', orderId: 'test-order-1', warehouseId: 'test-wh-a', carrierCode: 'MANUAL', status: 'DRAFT', weightGrams: 900, createdAt: new Date('2026-12-01T09:00:00Z'),
        items: { create: [
          { id: 'test-si-1a', productId: 'test-p-glove', sku: 'TEST-GLOVE', quantity: 1 },
          { id: 'test-si-1b', productId: 'test-p-jacket', sku: 'TEST-JACKET', quantity: 2 },
          { id: 'test-si-1c', productId: null, sku: 'TEST-LOOSE', quantity: 1 },
        ] } } })
      await c.shipment.create({ data: { id: 'test-s-2', orderId: 'test-order-2', warehouseId: 'test-wh-b', carrierCode: 'SENDCLOUD', status: 'READY_TO_PICK', createdAt: new Date('2026-12-01T10:00:00Z'),
        items: { create: [{ id: 'test-si-2a', productId: 'test-p-glove', sku: 'TEST-GLOVE', quantity: 3 }] } } })
      await c.shipment.create({ data: { id: 'test-s-3', orderId: 'test-order-3', warehouseId: null, carrierCode: 'MANUAL', status: 'DRAFT', createdAt: new Date('2026-12-01T11:00:00Z'),
        items: { create: [{ id: 'test-si-3a', productId: 'test-p-jacket', sku: 'TEST-JACKET', quantity: 1 }] } } })
      // Not on the list: binned, and picked.
      await c.shipment.create({ data: { id: 'test-s-bin', warehouseId: 'test-wh-a', status: 'DRAFT', deletedAt: new Date(), items: { create: [{ sku: 'TEST-JACKET', productId: 'test-p-jacket', quantity: 1 }] } } })
      await c.shipment.create({ data: { id: 'test-s-picked', warehouseId: 'test-wh-a', status: 'PICKED', items: { create: [{ sku: 'TEST-JACKET', productId: 'test-p-jacket', quantity: 1 }] } } })
    })
    app = Fastify()
    app.addHook('preHandler', (request, _reply, done) => { (request as { authUser?: { id: string } }).authUser = { id: 'test-user-picker' }; withWorkspace(business, done) })
    await app.register((await import('../../routes/fulfillment.routes.js')).default, { prefix: '/api' })
    await app.ready()
  }, 180_000)

  afterAll(async () => {
    await app?.close()
    await database?.close()
  })

  /** The answer without the keys Outbound v2 added (proves every old key is unchanged). */
  const withoutV2 = (body: any) => ({
    ...body,
    warehouses: body.warehouses.map((w: any) => ({
      ...w,
      shipments: w.shipments.map(({ marketplace: _m, fulfilment: _f, isBusinessOrder: _b, isPrime: _p, pickBatch: _pb, held: _h, heldReason: _hr, shipByDate: _sb, pickedAt: _pa, ...s }: any) => ({
        ...s,
        items: s.items.map(({ variant: _v, thumbnailUrl: _t, ...it }: any) => ({
          ...it,
          location: it.location ? (({ binCode: _bin, ...l }: any) => l)(it.location) : null,
        })),
      })),
    })),
  })

  it('Outbound v2 — lines carry variant, photo and the bin; shipments the order\'s market and tags and the pick batch', async () => {
    const c = database.client as any
    await inside(async () => {
      await c.product.update({ where: { id: 'test-p-jacket' }, data: { variantAttributes: { Size: 'L', Color: 'Black' } } })
      await c.productImage.create({ data: { productId: 'test-p-jacket', url: 'https://img.example.test/jacket.jpg', type: 'MAIN', isPrimary: true } })
      await c.stockBin.create({ data: { id: 'test-bin-small', locationId: 'test-loc-a2', code: 'A-03-1' } })
      await c.stockBin.create({ data: { id: 'test-bin-big', locationId: 'test-loc-a2', code: 'A-03-2' } })
      await c.stockBinQuantity.create({ data: { stockLevelId: 'test-sl-2', binId: 'test-bin-small', quantity: 1 } })
      await c.stockBinQuantity.create({ data: { stockLevelId: 'test-sl-2', binId: 'test-bin-big', quantity: 4 } })
      await c.pickBatch.create({ data: { id: 'test-batch-1', code: 'PL-TEST-1', warehouseId: 'test-wh-b' } })
      await c.shipment.update({ where: { id: 'test-s-2' }, data: { pickBatchId: 'test-batch-1' } })
    })
    const body = (await get('/fulfillment/pick-list')).json()
    const [a, b] = body.warehouses
    const s1 = a.shipments[0]
    expect(s1).toMatchObject({ marketplace: 'IT', fulfilment: 'Own warehouse', isBusinessOrder: false, isPrime: false, pickBatch: null, held: false, heldReason: null, shipByDate: null, pickedAt: null })
    expect(s1.items[0]).toMatchObject({ sku: 'TEST-JACKET', variant: 'Black · L', thumbnailUrl: 'https://img.example.test/jacket.jpg', location: { locationCode: 'A-SHELF-1', binCode: 'A-03-2' } })
    expect(s1.items[1]).toMatchObject({ sku: 'TEST-GLOVE', variant: null, thumbnailUrl: null, location: null })
    expect(b.shipments[0].pickBatch).toEqual({ id: 'test-batch-1', code: 'PL-TEST-1' })
    expect(b.shipments[0].items[0].location).toMatchObject({ locationCode: 'B-SHELF-1', binCode: null })
    expect(s1).not.toHaveProperty('amazonMetadata')
    await inside(async () => {
      await c.shipment.update({ where: { id: 'test-s-2' }, data: { pickBatchId: null } })
      await c.pickBatch.delete({ where: { id: 'test-batch-1' } })
    })
  })

  const EXPECTED = {
    success: true,
    warehouses: [
      {
        warehouseId: 'test-wh-a', code: 'TEST-A', name: 'Test warehouse A', shipmentCount: 1,
        shipments: [{
          shipmentId: 'test-s-1', status: 'DRAFT', orderId: 'test-order-1', orderRef: 'TEST-1', orderChannel: 'EBAY', customerName: 'Buyer 1',
          createdAt: '2026-12-01T09:00:00.000Z', carrierCode: 'MANUAL', weightGrams: 900, itemCount: 3, totalUnits: 4,
          items: [
            { shipmentItemId: 'test-si-1b', productId: 'test-p-jacket', sku: 'TEST-JACKET', productName: 'Test jacket', weightValue: '1.2', weightUnit: 'kg', quantity: 2,
              location: { locationCode: 'A-SHELF-1', onHand: 5, available: 3 } },
            { shipmentItemId: 'test-si-1a', productId: 'test-p-glove', sku: 'TEST-GLOVE', productName: 'Test glove', weightValue: null, weightUnit: null, quantity: 1, location: null },
            { shipmentItemId: 'test-si-1c', productId: null, sku: 'TEST-LOOSE', productName: null, weightValue: null, weightUnit: null, quantity: 1, location: null },
          ],
        }],
      },
      {
        warehouseId: 'test-wh-b', code: 'TEST-B', name: 'Test warehouse B', shipmentCount: 1,
        shipments: [{
          shipmentId: 'test-s-2', status: 'READY_TO_PICK', orderId: 'test-order-2', orderRef: 'TEST-2', orderChannel: 'EBAY', customerName: 'Buyer 2',
          createdAt: '2026-12-01T10:00:00.000Z', carrierCode: 'SENDCLOUD', weightGrams: null, itemCount: 1, totalUnits: 3,
          items: [
            { shipmentItemId: 'test-si-2a', productId: 'test-p-glove', sku: 'TEST-GLOVE', productName: 'Test glove', weightValue: null, weightUnit: null, quantity: 3,
              location: { locationCode: 'B-SHELF-1', onHand: 8, available: 8 } },
          ],
        }],
      },
      {
        warehouseId: null, code: 'UNASSIGNED', name: 'No warehouse assigned', shipmentCount: 1,
        shipments: [{
          shipmentId: 'test-s-3', status: 'DRAFT', orderId: 'test-order-3', orderRef: 'TEST-3', orderChannel: 'EBAY', customerName: 'Buyer 3',
          createdAt: '2026-12-01T11:00:00.000Z', carrierCode: 'MANUAL', weightGrams: null, itemCount: 1, totalUnits: 1,
          items: [
            { shipmentItemId: 'test-si-3a', productId: 'test-p-jacket', sku: 'TEST-JACKET', productName: 'Test jacket', weightValue: '1.2', weightUnit: 'kg', quantity: 1, location: null },
          ],
        }],
      },
    ],
    totals: { warehouses: 3, shipments: 3, items: 5, units: 8 },
    statusFilter: ['DRAFT', 'READY_TO_PICK'],
  }

  it('GET /fulfillment/pick-list answers exactly as before (grouping, stock join, walk order, totals)', async () => {
    const res = await get('/fulfillment/pick-list')
    expect(res.statusCode, res.body).toBe(200)
    expect(withoutV2(res.json())).toEqual(EXPECTED)
  })

  it('the warehouse, status and limit filters behave as before', async () => {
    const one = (await get('/fulfillment/pick-list?warehouseId=test-wh-b')).json()
    expect(withoutV2(one).warehouses).toEqual([EXPECTED.warehouses[1]])
    expect(one.totals).toEqual({ warehouses: 1, shipments: 1, items: 1, units: 3 })
    const picked = (await get('/fulfillment/pick-list?status=PICKED')).json()
    expect(picked.statusFilter).toEqual(['PICKED'])
    expect(picked.warehouses.map((w: any) => w.shipments.map((s: any) => s.shipmentId))).toEqual([['test-s-picked']])
    const first = (await get('/fulfillment/pick-list?limit=1')).json()
    expect(first.totals.shipments).toBe(1)
    expect(first.warehouses[0].shipments[0].shipmentId).toBe('test-s-1')
  })
})
