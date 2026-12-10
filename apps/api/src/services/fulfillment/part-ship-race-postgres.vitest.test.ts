/**
 * Part shipments (PR A) on a REAL multi-connection PostgreSQL, through the fulfillment routes and the real Amazon order
 * writer (only SP-API's item read is faked):
 *   · two (and five) "Ship what we have" clicks at once split the order ONCE: one root with what is in stock, one held
 *     child "Waiting for stock" — the others are refused (the per-order lock of the one shipment creator);
 *   · an Amazon FBM order part-shipped by Nexus: Amazon's PartiallyShipped read takes none of the order's holds (the held
 *     parcel's units stay reserved), and a stale Unshipped read does not move the order back from PARTIALLY_SHIPPED.
 *
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (a throwaway Docker PostgreSQL); SKIPS without it.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import Fastify, { type FastifyInstance } from 'fastify'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
const upstream = vi.hoisted(() => ({ items: new Map<string, unknown[]>() }))
vi.mock('../marketplaces/amazon.service.js', () => ({ AmazonService: class {
  async fetchOrderItems(orderId: string) { return upstream.items.get(orderId) ?? [] }
} }))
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
vi.mock('../product-read-cache.service.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  productReadCacheService: { refresh: vi.fn(async () => undefined) },
}))
vi.mock('../customer-cache.service.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  linkAndRefreshCustomerForOrder: vi.fn(async () => undefined),
}))

const WS = 'nexus_legacy_workspace'
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const business = { workspaceId: WS, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)

describe.skipIf(!serverUrl)(`Part shipments — Ship what we have races, Amazon partial reads (needs ${CONCURRENT_PG_ENV})`, () => {
  let app: FastifyInstance
  const id: Record<string, string> = {}
  const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows as T[]
  const post = (url: string, payload?: object) => app.inject({ method: 'POST', url: `/api${url}`, ...(payload ? { payload } : {}) })
  const parcels = (orderId: string) => q<{ id: string; status: string; split: string | null; reason: string | null }>(
    `SELECT id, status::text AS status, "splitFromShipmentId" AS split, "heldReason" AS reason FROM "Shipment" WHERE "orderId" = $1 ORDER BY ("splitFromShipmentId" IS NOT NULL), id`, [orderId])
  const product = async (sku: string, quantity: number) => {
    const pid = randomUUID()
    await q(`INSERT INTO "Product" (id, "workspaceId", sku, name, "basePrice", "totalStock", "updatedAt") VALUES ($1,$2,$3,$3,10,$4,now())`, [pid, WS, sku, quantity])
    await q(`INSERT INTO "StockLevel" (id, "workspaceId", "locationId", "productId", quantity, reserved, available, "lastUpdatedAt") VALUES ($1,$2,$3,$4,$5,0,$5,now())`, [randomUUID(), WS, id.location, pid, quantity])
    return pid
  }
  /** An eBay order, PROCESSING: 2 × the short product (1 in stock, held by this order) + 1 × the product in stock. */
  const shortOrder = async (key: string) => {
    const oid = randomUUID()
    const shortProduct = await product(`TEST-PSR-SHORT-${key}`, 1)
    const okProduct = await product(`TEST-PSR-OK-${key}`, 5)
    await q(`INSERT INTO "Order" (id, "workspaceId", channel, "channelOrderId", marketplace, status, "totalPrice", "customerName", "customerEmail", "shippingAddress", "updatedAt")
      VALUES ($1,$2,'EBAY',$3,'IT','PROCESSING',30,'Test Buyer','buyer@example.test','{"CountryCode":"IT"}'::jsonb,now())`, [oid, WS, `TEST-PSR-${key}-${oid.slice(0, 8)}`])
    await q(`INSERT INTO "OrderItem" (id, "workspaceId", "orderId", "productId", sku, quantity, price, "updatedAt") VALUES ($1,$2,$3,$4,$5,2,10,now()), ($6,$2,$3,$7,$8,1,10,now())`,
      [randomUUID(), WS, oid, shortProduct, `TEST-PSR-SHORT-${key}`, randomUUID(), okProduct, `TEST-PSR-OK-${key}`])
    return oid
  }

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 16 })
    id.warehouse = randomUUID()
    id.location = randomUUID()
    await q(`INSERT INTO "Warehouse" (id, "workspaceId", code, name, country, "isDefault", "updatedAt") VALUES ($1,$2,'IT-MAIN','Test main','IT',true,now())`, [id.warehouse, WS])
    await q(`INSERT INTO "StockLocation" (id, "workspaceId", type, code, name, "warehouseId", "updatedAt") VALUES ($1,$2,'WAREHOUSE','IT-MAIN','Test main',$3,now())`, [id.location, WS, id.warehouse])
    app = Fastify()
    app.addHook('preHandler', (request, _reply, done) => { (request as { authUser?: { id: string } }).authUser = { id: 'u-psr-race' }; withWorkspace(business, done) })
    await app.register((await import('../../routes/fulfillment.routes.js')).default, { prefix: '/api' })
    await app.ready()
  }, 180_000)

  afterAll(async () => {
    await app?.close()
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  it('🔴 two clicks at once: one root + one held child; the other click is refused and splits nothing', async () => {
    const oid = await shortOrder('two')
    const answers = await Promise.all([post(`/fulfillment/outbound/orders/${oid}/ship-what-we-have`), post(`/fulfillment/outbound/orders/${oid}/ship-what-we-have`)])
    expect(answers.map((a) => a.statusCode).sort(), answers.map((a) => a.body).join(' | ')).toEqual([200, 409])
    const rows = await parcels(oid)
    expect(rows.map((r) => [r.status, r.split === null ? 'root' : r.split === rows[0].id ? 'child-of-root' : 'other', r.reason])).toEqual([
      ['DRAFT', 'root', null],
      ['ON_HOLD', 'child-of-root', 'Waiting for stock'],
    ])
  })

  it('🔴 five clicks at once: still exactly one split', async () => {
    const oid = await shortOrder('five')
    const answers = await Promise.all(Array.from({ length: 5 }, () => post(`/fulfillment/outbound/orders/${oid}/ship-what-we-have`)))
    expect(answers.filter((a) => a.statusCode === 200)).toHaveLength(1)
    expect(answers.filter((a) => a.statusCode === 409)).toHaveLength(4)
    expect((await parcels(oid)).map((r) => r.status)).toEqual(['DRAFT', 'ON_HOLD'])
    const items = await q<{ status: string; units: number }>(`SELECT s.status::text AS status, SUM(i.quantity)::int AS units FROM "ShipmentItem" i JOIN "Shipment" s ON s.id = i."shipmentId" WHERE s."orderId" = $1 GROUP BY s.status ORDER BY s.status`, [oid])
    expect(items).toEqual([{ status: 'DRAFT', units: 2 }, { status: 'ON_HOLD', units: 1 }])
  })

  it('🔴 Amazon FBM: after a part shipment, a PartiallyShipped read takes none of the holds (the held parcel stays reserved); a stale Unshipped read keeps PARTIALLY_SHIPPED', async () => {
    const tag = randomUUID().slice(0, 8)
    const shortSku = `TEST-PSR-AS-${tag}`, okSku = `TEST-PSR-AO-${tag}`
    const shortProduct = await product(shortSku, 1)
    await product(okSku, 5)
    const amazonOrderId = `TEST-PSR-AMZ-${tag}`
    upstream.items.set(amazonOrderId, [
      { OrderItemId: `${amazonOrderId}-L0`, SellerSKU: shortSku, QuantityOrdered: 2, ItemPrice: { Amount: '20', CurrencyCode: 'EUR' } },
      { OrderItemId: `${amazonOrderId}-L1`, SellerSKU: okSku, QuantityOrdered: 1, ItemPrice: { Amount: '10', CurrencyCode: 'EUR' } },
    ])
    const { AmazonOrdersService } = await import('../amazon-orders.service.js')
    const amazon = new AmazonOrdersService() as unknown as { upsertOrder: (raw: unknown, summary: Record<string, unknown>) => Promise<void> }
    const read = async (OrderStatus: string) => {
      await inside(() => amazon.upsertOrder({ AmazonOrderId: amazonOrderId, PurchaseDate: '2026-12-01T00:00:00Z', LastUpdateDate: '2026-12-01T01:00:00Z',
        OrderStatus, FulfillmentChannel: 'MFN', MarketplaceId: 'APJ6JRA9NG5V4', OrderTotal: { Amount: '30', CurrencyCode: 'EUR' },
        ShippingAddress: { AddressLine1: 'Via Prova 1', City: 'Testville', PostalCode: '47838', CountryCode: 'IT' } },
      { itemsUpserted: 0, itemsFailed: 0, fbmReservationsCreated: 0, fbmReservationsConsumed: 0, fbmInsufficientStock: 0 }))
      return (await q<{ id: string; status: string }>(`SELECT id, status::text AS status FROM "Order" WHERE channel='AMAZON' AND "channelOrderId"=$1`, [amazonOrderId]))[0]
    }
    const holds = (orderId: string) => q<{ sku: string; quantity: number; consumed: boolean }>(
      `SELECT p.sku, r.quantity, (r."consumedAt" IS NOT NULL) AS consumed FROM "StockReservation" r JOIN "StockLevel" l ON l.id = r."stockLevelId" JOIN "Product" p ON p.id = l."productId"
       WHERE r."orderId" = $1 AND r."releasedAt" IS NULL ORDER BY p.sku, r.quantity`, [orderId])

    const order = await read('Unshipped')
    const made = await post(`/fulfillment/outbound/orders/${order.id}/ship-what-we-have`)
    expect(made.statusCode, made.body).toBe(200)
    const { shipment, held } = made.json() as { shipment: { id: string }; held: { id: string } }
    await q(`UPDATE "Shipment" SET "carrierCode"='MANUAL', "trackingNumber"='TEST-TRK-PSR' WHERE id=$1`, [shipment.id])
    const { shipShipment } = await import('./ship-shipment.service.js')
    expect((await inside(() => shipShipment({ id: shipment.id, source: 'outbound' }))).outcome).toBe('shipped')
    expect((await q<{ status: string }>(`SELECT status::text AS status FROM "Order" WHERE id=$1`, [order.id]))[0].status).toBe('PARTIALLY_SHIPPED')

    // Stock lands for the held parcel; the next read holds what the order still owes.
    await q(`UPDATE "StockLevel" SET quantity = quantity + 2, available = available + 2 WHERE "productId"=$1`, [shortProduct])
    expect((await read('PartiallyShipped')).status).toBe('PARTIALLY_SHIPPED')
    const afterPartial = await holds(order.id)
    expect(afterPartial.some((h) => h.consumed)).toBe(false)
    expect(afterPartial.filter((h) => h.sku === shortSku).reduce((n, h) => n + h.quantity, 0)).toBeGreaterThanOrEqual(1)

    // A stale read (Amazon has not processed the per-item feed yet): the order does not go back to PROCESSING.
    expect((await read('Unshipped')).status).toBe('PARTIALLY_SHIPPED')
    expect(await holds(order.id)).toEqual(afterPartial)
    expect((await parcels(order.id)).find((p) => p.id === held.id)?.status).toBe('ON_HOLD')
  })
})
