/**
 * Outbound T7 — `shipment.created` and `order.shipped` are written to the event outbox in the transaction that makes
 * the fact, on a REAL multi-connection PostgreSQL:
 *   · `shipment.created` from createOrderShipmentInTx (the one shipment creator): the single create, bulk create, the
 *     split (a child carries its root) and Amazon Buy Shipping (the creator with its label); a refused or rolled-back
 *     create writes nothing;
 *   · `order.shipped` ONCE per order, by ship-shipment.service.ts (the one SHIPPED writer): two parcels shipped one
 *     after the other, two parcels shipped at the same moment, and the same parcel shipped twice at once all give one
 *     event; a rolled-back ship gives none.
 *
 * 🔴 Needs NEXUS_TEST_CONCURRENT_PG_URL (a throwaway Docker PostgreSQL); SKIPS without it.
 * From the repo root: `node scripts/run-real-postgres-tests.mjs` (registered).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import Fastify, { type FastifyInstance } from 'fastify'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: Record<string, unknown> | null = null
  return {
    default: new Proxy({} as Record<string, unknown>, {
      get: (_t, property) => (wrapped ??= contextualDatabase(database.client as never) as unknown as Record<string, unknown>)[property as string],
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

const WS = 'nexus_legacy_workspace'
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const business = { workspaceId: WS, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inBusiness = <T>(work: () => Promise<T>) => withWorkspace(business, work)

describe.skipIf(!serverUrl)(`Outbound T7 — shipment.created and order.shipped through the outbox (needs ${CONCURRENT_PG_ENV})`, () => {
  let app: FastifyInstance
  const id: Record<string, string> = {}
  const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows as T[]
  const post = (url: string, payload: object) => app.inject({ method: 'POST', url: `/api${url}`, payload })
  const events = (type: string, orderId: string) => q<{ payload: Record<string, unknown>; subject: string; workspaceId: string }>(
    `SELECT payload, subject, "workspaceId" FROM "EventOutbox" WHERE type = $1 AND payload->>'orderId' = $2 ORDER BY "createdAt", id`, [type, orderId])
  const anOrder = async (key: string) => {
    const oid = randomUUID()
    await q(`INSERT INTO "Order" (id, "workspaceId", channel, "channelOrderId", marketplace, status, "totalPrice", "customerName", "customerEmail", "shippingAddress", "updatedAt")
      VALUES ($1,$2,'EBAY',$3,'IT','PROCESSING'::"OrderStatus",20,'Test Buyer','buyer@example.test','{"CountryCode":"IT"}'::jsonb,now())`, [oid, WS, `TEST-T7-${key}-${oid.slice(0, 8)}`])
    await q(`INSERT INTO "OrderItem" (id, "workspaceId", "orderId", "productId", sku, quantity, price, "updatedAt") VALUES ($1,$2,$3,$4,'TEST-SKU-T7',2,10,now())`, [randomUUID(), WS, oid, id.product])
    return oid
  }
  /** A MANUAL root shipment split into two parcels of one unit each. */
  const twoParcels = async (key: string) => {
    const oid = await anOrder(key)
    const made = await post('/fulfillment/shipments', { orderId: oid, carrierCode: 'MANUAL', warehouseId: id.warehouse })
    expect(made.statusCode, made.body).toBe(200)
    const root = made.json() as { id: string; items: Array<{ id: string }> }
    const split = await post(`/fulfillment/shipments/${root.id}/split`, { items: [{ shipmentItemId: root.items[0].id, quantity: 1 }] })
    expect(split.statusCode, split.body).toBe(200)
    return { oid, root: root.id, child: (split.json() as { created: { id: string } }).created.id }
  }

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 16 })
    id.warehouse = randomUUID()
    id.product = randomUUID()
    await q(`INSERT INTO "Warehouse" (id, "workspaceId", code, name, country, "isDefault", "updatedAt") VALUES ($1,$2,'IT-T7','Test main','IT',true,now())`, [id.warehouse, WS])
    await q(`INSERT INTO "Product" (id, "workspaceId", sku, name, "basePrice", "updatedAt") VALUES ($1,$2,'TEST-SKU-T7','Test jacket',100,now())`, [id.product, WS])
    app = Fastify()
    app.addHook('preHandler', (request, _reply, done) => { (request as { authUser?: { id: string } }).authUser = { id: 'u-t7' }; withWorkspace(business, done) })
    await app.register((await import('../../routes/fulfillment.routes.js')).default, { prefix: '/api' })
    await app.ready()
  }, 180_000)

  afterAll(async () => {
    await app?.close()
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  it('single create, bulk create and a split each write one shipment.created with its payload; a refused second create writes none', async () => {
    const single = await anOrder('single')
    const made = await post('/fulfillment/shipments', { orderId: single, carrierCode: 'MANUAL', warehouseId: id.warehouse })
    expect(made.statusCode, made.body).toBe(200)
    const root = made.json() as { id: string; items: Array<{ id: string }> }
    expect(await events('shipment.created', single)).toEqual([{
      payload: { shipmentId: root.id, orderId: single, warehouseId: id.warehouse, carrierCode: 'MANUAL', splitFromShipmentId: null, source: 'outbound' },
      subject: root.id,
      workspaceId: WS,
    }])

    // Refused (SHIPMENT_EXISTS): nothing written.
    expect((await post('/fulfillment/shipments', { orderId: single, carrierCode: 'MANUAL' })).statusCode).toBe(409)
    expect(await events('shipment.created', single)).toHaveLength(1)

    // A split child carries its root; a split of the child still points at the root.
    const split = await post(`/fulfillment/shipments/${root.id}/split`, { items: [{ shipmentItemId: root.items[0].id, quantity: 1 }] })
    expect(split.statusCode, split.body).toBe(200)
    const child = (split.json() as { created: { id: string } }).created.id
    const created = await events('shipment.created', single)
    expect(created.map((e) => e.payload)).toEqual([
      expect.objectContaining({ shipmentId: root.id, splitFromShipmentId: null, source: 'outbound' }),
      { shipmentId: child, orderId: single, warehouseId: id.warehouse, carrierCode: 'MANUAL', splitFromShipmentId: root.id, source: 'split' },
    ])

    const a = await anOrder('bulk-a')
    const b = await anOrder('bulk-b')
    const bulk = await post('/fulfillment/shipments/bulk-create', { orderIds: [a, b], carrierCode: 'MANUAL', warehouseId: id.warehouse })
    expect((bulk.json() as { created: number }).created).toBe(2)
    for (const oid of [a, b]) {
      const rows = await events('shipment.created', oid)
      expect(rows).toHaveLength(1)
      expect(rows[0].payload).toMatchObject({ orderId: oid, carrierCode: 'MANUAL', splitFromShipmentId: null, source: 'bulk' })
    }
  })

  it('the Buy Shipping create (the creator with its label) writes shipment.created; a rolled-back create writes nothing', async () => {
    const { createOrderShipmentInTx } = await import('./shipment.service.js')
    const prisma = (await import('../../db.js')).default as any

    const bought = await anOrder('buy')
    const made = await inBusiness(() => prisma.$transaction((tx: unknown) => createOrderShipmentInTx(tx, {
      order: { id: bought }, warehouseId: id.warehouse, carrierCode: 'AMAZON_BUY_SHIPPING', status: 'LABEL_PRINTED', source: 'buy-shipping',
      label: { trackingNumber: 'TEST-TRACK-1', labelUrl: null, labelPrintedAt: new Date(), costCents: 500, currencyCode: 'EUR' },
    }))) as { ok: true; shipment: { id: string } }
    expect(made.ok).toBe(true)
    expect((await events('shipment.created', bought)).map((e) => e.payload)).toEqual([
      { shipmentId: made.shipment.id, orderId: bought, warehouseId: id.warehouse, carrierCode: 'AMAZON_BUY_SHIPPING', splitFromShipmentId: null, source: 'buy-shipping' },
    ])

    const rolled = await anOrder('rollback')
    await expect(inBusiness(() => prisma.$transaction(async (tx: unknown) => {
      const r = await createOrderShipmentInTx(tx, { order: { id: rolled }, warehouseId: id.warehouse, carrierCode: 'MANUAL' })
      expect(r.ok).toBe(true)
      throw new Error('later step failed')
    }))).rejects.toThrow('later step failed')
    expect(await q(`SELECT id FROM "Shipment" WHERE "orderId" = $1`, [rolled])).toEqual([])
    expect(await events('shipment.created', rolled)).toEqual([])
  })

  it('🔴 order.shipped once: two parcels shipped one after the other give one event, with the first parcel', async () => {
    const ship = await import('./ship-shipment.service.js')
    const { oid, root, child } = await twoParcels('seq')
    expect((await inBusiness(() => ship.shipShipment({ id: root, source: 'outbound' }))).outcome).toBe('shipped')
    expect((await inBusiness(() => ship.shipShipment({ id: child, source: 'outbound' }))).outcome).toBe('shipped')
    const rows = await events('order.shipped', oid)
    expect(rows).toHaveLength(1)
    // Prisma stores UTC in a timestamp without time zone: read it back as text, not through the driver's local clock.
    const [{ shippedAt }] = await q<{ shippedAt: string }>(`SELECT to_char("shippedAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "shippedAt" FROM "Order" WHERE id = $1`, [oid])
    expect(rows[0]).toEqual({
      payload: { orderId: oid, shipmentId: root, channel: 'EBAY', shippedAt, shipmentIds: [root] },
      subject: oid,
      workspaceId: WS,
    })
  })

  it('🔴 order.shipped once: two parcels shipped at the same moment, and one parcel shipped twice at once, each give one event', async () => {
    const ship = await import('./ship-shipment.service.js')
    const both = await twoParcels('both')
    const outcomes = await Promise.all([both.root, both.child].map((sid) => inBusiness(() => ship.shipShipment({ id: sid, source: 'outbound-bulk' }))))
    expect(outcomes.map((o) => o.outcome)).toEqual(['shipped', 'shipped'])
    const rows = await events('order.shipped', both.oid)
    expect(rows).toHaveLength(1)
    expect([both.root, both.child]).toContain(rows[0].payload.shipmentId)
    expect(rows[0].payload.shipmentIds).toEqual([rows[0].payload.shipmentId])

    const twice = await twoParcels('twice')
    const again = await Promise.all([1, 2].map(() => inBusiness(() => ship.shipShipment({ id: twice.root, source: 'outbound' }))))
    expect(again.map((o) => o.outcome).sort()).toEqual(['shipped', 'skipped'])
    expect(await events('order.shipped', twice.oid)).toHaveLength(1)
  })

  it('a rolled-back ship writes no order.shipped; the next ship that commits writes it', async () => {
    const ship = await import('./ship-shipment.service.js')
    const prisma = (await import('../../db.js')).default as any
    const { oid, root } = await twoParcels('ship-rollback')
    await expect(inBusiness(() => prisma.$transaction(async (tx: unknown) => {
      const done = await ship.shipShipmentInTx(tx, { id: root, source: 'outbound' })
      expect(done.result.outcome).toBe('shipped')
      throw new Error('later step failed')
    }))).rejects.toThrow('later step failed')
    expect(await events('order.shipped', oid)).toEqual([])
    expect((await q<{ shippedAt: Date | null }>(`SELECT "shippedAt" FROM "Order" WHERE id = $1`, [oid]))[0].shippedAt).toBeNull()
    expect((await inBusiness(() => ship.shipShipment({ id: root, source: 'outbound' }))).outcome).toBe('shipped')
    expect(await events('order.shipped', oid)).toHaveLength(1)
  })
})
