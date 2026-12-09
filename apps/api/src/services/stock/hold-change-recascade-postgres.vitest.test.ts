/**
 * K3 (Outbound redesign, G6; closes Stock #9 "Etsy recascade") — every hold change re-pushes the listing
 * quantities of its products, ONCE per product, AFTER the transaction that changed the hold committed.
 *
 * A hold changes `available` (what following listings advertise) but runs no stock movement, so no cascade
 * ran: eBay, Shopify and Etsy kept advertising held units until the next movement or the drift heal. The one
 * place is stock-level.service (`recascadeHeldProducts`, run by `afterOrderHoldsCommit` and the wrappers that
 * own their transactions; it runs in the background, so a caller never waits on another writer's lock). These arms hold it to the real ledger, the real cascade and the real queue rows:
 * a hold made, re-read, given back, settled by a cancellation, given back by a capped consume, and a person's
 * hold on the stock page; several holds in one transaction re-push each product once; a rolled-back hold
 * re-pushes nothing; an Amazon FBA listing is never pushed; a person's hold that Stock W2-1 re-advertises in its own
 * transaction is not pushed a second time.
 *
 * 🔴 Needs a MULTI-CONNECTION PostgreSQL ("after the commit" is checked from a second connection). Without one
 * the suite SKIPS. From the repo root: `node scripts/run-real-postgres-tests.mjs` (registered). Only the BullMQ
 * adds and the display caches are faked; nothing calls a channel.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
const seen = vi.hoisted(() => ({ calls: [] as Array<{ productId: string; reason: string | undefined; committedHolds: number }>, pending: [] as Array<Promise<unknown>> }))

vi.mock('../../db.js', () => ({
  default: new Proxy({} as Record<string, unknown>, {
    get: (_t, property) => (database.client as unknown as Record<string, unknown>)[property as string],
  }),
}))
// The real recascade, observed: each call records what ANOTHER connection sees of the product's open holds at
// that moment — a call made inside the hold's transaction would see fewer than the hold that triggered it.
vi.mock('../stock-movement.service.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../stock-movement.service.js')>()
  return {
    ...real,
    recascadeProduct: vi.fn((productId: string, opts?: Parameters<typeof real.recascadeProduct>[1]) => {
      const work = (async () => {
        const rows = await database.pool.query(`SELECT count(*)::int AS n FROM "StockReservation" r JOIN "StockLevel" l ON l.id = r."stockLevelId" WHERE l."productId" = $1 AND r."releasedAt" IS NULL AND r."consumedAt" IS NULL`, [productId])
        seen.calls.push({ productId, reason: opts?.reason, committedHolds: rows.rows[0].n })
        return real.recascadeProduct(productId, opts)
      })()
      seen.pending.push(work)
      return work
    }),
  }
})
// Post-commit BullMQ adds must not reach a real Redis; the arms read the adds from this mock.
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

const WS = 'nexus_legacy_workspace'
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const inBusiness = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: WS, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const q = async <T = Record<string, any>>(sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows as T[]

describe.skipIf(!concurrentDatabaseUrl())(`K3 — every hold change re-pushes its products' listing quantities, once, after commit (needs ${CONCURRENT_PG_ENV})`, () => {
  let levels: typeof import('../stock-level.service.js')
  let holdsPage: typeof import('./stock-hold.service.js')
  let queue: typeof import('../../lib/queue.js')
  let mainId = ''

  /** A product with 10 units at IT-MAIN, listed on eBay, Etsy and Shopify (all following) and Amazon FBA (fixed). */
  const seedProduct = async () => {
    const productId = randomUUID(), sku = `K3-${productId.slice(0, 8)}`
    await q(`INSERT INTO "Product" (id,"workspaceId",sku,name,"basePrice","totalStock","updatedAt") VALUES ($1,$2,$3,$3,10,10,now())`, [productId, WS, sku])
    await q(`INSERT INTO "StockLevel" (id,"workspaceId","locationId","productId",quantity,reserved,available,"lastUpdatedAt") VALUES ($1,$2,$3,$4,10,0,10,now())`, [randomUUID(), WS, mainId, productId])
    const listings: Record<string, string> = {}
    for (const [name, channel, marketplace, extra] of [
      ['ebay', 'EBAY', 'IT', {}], ['etsy', 'ETSY', 'GLOBAL', {}], ['shopify', 'SHOPIFY', 'GLOBAL', {}],
      ['fba', 'AMAZON', 'IT', { followMasterQuantity: false, quantityOverride: 4, fulfillmentMethod: 'FBA' }],
    ] as const) {
      const id = randomUUID()
      const cols = { id, workspaceId: WS, productId, channel, marketplace, region: marketplace, channelMarket: `${channel}_${marketplace}`, listingStatus: 'ACTIVE', externalListingId: `ext-${id.slice(0, 8)}`, quantity: name === 'fba' ? 4 : 10, updatedAt: new Date(), ...extra }
      const keys = Object.keys(cols)
      await q(`INSERT INTO "ChannelListing" (${keys.map((k) => `"${k}"`).join(',')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(',')})`, Object.values(cols))
      listings[name] = id
    }
    return { productId, sku, listings }
  }
  const seedOrder = async (lines: Array<{ productId: string; sku: string; quantity: number }>) => {
    const id = randomUUID()
    await q(`INSERT INTO "Order" (id,"workspaceId",channel,"channelOrderId","totalPrice","customerName","customerEmail","shippingAddress","updatedAt")
      VALUES ($1,$2,'ETSY',$1,20,'Buyer','buyer@example.test',$3::jsonb,now())`,
      [id, WS, JSON.stringify({ name: 'Buyer', addressLine1: 'Via Roma 1', city: 'Rimini', postalCode: '47921', countryCode: 'IT' })])
    for (const [i, line] of lines.entries()) {
      await q(`INSERT INTO "OrderItem" (id,"workspaceId","orderId","productId",sku,quantity,price,"externalLineItemId","updatedAt") VALUES ($1,$2,$3,$4,$5,$6,10,$7,now())`,
        [randomUUID(), WS, id, line.productId, line.sku, line.quantity, `${id}-${i}`])
    }
    return id
  }
  /** The newest pending quantity push per listing of a product (what each channel will receive). */
  const pushes = async (productId: string) => Object.fromEntries((await q<{ channel: string; quantity: number }>(
    `SELECT DISTINCT ON (l.channel) l.channel, (o.payload->>'quantity')::int AS quantity FROM "OutboundSyncQueue" o JOIN "ChannelListing" l ON l.id = o."channelListingId"
     WHERE l."productId" = $1 AND o."syncType" = 'QUANTITY_UPDATE' AND o."syncStatus" = 'PENDING' ORDER BY l.channel, o."createdAt" DESC`, [productId])).map((r) => [r.channel, r.quantity]))
  const pushRows = async (productId: string) => Number((await q(`SELECT count(*)::int AS n FROM "OutboundSyncQueue" o JOIN "ChannelListing" l ON l.id = o."channelListingId" WHERE l."productId" = $1`, [productId]))[0].n)
  const listed = async (listingId: string) => (await q<{ quantity: number }>(`SELECT quantity FROM "ChannelListing" WHERE id = $1`, [listingId]))[0].quantity
  /** The re-pushes run in the background: wait until every one started (one product after another) has ended. */
  const drain = async () => {
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, 50))
      if (seen.pending.length === 0) return
      await Promise.all(seen.pending.splice(0))
    }
  }
  /** A hold change in the business, then its background re-pushes awaited. */
  const act = async <T>(work: () => Promise<T>) => { const out = await inBusiness(work); await drain(); return out }
  const callsFor = (productId: string) => seen.calls.filter((c) => c.productId === productId)
  const enqueued = (productId: string) => vi.mocked(queue.addJobSafely).mock.calls.filter((c) => (c[2] as { productId?: string })?.productId === productId && (c[2] as { syncType?: string }).syncType === 'QUANTITY_UPDATE')

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 12 })
    await q(`ALTER TABLE "StockLevel" ADD CONSTRAINT "StockLevel_available_invariant" CHECK ("available" = "quantity" - "reserved")`)
    mainId = randomUUID()
    await q(`INSERT INTO "StockLocation" (id,"workspaceId",type,code,name,"updatedAt") VALUES ($1,$2,'WAREHOUSE','IT-MAIN','Main',now())`, [mainId, WS])
    levels = await import('../stock-level.service.js')
    holdsPage = await import('./stock-hold.service.js')
    queue = await import('../../lib/queue.js')
  }, 180_000)

  afterAll(async () => {
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  beforeEach(() => { vi.clearAllMocks(); seen.calls.length = 0; seen.pending.length = 0 })

  it('1. an order hold re-pushes eBay, Etsy and Shopify once, after its commit, on the instant lane; FBA is never pushed', async () => {
    const p = await seedProduct()
    const order = await seedOrder([{ ...p, quantity: 3 }])
    await act(() => levels.reserveOpenOrder({ orderId: order, productId: p.productId, locationId: mainId, quantity: 3, actor: 'test' }))
    expect(callsFor(p.productId)).toEqual([{ productId: p.productId, reason: 'ORDER_PLACED', committedHolds: 1 }])
    expect(await pushes(p.productId)).toEqual({ EBAY: 7, ETSY: 7, SHOPIFY: 7 })
    expect(await listed(p.listings.etsy)).toBe(7)
    expect(await listed(p.listings.fba)).toBe(4)
    // Each queued row handed to the instant lane after the commit.
    expect(enqueued(p.productId)).toHaveLength(3)
  })

  it('2. a re-read of a held order changes no hold and re-pushes nothing', async () => {
    const p = await seedProduct()
    const order = await seedOrder([{ ...p, quantity: 3 }])
    const reserve = () => act(() => levels.reserveOpenOrder({ orderId: order, productId: p.productId, locationId: mainId, quantity: 3, actor: 'test' }))
    await reserve()
    const rows = await pushRows(p.productId)
    seen.calls.length = 0
    await reserve()
    expect(callsFor(p.productId)).toEqual([])
    expect(await pushRows(p.productId)).toBe(rows)
  })

  it('3. many holds in ONE transaction re-push each product once, with the final number', async () => {
    const p = await seedProduct(), r = await seedProduct()
    const orders = [await seedOrder([{ ...p, quantity: 1 }]), await seedOrder([{ ...p, quantity: 2 }]), await seedOrder([{ ...r, quantity: 4 }])]
    const after = await inBusiness(() => database.client.$transaction(async (tx) => {
      const all = levels.nothingAfter()
      await tx.$executeRaw`SELECT nexus_lock_order_stock(${[p.productId, r.productId].sort()}::text[])`
      for (const [orderId, productId, quantity] of [[orders[0], p.productId, 1], [orders[1], p.productId, 2], [orders[2], r.productId, 4]] as const) {
        levels.addAfter(all, (await levels.reserveOpenOrderInTx(tx, { orderId, productId, locationId: mainId, quantity, actor: 'test' })).after)
      }
      return all
    }))
    await drain()
    expect(seen.calls).toEqual([]) // nothing inside the transaction
    await act(() => levels.afterOrderHoldsCommit(after))
    expect(callsFor(p.productId)).toEqual([{ productId: p.productId, reason: 'ORDER_PLACED', committedHolds: 2 }])
    expect(callsFor(r.productId)).toEqual([{ productId: r.productId, reason: 'ORDER_PLACED', committedHolds: 1 }])
    expect(await pushes(p.productId)).toEqual({ EBAY: 7, ETSY: 7, SHOPIFY: 7 })
    expect(await pushes(r.productId)).toEqual({ EBAY: 6, ETSY: 6, SHOPIFY: 6 })
  })

  it('4. a rolled-back hold re-pushes nothing (in a caller\'s transaction, and a refused hold)', async () => {
    const p = await seedProduct()
    const order = await seedOrder([{ ...p, quantity: 3 }])
    await expect(inBusiness(() => database.client.$transaction(async (tx) => {
      const held = await levels.reserveOpenOrderInTx(tx, { orderId: order, productId: p.productId, locationId: mainId, quantity: 3, actor: 'test' })
      expect(held.after.heldProducts.has(p.productId)).toBe(true) // the hold was made, then the writer failed
      throw new Error('writer failed after the hold')
    }))).rejects.toThrow('writer failed after the hold')
    // A hold the stock cannot cover is refused before anything is written.
    await expect(act(() => levels.reserveOpenOrder({ orderId: order, productId: p.productId, locationId: mainId, quantity: 11, actor: 'test' }))).rejects.toThrow()
    expect(seen.calls).toEqual([])
    expect(await pushRows(p.productId)).toBe(0)
    expect(enqueued(p.productId)).toEqual([])
    expect(await listed(p.listings.ebay)).toBe(10)
  })

  it('5. an order\'s holds given back (releaseOpenOrder) re-push once with the freed units', async () => {
    const p = await seedProduct()
    const order = await seedOrder([{ ...p, quantity: 3 }])
    await act(() => levels.reserveOpenOrder({ orderId: order, productId: p.productId, locationId: mainId, quantity: 3, actor: 'test' }))
    seen.calls.length = 0
    expect(await act(() => levels.releaseOpenOrder({ orderId: order, actor: 'test' }))).toBe(1)
    expect(callsFor(p.productId)).toEqual([{ productId: p.productId, reason: 'ORDER_PLACED', committedHolds: 0 }])
    expect(await pushes(p.productId)).toEqual({ EBAY: 10, ETSY: 10, SHOPIFY: 10 })
    // A second release finds nothing to give back: no re-push.
    seen.calls.length = 0
    await act(() => levels.releaseOpenOrder({ orderId: order, actor: 'test' }))
    expect(seen.calls).toEqual([])
  })

  it('6. a cancellation settled in the caller\'s transaction (Etsy, reconcile) re-pushes after afterOrderHoldsCommit', async () => {
    const p = await seedProduct()
    const order = await seedOrder([{ ...p, quantity: 2 }])
    await act(() => levels.reserveOpenOrder({ orderId: order, productId: p.productId, locationId: mainId, quantity: 2, actor: 'test' }))
    seen.calls.length = 0
    const settled = await inBusiness(() => database.client.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT nexus_lock_order_stock(${[p.productId]}::text[], ${order})`
      return levels.settleOrderHoldsInTx(tx, { orderId: order, actor: 'test', shipped: null })
    }))
    expect(settled.released).toBe(1)
    await drain()
    expect(seen.calls).toEqual([])
    await act(() => levels.afterOrderHoldsCommit(settled.after))
    expect(callsFor(p.productId)).toEqual([{ productId: p.productId, reason: 'ORDER_PLACED', committedHolds: 0 }])
    expect(await pushes(p.productId)).toEqual({ EBAY: 10, ETSY: 10, SHOPIFY: 10 })
  })

  it('7. a consume that takes stock lets its movement push; a consume that only gives a hold back re-pushes', async () => {
    const p = await seedProduct()
    const order = await seedOrder([{ ...p, quantity: 2 }])
    await act(() => levels.reserveOpenOrder({ orderId: order, productId: p.productId, locationId: mainId, quantity: 2, actor: 'test' }))
    seen.calls.length = 0
    await act(() => levels.consumeOpenOrder({ orderId: order, actor: 'test' }))
    expect(seen.calls).toEqual([]) // the RESERVATION_CONSUMED movement cascaded on the settled numbers
    expect(await pushes(p.productId)).toEqual({ EBAY: 8, ETSY: 8, SHOPIFY: 8 })
    // A stale hold on an order that owes nothing more: the capped consume gives it back without a movement.
    const stale = randomUUID()
    const level = (await q<{ id: string }>(`SELECT id FROM "StockLevel" WHERE "productId" = $1`, [p.productId]))[0].id
    await q(`INSERT INTO "StockReservation" (id,"workspaceId","stockLevelId",quantity,"orderId",reason,kind,"expiresAt") VALUES ($1,$2,$3,2,$4,'OPEN_ORDER','HARD',now() + interval '1 year')`, [stale, WS, level, order])
    await q(`UPDATE "StockLevel" SET reserved = reserved + 2, available = available - 2 WHERE id = $1`, [level])
    await act(() => levels.consumeOpenOrder({ orderId: order, actor: 'test' }))
    expect((await q(`SELECT "releasedAt" IS NOT NULL AS released FROM "StockReservation" WHERE id = $1`, [stale]))[0].released).toBe(true)
    expect(callsFor(p.productId)).toEqual([{ productId: p.productId, reason: 'ORDER_PLACED', committedHolds: 0 }])
    expect(await pushes(p.productId)).toEqual({ EBAY: 8, ETSY: 8, SHOPIFY: 8 })
  })

  it('8. a person\'s hold: placed and partly released in-transaction (Stock W2-1), released whole after commit (K3); each pushed once', async () => {
    const p = await seedProduct()
    // Stock W2-1 places the hold and re-advertises in the hold's own transaction: no second, after-commit re-push.
    const hold = await act(() => holdsPage.placeHold({ productId: p.productId, locationId: mainId, quantity: 4, reason: 'MANUAL_HOLD', actor: 'person' }))
    expect(callsFor(p.productId)).toEqual([])
    expect(await pushes(p.productId)).toEqual({ EBAY: 6, ETSY: 6, SHOPIFY: 6 })
    expect(enqueued(p.productId)).toHaveLength(3)
    vi.mocked(queue.addJobSafely).mockClear()
    const part = await act(() => holdsPage.releaseHoldUnits(hold.id, { quantity: 1, actor: 'person' }))
    expect(callsFor(p.productId)).toEqual([])
    expect(await pushes(p.productId)).toEqual({ EBAY: 7, ETSY: 7, SHOPIFY: 7 })
    expect(enqueued(p.productId)).toHaveLength(3)
    vi.mocked(queue.addJobSafely).mockClear()
    // The stock page's whole release goes through releaseReservation: one re-push after its commit, manual grace.
    await act(() => holdsPage.releaseHold(part.remaining!.id, { actor: 'person' }))
    expect(callsFor(p.productId)).toEqual([{ productId: p.productId, reason: 'MANUAL_ADJUSTMENT', committedHolds: 0 }])
    expect(await pushes(p.productId)).toEqual({ EBAY: 10, ETSY: 10, SHOPIFY: 10 })
    expect(enqueued(p.productId)).toHaveLength(3)
  })
})
