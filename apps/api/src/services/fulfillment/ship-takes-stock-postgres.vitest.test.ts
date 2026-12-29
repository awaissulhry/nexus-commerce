/**
 * Outbound K5 (G4, Q1) — "Mark shipped" is the one writer of SHIPPED (ship-shipment.service.ts) and, with
 * NEXUS_SHIP_TAKES_STOCK=1, it takes the order's held warehouse stock for what left, ONCE:
 *   · a later channel "shipped" read and the reconcile take nothing more (the owedToOrder cap);
 *   · a second ship of the same shipment (one after the other, or at the same moment) takes nothing and queues no
 *     second tracking row;
 *   · split parcels each take their own units (running total);
 *   · an order shipped while short (no hold) takes nothing, never goes negative, and is left to the shortfall path
 *     (#3100: the Amazon shipped read + the reconcile take it once stock arrives);
 *   · flag off: no stock moves at ship; the channel's shipped read takes it, as before.
 * D2: Order.status is never written by a ship of a channel's order: the channel owns it.
 * Own orders (a swap, an order typed in; channel MANUAL): no channel ever reports their parcel, so they take their stock at
 * "left" with the flag off too, and the order says SHIPPED (25 December 2026).
 *
 * 🔴 Needs a MULTI-CONNECTION PostgreSQL (the order lock and the race arm mean nothing on PGlite); SKIPS without it.
 * From the repo root: `node scripts/run-real-postgres-tests.mjs` (registered). Only SP-API, queues and caches are faked.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
const upstream = vi.hoisted(() => ({ orders: [] as unknown[], items: new Map<string, unknown[]>() }))

vi.mock('../../db.js', () => ({
  default: new Proxy({} as Record<string, unknown>, {
    get: (_t, property) => (database.client as unknown as Record<string, unknown>)[property as string],
  }),
}))
vi.mock('../marketplaces/amazon.service.js', () => ({
  AmazonService: class {
    async isConfigured() { return true }
    async fetchOrders() { return upstream.orders }
    async fetchOrderItems(amazonOrderId: string) { return upstream.items.get(amazonOrderId) ?? [] }
    async fetchOrderById() { return null }
  },
}))
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []) }
  return { addJobSafely: vi.fn(async () => undefined), outboundSyncQueue: queue, readCacheQueue: queue,
    searchIndexQueue: queue, channelSyncQueue: queue, bulkJobQueue: queue, redis: { connection: null } }
})
vi.mock('../advertising/ads-cache.js', () => ({ cached: async (_k: string, _t: number, work: () => Promise<unknown>) => work(),
  peekCached: async () => undefined, putCached: () => undefined, flushAdsCache: async () => undefined }))
vi.mock('../product-read-cache.service.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../product-read-cache.service.js')>()),
  productReadCacheService: { refresh: vi.fn(async () => undefined) },
}))
vi.mock('../customer-cache.service.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../customer-cache.service.js')>()),
  linkAndRefreshCustomerForOrder: vi.fn(async () => undefined),
}))

const WS = 'nexus_legacy_workspace'
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const inBusiness = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: WS, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const q = async <T = Record<string, any>>(sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows as T[]

describe.skipIf(!concurrentDatabaseUrl())(`K5 — Mark shipped takes the held stock once (needs ${CONCURRENT_PG_ENV})`, () => {
  let levels: typeof import('../stock-level.service.js')
  let movement: typeof import('../stock-movement.service.js')
  let reconciler: typeof import('../reservation-reconcile.js')
  let ship: typeof import('./ship-shipment.service.js')
  let amazon: InstanceType<typeof import('../amazon-orders.service.js').AmazonOrdersService>
  let mainId = ''
  let fbaId = ''

  const seedProduct = async (onHand = 10) => {
    const productId = randomUUID(), sku = `K5-${productId.slice(0, 8)}`
    await q(`INSERT INTO "Product" (id,"workspaceId",sku,name,"basePrice","totalStock","updatedAt") VALUES ($1,$2,$3,$3,10,$4,now())`, [productId, WS, sku, onHand])
    await q(`INSERT INTO "StockLevel" (id,"workspaceId","locationId","productId",quantity,reserved,available,"lastUpdatedAt") VALUES ($1,$2,$3,$4,$5,0,$5,now())`,
      [randomUUID(), WS, mainId, productId, onHand])
    return { productId, sku }
  }
  const seedOrder = async (lines: Array<{ productId: string; sku: string; quantity: number }>, channel = 'EBAY') => {
    const id = randomUUID()
    await q(`INSERT INTO "Order" (id,"workspaceId",channel,"channelOrderId",marketplace,status,"totalPrice","customerName","customerEmail","shippingAddress","fulfillmentMethod","updatedAt")
      VALUES ($1,$2,$3::"OrderChannel",$1,'IT','PROCESSING',20,'Buyer','buyer@example.test','{"countryCode":"IT"}'::jsonb,'MFN',now())`, [id, WS, channel])
    for (const line of lines) {
      await q(`INSERT INTO "OrderItem" (id,"workspaceId","orderId","productId",sku,quantity,price,"updatedAt") VALUES ($1,$2,$3,$4,$5,$6,10,now())`,
        [randomUUID(), WS, id, line.productId, line.sku, line.quantity])
    }
    return id
  }
  /** A labelled shipment of the order carrying these units (MANUAL with a tracking number: its upload is queued at ship). */
  const seedShipment = async (orderId: string, lines: Array<{ productId: string; sku: string; quantity: number }>, splitFrom: string | null = null) => {
    const id = randomUUID()
    await q(`INSERT INTO "Shipment" (id,"workspaceId","orderId",status,"carrierCode","trackingNumber","splitFromShipmentId","updatedAt") VALUES ($1,$2,$3,'LABEL_PRINTED','MANUAL',$4,$5,now())`,
      [id, WS, orderId, `TEST-K5-${id.slice(0, 8)}`, splitFrom])
    for (const line of lines) {
      await q(`INSERT INTO "ShipmentItem" (id,"workspaceId","shipmentId","productId",sku,quantity) VALUES ($1,$2,$3,$4,$5,$6)`, [randomUUID(), WS, id, line.productId, line.sku, line.quantity])
    }
    return id
  }
  const level = async (productId: string, locationId = mainId) =>
    (await q(`SELECT quantity,reserved,available FROM "StockLevel" WHERE "productId"=$1 AND "locationId"=$2`, [productId, locationId]))[0]
  const taken = async (orderId: string) => Number((await q(
    `SELECT COALESCE(-SUM(change),0)::text AS s FROM "StockMovement" WHERE "orderId"=$1 AND reason='RESERVATION_CONSUMED'`, [orderId]))[0].s)
  const orderStatus = async (orderId: string) => (await q<{ status: string }>(`SELECT status::text AS status FROM "Order" WHERE id=$1`, [orderId]))[0].status
  const uploads = async (shipmentId: string) => Number((await q(`SELECT count(*)::text AS n FROM "TrackingMessageLog" WHERE "shipmentId"=$1`, [shipmentId]))[0].n)
  const reserve = (orderId: string, productId: string, quantity: number, locationId = mainId) =>
    inBusiness(() => levels.reserveOpenOrder({ orderId, productId, locationId, quantity, actor: 'test' }))
  const shipIt = (id: string) => inBusiness(() => ship.shipShipment({ id, source: 'outbound' }))
  const reconcile = () => inBusiness(() => reconciler.reconcileOpenOrderReservations())
  const restock = (productId: string, units: number) =>
    inBusiness(() => movement.applyStockMovement({ productId, locationId: mainId, change: units, reason: 'INBOUND_RECEIVED', actor: 'test' }))

  const AMAZON_STATUS = { unshipped: 'Unshipped', shipped: 'Shipped' } as const
  const amazonRead = async (amazonOrderId: string, state: keyof typeof AMAZON_STATUS, lines: Array<{ sku: string; quantity: number }>) => {
    upstream.items.set(amazonOrderId, lines.map((line, i) => ({ OrderItemId: `${amazonOrderId}-${i}`, SellerSKU: line.sku, QuantityOrdered: line.quantity,
      ItemPrice: { Amount: String(10 * line.quantity), CurrencyCode: 'EUR' } })))
    upstream.orders = [{ AmazonOrderId: amazonOrderId, PurchaseDate: '2026-09-20T08:00:00Z', LastUpdateDate: '2026-09-21T08:00:00Z', OrderStatus: AMAZON_STATUS[state],
      FulfillmentChannel: 'MFN', MarketplaceId: 'APJ6JRA9NG5V4', OrderTotal: { Amount: '20', CurrencyCode: 'EUR' } }]
    expect(await inBusiness(() => amazon.syncNewOrders(new Date('2026-09-01T00:00:00Z')))).toMatchObject({ ordersFetched: 1, ordersUpserted: 1, ordersFailed: 0 })
    return (await q<{ id: string; status: string }>(`SELECT id,status::text AS status FROM "Order" WHERE channel='AMAZON' AND "channelOrderId"=$1`, [amazonOrderId]))[0]
  }

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 24 })
    mainId = randomUUID()
    fbaId = randomUUID()
    await q(`INSERT INTO "StockLocation" (id,"workspaceId",type,code,name,"updatedAt") VALUES ($1,$3,'WAREHOUSE','IT-MAIN','Main',now()), ($2,$3,'AMAZON_FBA','AMAZON-EU-FBA','FBA',now())`, [mainId, fbaId, WS])
    await q(`INSERT INTO "ChannelConnection" (id,"workspaceId","channelType","externalAccountId","isActive","managedBy","authStatus","updatedAt") VALUES ($1,$2,'AMAZON','SELLERK5',true,'oauth','connected',now())`, [randomUUID(), WS])
    levels = await import('../stock-level.service.js')
    movement = await import('../stock-movement.service.js')
    reconciler = await import('../reservation-reconcile.js')
    ship = await import('./ship-shipment.service.js')
    const { AmazonOrdersService } = await import('../amazon-orders.service.js')
    amazon = new AmazonOrdersService()
  }, 180_000)

  afterAll(async () => {
    vi.unstubAllEnvs()
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  beforeEach(() => { vi.unstubAllEnvs(); vi.stubEnv('NEXUS_SHIP_TAKES_STOCK', '1') })

  it('1. flag on, Amazon FBM: Mark shipped takes the held units; the later Amazon "shipped" read and the reconcile take 0; Order.status untouched (D2); an FBA hold is left alone', async () => {
    const p = await seedProduct()
    const fbaLevel = randomUUID()
    await q(`INSERT INTO "StockLevel" (id,"workspaceId","locationId","productId",quantity,reserved,available,"lastUpdatedAt") VALUES ($1,$2,$3,$4,10,0,10,now())`, [fbaLevel, WS, fbaId, p.productId])
    const amazonId = `AMZ-K5-${randomUUID()}`, lines = [{ sku: p.sku, quantity: 2 }]
    const order = await amazonRead(amazonId, 'unshipped', lines)
    expect(await level(p.productId)).toEqual({ quantity: 10, reserved: 2, available: 8 })
    await q(`INSERT INTO "StockReservation" (id,"workspaceId","stockLevelId",quantity,"orderId",reason,kind,"expiresAt") VALUES ($1,$2,$3,1,$4,'OPEN_ORDER','HARD',now() + interval '1 year')`, [randomUUID(), WS, fbaLevel, order.id])
    await q(`UPDATE "StockLevel" SET reserved = reserved + 1, available = available - 1 WHERE id = $1`, [fbaLevel])
    const statusBefore = await orderStatus(order.id)
    const sid = await seedShipment(order.id, [{ ...p, quantity: 2 }])

    const r = await shipIt(sid)
    expect(r).toMatchObject({ outcome: 'shipped', taken: 2, untaken: [] })
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    expect(await level(p.productId, fbaId)).toEqual({ quantity: 10, reserved: 1, available: 9 })
    expect(await orderStatus(order.id)).toBe(statusBefore)
    expect((await q(`SELECT status::text AS s, "shippedAt" IS NOT NULL AS shipped FROM "Shipment" WHERE id=$1`, [sid]))[0]).toEqual({ s: 'SHIPPED', shipped: true })
    expect((await q(`SELECT "shippedAt" IS NOT NULL AS shipped FROM "Order" WHERE id=$1`, [order.id]))[0].shipped).toBe(true)

    await amazonRead(amazonId, 'shipped', lines)
    await reconcile()
    await amazonRead(amazonId, 'shipped', lines)
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    expect(await taken(order.id)).toBe(2)
  })

  it('2. flag on: a double ship — one after the other and two at the same moment — takes once and queues one tracking row', async () => {
    const p = await seedProduct()
    const order = await seedOrder([{ ...p, quantity: 2 }])
    await reserve(order, p.productId, 2)
    const sid = await seedShipment(order, [{ ...p, quantity: 2 }])
    const both = await Promise.all([shipIt(sid), shipIt(sid)])
    expect(both.map((b) => b.outcome).sort()).toEqual(['shipped', 'skipped'])
    expect(await shipIt(sid)).toMatchObject({ outcome: 'skipped' })
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    expect(await taken(order)).toBe(2)
    expect(await uploads(sid)).toBe(1)
  })

  it('3. flag on: split parcels each take their own units (running total); the order is taken exactly what it ordered', async () => {
    const p = await seedProduct()
    const order = await seedOrder([{ ...p, quantity: 3 }])
    await reserve(order, p.productId, 3)
    const root = await seedShipment(order, [{ ...p, quantity: 1 }])
    const child = await seedShipment(order, [{ ...p, quantity: 2 }], root)
    expect(await shipIt(root)).toMatchObject({ outcome: 'shipped', taken: 1 })
    expect(await level(p.productId)).toEqual({ quantity: 9, reserved: 2, available: 7 })
    expect(await shipIt(child)).toMatchObject({ outcome: 'shipped', taken: 2 })
    expect(await level(p.productId)).toEqual({ quantity: 7, reserved: 0, available: 7 })
    expect(await taken(order)).toBe(3)
  })

  it('4. flag on, short stock (no hold): the ship takes 0 and reports the units owed, never negative; the #3100 path (Amazon shipped read + reconcile) takes them once stock arrives', async () => {
    const p = await seedProduct(1)
    const amazonId = `AMZ-K5-${randomUUID()}`, lines = [{ sku: p.sku, quantity: 2 }]
    const order = await amazonRead(amazonId, 'unshipped', lines)
    expect(await level(p.productId)).toEqual({ quantity: 1, reserved: 0, available: 1 })
    const sid = await seedShipment(order.id, [{ ...p, quantity: 2 }])
    expect(await shipIt(sid)).toMatchObject({ outcome: 'shipped', taken: 0, untaken: [{ productId: p.productId, units: 2 }] })
    expect(await level(p.productId)).toEqual({ quantity: 1, reserved: 0, available: 1 })

    await amazonRead(amazonId, 'shipped', lines)
    await restock(p.productId, 5)
    await q(`UPDATE "Order" SET "shippedAt"=now() WHERE id=$1`, [order.id])
    await reconcile()
    await reconcile()
    expect(await shipIt(sid)).toMatchObject({ outcome: 'skipped' })
    expect(await level(p.productId)).toEqual({ quantity: 4, reserved: 0, available: 4 })
    expect(await taken(order.id)).toBe(2)
  })

  it('5. flag OFF: the ship moves the shipment (one writer) and no stock; the Amazon "shipped" read takes it once, as before', async () => {
    vi.stubEnv('NEXUS_SHIP_TAKES_STOCK', '')
    const p = await seedProduct()
    const amazonId = `AMZ-K5-${randomUUID()}`, lines = [{ sku: p.sku, quantity: 2 }]
    const order = await amazonRead(amazonId, 'unshipped', lines)
    const statusBefore = await orderStatus(order.id)
    const sid = await seedShipment(order.id, [{ ...p, quantity: 2 }])
    expect(await shipIt(sid)).toMatchObject({ outcome: 'shipped', taken: 0, untaken: [] })
    expect(await level(p.productId)).toEqual({ quantity: 10, reserved: 2, available: 8 })
    expect(await taken(order.id)).toBe(0)
    expect(await orderStatus(order.id)).toBe(statusBefore)
    await amazonRead(amazonId, 'shipped', lines)
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    expect(await taken(order.id)).toBe(2)
  })

  it('8. flag OFF, an own order (a swap): its parcel takes the piece once — also pressed twice at once — the order says SHIPPED, and the reconcile takes 0', async () => {
    vi.stubEnv('NEXUS_SHIP_TAKES_STOCK', '')
    const p = await seedProduct()
    const order = await seedOrder([{ ...p, quantity: 1 }], 'MANUAL')
    await reserve(order, p.productId, 1)
    const sid = await seedShipment(order, [{ ...p, quantity: 1 }])
    const both = await Promise.all([shipIt(sid), shipIt(sid)])
    expect(both.map((b) => b.outcome).sort()).toEqual(['shipped', 'skipped'])
    expect(await shipIt(sid)).toMatchObject({ outcome: 'skipped' })
    expect(await level(p.productId)).toEqual({ quantity: 9, reserved: 0, available: 9 })
    expect(await orderStatus(order)).toBe('SHIPPED')
    await reconcile()
    expect(await level(p.productId)).toEqual({ quantity: 9, reserved: 0, available: 9 })
    expect(await taken(order)).toBe(1)
  })

  it('9. flag OFF, an own order in two parcels, the second one seen first by its carrier: each takes its own piece', async () => {
    vi.stubEnv('NEXUS_SHIP_TAKES_STOCK', '')
    const p = await seedProduct()
    const order = await seedOrder([{ ...p, quantity: 3 }], 'MANUAL')
    await reserve(order, p.productId, 3)
    const root = await seedShipment(order, [{ ...p, quantity: 1 }])
    const child = await seedShipment(order, [{ ...p, quantity: 2 }], root)
    expect(await inBusiness(() => ship.shipShipment({ id: child, source: 'carrier-scan', to: 'IN_TRANSIT' }))).toMatchObject({ outcome: 'shipped', taken: 2 })
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 1, available: 7 })
    expect(await orderStatus(order)).toBe('PARTIALLY_SHIPPED')
    expect(await shipIt(root)).toMatchObject({ outcome: 'shipped', taken: 1 })
    expect(await level(p.productId)).toEqual({ quantity: 7, reserved: 0, available: 7 })
    expect(await orderStatus(order)).toBe('SHIPPED')
  })

  it('7. flag on, K5 review: a MANUAL shipment before its label (PACKED) ships and takes once; an order with no shipment (Orders bulk) gets a MANUAL one created and shipped in one transaction, taken once', async () => {
    const p = await seedProduct()
    const order = await seedOrder([{ ...p, quantity: 2 }])
    await reserve(order, p.productId, 2)
    const sid = await seedShipment(order, [{ ...p, quantity: 2 }])
    await q(`UPDATE "Shipment" SET status='PACKED' WHERE id=$1`, [sid])
    expect(await shipIt(sid)).toMatchObject({ outcome: 'shipped', taken: 2 })
    expect(await shipIt(sid)).toMatchObject({ outcome: 'skipped' })
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    expect(await uploads(sid)).toBe(1)

    const q2 = await seedProduct()
    const bare = await seedOrder([{ ...q2, quantity: 1 }])
    await q(`UPDATE "Order" SET status='PENDING' WHERE id=$1`, [bare])
    await reserve(bare, q2.productId, 1)
    const made = await inBusiness(() => ship.createAndShipOrder(bare, 'orders-bulk'))
    expect(made).toMatchObject({ outcome: 'shipped', taken: 1 })
    expect(await q(`SELECT "carrierCode"::text AS c, status::text AS s FROM "Shipment" WHERE "orderId"=$1`, [bare])).toEqual([{ c: 'MANUAL', s: 'SHIPPED' }])
    expect(await inBusiness(() => ship.createAndShipOrder(bare, 'orders-bulk'))).toMatchObject({ outcome: 'refused', refusal: { code: 'SHIPMENT_EXISTS' } })
    expect(await level(q2.productId)).toEqual({ quantity: 9, reserved: 0, available: 9 })
    expect(await taken(bare)).toBe(1)
    expect(await orderStatus(bare)).toBe('PENDING')
  })

  it('6. refusals: a Sendcloud shipment without a label (state table) and a cancelled order are refused, and nothing is taken', async () => {
    const p = await seedProduct()
    const order = await seedOrder([{ ...p, quantity: 1 }])
    await reserve(order, p.productId, 1)
    const sid = await seedShipment(order, [{ ...p, quantity: 1 }])
    // A Sendcloud shipment without its label (a MANUAL one may ship before its label: test 7).
    await q(`UPDATE "Shipment" SET status='PACKED', "carrierCode"='SENDCLOUD', "trackingNumber"=NULL WHERE id=$1`, [sid])
    expect(await shipIt(sid)).toMatchObject({ outcome: 'refused', status: 409, refusal: { code: 'SHIPMENT_STATE', from: 'PACKED', to: 'SHIPPED' } })
    await q(`UPDATE "Shipment" SET status='LABEL_PRINTED' WHERE id=$1`, [sid])
    await q(`UPDATE "Order" SET status='CANCELLED' WHERE id=$1`, [order])
    expect(await shipIt(sid)).toMatchObject({ outcome: 'refused', refusal: { code: 'ORDER_CLOSED' } })
    expect(await level(p.productId)).toEqual({ quantity: 10, reserved: 1, available: 9 })
    expect(await taken(order)).toBe(0)
  })
})
