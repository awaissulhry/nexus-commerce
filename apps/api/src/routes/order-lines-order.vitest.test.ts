/**
 * An order's lines keep their place after one of them is edited. PostgreSQL gives rows back in any order when a read does
 * not sort, and an updated row usually moves to the end: a VAT change swapped the lines on the order page.
 * Real SQL (PGlite with the production schema) and the real route plugins. Every read that shows lines is checked: the
 * order page, the Orders list, Outbound's order window and a parcel's customs check. Fake ids only.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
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

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const ORDER = 'test-order-lines'
const PARCEL = 'test-ship-lines'
const SKUS = ['TEST-LINE-1', 'TEST-LINE-2', 'TEST-LINE-3']

describe('the lines of an order keep their order after an edit', () => {
  let app: FastifyInstance
  const get = async (url: string) => {
    const res = await app.inject({ method: 'GET', url })
    expect(res.statusCode, `${url}: ${res.body.slice(0, 300)}`).toBe(200)
    return res.json() as any
  }

  beforeAll(async () => {
    database = await formulaDatabase()
    // Read the table itself, not an index: an index can still point to the old place of an edited row and hide the fault.
    // (One session, so the settings hold for every read of this file.)
    await database.db.exec('SET enable_indexscan = off; SET enable_bitmapscan = off; SET enable_indexonlyscan = off')
    app = Fastify()
    app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(business, done) })
    await app.register((await import('./orders.routes.js')).ordersRoutes)
    await app.register((await import('./fulfillment.routes.js')).default, { prefix: '/api' })
    await app.ready()
  }, 180_000)

  afterAll(async () => {
    await app?.close()
    await database?.close()
  })

  beforeEach(async () => {
    const db = database.client
    await inside(async () => {
      await db.shipment.deleteMany({ where: { orderId: ORDER } })
      await db.order.deleteMany({ where: { id: ORDER } })
      await db.order.create({ data: {
        id: ORDER, channel: 'AMAZON', channelOrderId: 'TEST-LINES-1', marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '30.00',
        customerName: 'Test Buyer', customerEmail: 'buyer@example.test', fulfillmentMethod: 'FBM', purchaseDate: new Date('2026-12-01T10:00:00Z'),
        shippingAddress: { AddressLine1: 'Via Prova 1', City: 'Testville', PostalCode: '47838', CountryCode: 'IT' },
      } as never })
      // The first line has the highest id: the sort is by time first, not by id.
      for (const [n, sku] of SKUS.entries()) {
        await db.orderItem.create({ data: { id: `test-line-${9 - n}`, orderId: ORDER, sku, quantity: 1, price: '10.00', createdAt: new Date(Date.UTC(2026, 11, 1, 10, n)) } as never })
      }
      await db.shipment.create({ data: {
        id: PARCEL, orderId: ORDER, carrierCode: 'SENDCLOUD', status: 'DRAFT',
        items: { create: SKUS.map((sku, n) => ({ id: `test-parcel-line-${n}`, orderItemId: `test-line-${9 - n}`, sku, quantity: 1 })) },
      } as never })
    })
  })

  const skus = (lines: Array<{ sku: string }>) => lines.map((l) => l.sku)
  const everyRead = async () => ({
    'order page': skus((await get(`/api/orders/${ORDER}`)).items),
    'order page, parcel': skus((await get(`/api/orders/${ORDER}`)).shipments[0].items),
    'orders list': skus((await get('/api/orders')).orders.find((o: any) => o.id === ORDER).items),
    'order window': skus((await get(`/api/fulfillment/outbound/orders/${ORDER}`)).items),
    'order window, parcel': skus((await get(`/api/fulfillment/outbound/orders/${ORDER}`)).shipments[0].items),
    'customs check': skus((await get(`/api/fulfillment/shipments/${PARCEL}/customs-preflight`)).lines),
  })
  const inPlace = {
    'order page': SKUS, 'order page, parcel': SKUS, 'orders list': SKUS,
    'order window': SKUS, 'order window, parcel': SKUS, 'customs check': SKUS,
  }

  it('a VAT change on the first line: it stays first in every read, with its new rate', async () => {
    const res = await app.inject({ method: 'PATCH', url: `/api/orders/${ORDER}/items/test-line-9/vat`, payload: { rate: 10 } })
    expect(res.statusCode, res.body).toBe(200)
    expect(await everyRead()).toEqual(inPlace)
    const [first, second] = (await get(`/api/orders/${ORDER}`)).items
    expect(Number(first.itVatRatePct)).toBe(10)
    expect(second.itVatRatePct).toBeNull()
  })

  it('an edit of a parcel line: the parcel keeps its lines in place', async () => {
    await inside(() => database.client.shipmentItem.update({ where: { id: 'test-parcel-line-0' }, data: { quantity: 2 } }))
    expect(await everyRead()).toEqual(inPlace)
  })
})
