/**
 * P1.4 — the Shopify queue sends a LINKED listing's change through the row's own account, on the
 * 2026-07 GraphQL module (services/shopify/listing-write.service.ts), never with the env credentials of
 * the old REST 2024-01 path. A row with no destination, or a row that names another shop than its
 * listing's, is refused with 0 calls. Both queue loaders load the listing (the native lane and the
 * account check read it). The Shopify publish mode is `live`; `fetch` records any direct call.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  listingAccount: 'conn-B' as string | null,
  listingQuantity: 7 as number | null,
  listingStatus: 'ACTIVE' as string,
  warehouse: 50,
  sent: [] as Array<{ accountId: string; work: any; row?: any }>,
  alias: null as null | { sku: string | null; productId: string },
  fail: null as string | null,
  queueFindUnique: vi.fn(async (_args: any) => null),
  queueFindMany: vi.fn(async (_args: any) => []),
  native: vi.fn(), queueUpdate: vi.fn(), claim: vi.fn(),
}))
vi.mock('../db.js', () => ({
  default: {
    outboundSyncQueue: { findUnique: h.queueFindUnique, findMany: h.queueFindMany, update:h.queueUpdate, updateMany:h.claim },
    channelListing: {
      findUnique: vi.fn(async () => ({ id: 'listing-1', channelConnectionId: h.listingAccount, stockBuffer: 0, fulfillmentMethod: 'FBM', quantity: h.listingQuantity, marketplace: 'GLOBAL', syncPaused: false, listingStatus: h.listingStatus })),
      findMany: vi.fn(async ({ where }: any) => {
        if (where?.id?.in) return where.id.in.includes('listing-1') && h.listingAccount ? [{ id: 'listing-1', channelConnectionId: h.listingAccount }] : []
        // two Shopify accounts hold P2
        if (where?.productId?.in) return where.productId.in.includes('p2') ? [{ productId: 'p2', channel: 'SHOPIFY', marketplace: 'GLOBAL', region: 'GLOBAL', channelConnectionId: 'conn-A' }, { productId: 'p2', channel: 'SHOPIFY', marketplace: 'GLOBAL', region: 'GLOBAL', channelConnectionId: 'conn-B' }] : []
        return []
      }),
    },
    // The dispatch reads ONE ledger (loadSyncLedgers, shared stock): warehouse rows carry their product and
    // location, and this business has no pool link, so the pool door is never asked.
    stockLevel: { findMany: vi.fn(async ({ where }: any) => ((where?.productId?.in ?? ['p1']).map((productId: string) => ({ productId, quantity: h.warehouse, available: h.warehouse, location: { type: 'WAREHOUSE', code: 'IT-MAIN', syncRoutes: [] } })))) },
    stockPoolLink: { findMany: vi.fn(async () => []) },
    // Step 2 — the loader reads the business's "Sells from" lists (none here).
    syncChannelPolicy: { findMany: async () => [] },
    channelPublishAttempt: { create: vi.fn(async () => ({})) },
    // S5 — an extra listing's own SKU (read only for a row with an alias).
    productListingAlias: { findUnique: vi.fn(async () => h.alias) },
    outboundApiCallLog: { create: vi.fn(async () => ({})) },
  },
}))
vi.mock('../lib/queue.js', () => ({ addJobSafely: async () => null, outboundSyncQueue: null, readCacheQueue: null, searchIndexQueue: null, redis: { connection: null } }))
vi.mock('./sync-control-policy.service.js', () => ({ loadChannelPolicies: async () => new Map(), policyFor: () => null }))
vi.mock('./connection-resolver.service.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./connection-resolver.service.js')>()),
  listActiveConnections: vi.fn(async () => [{ id: 'conn-A', channelType: 'SHOPIFY', isActive: true, isPrimary: true }, { id: 'conn-B', channelType: 'SHOPIFY', isActive: true, isPrimary: false }]),
}))
vi.mock('./shopify/listing-write.service.js', () => ({
  syncShopifyLinkedListing: vi.fn(async (row: unknown, accountId: string, work: unknown) => {
    h.sent.push({ accountId, work, row })
    if (h.fail) throw new Error(h.fail)
    return 'Shopify stock set and read back.'
  }),
}))
vi.mock('./shopify/offer-sync.service.js', () => ({ syncNativeShopifyOffer:h.native }))

import { OutboundSyncService } from './outbound-sync.service.js'

type Result = { status: string; message?: string; error?: string; errorCode?: string; retryable?: boolean }
const service = new OutboundSyncService() as unknown as { syncToShopify: (q: unknown) => Promise<Result> }
const listing = (account: string | null = 'conn-B') => ({ id: 'listing-1', channelConnectionId: account, platformAttributes: { variantId: '11', inventoryItemId: '22', shopifyProductId: '33' } })
const row = (extra: Record<string, unknown> = {}) => ({ id: 'q1', syncType: 'QUANTITY_UPDATE', channelListingId: 'listing-1', product: { id: 'p1', sku: 'SKU-1' }, channelListing: listing(), payload: { quantity: 3 }, ...extra })

beforeEach(() => {
  vi.clearAllMocks()
  h.native.mockResolvedValue('Native offer confirmed')
  h.claim.mockResolvedValue({count:1})
  h.queueFindMany.mockResolvedValue([])
  vi.stubEnv('NEXUS_ENABLE_SHOPIFY_PUBLISH', 'true')
  vi.stubEnv('SHOPIFY_PUBLISH_MODE', 'live')
  // The old path's env credentials are set: they must not be used.
  vi.stubEnv('SHOPIFY_SHOP_NAME', 'env-shop')
  vi.stubEnv('SHOPIFY_ACCESS_TOKEN', 'env-token')
  h.listingAccount = 'conn-B'; h.listingQuantity = 7; h.warehouse = 50; h.sent = []; h.fail = null; h.listingStatus = 'ACTIVE'; h.alias = null
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })))
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

describe('P1.4 — the Shopify queue: the row\'s own account, never the env credentials', () => {
  it.each(['ACCOUNT_NEEDS_SIGNIN','TOKEN_UNAVAILABLE'])('preserves native Shopify %s holds',async code=>{
    h.native.mockRejectedValue(Object.assign(new Error('Credential hold'),{code}))
    expect(await service.syncToShopify(row({channelListing:{...listing(),platformAttributes:{nexusFamilyId:'family'}}}))).toMatchObject({status:'FAILED',errorCode:code})
    expect(h.sent).toHaveLength(0)
  })
  it('resumes an auth-held native listing through its original lane',async()=>{
    const held=row({targetChannel:'SHOPIFY',syncStatus:'FAILED',retryCount:3,errorCode:'AUTH_REQUIRED',channelListing:{...listing(),platformAttributes:{nexusFamilyId:'family'}}})
    h.queueFindMany.mockImplementation(async(args:any)=>args.where.syncStatus==='FAILED' ? [{...held,channelListing:args.include.channelListing ? held.channelListing : undefined}] as any : [])
    await new OutboundSyncService().processPendingSyncs()
    expect(h.native).toHaveBeenCalledTimes(1)
    expect(h.native).toHaveBeenCalledWith(expect.objectContaining({channelListing:held.channelListing}))
    expect(h.sent).toHaveLength(0)
    expect(h.queueUpdate).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({syncStatus:'SUCCESS'})}))
  })
  it('a row for the second account is sent through the second account; no direct call with the env token', async () => {
    const r = await service.syncToShopify(row({ channelConnectionId: 'conn-B' }))
    expect(r.status).toBe('SUCCESS')
    expect(h.sent.map((s) => s.accountId)).toEqual(['conn-B'])
    expect(fetch).not.toHaveBeenCalled()
  })
  it('a row from before P1.3 (no account written): the listing\'s own account', async () => {
    await service.syncToShopify(row())
    expect(h.sent.map((s) => s.accountId)).toEqual(['conn-B'])
  })
  it('a product-only row two Shopify accounts hold: refused, terminal, 0 calls — never the primary', async () => {
    const r = await service.syncToShopify({ id: 'q2', syncType: 'QUANTITY_UPDATE', productId: 'p2', targetChannel: 'SHOPIFY', product: { id: 'p2', sku: 'SKU-2' }, channelListing: null, payload: { quantity: 3 } })
    expect(r).toMatchObject({ status: 'FAILED', errorCode: 'NO_DESTINATION_ACCOUNT', retryable: false })
    expect(h.sent).toHaveLength(0)
    expect(fetch).not.toHaveBeenCalled()
  })
  it('a row naming account A for a listing of account B: refused, terminal, 0 calls', async () => {
    const r = await service.syncToShopify(row({ channelConnectionId: 'conn-A' }))
    expect(r).toMatchObject({ status: 'FAILED', errorCode: 'WRONG_ACCOUNT_WRITE', retryable: false })
    expect(h.sent).toHaveLength(0)
  })
  it('P1.7 — the listing is ENDED on the channel: refused by the push lock, 0 calls', async () => {
    h.listingStatus = 'ENDED'
    const r = await service.syncToShopify(row({ channelConnectionId: 'conn-B' }))
    expect(r).toMatchObject({ status: 'SKIPPED', errorCode: 'PUSH_LISTING_ENDED', retryable: false })
    expect(h.sent).toHaveLength(0)
    expect(fetch).not.toHaveBeenCalled()
  })
  it('publish mode not live: skipped, 0 calls', async () => {
    vi.stubEnv('SHOPIFY_PUBLISH_MODE', 'dry-run')
    const r = await service.syncToShopify(row({ channelConnectionId: 'conn-B' }))
    expect(r.status).toBe('SKIPPED')
    expect(h.sent).toHaveLength(0)
  })
  it('a refusal from the Shopify module is the row\'s error sentence', async () => {
    h.fail = 'No reviewed Shopify stock location for SKU-1. Choose the location for this listing; none was chosen automatically.'
    const r = await service.syncToShopify(row({ channelConnectionId: 'conn-B' }))
    expect(r).toMatchObject({ status: 'FAILED', message: h.fail, error: h.fail })
  })
})

describe('P1.4 — what the queue asks the module to write', () => {
  it('stock: the listing\'s committed quantity at dispatch, not the stale payload (RT.4, moved unchanged)', async () => {
    await service.syncToShopify(row({ channelConnectionId: 'conn-B' }))
    expect(h.sent[0].work).toEqual({ quantity: 7 })
  })
  it('stock: clamped to the warehouse pool', async () => {
    h.warehouse = 4
    await service.syncToShopify(row({ channelConnectionId: 'conn-B' }))
    expect(h.sent[0].work).toEqual({ quantity: 4 })
  })
  it('price: the payload price, and no stock value', async () => {
    await service.syncToShopify(row({ channelConnectionId: 'conn-B', syncType: 'PRICE_UPDATE', payload: { price: 19.5 } }))
    expect(h.sent[0].work).toEqual({ price: 19.5 })
  })
  // Owner D2 (PE, 2026-09-26): content for a LINKED store product goes only through Publish, where the Owner sees the
  // exact change first. Before, a child row's title was written over the shared Shopify product. Skipped, 0 calls.
  it('content: a linked listing\'s content row is skipped — content goes only through Publish, 0 calls', async () => {
    const result = await service.syncToShopify(row({ channelConnectionId: 'conn-B', syncType: 'CONTENT_UPDATE', product: null, payload: { title: 'New', description: '<p>x</p>', quantity: 0 } }))
    expect(result).toMatchObject({ status: 'SKIPPED', retryable: false, message: expect.stringContaining('only through Publish') })
    expect(h.sent).toEqual([])
  })
})

describe('a stock row with no number is refused, never sent as 0', () => {
  // The row the old "Retry all" of the listing window wrote: a FULL_SYNC that names its listing only inside the payload
  // and carries no number. The lane read `payload?.quantity ?? 0`, and with no listing to read again the shop got 0.
  const unnamed = { id: 'q9', syncType: 'FULL_SYNC', targetChannel: 'SHOPIFY', channelConnectionId: 'conn-B', channelListingId: null, channelListing: null,
    product: { id: 'p1', sku: 'SKU-1' }, payload: { source: 'E.5_retry', marketplace: 'GLOBAL', channelListingId: 'listing-1' } }
  it('🔴 no number and no listing to read: refused by name, 0 calls', async () => {
    const r = await service.syncToShopify(unnamed)
    expect(r).toMatchObject({ status: 'FAILED', errorCode: 'NO_QUANTITY', retryable: false })
    expect(r.message).toMatch(/Nothing was sent to Shopify: there is no stock number for SKU-1/)
    expect(h.sent).toHaveLength(0)
  })
  it.each([null, '', 'many', Number.NaN])('a number that is not one (%s) is no number', async (quantity) => {
    expect(await service.syncToShopify({ ...unnamed, payload: { quantity } })).toMatchObject({ status: 'FAILED', errorCode: 'NO_QUANTITY' })
    expect(h.sent).toHaveLength(0)
  })
  it('a listing with no number of its own, and a row with none: refused', async () => {
    h.listingQuantity = null
    expect(await service.syncToShopify(row({ channelConnectionId: 'conn-B', payload: {} }))).toMatchObject({ status: 'FAILED', errorCode: 'NO_QUANTITY' })
    expect(h.sent).toHaveLength(0)
  })
  it('the same with the re-read switched off: refused, not 0', async () => {
    vi.stubEnv('NEXUS_SYNC_ORDERING_V2', '0')
    expect(await service.syncToShopify(row({ channelConnectionId: 'conn-B', payload: {} }))).toMatchObject({ status: 'FAILED', errorCode: 'NO_QUANTITY' })
    expect(h.sent).toHaveLength(0)
  })
  it('a row that names its listing and carries no number: the listing\'s number, as before', async () => {
    expect(await service.syncToShopify(row({ channelConnectionId: 'conn-B', payload: {} }))).toMatchObject({ status: 'SUCCESS' })
    expect(h.sent.map((s) => s.work)).toEqual([{ quantity: 7 }])
  })
  it('a real 0 still goes out: the listing\'s own, and the row\'s', async () => {
    h.listingQuantity = 0
    expect(await service.syncToShopify(row({ channelConnectionId: 'conn-B' }))).toMatchObject({ status: 'SUCCESS' })
    h.listingQuantity = null
    expect(await service.syncToShopify(row({ channelConnectionId: 'conn-B', payload: { quantity: 0 } }))).toMatchObject({ status: 'SUCCESS' })
    expect(h.sent.map((s) => s.work)).toEqual([{ quantity: 0 }, { quantity: 0 }])
  })
})

describe('P1.4 — both queue loaders load the listing', () => {
  it('processSingle', async () => {
    await new OutboundSyncService().processSingle('q-missing')
    expect(h.queueFindUnique.mock.calls[0][0].include).toMatchObject({ product: true, channelListing: true })
  })
  it('processPendingSyncs', async () => {
    await new OutboundSyncService().processPendingSyncs()
    expect(h.queueFindMany.mock.calls[0][0].include).toMatchObject({ product: true, channelListing: true })
  })
})

/**
 * S5 (per-channel SKU) — a linked listing's change names the SKU Shopify holds for THAT listing (`listingSendSku`), passed
 * to the writer as `row.sku`: its confirmed `liveChannelSku`, else the product SKU (as before). A Shopify sheet SKU not
 * yet sent — the native SKU column or an edit in the override bag — is never named; nor is an extra listing's own SKU.
 */
