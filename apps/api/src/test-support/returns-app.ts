/**
 * The Returns routes on a throwaway database, for the tests of the Returns repair (24 December 2026): one shop, one
 * warehouse, one product, and makers for orders and returns. The test file mocks `db.js`, the queue and every channel
 * itself; nothing here calls a channel.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import type { formulaDatabase } from './formula-database.js'

type Database = Awaited<ReturnType<typeof formulaDatabase>>
export const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
export const inside = <T>(work: () => Promise<T>): Promise<T> => withWorkspace(business, work)
export const PRODUCT = 'test-product'
export const PERSON = { id: 'test-person', name: 'Test Person' }

export async function returnsShop(database: Database) {
  const db = database.client
  await inside(async () => {
    await db.warehouse.create({ data: { id: 'test-wh', code: 'TEST-WH', name: 'Test warehouse', isDefault: true } as never })
    await db.stockLocation.create({ data: { id: 'test-loc', code: 'TEST-WH', name: 'Test warehouse', type: 'WAREHOUSE', warehouseId: 'test-wh' } as never })
    await db.product.create({ data: { id: PRODUCT, sku: 'TEST-SKU', name: 'Test jacket', basePrice: 50, costPrice: 20, totalStock: 0, ean: '0000000000017', fulfillmentMethod: 'FBM' } as never })
  })
  await db.userProfile.create({ data: { id: PERSON.id, email: 'person@example.test', displayName: PERSON.name } as never })

  // One made-up currency for every made-up order: it is not read from the market.
  const currencyCode = 'EUR'
  let n = 0
  const order = (data: Record<string, unknown> = {}) => inside(async () => {
    const key = ++n
    const made = await db.order.create({
      data: {
        id: `test-order-${key}`, channel: 'EBAY', channelOrderId: `TEST-NUMBER-${key}`, marketplace: 'IT', status: 'DELIVERED', currencyCode, totalPrice: '100.00',
        customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: { city: 'Testville', countryCode: 'IT' }, fulfillmentMethod: 'MFN', purchaseDate: new Date(Date.now() - 20 * 86_400_000),
        items: { create: [{ id: `test-line-${key}`, sku: 'TEST-SKU', productId: PRODUCT, quantity: 2, price: '50.00' }] }, ...data,
      } as never,
    })
    return { id: made.id, number: made.channelOrderId, lineId: `test-line-${key}`, channel: String(made.channel) }
  })
  const ret = (from: { id: string; channel: string } | null, data: Record<string, unknown> = {}, item: Record<string, unknown> = {}) => inside(async () => {
    const key = ++n
    return (await db.return.create({
      data: {
        id: `test-return-${key}`, orderId: from?.id ?? null, channel: from?.channel ?? 'EBAY', rmaNumber: `TEST-RMA-${key}`, status: 'RECEIVED', receivedAt: new Date(),
        items: { create: [{ id: `test-item-${key}`, sku: 'TEST-SKU', productId: PRODUCT, quantity: 1, conditionGrade: 'GOOD', ...item }] }, ...data,
      } as never,
    })).id
  })
  const row = (id: string) => inside(() => db.return.findUniqueOrThrow({ where: { id }, include: { items: true, refunds: { orderBy: { createdAt: 'asc' }, include: { attempts: { orderBy: { attemptedAt: 'asc' } } } } } }))
  const stock = () => inside(async () => (await db.stockLevel.findMany({ where: { productId: PRODUCT }, select: { quantity: true } })).reduce((sum, l) => sum + l.quantity, 0))
  return { db, order, ret, row, stock }
}

/** A jacket in M, L and XL, with stock in the test warehouse: `stock` = pieces of each size. */
export async function sizedJacket(database: Database, stock: Record<string, number>) {
  await inside(async () => {
    const db = database.client
    await db.product.create({ data: { id: 'jacket', sku: 'TEST-JACKET', name: 'Test touring jacket', basePrice: 100, isParent: true, productType: 'JACKET' } as never })
    for (const [size, quantity] of Object.entries(stock)) {
      await db.product.create({ data: { id: `jacket-${size}`, sku: `TEST-JACKET-${size}`, name: `Test touring jacket ${size}`, basePrice: 100, costPrice: 40, totalStock: quantity, parentId: 'jacket', productType: 'JACKET', ean: `40000000000${size.length}${size.charCodeAt(0)}`.slice(0, 13), fulfillmentMethod: 'FBM', variantAttributes: { size, color: 'Black' } } as never })
      await db.stockLevel.create({ data: { productId: `jacket-${size}`, locationId: 'test-loc', quantity, available: quantity, reserved: 0 } as never })
    }
  })
}

/** The Returns routes, called by a signed-in person. `desk`: also the new pages, with the store of the pressed keys. */
export async function returnsApp(options: { desk?: boolean } = {}): Promise<{ app: FastifyInstance; get: (url: string) => Promise<{ status: number; body: any; text: string }>; send: (method: 'POST' | 'PATCH' | 'DELETE' | 'PUT', url: string, payload?: unknown, headers?: Record<string, string>) => Promise<{ status: number; body: any }> }> {
  const app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => {
    // As the workspace hook leaves a request: the person, what they may do in this business, and the business.
    Object.assign(request, { authUser: { id: PERSON.id }, __rbacResolved: { isOwner: true, permissions: new Set() } })
    withWorkspace(business, done)
  })
  if (options.desk) (await import('../lib/command-idempotency.js')).registerCommandIdempotency(app)
  await app.register((await import('../routes/returns.routes.js')).default, { prefix: '/api' })
  if (options.desk) await app.register((await import('../routes/returns-desk.routes.js')).default, { prefix: '/api' })
  await app.ready()
  const parse = (text: string) => { try { return JSON.parse(text) } catch { return text } }
  return {
    app,
    get: async (url) => { const r = await app.inject({ method: 'GET', url: `/api${url}` }); return { status: r.statusCode, body: parse(r.body), text: r.body } },
    send: async (method, url, payload = {}, headers = {}) => { const r = await app.inject({ method, url: `/api${url}`, payload: payload as object, headers }); return { status: r.statusCode, body: parse(r.body) } },
  }
}

/** For `vi.mock('../lib/queue.js', …)`: no queue, no Redis. */
export function noQueue(spy: () => (...args: unknown[]) => unknown) {
  const queue = { add: spy(), addBulk: spy(), getJob: spy(), getJobCounts: spy() }
  return {
    addJobSafely: async () => ({ enqueued: false, skipped: true }),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: spy() }, channelSyncQueueEvents: { on: spy() },
    getQueueStats: async () => ({}), initializeQueue: async () => true, closeQueue: async () => {},
    getRedisRuntimeStatus: () => ({ configured: false, status: 'disabled' }), resolveRedisTarget: spy(), resetEnqueueCircuitForTests: spy(),
    redis: { connection: null },
  }
}
