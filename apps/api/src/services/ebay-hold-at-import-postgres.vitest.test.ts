/**
 * Outbound K6 (G1, Q2) — with NEXUS_EBAY_HOLD_AT_IMPORT=1 an eBay sale is HELD at import and taken when it ships;
 * with it off, today's take at import. Every combination with K5's NEXUS_SHIP_TAKES_STOCK:
 *   · K6 on: the import holds (checks `available`: a unit another order holds is never sold twice → shortfall, never
 *     negative); a short line is held on a later read once stock is there;
 *   · K6 on + K5 on: Outbound's Mark shipped takes the holds once; eBay's shipped read then takes 0;
 *   · K6 on + K5 off: Mark shipped takes nothing; eBay's shipped read takes the holds once (the backstop);
 *   · K6 on → off (rollback): an order that still holds is taken by eBay's shipped read, once;
 *   · an order taken at import before the flip ships 0 (Outbound and eBay's read) and its cancellation gives the
 *     take back exactly once; a mixed order (old line taken, new line held) ships each line once;
 *   · a held order's cancellation gives the holds back: no quantity moves;
 *   · K6 off: exactly today's take at import (and K5 on ships 0 for it).
 *
 * 🔴 Needs a MULTI-CONNECTION PostgreSQL; SKIPS without it. From the repo root: `node scripts/run-real-postgres-tests.mjs`
 * (registered). eBay is never called: the orders are fixtures through the production polling path (processOrder).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../test-support/concurrent-database.js'
import { withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>

vi.mock('../db.js', () => ({
  default: new Proxy({} as Record<string, unknown>, {
    get: (_t, property) => (database.client as unknown as Record<string, unknown>)[property as string],
  }),
}))
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []) }
  return { addJobSafely: vi.fn(async () => undefined), outboundSyncQueue: queue, readCacheQueue: queue,
    searchIndexQueue: queue, channelSyncQueue: queue, bulkJobQueue: queue, redis: { connection: null } }
})
vi.mock('./advertising/ads-cache.js', () => ({ cached: async (_k: string, _t: number, work: () => Promise<unknown>) => work(),
  peekCached: async () => undefined, putCached: () => undefined, flushAdsCache: async () => undefined }))
vi.mock('./product-read-cache.service.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./product-read-cache.service.js')>()),
  productReadCacheService: { refresh: vi.fn(async () => undefined) },
}))
vi.mock('./customer-cache.service.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./customer-cache.service.js')>()),
  linkAndRefreshCustomerForOrder: vi.fn(async () => undefined),
}))

const WS = 'nexus_legacy_workspace'
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const inBusiness = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: WS, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const q = async <T = Record<string, any>>(sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows as T[]

describe.skipIf(!concurrentDatabaseUrl())(`K6 — eBay holds at import, takes on ship (needs ${CONCURRENT_PG_ENV})`, () => {
  let levels: typeof import('./stock-level.service.js')
  let reconciler: typeof import('./reservation-reconcile.js')
  let cancellation: typeof import('./order-cancellation/index.js')
  let ship: typeof import('./fulfillment/ship-shipment.service.js')
  let service: { processOrder: (order: unknown, connectionId: string) => Promise<unknown> }
  let mainId = ''
  let connectionId = ''

  const seedProduct = async (onHand = 10) => {
    const productId = randomUUID(), sku = `K6-${productId.slice(0, 8)}`
    await q(`INSERT INTO "Product" (id,"workspaceId",sku,name,"basePrice","totalStock","updatedAt") VALUES ($1,$2,$3,$3,10,$4,now())`, [productId, WS, sku, onHand])
    await q(`INSERT INTO "StockLevel" (id,"workspaceId","locationId","productId",quantity,reserved,available,"lastUpdatedAt") VALUES ($1,$2,$3,$4,$5,0,$5,now())`,
      [randomUUID(), WS, mainId, productId, onHand])
    return { productId, sku }
  }
  type Line = { sku: string; quantity: number; cost?: string }
  /** An eBay Fulfillment API order: 'open' (paid, not shipped), 'shipped' (every line FULFILLED), 'cancelled'. */
  const ebayOrder = (orderId: string, state: 'open' | 'shipped' | 'cancelled', lines: Line[]) => ({
    orderId, creationDate: '2026-12-01T10:00:00.000Z', lastModifiedDate: '2026-12-02T10:00:00.000Z', orderPaymentStatus: 'PAID',
    orderFulfillmentStatus: state === 'shipped' ? 'FULFILLED' : 'NOT_STARTED',
    ...(state === 'cancelled' ? { cancelStatus: { cancelState: 'CANCELED' } } : {}),
    buyer: { username: 'k6.buyer' }, pricingSummary: { total: { value: '20.00', currency: 'EUR' } },
    lineItems: lines.map((l, i) => ({ lineItemId: `${orderId}-L${i + 1}`, sku: l.sku, legacyItemId: '110000000001', title: `Item ${i + 1}`, quantity: l.quantity,
      lineItemCost: { value: l.cost ?? '10.00', currency: 'EUR' }, lineItemFulfillmentStatus: state === 'shipped' ? 'FULFILLED' : 'NOT_STARTED' })),
  })
  const read = async (orderId: string, state: 'open' | 'shipped' | 'cancelled', lines: Line[]) => {
    await inBusiness(() => service.processOrder(ebayOrder(orderId, state, lines), connectionId))
    return (await q<{ id: string }>(`SELECT id FROM "Order" WHERE channel='EBAY' AND "channelOrderId"=$1`, [orderId]))[0].id
  }
  const seedShipment = async (orderId: string, lines: Array<{ productId: string; sku: string; quantity: number }>) => {
    const id = randomUUID()
    await q(`INSERT INTO "Shipment" (id,"workspaceId","orderId",status,"carrierCode","trackingNumber","updatedAt") VALUES ($1,$2,$3,'LABEL_PRINTED','MANUAL',$4,now())`,
      [id, WS, orderId, `TEST-K6-${id.slice(0, 8)}`])
    for (const line of lines) {
      await q(`INSERT INTO "ShipmentItem" (id,"workspaceId","shipmentId","productId",sku,quantity) VALUES ($1,$2,$3,$4,$5,$6)`, [randomUUID(), WS, id, line.productId, line.sku, line.quantity])
    }
    return id
  }
  const level = async (productId: string) =>
    (await q(`SELECT quantity,reserved,available FROM "StockLevel" WHERE "productId"=$1 AND "locationId"=$2`, [productId, mainId]))[0]
  /** Units that left the shelf for the order, per reason (quantity changes only). */
  const moved = async (orderId: string) => Object.fromEntries((await q<{ reason: string; s: string }>(
    `SELECT reason::text AS reason, SUM(change)::text AS s FROM "StockMovement" WHERE "orderId"=$1 AND change <> 0 GROUP BY reason ORDER BY reason`, [orderId])).map((r) => [r.reason, Number(r.s)]))
  const openHolds = async (orderId: string) => Number((await q(`SELECT COALESCE(SUM(quantity),0)::text AS s FROM "StockReservation" WHERE "orderId"=$1 AND "releasedAt" IS NULL AND "consumedAt" IS NULL`, [orderId]))[0].s)
  const effects = async (orderId: string) => (await q<{ e: string }>(`SELECT "ebayMetadata"->>'stockEffect' AS e FROM "OrderItem" WHERE "orderId"=$1 ORDER BY "externalLineItemId"`, [orderId])).map((r) => r.e)
  const shortfallNotices = async (orderId: string) => Number((await q(`SELECT count(*)::text AS n FROM "Notification" WHERE type='channel-order-stock-shortfall' AND "entityId"=$1`, [orderId]))[0].n)
  const shipIt = (id: string) => inBusiness(() => ship.shipShipment({ id, source: 'outbound' }))
  const reconcile = () => inBusiness(() => reconciler.reconcileOpenOrderReservations())
  /** The cancellation cascade the writer starts after its commit (not awaited there): wait for it, then run it once more. */
  const cancelSettled = async (orderId: string, done: () => Promise<boolean>) => {
    const deadline = Date.now() + 10_000
    while (Date.now() < deadline && !(await done())) await new Promise((resolve) => setTimeout(resolve, 50))
    await inBusiness(() => cancellation.handleOrderCancelled(orderId))
  }
  const K6 = (on: boolean) => vi.stubEnv('NEXUS_EBAY_HOLD_AT_IMPORT', on ? '1' : '')
  const K5 = (on: boolean) => vi.stubEnv('NEXUS_SHIP_TAKES_STOCK', on ? '1' : '')

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 24 })
    await q(`ALTER TABLE "StockLevel" ADD CONSTRAINT "StockLevel_available_invariant" CHECK ("available" = "quantity" - "reserved")`)
    await q(`ALTER TABLE "StockLevel" ADD CONSTRAINT "StockLevel_quantity_nonneg" CHECK ("quantity" >= 0)`)
    await q(`ALTER TABLE "StockLevel" ADD CONSTRAINT "StockLevel_reserved_nonneg" CHECK ("reserved" >= 0)`)
    await q(`ALTER TABLE "StockReservation" ADD CONSTRAINT "StockReservation_quantity_positive" CHECK ("quantity" > 0)`)
    const role = randomUUID(), owner = randomUUID(), membership = randomUUID()
    await q(`INSERT INTO "Role" (id, key, name, "isSystem", "updatedAt") VALUES ($1,'OWNER','Owner',true,now())`, [role])
    await q(`INSERT INTO "UserProfile" (id, email, status, "updatedAt") VALUES ($1,$2,'active',now())`, [owner, `${owner}@example.test`])
    await q(`INSERT INTO "WorkspaceMembership" (id, "workspaceId", "userId", status, "updatedAt") VALUES ($1,$2,$3,'active',now())`, [membership, WS, owner])
    await q(`INSERT INTO "WorkspaceMemberRole" ("membershipId","roleId") VALUES ($1,$2)`, [membership, role])
    const warehouse = randomUUID()
    await q(`INSERT INTO "Warehouse" (id,"workspaceId",code,name,country,"isDefault","updatedAt") VALUES ($1,$2,'IT-MAIN','Main','IT',true,now())`, [warehouse, WS])
    mainId = randomUUID()
    await q(`INSERT INTO "StockLocation" (id,"workspaceId",type,code,name,"warehouseId","updatedAt") VALUES ($1,$2,'WAREHOUSE','IT-MAIN','Main',$3,now())`, [mainId, WS, warehouse])
    connectionId = randomUUID()
    await q(`INSERT INTO "ChannelConnection" (id,"workspaceId","channelType","managedBy","externalAccountId","isActive","connectionMetadata","updatedAt") VALUES ($1,$2,'EBAY','oauth','seller-k6',true,'{"environment":"production"}'::jsonb,now())`, [connectionId, WS])
    levels = await import('./stock-level.service.js')
    reconciler = await import('./reservation-reconcile.js')
    cancellation = await import('./order-cancellation/index.js')
    ship = await import('./fulfillment/ship-shipment.service.js')
    const { EbayOrdersService } = await import('./ebay-orders.service.js')
    service = new EbayOrdersService() as unknown as typeof service
  }, 180_000)

  afterAll(async () => {
    vi.unstubAllEnvs()
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  beforeEach(() => { vi.unstubAllEnvs(); K6(true); K5(true) })

  it('1. K6 on: the import holds (no ORDER_PLACED take); a re-read holds nothing more', async () => {
    const p = await seedProduct()
    const id = `K6-1-${randomUUID().slice(0, 8)}`, lines = [{ sku: p.sku, quantity: 2 }]
    const orderId = await read(id, 'open', lines)
    await read(id, 'open', lines)
    expect(await level(p.productId)).toEqual({ quantity: 10, reserved: 2, available: 8 })
    expect(await moved(orderId)).toEqual({})
    expect(await openHolds(orderId)).toBe(2)
    expect(await effects(orderId)).toEqual(['held'])
  })

  it('2. G1, K6 on: the last unit is held by another order; the eBay sale is a shortfall with one notice, nothing goes negative; a later read holds it once stock is there', async () => {
    const p = await seedProduct(1)
    await inBusiness(() => levels.reserveOpenOrder({ orderId: `AMZ-${randomUUID()}`, productId: p.productId, locationId: mainId, quantity: 1, actor: 'test' }))
    const id = `K6-2-${randomUUID().slice(0, 8)}`, lines = [{ sku: p.sku, quantity: 1 }]
    const orderId = await read(id, 'open', lines)
    expect(await level(p.productId)).toEqual({ quantity: 1, reserved: 1, available: 0 })
    expect(await effects(orderId)).toEqual(['shortfall'])
    expect(await moved(orderId)).toEqual({})
    expect(await shortfallNotices(orderId)).toBe(1)
    await read(id, 'open', lines)
    expect(await shortfallNotices(orderId)).toBe(1)
    await q(`UPDATE "StockLevel" SET quantity=quantity+3, available=available+3 WHERE "productId"=$1`, [p.productId])
    await read(id, 'open', lines)
    await read(id, 'open', lines)
    expect(await level(p.productId)).toEqual({ quantity: 4, reserved: 2, available: 2 })
    expect(await openHolds(orderId)).toBe(1)
    expect(await effects(orderId)).toEqual(['held'])
  })

  it('3. K6 on + K5 on: Mark shipped takes the holds once; eBay\'s shipped read and the reconcile take 0', async () => {
    const p = await seedProduct()
    const id = `K6-3-${randomUUID().slice(0, 8)}`, lines = [{ sku: p.sku, quantity: 2 }]
    const orderId = await read(id, 'open', lines)
    const sid = await seedShipment(orderId, [{ ...p, quantity: 2 }])
    expect(await shipIt(sid)).toMatchObject({ outcome: 'shipped', taken: 2, untaken: [] })
    await read(id, 'shipped', lines)
    await reconcile()
    await read(id, 'shipped', lines)
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    expect(await moved(orderId)).toEqual({ RESERVATION_CONSUMED: -2 })
  })

  it('4. K6 on + K5 off: Mark shipped takes nothing; eBay\'s shipped read takes the holds once; a second read and the reconcile take 0', async () => {
    K5(false)
    const p = await seedProduct()
    const id = `K6-4-${randomUUID().slice(0, 8)}`, lines = [{ sku: p.sku, quantity: 2 }]
    const orderId = await read(id, 'open', lines)
    const sid = await seedShipment(orderId, [{ ...p, quantity: 2 }])
    expect(await shipIt(sid)).toMatchObject({ outcome: 'shipped', taken: 0 })
    expect(await level(p.productId)).toEqual({ quantity: 10, reserved: 2, available: 8 })
    await read(id, 'shipped', lines)
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    await read(id, 'shipped', lines)
    await reconcile()
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    expect(await moved(orderId)).toEqual({ RESERVATION_CONSUMED: -2 })
  })

  it('5. K6 on → off (rollback), K5 off: an order that still holds is taken by eBay\'s shipped read, once; a new order takes at import again', async () => {
    K5(false)
    const p = await seedProduct()
    const id = `K6-5-${randomUUID().slice(0, 8)}`, lines = [{ sku: p.sku, quantity: 2 }]
    const orderId = await read(id, 'open', lines)
    K6(false)
    await read(id, 'shipped', lines)
    await read(id, 'shipped', lines)
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    expect(await moved(orderId)).toEqual({ RESERVATION_CONSUMED: -2 })
    const fresh = await read(`K6-5b-${randomUUID().slice(0, 8)}`, 'open', [{ sku: p.sku, quantity: 1 }])
    expect(await moved(fresh)).toEqual({ ORDER_PLACED: -1 })
    expect(await openHolds(fresh)).toBe(0)
  })

  it('6. an old order (taken at import before the flip), K6 + K5 on: Mark shipped and eBay\'s shipped read take 0', async () => {
    K6(false)
    const p = await seedProduct()
    const id = `K6-6-${randomUUID().slice(0, 8)}`, lines = [{ sku: p.sku, quantity: 2 }]
    const orderId = await read(id, 'open', lines)
    expect(await moved(orderId)).toEqual({ ORDER_PLACED: -2 })
    K6(true)
    await read(id, 'open', lines)
    expect(await openHolds(orderId)).toBe(0)
    const sid = await seedShipment(orderId, [{ ...p, quantity: 2 }])
    expect(await shipIt(sid)).toMatchObject({ outcome: 'shipped', taken: 0, untaken: [] })
    await read(id, 'shipped', lines)
    await reconcile()
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    expect(await moved(orderId)).toEqual({ ORDER_PLACED: -2 })
  })

  it('7. an old order cancelled after the flip: its ORDER_PLACED take comes back exactly once', async () => {
    K6(false)
    const p = await seedProduct()
    const id = `K6-7-${randomUUID().slice(0, 8)}`, lines = [{ sku: p.sku, quantity: 2 }]
    const orderId = await read(id, 'open', lines)
    K6(true)
    await read(id, 'cancelled', lines)
    await cancelSettled(orderId, async () => (await moved(orderId)).ORDER_CANCELLED === 2)
    await read(id, 'cancelled', lines)
    expect(await moved(orderId)).toEqual({ ORDER_PLACED: -2, ORDER_CANCELLED: 2 })
    expect(await level(p.productId)).toEqual({ quantity: 10, reserved: 0, available: 10 })
  })

  it('8. a held order cancelled: the holds come back, no quantity moves', async () => {
    const p = await seedProduct()
    const id = `K6-8-${randomUUID().slice(0, 8)}`, lines = [{ sku: p.sku, quantity: 2 }]
    const orderId = await read(id, 'open', lines)
    await read(id, 'cancelled', lines)
    await cancelSettled(orderId, async () => (await openHolds(orderId)) === 0)
    expect(await openHolds(orderId)).toBe(0)
    expect(await moved(orderId)).toEqual({})
    expect(await level(p.productId)).toEqual({ quantity: 10, reserved: 0, available: 10 })
  })

  it('9. a mixed order (old line taken at import, a line first read after the flip held): Mark shipped takes only the held line, once', async () => {
    K6(false)
    const a = await seedProduct(), b = await seedProduct()
    const id = `K6-9-${randomUUID().slice(0, 8)}`
    // eBay first sends line 2 without a readable price: it is not recorded (R5) and a later complete read records it.
    const orderId = await read(id, 'open', [{ sku: a.sku, quantity: 1 }, { sku: b.sku, quantity: 1, cost: 'x' }])
    expect(await moved(orderId)).toEqual({ ORDER_PLACED: -1 })
    K6(true)
    await read(id, 'open', [{ sku: a.sku, quantity: 1 }, { sku: b.sku, quantity: 1 }])
    expect(await effects(orderId)).toEqual(['own_movement', 'held'])
    const sid = await seedShipment(orderId, [{ ...a, quantity: 1 }, { ...b, quantity: 1 }])
    expect(await shipIt(sid)).toMatchObject({ outcome: 'shipped', taken: 1, untaken: [] })
    await read(id, 'shipped', [{ sku: a.sku, quantity: 1 }, { sku: b.sku, quantity: 1 }])
    expect(await level(a.productId)).toEqual({ quantity: 9, reserved: 0, available: 9 })
    expect(await level(b.productId)).toEqual({ quantity: 9, reserved: 0, available: 9 })
    expect(await moved(orderId)).toEqual({ ORDER_PLACED: -1, RESERVATION_CONSUMED: -1 })
  })

  it('10. K6 OFF (both flags off): exactly today — taken at import, nothing held, eBay\'s shipped read and Mark shipped take nothing more', async () => {
    K6(false); K5(false)
    const p = await seedProduct()
    const id = `K6-10-${randomUUID().slice(0, 8)}`, lines = [{ sku: p.sku, quantity: 2 }]
    const orderId = await read(id, 'open', lines)
    expect(await effects(orderId)).toEqual(['own_movement'])
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    const sid = await seedShipment(orderId, [{ ...p, quantity: 2 }])
    expect(await shipIt(sid)).toMatchObject({ outcome: 'shipped', taken: 0 })
    await read(id, 'shipped', lines)
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    expect(await moved(orderId)).toEqual({ ORDER_PLACED: -2 })
    expect(await openHolds(orderId)).toBe(0)
  })

  it('12. K6 on: two reads of a new order at the same moment hold it once', async () => {
    const p = await seedProduct()
    const id = `K6-12-${randomUUID().slice(0, 8)}`, lines = [{ sku: p.sku, quantity: 2 }]
    await Promise.all([read(id, 'open', lines), read(id, 'open', lines), read(id, 'open', lines)])
    const orderId = (await q<{ id: string }>(`SELECT id FROM "Order" WHERE channel='EBAY' AND "channelOrderId"=$1`, [id]))[0].id
    expect(await openHolds(orderId)).toBe(2)
    expect(await level(p.productId)).toEqual({ quantity: 10, reserved: 2, available: 8 })
  })

  it('11. K6 on: an order first read already shipped is held and taken in the same read, once', async () => {
    K5(false)
    const p = await seedProduct()
    const id = `K6-11-${randomUUID().slice(0, 8)}`, lines = [{ sku: p.sku, quantity: 3 }]
    const orderId = await read(id, 'shipped', lines)
    await read(id, 'shipped', lines)
    expect(await level(p.productId)).toEqual({ quantity: 7, reserved: 0, available: 7 })
    expect(await moved(orderId)).toEqual({ RESERVATION_CONSUMED: -3 })
  })
})
