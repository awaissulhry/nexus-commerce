/**
 * An order line's stock is taken ONCE (hotfix 2026-09-26).
 *
 * The defect: `reserveOpenOrder` counted an order line as held only while its hold was OPEN. The Amazon
 * poll re-reads FBM orders — also ones that shipped long ago and whose hold was already consumed — so
 * every re-read made a fresh hold, and the hourly reservation reconcile consumed it (the order is
 * SHIPPED/DELIVERED): the same units left stock again and again.
 *
 * The invariant these arms hold the code to: for any (order, product), units taken by the order's own
 * holds never exceed units ordered, and re-reading an order never holds units it already took.
 *
 * 🔴 Needs a MULTI-CONNECTION PostgreSQL (the locks and the race arm mean nothing on PGlite). Without
 * one the suite SKIPS. From the repo root: `node scripts/run-real-postgres-tests.mjs` (registered).
 * Only SP-API and the display caches are faked; the order writers, the stock ledger and the reconcile
 * are the real code.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../test-support/concurrent-database.js'
import { withWorkspace } from '../lib/workspace-context.js'
import { logger } from '../utils/logger.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
const upstream = vi.hoisted(() => ({ orders: [] as unknown[], items: new Map<string, unknown[]>(), accounts: [] as unknown[] }))

vi.mock('../db.js', () => ({
  default: new Proxy({} as Record<string, unknown>, {
    get: (_t, property) => (database.client as unknown as Record<string, unknown>)[property as string],
  }),
}))
vi.mock('./marketplaces/amazon.service.js', () => ({
  AmazonService: class {
    async isConfigured() { return true }
    async fetchOrders(opts: { accountId?: string }) { upstream.accounts.push(opts?.accountId); return upstream.orders }
    async fetchOrderItems(amazonOrderId: string, accountId?: string) { upstream.accounts.push(accountId); return upstream.items.get(amazonOrderId) ?? [] }
    async fetchOrderById() { return null }
  },
}))
// Pass-through: lets an arm see whether an Amazon read even ASKED for a hold (or make one take fail).
vi.mock('./stock-level.service.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('./stock-level.service.js')>()
  return { ...real, reserveOpenOrder: vi.fn(real.reserveOpenOrder), consumeOpenOrder: vi.fn(real.consumeOpenOrder) }
})
// Post-commit BullMQ adds must not reach a real Redis (a local .env may name the shared one).
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []) }
  return { addJobSafely: vi.fn(async () => undefined), outboundSyncQueue: queue, readCacheQueue: queue,
    searchIndexQueue: queue, channelSyncQueue: queue, bulkJobQueue: queue, redis: { connection: null } }
})
vi.mock('./advertising/ads-cache.js', () => ({ cached: async (_k: string, _t: number, work: () => Promise<unknown>) => work(),
  peekCached: async () => undefined, putCached: () => undefined, flushAdsCache: async () => undefined }))
// Detached display refreshes, outside stock semantics; they would otherwise race teardown.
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
const inBusiness = <T>(work: () => Promise<T>) =>
  withWorkspace({ workspaceId: WS, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const q = async <T = Record<string, any>>(sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows as T[]

describe.skipIf(!concurrentDatabaseUrl())(`an order line's stock is taken once (needs ${CONCURRENT_PG_ENV})`, () => {
  let levels: typeof import('./stock-level.service.js')
  let movement: typeof import('./stock-movement.service.js')
  let reconciler: typeof import('./reservation-reconcile.js')
  let shopify: typeof import('../routes/shopify-webhooks.js')
  let mcf: typeof import('./amazon-mcf.service.js')
  let amazon: InstanceType<typeof import('./amazon-orders.service.js').AmazonOrdersService>
  let mainId = ''
  let fbaId = ''
  let amazonAccountId = ''

  const seedProduct = async (locationId = mainId, onHand = 10) => {
    const productId = randomUUID(), sku = `ONCE-${productId.slice(0, 8)}`, stockLevelId = randomUUID()
    await q(`INSERT INTO "Product" (id,"workspaceId",sku,name,"basePrice","totalStock","updatedAt") VALUES ($1,$2,$3,$3,10,$4,now())`, [productId, WS, sku, onHand])
    await q(`INSERT INTO "StockLevel" (id,"workspaceId","locationId","productId",quantity,reserved,available,"lastUpdatedAt") VALUES ($1,$2,$3,$4,$5,0,$5,now())`,
      [stockLevelId, WS, locationId, productId, onHand])
    return { productId, sku, stockLevelId }
  }
  /** An order of another channel with these lines (the order the direct and MCF arms work on). */
  const seedOrder = async (lines: Array<{ productId: string; sku: string; quantity: number }>) => {
    const id = randomUUID()
    await q(`INSERT INTO "Order" (id,"workspaceId",channel,"channelOrderId","totalPrice","customerName","customerEmail","shippingAddress","updatedAt")
      VALUES ($1,$2,'EBAY',$1,20,'Buyer','buyer@example.test',$3::jsonb,now())`,
      [id, WS, JSON.stringify({ name: 'Buyer', addressLine1: 'Via Roma 1', city: 'Rimini', postalCode: '47921', countryCode: 'IT' })])
    for (const [i, line] of lines.entries()) {
      await q(`INSERT INTO "OrderItem" (id,"workspaceId","orderId","productId",sku,quantity,price,"externalLineItemId","updatedAt") VALUES ($1,$2,$3,$4,$5,$6,10,$7,now())`,
        [randomUUID(), WS, id, line.productId, line.sku, line.quantity, `${id}-${i}`])
    }
    return id
  }
  /** An OPEN hold written straight into the ledger — the state the old re-read left behind in production. */
  const seedOpenHold = async (stockLevelId: string, orderId: string, quantity: number) => {
    const id = randomUUID()
    await q(`INSERT INTO "StockReservation" (id,"workspaceId","stockLevelId",quantity,"orderId",reason,kind,"expiresAt") VALUES ($1,$2,$3,$4,$5,'OPEN_ORDER','HARD',now() + interval '1 year')`,
      [id, WS, stockLevelId, quantity, orderId])
    await q(`UPDATE "StockLevel" SET reserved = reserved + $2, available = available - $2 WHERE id = $1`, [stockLevelId, quantity])
    return id
  }
  const level = async (productId: string, locationId = mainId) =>
    (await q(`SELECT quantity,reserved,available FROM "StockLevel" WHERE "productId"=$1 AND "locationId"=$2`, [productId, locationId]))[0]
  const holds = (orderId: string) => q<{ id: string; quantity: number; state: string }>(
    `SELECT id,quantity,CASE WHEN "consumedAt" IS NOT NULL THEN 'consumed' WHEN "releasedAt" IS NOT NULL THEN 'released' ELSE 'open' END AS state
     FROM "StockReservation" WHERE "orderId"=$1 ORDER BY "createdAt",id`, [orderId])
  /** Units the order's consumes took out of stock, read from the movement ledger. */
  const taken = async (orderId: string) => Number((await q(
    `SELECT COALESCE(-SUM(change),0)::text AS s FROM "StockMovement" WHERE "orderId"=$1 AND reason='RESERVATION_CONSUMED'`, [orderId]))[0].s)
  const reconcile = () => inBusiness(() => reconciler.reconcileOpenOrderReservations())
  const restock = (productId: string, units: number) =>
    inBusiness(() => movement.applyStockMovement({ productId, locationId: mainId, change: units, reason: 'INBOUND_RECEIVED', actor: 'test' }))
  const reserve = (orderId: string, productId: string, quantity: number, locationId = mainId) =>
    inBusiness(() => levels.reserveOpenOrder({ orderId, productId, locationId, quantity, actor: 'test' }))
  const consume = (orderId: string) => inBusiness(() => levels.consumeOpenOrder({ orderId, actor: 'test' }))

  const AMAZON_STATUS = { unshipped: 'Unshipped', shipped: 'Shipped', delivered: 'Delivered', cancelled: 'Canceled' } as const
  const amazonUpstream = (amazonOrderId: string, state: keyof typeof AMAZON_STATUS, lines: Array<{ sku: string; quantity: number }>) => {
    upstream.items.set(amazonOrderId, lines.map((line, i) => ({ OrderItemId: `${amazonOrderId}-${i}`, SellerSKU: line.sku, QuantityOrdered: line.quantity,
      ItemPrice: { Amount: String(10 * line.quantity), CurrencyCode: 'EUR' } })))
    upstream.orders = [{ AmazonOrderId: amazonOrderId, PurchaseDate: '2026-09-20T08:00:00Z', LastUpdateDate: '2026-09-21T08:00:00Z', OrderStatus: AMAZON_STATUS[state],
      FulfillmentChannel: 'MFN', MarketplaceId: 'APJ6JRA9NG5V4', OrderTotal: { Amount: '20', CurrencyCode: 'EUR' } }]
  }
  const poll = () => inBusiness(() => amazon.syncNewOrders(new Date('2026-09-01T00:00:00Z')))
  /** One Amazon poll that returns this order, through the real sync. */
  const amazonRead = async (amazonOrderId: string, state: keyof typeof AMAZON_STATUS, lines: Array<{ sku: string; quantity: number }>) => {
    amazonUpstream(amazonOrderId, state, lines)
    // Positive control: the read really ran and wrote the order and its lines.
    expect(await poll()).toMatchObject({ ordersFetched: 1, ordersUpserted: 1, ordersFailed: 0, itemsFailed: 0 })
    return (await q<{ id: string; status: string }>(`SELECT id,status::text AS status FROM "Order" WHERE channel='AMAZON' AND "channelOrderId"=$1`, [amazonOrderId]))[0]
  }

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 24 })
    // Deployed databases carry these; schema.prisma cannot express them.
    await q(`ALTER TABLE "StockLevel" ADD CONSTRAINT "StockLevel_available_invariant" CHECK ("available" = "quantity" - "reserved")`)
    await q(`ALTER TABLE "StockLevel" ADD CONSTRAINT "StockLevel_quantity_nonneg" CHECK ("quantity" >= 0)`)
    await q(`ALTER TABLE "StockLevel" ADD CONSTRAINT "StockLevel_reserved_nonneg" CHECK ("reserved" >= 0)`)
    await q(`ALTER TABLE "StockReservation" ADD CONSTRAINT "StockReservation_quantity_positive" CHECK ("quantity" > 0)`)
    await q(`CREATE UNIQUE INDEX "StockLevel_loc_prod_novar_unique" ON "StockLevel" ("workspaceId","locationId","productId") WHERE "variationId" IS NULL`)
    mainId = randomUUID()
    fbaId = randomUUID()
    await q(`INSERT INTO "StockLocation" (id,"workspaceId",type,code,name,"updatedAt") VALUES ($1,$3,'WAREHOUSE','IT-MAIN','Main',now()), ($2,$3,'AMAZON_FBA','AMAZON-EU-FBA','FBA',now())`, [mainId, fbaId, WS])
    // CX A0: an Amazon poll reads through the business's one usable Amazon account and stamps it.
    amazonAccountId = randomUUID()
    await q(`INSERT INTO "ChannelConnection" (id,"workspaceId","channelType","externalAccountId","isActive","managedBy","authStatus","updatedAt") VALUES ($1,$2,'AMAZON','SELLERONCE',true,'oauth','connected',now())`, [amazonAccountId, WS])
    levels = await import('./stock-level.service.js')
    movement = await import('./stock-movement.service.js')
    reconciler = await import('./reservation-reconcile.js')
    shopify = await import('../routes/shopify-webhooks.js')
    mcf = await import('./amazon-mcf.service.js')
    const { AmazonOrdersService } = await import('./amazon-orders.service.js')
    amazon = new AmazonOrdersService()
  }, 180_000)

  afterAll(async () => {
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  beforeEach(() => vi.clearAllMocks())

  it('1. Amazon FBM — re-reads of a shipped order hold nothing, and the reconcile takes nothing more', async () => {
    const p = await seedProduct()
    const amazonId = `AMZ-${randomUUID()}`, lines = [{ sku: p.sku, quantity: 2 }]
    const order = await amazonRead(amazonId, 'unshipped', lines)
    expect(await level(p.productId)).toEqual({ quantity: 10, reserved: 2, available: 8 })
    await amazonRead(amazonId, 'shipped', lines)
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })

    vi.mocked(levels.reserveOpenOrder).mockClear()
    await amazonRead(amazonId, 'shipped', lines) // the next poll reads the shipped order again
    await reconcile()
    await amazonRead(amazonId, 'shipped', lines)
    await amazonRead(amazonId, 'delivered', lines)
    await reconcile()
    await amazonRead(amazonId, 'delivered', lines)
    await reconcile()
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    expect(await taken(order.id)).toBe(2)
    expect((await holds(order.id)).map(({ quantity, state }) => ({ quantity, state }))).toEqual([{ quantity: 2, state: 'consumed' }])
    // Positive control: every re-read of the shipped order DID ask for a hold (that is how an oversold
    // line is taken later, arm 11) — the hold guard is what answered "already taken".
    expect(vi.mocked(levels.reserveOpenOrder)).toHaveBeenCalledTimes(4)
  })

  it('2. Amazon FBM — an order first read as SHIPPED is held and taken exactly once', async () => {
    const p = await seedProduct()
    const amazonId = `AMZ-${randomUUID()}`, lines = [{ sku: p.sku, quantity: 2 }]
    const order = await amazonRead(amazonId, 'shipped', lines)
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    await amazonRead(amazonId, 'shipped', lines)
    await reconcile()
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    expect(await taken(order.id)).toBe(2)
    expect((await holds(order.id)).map(({ quantity, state }) => ({ quantity, state }))).toEqual([{ quantity: 2, state: 'consumed' }])
  })

  it('3. Amazon FBM — a cancelled order is never held, on its first read or any re-read', async () => {
    const p = await seedProduct()
    const amazonId = `AMZ-${randomUUID()}`, lines = [{ sku: p.sku, quantity: 2 }]
    const order = await amazonRead(amazonId, 'cancelled', lines)
    expect(order.status).toBe('CANCELLED')
    await amazonRead(amazonId, 'cancelled', lines)
    await reconcile()
    expect(await holds(order.id)).toEqual([])
    expect(await level(p.productId)).toEqual({ quantity: 10, reserved: 0, available: 10 })
  })

  it('4. the reconcile never takes a hold beyond what the line still owes: that surplus is released, not consumed, and a warning names it', async () => {
    const p = await seedProduct()
    const amazonId = `AMZ-${randomUUID()}`, lines = [{ sku: p.sku, quantity: 2 }]
    await amazonRead(amazonId, 'unshipped', lines)
    const order = await amazonRead(amazonId, 'shipped', lines)
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    const surplus = await seedOpenHold(p.stockLevelId, order.id, 2)
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 2, available: 6 })

    const warn = vi.spyOn(logger, 'warn')
    try {
      await reconcile()
      expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
      expect(await taken(order.id)).toBe(2)
      expect((await holds(order.id)).find((h) => h.id === surplus)?.state).toBe('released')
      expect(await q(`SELECT change,notes FROM "StockMovement" WHERE "reservationId"=$1 AND reason='RESERVATION_RELEASED'`, [surplus]))
        .toEqual([{ change: 0, notes: expect.stringContaining('surplus') }])
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('surplus'), expect.objectContaining({ reservationId: surplus, orderId: order.id, owed: 0 }))
    } finally {
      warn.mockRestore()
    }
  })

  it('4b. on an order of two products, a surplus hold of one is released and the other product is untouched', async () => {
    const p = await seedProduct()
    const other = await seedProduct()
    const amazonId = `AMZ-${randomUUID()}`, lines = [{ sku: p.sku, quantity: 1 }, { sku: other.sku, quantity: 2 }]
    await amazonRead(amazonId, 'unshipped', lines)
    const order = await amazonRead(amazonId, 'shipped', lines)
    expect(await level(p.productId)).toEqual({ quantity: 9, reserved: 0, available: 9 })
    expect(await level(other.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    const surplus = await seedOpenHold(p.stockLevelId, order.id, 1)
    await reconcile()
    expect(await level(p.productId)).toEqual({ quantity: 9, reserved: 0, available: 9 })
    expect(await level(other.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    expect((await holds(order.id)).find((h) => h.id === surplus)?.state).toBe('released')
    expect(await taken(order.id)).toBe(3)
  })

  it.each(['RETURNED', 'REFUNDED', 'CANCELLED'])('4c. Amazon FBM — a re-read of an order settled locally as %s holds nothing', async (local) => {
    const p = await seedProduct()
    const amazonId = `AMZ-${randomUUID()}`, lines = [{ sku: p.sku, quantity: 2 }]
    const order = await amazonRead(amazonId, 'shipped', lines)
    await q(`UPDATE "Order" SET status=$2::"OrderStatus" WHERE id=$1`, [order.id, local])
    vi.mocked(levels.reserveOpenOrder).mockClear()
    // Delivered is terminal too, so the status guard lets it through: only the settled check can stop the hold.
    expect((await amazonRead(amazonId, 'delivered', lines)).status).toBe('DELIVERED')
    await reconcile()
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    expect((await holds(order.id)).map((h) => h.state)).toEqual(['consumed'])
    expect(vi.mocked(levels.reserveOpenOrder)).not.toHaveBeenCalled()
  })

  it('5. a partly taken line holds only what it still owes; once fully taken it holds nothing and returns the hold that took the rest', async () => {
    const p = await seedProduct()
    const order = await seedOrder([{ ...p, quantity: 3 }])
    await reserve(order, p.productId, 1)
    expect(await consume(order)).toBe(1) // a first part of the line left
    expect(await level(p.productId)).toEqual({ quantity: 9, reserved: 0, available: 9 })

    const rest = await reserve(order, p.productId, 3) // the whole line is read again
    expect(rest.quantity).toBe(2)
    expect(await level(p.productId)).toEqual({ quantity: 9, reserved: 2, available: 7 })
    expect(await consume(order)).toBe(1)
    expect(await level(p.productId)).toEqual({ quantity: 7, reserved: 0, available: 7 })

    await expect(reserve(order, p.productId, 3)).resolves.toMatchObject({ id: rest.id, quantity: 2 })
    expect(await consume(order)).toBe(0)
    expect(await level(p.productId)).toEqual({ quantity: 7, reserved: 0, available: 7 })
    expect(await taken(order)).toBe(3)
    expect((await holds(order)).map((h) => h.state)).toEqual(['consumed', 'consumed'])
  })

  it('6. what a line owes counts every order line of the product (two lines, 1 + 2 units)', async () => {
    const p = await seedProduct()
    const order = await seedOrder([{ ...p, quantity: 1 }, { ...p, quantity: 2 }])
    await seedOpenHold(p.stockLevelId, order, 1)
    await seedOpenHold(p.stockLevelId, order, 2)
    expect(await consume(order)).toBe(2)
    expect(await level(p.productId)).toEqual({ quantity: 7, reserved: 0, available: 7 })
    expect(await taken(order)).toBe(3)
  })

  it('7. a hold for a product the order has no line for: the first is taken, a later one is released as surplus', async () => {
    const p = await seedProduct()
    const other = await seedProduct()
    const order = await seedOrder([{ ...other, quantity: 1 }]) // the order's only line is another product
    await reserve(order, p.productId, 1)
    expect(await consume(order)).toBe(1)
    expect(await level(p.productId)).toEqual({ quantity: 9, reserved: 0, available: 9 })
    const again = await seedOpenHold(p.stockLevelId, order, 1)
    expect(await consume(order)).toBe(0)
    expect(await level(p.productId)).toEqual({ quantity: 9, reserved: 0, available: 9 })
    expect((await holds(order)).find((h) => h.id === again)?.state).toBe('released')
  })

  it('8. polls, re-holds and reconciles racing on one shipping line take it exactly once', async () => {
    const p = await seedProduct()
    const amazonId = `AMZ-${randomUUID()}`, lines = [{ sku: p.sku, quantity: 2 }]
    const order = await amazonRead(amazonId, 'unshipped', lines)
    expect(await level(p.productId)).toEqual({ quantity: 10, reserved: 2, available: 8 })
    amazonUpstream(amazonId, 'shipped', lines)
    // Five workers at once, each doing three rounds of poll / re-hold / reconcile in its own order, so
    // reads land before, during and after the consume that ships the line.
    const steps: Array<() => Promise<unknown>> = [poll, () => reserve(order.id, p.productId, 2), reconcile]
    const worker = async (offset: number) => {
      for (let round = 0; round < 3; round++) {
        for (let s = 0; s < steps.length; s++) await steps[(s + offset) % steps.length]()
      }
    }
    const settled = await Promise.allSettled(Array.from({ length: 5 }, (_, i) => worker(i)))
    expect(settled.flatMap((r) => (r.status === 'rejected' ? [String(r.reason)] : []))).toEqual([])
    await reconcile() // settle whatever the race left open
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    expect(await taken(order.id)).toBe(2)
    expect((await holds(order.id)).filter((h) => h.state === 'open')).toEqual([])
  })

  it.each(['shipped', 'delivered'] as const)('11. Amazon FBM — an order that shipped while stock was short is taken once stock arrives (re-read as %s), and never again', async (later) => {
    const p = await seedProduct(mainId, 1) // 1 on hand, the order wants 2: no hold at ingest
    const amazonId = `AMZ-${randomUUID()}`, lines = [{ sku: p.sku, quantity: 2 }]
    await amazonRead(amazonId, 'unshipped', lines)
    const order = await amazonRead(amazonId, 'shipped', lines)
    if (later === 'delivered') await amazonRead(amazonId, 'delivered', lines) // still short: now DELIVERED locally
    await reconcile()
    expect(await holds(order.id)).toEqual([]) // positive control: the line really was never held
    expect(await level(p.productId)).toEqual({ quantity: 1, reserved: 0, available: 1 })

    await restock(p.productId, 5)
    expect(await level(p.productId)).toEqual({ quantity: 6, reserved: 0, available: 6 })
    await amazonRead(amazonId, later, lines) // the next poll re-reads the shipped order
    // K2 (G8): that read holds AND takes the line; it no longer waits for the hourly reconcile.
    expect(await level(p.productId)).toEqual({ quantity: 4, reserved: 0, available: 4 })
    await reconcile()
    expect(await level(p.productId)).toEqual({ quantity: 4, reserved: 0, available: 4 })

    for (let i = 0; i < 3; i++) {
      await amazonRead(amazonId, later, lines)
      await reconcile()
    }
    expect(await level(p.productId)).toEqual({ quantity: 4, reserved: 0, available: 4 })
    expect(await taken(order.id)).toBe(2)
    expect((await holds(order.id)).map(({ quantity, state }) => ({ quantity, state }))).toEqual([{ quantity: 2, state: 'consumed' }])
  })

  it('12. an oversold shipped line: polls and reconciles racing once stock arrives take it exactly once', async () => {
    const p = await seedProduct(mainId, 0)
    const amazonId = `AMZ-${randomUUID()}`, lines = [{ sku: p.sku, quantity: 2 }]
    await amazonRead(amazonId, 'unshipped', lines)
    const order = await amazonRead(amazonId, 'shipped', lines)
    expect(await holds(order.id)).toEqual([])
    await restock(p.productId, 5)
    // Only the production writers: the poll's re-read is the one path that can hold this line (arm 8
    // races direct re-holds). Six workers, alternating which of poll / reconcile goes first.
    const worker = async (i: number) => {
      for (let round = 0; round < 4; round++) {
        if ((i + round) % 2 === 0) { await poll(); await reconcile() } else { await reconcile(); await poll() }
      }
    }
    const settled = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => worker(i)))
    expect(settled.flatMap((r) => (r.status === 'rejected' ? [String(r.reason)] : []))).toEqual([])
    await reconcile()
    expect(await level(p.productId)).toEqual({ quantity: 3, reserved: 0, available: 3 })
    expect(await taken(order.id)).toBe(2)
    expect((await holds(order.id)).map(({ quantity, state }) => ({ quantity, state }))).toEqual([{ quantity: 2, state: 'consumed' }])
  })

  /** The hold's own trail: its movements (by reason) and its reservation events (by type), with quantities. */
  const trail = async (reservationId: string) => ({
    movements: await q(`SELECT reason::text AS reason, change FROM "StockMovement" WHERE "reservationId"=$1 ORDER BY reason::text`, [reservationId]),
    events: await q(`SELECT type, (payload->>'quantity')::int AS quantity, (payload->>'availableAfter')::int AS "availableAfter"
      FROM "EventOutbox" WHERE payload->>'reservationId'=$1 ORDER BY type`, [reservationId]),
  })
  /** A hold of `held` on a level of 10, split: `took` consumed, the rest given back. */
  const splitTrail = (held: number, took: number) => ({
    movements: [{ reason: 'RESERVATION_CONSUMED', change: -took }, { reason: 'RESERVATION_CREATED', change: 0 }, { reason: 'RESERVATION_RELEASED', change: 0 }],
    events: [
      { type: 'inventory.reservation_consumed', quantity: took, availableAfter: null },
      { type: 'inventory.reservation_released', quantity: held - took, availableAfter: 10 - took },
      { type: 'inventory.reserved', quantity: held, availableAfter: 10 - held },
    ],
  })

  it('13. Amazon FBM — a line lowered after its hold (2 → 1), then shipped: 1 is taken and the other 1 given back', async () => {
    const p = await seedProduct()
    const amazonId = `AMZ-${randomUUID()}`
    const order = await amazonRead(amazonId, 'unshipped', [{ sku: p.sku, quantity: 2 }])
    expect(await level(p.productId)).toEqual({ quantity: 10, reserved: 2, available: 8 })
    const warn = vi.spyOn(logger, 'warn')
    try {
      await amazonRead(amazonId, 'shipped', [{ sku: p.sku, quantity: 1 }])
      expect(await level(p.productId)).toEqual({ quantity: 9, reserved: 0, available: 9 })
      const [hold, ...more] = await holds(order.id)
      expect(more).toEqual([])
      expect(hold).toMatchObject({ quantity: 1, state: 'consumed' })
      expect(await trail(hold.id)).toEqual(splitTrail(2, 1))
      expect(await q(`SELECT notes FROM "StockMovement" WHERE "reservationId"=$1 AND reason='RESERVATION_RELEASED'`, [hold.id]))
        .toEqual([{ notes: expect.stringContaining('surplus') }])
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('surplus'), expect.objectContaining({ reservationId: hold.id, owed: 1, released: 1 }))
    } finally {
      warn.mockRestore()
    }
    await amazonRead(amazonId, 'shipped', [{ sku: p.sku, quantity: 1 }])
    await reconcile()
    expect(await level(p.productId)).toEqual({ quantity: 9, reserved: 0, available: 9 })
    expect(await taken(order.id)).toBe(1)
  })

  it('14. MCF — an items override of 2 on an order line of 1: on COMPLETE 1 is taken and the other 1 given back', async () => {
    const p = await seedProduct(fbaId)
    const order = await seedOrder([{ ...p, quantity: 1 }])
    const sent: string[][] = []
    const adapter = {
      createFulfillmentOrder: async (args: { items: Array<{ sellerSku: string }> }) => { sent.push(args.items.map((i) => i.sellerSku)); return { amazonFulfillmentOrderId: `FO-${randomUUID()}`, raw: {} } },
      getFulfillmentOrder: async () => ({ status: 'COMPLETE', raw: {} }),
      cancelFulfillmentOrder: async () => ({ raw: {} }),
    }
    const shipment = await inBusiness(() => mcf.createMCFShipment(adapter, { orderId: order, items: [{ sku: p.sku, quantity: 2 }] }))
    expect(sent).toEqual([[p.sku]]) // S7: no Amazon listing in the fulfilling market → the product's master SKU
    expect(await level(p.productId, fbaId)).toEqual({ quantity: 10, reserved: 2, available: 8 })
    await inBusiness(() => mcf.syncMCFStatus(adapter, shipment.amazonFulfillmentOrderId))
    expect(await level(p.productId, fbaId)).toEqual({ quantity: 9, reserved: 0, available: 9 })
    const [hold] = await holds(order)
    expect(hold).toMatchObject({ quantity: 1, state: 'consumed' })
    expect(await trail(hold.id)).toEqual(splitTrail(2, 1))
    await reconcile()
    expect(await level(p.productId, fbaId)).toEqual({ quantity: 9, reserved: 0, available: 9 })
    expect(await taken(order)).toBe(1)
  })

  it('15. the reconcile splits a hold bigger than what a partly taken line still owes (line 3, 1 taken, hold 3: 2 taken, 1 given back)', async () => {
    const p = await seedProduct()
    const order = await seedOrder([{ ...p, quantity: 3 }])
    await reserve(order, p.productId, 1)
    expect(await consume(order)).toBe(1)
    const big = await seedOpenHold(p.stockLevelId, order, 3)
    await q(`UPDATE "Order" SET status='SHIPPED' WHERE id=$1`, [order])
    expect(await level(p.productId)).toEqual({ quantity: 9, reserved: 3, available: 6 })
    await reconcile()
    expect(await level(p.productId)).toEqual({ quantity: 7, reserved: 0, available: 7 })
    expect(await taken(order)).toBe(3)
    expect((await holds(order)).find((h) => h.id === big)).toMatchObject({ quantity: 2, state: 'consumed' })
    expect((await trail(big)).movements).toEqual([{ reason: 'RESERVATION_CONSUMED', change: -2 }, { reason: 'RESERVATION_RELEASED', change: 0 }])
    expect((await trail(big)).events).toEqual([
      { type: 'inventory.reservation_consumed', quantity: 2, availableAfter: null },
      { type: 'inventory.reservation_released', quantity: 1, availableAfter: 7 }, // 9 on hand, 2 still held
    ])
  })

  it('16. Amazon FBM with the account stamp (CX A0) — every read names the one account, the order keeps it, and re-reads take nothing more', async () => {
    const p = await seedProduct()
    const amazonId = `AMZ-${randomUUID()}`, lines = [{ sku: p.sku, quantity: 2 }]
    upstream.accounts.length = 0
    const order = await amazonRead(amazonId, 'unshipped', lines)
    await amazonRead(amazonId, 'shipped', lines)
    await amazonRead(amazonId, 'shipped', lines)
    await reconcile()
    // Positive control: the order list and the item reads were asked (3 polls × 2 reads), each for the account.
    expect(upstream.accounts).toEqual(Array(6).fill(amazonAccountId))
    expect((await q(`SELECT "channelConnectionId" FROM "Order" WHERE id=$1`, [order.id]))[0].channelConnectionId).toBe(amazonAccountId)
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    expect(await taken(order.id)).toBe(2)
    expect((await holds(order.id)).map(({ quantity, state }) => ({ quantity, state }))).toEqual([{ quantity: 2, state: 'consumed' }])
  })

  /** Stock fix #3 — one active owner of the business, so a channel alert reaches someone (created once). */
  let ownerId = ''
  const ensureOwner = async () => {
    if (ownerId) return ownerId
    ownerId = randomUUID()
    const role = randomUUID(), membership = randomUUID()
    await q(`INSERT INTO "Role" (id, key, name, "isSystem", "updatedAt") VALUES ($1,'OWNER','Owner',true,now()) ON CONFLICT DO NOTHING`, [role])
    const [{ id: roleId }] = await q<{ id: string }>(`SELECT id FROM "Role" WHERE key='OWNER' LIMIT 1`)
    await q(`INSERT INTO "UserProfile" (id, email, status, "updatedAt") VALUES ($1,$2,'active',now())`, [ownerId, `${ownerId}@example.test`])
    await q(`INSERT INTO "WorkspaceMembership" (id, "workspaceId", "userId", status, "updatedAt") VALUES ($1,$2,$3,'active',now())`, [membership, WS, ownerId])
    await q(`INSERT INTO "WorkspaceMemberRole" ("membershipId","roleId") VALUES ($1,$2)`, [membership, roleId])
    return ownerId
  }
  const shortfallNotices = (orderId: string) => q<{ userId: string; title: string; body: string }>(
    `SELECT "userId", title, body FROM "Notification" WHERE type='channel-order-stock-shortfall' AND "entityId"=$1 ORDER BY "createdAt"`, [orderId])
  /** The arms below read orders with a fixed LastUpdateDate (September): it marks the order as shipped just now, so the
   *  reconcile's owed-order pass (last 30 days) looks at it. A re-read writes the old date again, so call it after each. */
  const shippedNow = (orderId: string) => q(`UPDATE "Order" SET "shippedAt"=now() WHERE id=$1`, [orderId])
  const fbmShortfall = async (orderId: string) => (await q<{ s: unknown }>(`SELECT "amazonMetadata"->'fbmShortfall' AS s FROM "Order" WHERE id=$1`, [orderId]))[0].s

  it('17. stock fix #3 — Amazon FBM: an order shipped while short is taken by the reconcile alone once stock arrives (no re-read), exactly once, also when reconciles and a poll race', async () => {
    await ensureOwner()
    const p = await seedProduct(mainId, 1) // 1 on hand, the order wants 2: no hold at ingest
    const amazonId = `AMZ-${randomUUID()}`, lines = [{ sku: p.sku, quantity: 2 }]
    await amazonRead(amazonId, 'unshipped', lines)
    const order = await amazonRead(amazonId, 'shipped', lines)
    await shippedNow(order.id)
    expect(await fbmShortfall(order.id)).toEqual([{ productId: p.productId, sku: p.sku, need: 2, have: 1 }])
    await reconcile()
    // Still short: nothing is held or taken, and stock never goes below what is there.
    expect(await holds(order.id)).toEqual([])
    expect(await level(p.productId)).toEqual({ quantity: 1, reserved: 0, available: 1 })

    await restock(p.productId, 5)
    vi.mocked(levels.reserveOpenOrder).mockClear()
    // No Amazon re-read: only the reconcile. Five at once, and a poll that returns nothing for this order.
    upstream.orders = []
    const settled = await Promise.allSettled([...Array.from({ length: 5 }, () => reconcile()), poll()])
    expect(settled.flatMap((r) => (r.status === 'rejected' ? [String(r.reason)] : []))).toEqual([])
    expect(vi.mocked(levels.reserveOpenOrder)).toHaveBeenCalled() // positive control: the reconcile held it
    expect(await level(p.productId)).toEqual({ quantity: 4, reserved: 0, available: 4 })
    expect(await taken(order.id)).toBe(2)
    expect((await holds(order.id)).map(({ quantity, state }) => ({ quantity, state }))).toEqual([{ quantity: 2, state: 'consumed' }])
    expect(await fbmShortfall(order.id)).toBeNull() // what it owed is settled

    // And never again: more reconciles, and a late re-read of the shipped order.
    await reconcile()
    await amazonRead(amazonId, 'shipped', lines)
    await shippedNow(order.id)
    await reconcile()
    expect(await level(p.productId)).toEqual({ quantity: 4, reserved: 0, available: 4 })
    expect(await taken(order.id)).toBe(2)
    expect(await shortfallNotices(order.id)).toHaveLength(1) // told once, when it was short
  })

  it('18. stock fix #3 — Amazon FBM still short: nothing is taken, one shortfall alert, and no second alert on the next runs or re-reads', async () => {
    const owner = await ensureOwner()
    const p = await seedProduct(mainId, 0)
    const amazonId = `AMZ-${randomUUID()}`, lines = [{ sku: p.sku, quantity: 2 }]
    const first = await amazonRead(amazonId, 'unshipped', lines)
    const notices = await shortfallNotices(first.id)
    expect(notices).toEqual([{ userId: owner, title: `An Amazon sale of 2 × ${p.sku} was recorded without stock`, body: expect.stringContaining(`could not cover 2 × ${p.sku} (0 in stock at IT-MAIN)`) }])
    const order = await amazonRead(amazonId, 'shipped', lines)
    await shippedNow(order.id)
    for (let run = 0; run < 3; run++) await reconcile()
    await amazonRead(amazonId, 'shipped', lines)
    await shippedNow(order.id)
    await reconcile()
    expect(await holds(order.id)).toEqual([])
    expect(await level(p.productId)).toEqual({ quantity: 0, reserved: 0, available: 0 })
    expect(await taken(order.id)).toBe(0)
    expect(await shortfallNotices(order.id)).toHaveLength(1)
    expect(await fbmShortfall(order.id)).toEqual([{ productId: p.productId, sku: p.sku, need: 2, have: 0 }])
  })

  it('9. Shopify — the normal flow takes the line once, and a re-delivered orders/create after fulfilment holds nothing more', async () => {
    const p = await seedProduct()
    const shopifyId = String(Date.now()) + String(Math.floor(Math.random() * 1000))
    const created = { id: shopifyId, created_at: '2026-09-20T08:00:00Z', updated_at: '2026-09-20T08:00:00Z', financial_status: 'paid', fulfillment_status: null,
      total_price: '20', currency: 'EUR', email: 'buyer@example.test', line_items: [{ id: 1, sku: p.sku, quantity: 2, price: '10' }] }
    await inBusiness(() => shopify.handleOrderCreate(created))
    expect(await level(p.productId)).toEqual({ quantity: 10, reserved: 2, available: 8 })
    await inBusiness(() => shopify.handleOrderUpdate({ ...created, fulfillment_status: 'fulfilled', updated_at: '2026-09-21T08:00:00Z' }))
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })

    await inBusiness(() => shopify.handleOrderCreate(created)) // Shopify re-delivers the original create
    await inBusiness(() => shopify.handleFulfillmentCreate({ order_id: shopifyId }))
    await reconcile()
    const order = (await q<{ id: string }>(`SELECT id FROM "Order" WHERE channel='SHOPIFY' AND "channelOrderId"=$1`, [shopifyId]))[0]
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    expect(await taken(order.id)).toBe(2)
  })

  it('10. MCF — a fulfilment from FBA holds and takes the order units once; a cancelled one can be sent again', async () => {
    const p = await seedProduct(fbaId)
    const order = await seedOrder([{ ...p, quantity: 2 }])
    const sent: string[][] = []
    const adapter = {
      createFulfillmentOrder: async (args: { items: Array<{ sellerSku: string }> }) => { sent.push(args.items.map((i) => i.sellerSku)); return { amazonFulfillmentOrderId: `FO-${randomUUID()}`, raw: {} } },
      getFulfillmentOrder: async () => ({ status: 'COMPLETE', raw: {} }),
      cancelFulfillmentOrder: async () => ({ raw: {} }),
    }
    const first = await inBusiness(() => mcf.createMCFShipment(adapter, { orderId: order }))
    expect(sent).toEqual([[p.sku]]) // S7: no Amazon listing in the fulfilling market → the product's master SKU
    expect(await level(p.productId, fbaId)).toEqual({ quantity: 10, reserved: 2, available: 8 })
    await inBusiness(() => mcf.cancelMCFShipment(adapter, first.amazonFulfillmentOrderId))
    expect(await level(p.productId, fbaId)).toEqual({ quantity: 10, reserved: 0, available: 10 })

    // A released hold took nothing, so the order may hold again.
    const second = await inBusiness(() => mcf.createMCFShipment(adapter, { orderId: order }))
    expect(await level(p.productId, fbaId)).toEqual({ quantity: 10, reserved: 2, available: 8 })
    await inBusiness(() => mcf.syncMCFStatus(adapter, second.amazonFulfillmentOrderId))
    expect(await level(p.productId, fbaId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    await inBusiness(() => mcf.createMCFShipment(adapter, { orderId: order })) // returns the completed shipment
    await reconcile()
    expect(await level(p.productId, fbaId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    expect(await taken(order)).toBe(2)
  })

  // ── K1 (Outbound G2, G3): holds know their side; MCF touches only its own holds; the cap counts import takes ──

  /** A second level of the product, at FBA. */
  const addFbaLevel = async (productId: string, onHand = 10) => {
    const id = randomUUID()
    await q(`INSERT INTO "StockLevel" (id,"workspaceId","locationId","productId",quantity,reserved,available,"lastUpdatedAt") VALUES ($1,$2,$3,$4,$5,0,$5,now())`, [id, WS, fbaId, productId, onHand])
    return id
  }
  /** The eBay writer's old model: the order's units taken from the warehouse when it is recorded (ORDER_PLACED). */
  const takeAtImport = (orderId: string, productId: string, quantity: number) =>
    inBusiness(() => movement.applyStockMovement({ productId, locationId: mainId, change: -quantity, reason: 'ORDER_PLACED', referenceType: 'ORDER', referenceId: orderId, orderId, actor: 'test:ebay-import' }))
  const givenBack = async (orderId: string) => Number((await q(
    `SELECT COALESCE(SUM(change),0)::text AS s FROM "StockMovement" WHERE "orderId"=$1 AND reason='ORDER_CANCELLED'`, [orderId]))[0].s)
  const mcfAdapter = (opts: { failCreate?: boolean; status?: string } = {}) => ({
    createFulfillmentOrder: async () => { if (opts.failCreate) throw new Error('SP-API down'); return { amazonFulfillmentOrderId: `FO-${randomUUID()}`, raw: {} } },
    getFulfillmentOrder: async () => ({ status: opts.status ?? 'COMPLETE', raw: {} }),
    cancelFulfillmentOrder: async () => ({ raw: {} }),
  })

  it('K1-1. a warehouse take ignores FBA holds and an FBA release ignores warehouse holds', async () => {
    const p = await seedProduct()
    const fbaLevel = await addFbaLevel(p.productId)
    const order = await seedOrder([{ ...p, quantity: 2 }])
    await seedOpenHold(p.stockLevelId, order, 2)
    await seedOpenHold(fbaLevel, order, 2)
    expect(await inBusiness(() => levels.consumeOpenOrder({ orderId: order, actor: 'test', side: 'warehouse' }))).toBe(1)
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    expect(await level(p.productId, fbaId)).toEqual({ quantity: 10, reserved: 2, available: 8 })
    expect(await inBusiness(() => levels.releaseOpenOrder({ orderId: order, actor: 'test', side: 'warehouse' }))).toBe(0)
    expect(await inBusiness(() => levels.releaseOpenOrder({ orderId: order, actor: 'test', side: 'fba' }))).toBe(1)
    expect(await level(p.productId, fbaId)).toEqual({ quantity: 10, reserved: 0, available: 10 })
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
  })

  it('K1-2. an FBA hold is never satisfied by the warehouse hold; a warehouse re-read reuses the FBA hold', async () => {
    const p = await seedProduct()
    await addFbaLevel(p.productId)
    const order = await seedOrder([{ ...p, quantity: 2 }])
    const own = await reserve(order, p.productId, 2)
    const fba = await reserve(order, p.productId, 2, fbaId)
    expect(fba.id).not.toBe(own.id)
    expect(await level(p.productId, fbaId)).toEqual({ quantity: 10, reserved: 2, available: 8 })
    await inBusiness(() => levels.releaseOpenOrder({ orderId: order, actor: 'test', side: 'warehouse' }))
    // The order now sits at FBA: a re-read of the channel order holds nothing at the warehouse.
    expect((await reserve(order, p.productId, 2)).id).toBe(fba.id)
    expect(await level(p.productId)).toEqual({ quantity: 10, reserved: 0, available: 10 })
  })

  it('K1-3. MCF for an order the warehouse holds: an FBA hold is made, the warehouse hold given back, COMPLETE takes FBA once', async () => {
    const p = await seedProduct()
    await addFbaLevel(p.productId)
    const order = await seedOrder([{ ...p, quantity: 2 }])
    await reserve(order, p.productId, 2)
    const adapter = mcfAdapter()
    const shipment = await inBusiness(() => mcf.createMCFShipment(adapter, { orderId: order }))
    expect(await level(p.productId)).toEqual({ quantity: 10, reserved: 0, available: 10 })
    expect(await level(p.productId, fbaId)).toEqual({ quantity: 10, reserved: 2, available: 8 })
    await inBusiness(() => mcf.syncMCFStatus(adapter, shipment.amazonFulfillmentOrderId))
    expect(await level(p.productId, fbaId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    expect(await level(p.productId)).toEqual({ quantity: 10, reserved: 0, available: 10 })
    expect(await inBusiness(() => levels.consumeOpenOrder({ orderId: order, actor: 'test', side: 'fba' }))).toBe(0)
    await reconcile()
    expect(await taken(order)).toBe(2)
  })

  it('K1-4. an MCF failure releases only its own FBA hold: the warehouse hold stays; an MCF cancel holds the warehouse again', async () => {
    const p = await seedProduct()
    await addFbaLevel(p.productId)
    const order = await seedOrder([{ ...p, quantity: 2 }])
    await reserve(order, p.productId, 2)
    await expect(inBusiness(() => mcf.createMCFShipment(mcfAdapter({ failCreate: true }), { orderId: order }))).rejects.toThrow('SP-API down')
    expect(await level(p.productId)).toEqual({ quantity: 10, reserved: 2, available: 8 })
    expect(await level(p.productId, fbaId)).toEqual({ quantity: 10, reserved: 0, available: 10 })

    const adapter = mcfAdapter({ status: 'CANCELLED' })
    const shipment = await inBusiness(() => mcf.createMCFShipment(adapter, { orderId: order }))
    expect(await level(p.productId)).toEqual({ quantity: 10, reserved: 0, available: 10 })
    await inBusiness(() => mcf.syncMCFStatus(adapter, shipment.amazonFulfillmentOrderId))
    expect(await level(p.productId, fbaId)).toEqual({ quantity: 10, reserved: 0, available: 10 })
    expect(await level(p.productId)).toEqual({ quantity: 10, reserved: 2, available: 8 })
  })

  it('K1-5. an eBay import take, then MCF: the take is given back once and COMPLETE takes FBA once', async () => {
    const p = await seedProduct()
    await addFbaLevel(p.productId)
    const order = await seedOrder([{ ...p, quantity: 2 }])
    await takeAtImport(order, p.productId, 2)
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    const adapter = mcfAdapter()
    const shipment = await inBusiness(() => mcf.createMCFShipment(adapter, { orderId: order }))
    expect(await level(p.productId)).toEqual({ quantity: 10, reserved: 0, available: 10 })
    await inBusiness(() => mcf.syncMCFStatus(adapter, shipment.amazonFulfillmentOrderId))
    expect(await level(p.productId, fbaId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    expect(await level(p.productId)).toEqual({ quantity: 10, reserved: 0, available: 10 })
    expect(await givenBack(order)).toBe(2)
    expect(await inBusiness(() => levels.consumeOpenOrder({ orderId: order, actor: 'test', side: 'fba' }))).toBe(0)
    expect(await taken(order)).toBe(2)
  })

  it('K1-6. an eBay import take, then a later hold and a "shipped" read: the units are taken once', async () => {
    const p = await seedProduct()
    const order = await seedOrder([{ ...p, quantity: 2 }])
    await takeAtImport(order, p.productId, 2)
    // A later read holds the line (the old hold check saw no taken hold) and a shipped read consumes it.
    await seedOpenHold(p.stockLevelId, order, 2)
    expect(await consume(order)).toBe(0)
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    await seedOpenHold(p.stockLevelId, order, 2)
    const shipped = await inBusiness(() => database.client.$transaction((tx) => levels.takeShippedUnitsInTx(tx, { orderId: order, shipped: new Map([[p.productId, 2]]), actor: 'test' })))
    expect(shipped.taken).toBe(0)
    // The channel says shipped: the hourly reconcile settles the hold, and gives it back (nothing is owed).
    await q(`UPDATE "Order" SET status='SHIPPED' WHERE id=$1`, [order])
    await reconcile()
    expect((await holds(order)).map((h) => h.state)).toEqual(['released', 'released'])
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    expect(await taken(order)).toBe(0)
    expect(await inBusiness(() => levels.orderStillOwes(order, p.productId))).toBe(0)
  })

  // K2 (G8) — the Amazon FBM take runs on EVERY "shipped" read that still finds open holds, not only on the first move
  // to SHIPPED. No reconcile runs in these arms: the read alone must settle the holds.
  it('K2-1. an order already SHIPPED here (Orders bulk): the next Amazon "shipped" read takes its hold, and re-reads take nothing more', async () => {
    const p = await seedProduct()
    const amazonId = `AMZ-${randomUUID()}`, lines = [{ sku: p.sku, quantity: 2 }]
    const order = await amazonRead(amazonId, 'unshipped', lines)
    expect(await level(p.productId)).toEqual({ quantity: 10, reserved: 2, available: 8 })
    await q(`UPDATE "Order" SET status='SHIPPED' WHERE id=$1`, [order.id]) // marked shipped locally first
    await amazonRead(amazonId, 'shipped', lines)
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    await amazonRead(amazonId, 'shipped', lines)
    await amazonRead(amazonId, 'delivered', lines)
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    expect(await taken(order.id)).toBe(2)
    expect((await holds(order.id)).map(({ quantity, state }) => ({ quantity, state }))).toEqual([{ quantity: 2, state: 'consumed' }])
  })

  it('K2-2. the first "shipped" read fails to take: the next read takes it, and two more re-reads take it once', async () => {
    const p = await seedProduct()
    const amazonId = `AMZ-${randomUUID()}`, lines = [{ sku: p.sku, quantity: 2 }]
    await amazonRead(amazonId, 'unshipped', lines)
    vi.mocked(levels.consumeOpenOrder).mockRejectedValueOnce(new Error('connection reset'))
    const order = await amazonRead(amazonId, 'shipped', lines)
    expect(vi.mocked(levels.consumeOpenOrder)).toHaveBeenCalledTimes(1) // positive control: the take was tried and failed
    expect(order.status).toBe('SHIPPED')
    expect(await level(p.productId)).toEqual({ quantity: 10, reserved: 2, available: 8 })
    await amazonRead(amazonId, 'shipped', lines)
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    await amazonRead(amazonId, 'shipped', lines)
    await amazonRead(amazonId, 'shipped', lines)
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    expect(await taken(order.id)).toBe(2)
    expect(vi.mocked(levels.consumeOpenOrder).mock.calls.every(([args]) => args.side === 'warehouse')).toBe(true)
  })

  it('K2-3. a "shipped" FBM read takes only warehouse holds: an FBA hold of the order is left for MCF', async () => {
    const p = await seedProduct()
    const fbaLevel = await addFbaLevel(p.productId)
    const amazonId = `AMZ-${randomUUID()}`, lines = [{ sku: p.sku, quantity: 2 }]
    const order = await amazonRead(amazonId, 'unshipped', lines)
    await seedOpenHold(fbaLevel, order.id, 1)
    await q(`UPDATE "Order" SET status='SHIPPED' WHERE id=$1`, [order.id])
    await amazonRead(amazonId, 'shipped', lines)
    await amazonRead(amazonId, 'shipped', lines)
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    expect(await level(p.productId, fbaId)).toEqual({ quantity: 10, reserved: 1, available: 9 })
    expect((await holds(order.id)).map((h) => h.state).sort()).toEqual(['consumed', 'open'])
    expect(await taken(order.id)).toBe(2)
  })

  it('K2-4. imported SHIPPED while short: nothing taken, never negative; once stock arrives the next "shipped" read takes it once', async () => {
    await ensureOwner()
    const p = await seedProduct(mainId, 1)
    const amazonId = `AMZ-${randomUUID()}`, lines = [{ sku: p.sku, quantity: 2 }]
    const order = await amazonRead(amazonId, 'shipped', lines)
    await amazonRead(amazonId, 'shipped', lines)
    expect(await holds(order.id)).toEqual([])
    expect(await level(p.productId)).toEqual({ quantity: 1, reserved: 0, available: 1 })
    expect(await fbmShortfall(order.id)).toEqual([{ productId: p.productId, sku: p.sku, need: 2, have: 1 }])
    await restock(p.productId, 5)
    await amazonRead(amazonId, 'shipped', lines)
    expect(await level(p.productId)).toEqual({ quantity: 4, reserved: 0, available: 4 })
    await amazonRead(amazonId, 'shipped', lines)
    await amazonRead(amazonId, 'delivered', lines)
    expect(await level(p.productId)).toEqual({ quantity: 4, reserved: 0, available: 4 })
    expect(await taken(order.id)).toBe(2)
    expect(await shortfallNotices(order.id)).toHaveLength(1)
  })
})
