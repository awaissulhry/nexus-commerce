/**
 * Set Follow, Pin and Buffer use the number of the warehouses that feed THIS listing (ISR v2, 2026-12-15).
 *
 * 🔴 WHAT THIS GUARDS. The two quantity primitives added up every warehouse of the product, while the Stock sync page,
 * the cascade and the send limit count only the warehouses that feed the listing (its own list, its market's list, else
 * the routes). The page said 6, the listing was stored at 10 and 10 was queued; the send step lowered it, but the stored
 * 10 stayed, and a later Pin fixed it. Now each listing's number is `resolveIntendedQuantity` over `loadSyncLedgers`,
 * as everywhere else. Every case below is compared with what the page reads (`computeRows`).
 *
 * The real services on PostgreSQL in-process (PGlite). Nothing is sent: the queue module is a stand-in.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any, lent: new Map<string, number>() }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client, prisma: state.db.client }
})
vi.mock('./outbound-enqueue.js', () => ({ fireOutboundJobs: vi.fn(async () => undefined), enqueueOutboundRowsInstant: vi.fn(async () => undefined) }))
vi.mock('../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, addJobSafely: vi.fn() }))
vi.mock('./product-read-cache.service.js', async (original) => ({ ...await original<object>(), productReadCacheService: { refresh: vi.fn(async () => undefined), refreshMany: vi.fn(async () => undefined), refreshInTransaction: vi.fn(async () => undefined) } }))
// Door 1 (another business's stock): the lender's rows, per product of this test.
vi.mock('./stock-pool/pool-doors.js', async (original) => ({
  ...await original<object>(),
  poolLevels: vi.fn(async (_db: unknown, ids: string[]) => new Map(ids.filter((id) => state.lent.has(id)).map((id) => [id, [{
    grantId: 'grant', ownerWorkspaceId: 'lender', locationId: 'lent-wh', locationCode: 'LENT-WH', quantity: state.lent.get(id)!, reserved: 0, available: state.lent.get(id)!,
  }]]))),
}))
vi.mock('./stock-movement.service.js', async (original) => ({ ...await original<object>(), recascadeAfterSyncControlChange: vi.fn(async () => ({ ok: 0, noLedger: 0, failed: 0, heldPricesSent: 0 })) }))

import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { setFollowMasterQuantity, setStockBuffer } from './follow-master.service.js'
import { applyStockMovement } from './stock-movement.service.js'
import { computeRows, runSyncControlAction } from './stock/sync-control-actions.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const test = (name: string, work: () => Promise<void>) => it(name, () => scoped(work), 60_000)

const account: Record<string, string> = {}
const loc: Record<string, string> = {}
beforeAll(() => scoped(async () => {
  for (const channel of ['AMAZON', 'EBAY', 'SHOPIFY'] as const) {
    account[channel] = (await prisma.channelConnection.create({ data: { channelType: channel, accountLabel: `routed-${channel}`, isActive: true, isPrimary: true } as never })).id
  }
  const wh = async (code: string, syncRoutes: string[]) => { loc[code] = (await prisma.stockLocation.create({ data: { code, name: code, type: 'WAREHOUSE', syncRoutes } as never })).id }
  await wh('MAIN', [])                       // feeds everything
  await wh('SIDE', ['AMAZON', 'EBAY'])       // does not feed Shopify
  await wh('ITONLY', ['AMAZON:IT'])          // feeds one Amazon market
  loc.FBA = (await prisma.stockLocation.create({ data: { code: 'AMAZON-EU-FBA', name: 'FBA', type: 'AMAZON_FBA' } as never })).id
}), 180_000)
afterAll(async () => { await state.db?.close() }, 60_000)

type Seed = { channel?: string; market?: string; quantity?: number | null; pinned?: number; buffer?: number; paused?: boolean; closed?: boolean; fba?: boolean; from?: string[] }
async function seed(sku: string, stock: Record<string, number>, listings: Seed[]) {
  const p = await prisma.product.create({ data: { sku, name: sku, basePrice: 10, status: 'ACTIVE', totalStock: 0 } })
  for (const [code, n] of Object.entries(stock)) await prisma.stockLevel.create({ data: { productId: p.id, locationId: loc[code], quantity: n, available: n } })
  const ids: string[] = []
  for (const l of listings) {
    const channel = l.channel ?? 'SHOPIFY', market = l.market ?? (channel === 'SHOPIFY' ? 'GLOBAL' : 'IT')
    ids.push((await prisma.channelListing.create({ data: {
      productId: p.id, channel, marketplace: market, region: market, channelMarket: `${channel}_${market}`, channelConnectionId: account[channel], aliasKey: '',
      listingStatus: 'ACTIVE', isPublished: true, externalListingId: `X-${sku}-${channel}-${market}`, price: 10, fulfillmentMethod: l.fba ? 'FBA' : 'FBM',
      quantity: l.pinned ?? (l.quantity === undefined ? 1 : l.quantity), quantityOverride: l.pinned ?? null, followMasterQuantity: l.pinned === undefined,
      stockBuffer: l.buffer ?? 0, syncPaused: l.paused ?? false, offerClosedAt: l.closed ? new Date() : null, sourceLocationCodes: l.from ?? [],
    } as never })).id)
  }
  return { productId: p.id, ids }
}
const stored = (id: string) => prisma.channelListing.findUniqueOrThrow({ where: { id }, select: { quantity: true, quantityOverride: true, followMasterQuantity: true, stockBuffer: true, lastSyncStatus: true } })
const queued = async (id: string) => (await prisma.outboundSyncQueue.findMany({ where: { channelListingId: id, syncStatus: 'PENDING' } })).map((r) => (r.payload as { quantity?: number }).quantity)
const shown = async (productId: string, channel: string, market?: string) => (await computeRows()).find((r) => r.productId === productId && r.channel === channel && (!market || r.marketplace === market))!
const follow = (productId: string, channel: string, on = true) => setFollowMasterQuantity({ productIds: [productId], channel: channel as never, markets: 'ALL', follow: on })
const buffer = (productId: string, channel: string, n: number) => setStockBuffer({ productIds: [productId], channel: channel as never, markets: 'ALL', buffer: n })
const target = (productId: string, channel: string, marketplace: string) => ({ productId, channel, marketplace, channelConnectionId: account[channel], aliasKey: '' })

describe('Set Follow', () => {
  test('🔴 a warehouse that does not feed the channel is not counted: stored, queued and shown are one number', async () => {
    const { productId, ids: [shopify, ebay] } = await seed('R-FOLLOW', { MAIN: 6, SIDE: 4 }, [{ pinned: 0 }, { channel: 'EBAY', pinned: 0 }])
    await follow(productId, 'SHOPIFY'); await follow(productId, 'EBAY')
    expect(await stored(shopify)).toMatchObject({ quantity: 6, quantityOverride: null, followMasterQuantity: true, lastSyncStatus: 'PENDING' })
    expect(await queued(shopify)).toEqual([6])
    expect((await shown(productId, 'SHOPIFY')).intendedQty).toBe(6)
    // Control: both warehouses feed eBay.
    expect(await stored(ebay)).toMatchObject({ quantity: 10 })
    expect(await queued(ebay)).toEqual([10])
  })
  test("🔴 the listing's own \"Sells from\" list and the market's list decide, as in the cascade", async () => {
    const own = await seed('R-OWN', { MAIN: 6, SIDE: 4 }, [{ channel: 'EBAY', pinned: 0, from: ['SIDE'] }])
    await follow(own.productId, 'EBAY')
    expect(await stored(own.ids[0])).toMatchObject({ quantity: 4 })
    const policy = await prisma.syncChannelPolicy.create({ data: { channel: 'EBAY', marketplace: 'IT', sourceLocationCodes: ['MAIN'] } as never })
    try {
      const market = await seed('R-MARKET', { MAIN: 6, SIDE: 4 }, [{ channel: 'EBAY', pinned: 0 }])
      await follow(market.productId, 'EBAY')
      expect(await stored(market.ids[0])).toMatchObject({ quantity: 6 })
      expect(await queued(market.ids[0])).toEqual([6])
    } finally { await prisma.syncChannelPolicy.delete({ where: { id: policy.id } }) }
  })
  test('🔴 no warehouse feeds it: it follows, keeps its number, nothing is queued, and the answer says why', async () => {
    for (const [sku, stock] of [['R-NOROUTE', { SIDE: 4 }], ['R-UNCOUNTED', {}]] as const) {
      const { productId, ids: [id] } = await seed(sku, stock, [{ pinned: 3 }])
      const r = await follow(productId, 'SHOPIFY')
      expect(await stored(id), sku).toMatchObject({ quantity: 3, quantityOverride: null, followMasterQuantity: true, lastSyncStatus: null })
      expect(await queued(id), sku).toEqual([])
      expect(r, sku).toMatchObject({ updated: 1, notCounted: 1, results: [{ action: 'FOLLOW', quantity: 3, notCounted: true }] })
      expect((await shown(productId, 'SHOPIFY')).mode, sku).toBe('UNCOUNTED')
    }
  })
  test('🔴 no warehouse feeds it and it never had a number: no 0 is made up', async () => {
    const { productId, ids: [id] } = await seed('R-NULL', { SIDE: 4 }, [{ quantity: null }])
    await follow(productId, 'SHOPIFY')
    await buffer(productId, 'SHOPIFY', 2)
    expect(await stored(id)).toMatchObject({ quantity: null, stockBuffer: 2 })
    expect(await queued(id)).toEqual([])
    // Nothing to fix, so a Pin leaves it as it is and says so.
    expect(await follow(productId, 'SHOPIFY', false)).toMatchObject({ updated: 0, unchanged: 1, notCounted: 1 })
    expect(await stored(id)).toMatchObject({ quantity: null, quantityOverride: null, followMasterQuantity: true })
    expect(await queued(id)).toEqual([])
  })
  test('a warehouse that feeds it and holds 0 is a real 0', async () => {
    const { productId, ids: [id] } = await seed('R-ZERO', { MAIN: 0, SIDE: 4 }, [{ pinned: 3 }])
    await follow(productId, 'SHOPIFY')
    expect(await stored(id)).toMatchObject({ quantity: 0 })
    expect(await queued(id)).toEqual([0])
  })
  test('a held or closed listing gets its own number as before; the send step holds it', async () => {
    const { productId, ids } = await seed('R-HELD', { MAIN: 6, SIDE: 4 }, [{ pinned: 2, paused: true }, { channel: 'AMAZON', market: 'IT', pinned: 2, closed: true }])
    await follow(productId, 'SHOPIFY'); await follow(productId, 'AMAZON')
    expect(await stored(ids[0])).toMatchObject({ quantity: 6, followMasterQuantity: true })
    expect(await stored(ids[1])).toMatchObject({ quantity: 10, followMasterQuantity: true })
    expect((await shown(productId, 'SHOPIFY')).mode).toBe('PAUSED')
    expect((await shown(productId, 'AMAZON')).mode).toBe('CLOSED')
  })
  test('FBA: nothing is written, whatever the routes say', async () => {
    const { productId, ids: [id] } = await seed('R-FBA', { MAIN: 6, FBA: 12 }, [{ channel: 'AMAZON', quantity: 12, fba: true }])
    for (const r of [await follow(productId, 'AMAZON'), await follow(productId, 'AMAZON', false), await buffer(productId, 'AMAZON', 3)]) expect(r).toMatchObject({ updated: 0, skippedFba: 1 })
    expect(await stored(id)).toMatchObject({ quantity: 12, followMasterQuantity: true, stockBuffer: 0 })
    expect(await queued(id)).toEqual([])
  })
})

describe('Zero & Pin', () => {
  test('🔴 an FBM row of a product with units at Amazon: 0 updated, 1 skipped, nothing queued; Hold still works', async () => {
    const { productId, ids: [id] } = await seed('R-ZERO-FBA', { MAIN: 6, FBA: 12 }, [{ channel: 'AMAZON', market: 'DE', quantity: 6 }])
    const listings = [target(productId, 'AMAZON', 'DE')]
    for (const action of ['ZERO_PIN', 'FOLLOW', 'PIN', 'BUFFER']) {
      const r = await runSyncControlAction({ action, buffer: 1, listings } as never, 'test')
      expect(r, action).toMatchObject({ status: 200, body: { updated: 0, skippedFba: 1 } })
    }
    expect(await stored(id)).toMatchObject({ quantity: 6, quantityOverride: null, followMasterQuantity: true, stockBuffer: 0 })
    expect(await queued(id)).toEqual([])
    expect(await shown(productId, 'AMAZON')).toMatchObject({ mode: 'FOLLOW', amazonManaged: true })
    expect((await runSyncControlAction({ action: 'PAUSE', listings } as never, 'test')).body).toMatchObject({ updated: 1, skippedFba: 0 })
  })
  test('the EU window does not ask for markets that Amazon manages', async () => {
    const { productId, ids } = await seed('R-ZERO-FBA-EU', { MAIN: 6, FBA: 12 }, [{ channel: 'AMAZON', market: 'DE', quantity: 6 }, { channel: 'AMAZON', market: 'IT', quantity: 6 }])
    const r = await runSyncControlAction({ action: 'ZERO_PIN', listings: [target(productId, 'AMAZON', 'DE')] } as never, 'test')
    expect(r).toMatchObject({ status: 200, body: { updated: 0, skippedFba: 1 } })
    for (const id of ids) expect(await queued(id)).toEqual([])
  })
  test('a product with no units at Amazon is zeroed and pinned as before', async () => {
    const { productId, ids: [id] } = await seed('R-ZERO-FBM', { MAIN: 6 }, [{ channel: 'AMAZON', market: 'DE', quantity: 6 }])
    const r = await runSyncControlAction({ action: 'ZERO_PIN', listings: [target(productId, 'AMAZON', 'DE')] } as never, 'test')
    expect(r.body).toMatchObject({ updated: 1, skippedFba: 0 })
    expect(await stored(id)).toMatchObject({ quantity: 0, quantityOverride: 0 })
    expect(await shown(productId, 'AMAZON')).not.toHaveProperty('amazonManaged')
  })
})

describe('Buffer', () => {
  test('🔴 the routed units less the buffer, stored, queued and shown', async () => {
    const { productId, ids: [id] } = await seed('R-BUFFER', { MAIN: 6, SIDE: 4 }, [{ quantity: 6 }])
    await buffer(productId, 'SHOPIFY', 1)
    expect(await stored(id)).toMatchObject({ quantity: 5, stockBuffer: 1 })
    expect(await queued(id)).toEqual([5])
    expect((await shown(productId, 'SHOPIFY')).intendedQty).toBe(5)
  })
  test('🔴 no warehouse feeds it: the buffer is kept, the number stays, nothing is queued', async () => {
    const { productId, ids: [id] } = await seed('R-BUFFER-NONE', { SIDE: 4 }, [{ quantity: 3 }])
    const r = await buffer(productId, 'SHOPIFY', 1)
    expect(await stored(id)).toMatchObject({ quantity: 3, stockBuffer: 1 })
    expect(await queued(id)).toEqual([])
    expect(r).toMatchObject({ updated: 1, notCounted: 1 })
  })
  test('a fixed number does not move', async () => {
    const { productId, ids: [id] } = await seed('R-BUFFER-PIN', { MAIN: 6, SIDE: 4 }, [{ pinned: 8 }])
    await buffer(productId, 'SHOPIFY', 1)
    expect(await stored(id)).toMatchObject({ quantity: 8, quantityOverride: 8, stockBuffer: 1 })
    expect(await queued(id)).toEqual([])
  })
})

describe('Pin without a number', () => {
  test('🔴 fixes the number the page shows, also over a wrong number an older Follow stored', async () => {
    const { productId, ids: [id] } = await seed('R-PIN', { MAIN: 6, SIDE: 4 }, [{ quantity: 10 }])
    expect((await shown(productId, 'SHOPIFY')).intendedQty).toBe(6)
    await follow(productId, 'SHOPIFY', false)
    expect(await stored(id)).toMatchObject({ quantity: 6, quantityOverride: 6, followMasterQuantity: false })
    expect(await queued(id)).toEqual([6])
    expect((await shown(productId, 'SHOPIFY')).intendedQty).toBe(6)
  })
  test('never raises a number: a stored number below the routed units stays', async () => {
    const { productId, ids: [id] } = await seed('R-PIN-LOW', { MAIN: 6, SIDE: 4 }, [{ quantity: 3 }])
    await follow(productId, 'SHOPIFY', false)
    expect(await stored(id)).toMatchObject({ quantity: 3, quantityOverride: 3 })
  })
  test('after Set Follow it is the routed number', async () => {
    const { productId, ids: [id] } = await seed('R-PIN-AFTER', { MAIN: 6, SIDE: 4 }, [{ pinned: 0 }])
    await follow(productId, 'SHOPIFY'); await follow(productId, 'SHOPIFY', false)
    expect(await stored(id)).toMatchObject({ quantity: 6, quantityOverride: 6, followMasterQuantity: false })
  })
  test('a held listing, a listing of a held channel, an uncounted one and a fixed one keep the number they have', async () => {
    const held = await seed('R-PIN-HELD', { MAIN: 6, SIDE: 4 }, [{ quantity: 3, paused: true }])
    await follow(held.productId, 'SHOPIFY', false)
    expect(await stored(held.ids[0])).toMatchObject({ quantity: 3, quantityOverride: 3 })
    const none = await seed('R-PIN-NONE', { SIDE: 4 }, [{ quantity: 3 }])
    await follow(none.productId, 'SHOPIFY', false)
    expect(await stored(none.ids[0])).toMatchObject({ quantity: 3, quantityOverride: 3 })
    const pinned = await seed('R-PIN-PINNED', { MAIN: 6, SIDE: 4 }, [{ pinned: 8 }])
    expect(await follow(pinned.productId, 'SHOPIFY', false)).toMatchObject({ unchanged: 1, updated: 0 })
    const policy = await prisma.syncChannelPolicy.create({ data: { channel: 'SHOPIFY', marketplace: '*', pushesPaused: true } as never })
    try {
      const p = await seed('R-PIN-POLICY', { MAIN: 6, SIDE: 4 }, [{ quantity: 3 }])
      await follow(p.productId, 'SHOPIFY', false)
      expect(await stored(p.ids[0])).toMatchObject({ quantity: 3, quantityOverride: 3 })
    } finally { await prisma.syncChannelPolicy.delete({ where: { id: policy.id } }) }
  })
  test('a typed number is fixed as typed, also above the routed units', async () => {
    const { productId, ids: [id] } = await seed('R-PIN-TYPED', { MAIN: 6, SIDE: 4 }, [{ quantity: 6 }])
    await setFollowMasterQuantity({ productIds: [productId], channel: 'SHOPIFY' as never, markets: 'ALL', follow: false, pinQuantity: 9 })
    expect(await stored(id)).toMatchObject({ quantity: 9, quantityOverride: 9 })
  })
  test('the old flat file saves the typed number in the row first: that number is fixed', async () => {
    const { productId, ids: [id] } = await seed('R-PIN-FILE', { MAIN: 6, SIDE: 4 }, [{ quantity: 9 }])
    await setFollowMasterQuantity({ productIds: [productId], channel: 'SHOPIFY' as never, markets: 'ALL', follow: false, pinStored: true })
    expect(await stored(id)).toMatchObject({ quantity: 9, quantityOverride: 9 })
  })
})

describe('shared stock', () => {
  const pooled = async (sku: string, units: number | null, listings: Seed[], own: Record<string, number> = {}) => {
    const s = await seed(sku, own, listings)
    await state.db.db.transaction(async (c: any) => {
      await c.query('SET LOCAL session_replication_role = replica')
      await c.query(`INSERT INTO "StockPoolLink" ("workspaceId", id, "grantId", "productId", "sourceProductId", sku, status, "endedAt", "endedReason", "updatedAt") VALUES ($1, $2, 'grant', $3, 'theirs', $5, $4, CASE WHEN $4 = 'ended' THEN now() END, CASE WHEN $4 = 'ended' THEN 'test' END, now())`, [LEGACY_WORKSPACE_ID, `link-${sku}`, s.productId, units === null ? 'ended' : 'active', sku])
    })
    if (units !== null) state.lent.set(s.productId, units)
    return s
  }
  test("a pooled product follows the lender's rows everywhere; its own list of warehouses is not used", async () => {
    const { productId, ids } = await pooled('R-POOL', 7, [{ quantity: 1, from: ['MAIN'] }], { MAIN: 2 })
    await follow(productId, 'SHOPIFY')
    expect(await stored(ids[0])).toMatchObject({ quantity: 7 })
    await buffer(productId, 'SHOPIFY', 2)
    expect(await stored(ids[0])).toMatchObject({ quantity: 5 })
  })
  test('a product that left a pool and was never counted is a known 0', async () => {
    const { productId, ids } = await pooled('R-LEFT', null, [{ quantity: 7 }])
    await follow(productId, 'SHOPIFY')
    expect(await stored(ids[0])).toMatchObject({ quantity: 0 })
    expect(await queued(ids[0])).toEqual([0])
  })
  test('a shared eBay variant eBay never got a number for is not fixed at a made-up 0', async () => {
    const { productId } = await seed('R-SHARED', { MAIN: 6, SIDE: 4 }, [])
    const none = await seed('R-SHARED-NONE', {}, [])
    const member = (id: string, sku: string, itemId: string, last: number | null) => prisma.sharedListingMembership.create({ data: {
      productId: id, sku, itemId, marketplace: 'IT', parentSku: 'R-P', variationSpecifics: {}, status: 'ACTIVE', lastQtyPushed: last, channelConnectionId: account.EBAY } as never })
    const [known, sent, unknown] = [await member(productId, 'R-SHARED', '1', null), await member(productId, 'R-SHARED', '2', 4), await member(none.productId, 'R-SHARED-NONE', '3', null)]
    const r = await runSyncControlAction({ action: 'PIN', memberships: [known, sent, unknown].map((m) => ({ itemId: m.itemId, marketplace: 'IT', sku: m.sku })) } as never, 'test')
    expect(r.body, JSON.stringify(r.body)).toMatchObject({ updated: 2, notCounted: 1 })
    const pin = async (id: string) => (await prisma.sharedListingMembership.findUniqueOrThrow({ where: { id } })).pinnedQuantity
    expect([await pin(known.id), await pin(sent.id), await pin(unknown.id)]).toEqual([10, 4, null])
  })
})

describe('Amazon EU: one number for all EU markets', () => {
  const eu = (markets: string[], rows: Seed = {}) => markets.map((market) => ({ channel: 'AMAZON', market, ...rows }))
  test('🔴 Pin on the whole group fixes one number, read from the same rule the guard reads', async () => {
    const { productId, ids } = await seed('R-EU', { MAIN: 6 }, [{ channel: 'AMAZON', market: 'IT', quantity: 10 }, { channel: 'AMAZON', market: 'DE', quantity: 6 }])
    const r = await runSyncControlAction({ action: 'PIN', listings: [target(productId, 'AMAZON', 'IT'), target(productId, 'AMAZON', 'DE')] } as never, 'test')
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    for (const id of ids) expect(await stored(id)).toMatchObject({ quantity: 6, quantityOverride: 6 })
  })
  test('🔴 two EU markets fed by different warehouses: refused with the reason, nothing is written', async () => {
    const { productId, ids } = await seed('R-EU-APART', { MAIN: 6, ITONLY: 4 }, eu(['IT', 'DE'], { pinned: 2 }))
    const body = { listings: [target(productId, 'AMAZON', 'IT'), target(productId, 'AMAZON', 'DE')] }
    for (const extra of [{}, { expandEuAligned: true }]) {
      const r = await runSyncControlAction({ action: 'FOLLOW', ...body, ...extra } as never, 'test')
      expect(r.status).toBe(409)
      expect(r.body).not.toHaveProperty('euExpandRequired')
      expect((r.body as { error: string }).error).toMatch(/R-EU-APART: follow the pool from different warehouses \((?=.*IT from ITONLY \+ MAIN)(?=.*DE from MAIN).*"Sells from".*Nothing was changed/)
    }
    for (const id of ids) { expect(await stored(id)).toMatchObject({ quantity: 2, followMasterQuantity: false }); expect(await queued(id)).toEqual([]) }
  })
  test('one market of a group still asks once for the true scope', async () => {
    const { productId } = await seed('R-EU-ASK', { MAIN: 6 }, eu(['IT', 'DE'], { pinned: 2 }))
    const r = await runSyncControlAction({ action: 'FOLLOW', listings: [target(productId, 'AMAZON', 'IT')] } as never, 'test')
    expect(r).toMatchObject({ status: 409, body: { euExpandRequired: true, addedRowCount: 1 } })
  })
})

test('the answer of the page names the listings no warehouse feeds', async () => {
  const { productId } = await seed('R-WORDS', { SIDE: 4 }, [{ pinned: 3 }])
  const r = await runSyncControlAction({ action: 'FOLLOW', listings: [target(productId, 'SHOPIFY', 'GLOBAL')] } as never, 'test')
  expect(r).toMatchObject({ status: 200, body: { updated: 1, notCounted: 1 } })
})

test('the cascade and Set Follow give every listing the same number', async () => {
  const { productId, ids } = await seed('R-SAME', { MAIN: 6, SIDE: 4, ITONLY: 5 }, [{ quantity: 1, buffer: 1 }, { channel: 'EBAY', quantity: 1 }, { channel: 'AMAZON', market: 'IT', quantity: 1 }, { channel: 'AMAZON', market: 'UK', quantity: 1 }])
  await applyStockMovement({ productId, locationId: loc.MAIN, change: 1, reason: 'MANUAL_ADJUSTMENT', actor: 'test' })
  const cascade = await Promise.all(ids.map(async (id) => (await stored(id)).quantity))
  await prisma.channelListing.updateMany({ where: { productId }, data: { quantity: 99, quantityOverride: 99, followMasterQuantity: false } })
  for (const channel of ['SHOPIFY', 'EBAY', 'AMAZON']) await follow(productId, channel)
  expect(await Promise.all(ids.map(async (id) => (await stored(id)).quantity))).toEqual(cascade)
  expect(cascade).toEqual([6, 11, 16, 7 + 4])
})