describe('S5 — the SKU Shopify holds for the listing', () => {
  const withListing = (facts: Record<string, unknown>, extra: Record<string, unknown> = {}) => row({ channelConnectionId: 'conn-B', channelListing: { ...listing(), ...facts }, ...extra })

  it('parity: a listing with no SKU of its own is written under its product SKU', async () => {
    expect(await service.syncToShopify(withListing({}))).toMatchObject({ status: 'SUCCESS' })
    expect(h.sent[0].row).toMatchObject({ sku: 'SKU-1', product: { sku: 'SKU-1' } })
  })
  it('parity: an edit only in the override bag (never sent) — still the product SKU', async () => {
    await service.syncToShopify(withListing({ overrideData: { listing_sku: 'SKU-1-NEXT' } }))
    expect(h.sent[0].row.sku).toBe('SKU-1')
  })
  it('🔴 an unsent sheet SKU (the native SKU column) does not block stock or price: both go under the product SKU', async () => {
    const pending = { platformAttributes: { ...listing().platformAttributes, sku: 'SKU-1-NEXT' } }
    expect(await service.syncToShopify(withListing(pending))).toMatchObject({ status: 'SUCCESS' })
    expect(await service.syncToShopify(withListing(pending, { syncType: 'PRICE_UPDATE', payload: { price: 19.5 } }))).toMatchObject({ status: 'SUCCESS' })
    expect(h.sent.map(s => [s.row.sku, s.work])).toEqual([['SKU-1', { quantity: 7 }], ['SKU-1', { price: 19.5 }]])
  })
  it('🔴 a row with no stored Shopify ids is handed the live SKU (the product SKU) to look up, never an unsent sheet SKU', async () => {
    await service.syncToShopify(withListing({ platformAttributes: { sku: 'SKU-1-NEXT' } }))
    expect(h.sent[0].row).toMatchObject({ sku: 'SKU-1', channelListing: { platformAttributes: { sku: 'SKU-1-NEXT' } } })
  })
  it('own SKU confirmed (liveChannelSku): that SKU, for stock and price alike; the wanted channelSku is not named', async () => {
    await service.syncToShopify(withListing({ liveChannelSku: 'SKU-1-LIVE', channelSku: 'SKU-1-WANT' }))
    await service.syncToShopify(withListing({ liveChannelSku: 'SKU-1-LIVE', channelSku: 'SKU-1-WANT' }, { syncType: 'PRICE_UPDATE', payload: { price: 19.5 } }))
    expect(h.sent.map(s => [s.row.sku, s.work])).toEqual([['SKU-1-LIVE', { quantity: 7 }], ['SKU-1-LIVE', { price: 19.5 }]])
  })
  it('a still-draft listing names what it named before (the product SKU), never its wanted SKU', async () => {
    await service.syncToShopify(withListing({ listingStatus: 'DRAFT', isPublished: false, externalListingId: null, channelSku: 'SKU-1-WANT' }))
    expect(h.sent[0].row.sku).toBe('SKU-1')
  })
  it('an extra listing\'s own SKU (with or without a native SKU) is not what Shopify holds: the product SKU, no extra read', async () => {
    h.alias = { sku: 'SKU-1-ALIAS', productId: 'p1' }
    await service.syncToShopify(withListing({ productId: 'p1', aliasKey: 'alias-1', aliasId: 'alias-1', platformAttributes: { ...listing().platformAttributes, sku: 'SKU-1-SHOP' } }))
    await service.syncToShopify(withListing({ productId: 'p1', aliasKey: 'alias-1', aliasId: 'alias-1' }))
    expect(h.sent.map(s => s.row.sku)).toEqual(['SKU-1', 'SKU-1'])
  })
})
