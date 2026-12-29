/**
 * "Push now" of Stock › Push health (`POST /api/listings/bulk-action`, action `resync`) and "Resync" of the drift panel
 * (`POST /api/dashboard/stock-drift/:id/resync`).
 *
 * 🔴 WHAT THIS GUARDS. The action only wrote `syncStatus: PENDING` on the listing: no outbound row, and nothing reads that
 * state. The page said "Resync queued" and no number ever went out. Now each listing that may send gets ONE stock row (the
 * number counted now, never the price), and each one that may not is named with its reason. The drift panel did queue, but it
 * stored the product's gross count (units held for orders included) and asked no hold.
 *
 * A disposable PostgreSQL (PGlite), the routes through Fastify; every queued row through the REAL dispatcher with a fake
 * Shopify call that records. No channel is called. Every id and SKU is invented.
 */
import { randomUUID } from 'node:crypto'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any, shopify: [] as Array<{ listing: string | undefined; work: any }> }))
vi.mock('@nexus/database', async (importOriginal) => {
  const { formulaDatabase } = await import('../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { ...await importOriginal<any>(), default: state.db.client, prisma: state.db.client }
})
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []) }
  return { addJobSafely: vi.fn(async () => null), outboundSyncQueue: null, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue, queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() }, redis: { connection: null } }
})
vi.mock('../services/listing-events.service.js', () => ({ publishListingEvent: vi.fn(), subscribeListingEvents: vi.fn() }))
vi.mock('../services/shopify/listing-write.service.js', () => ({
  syncShopifyLinkedListing: vi.fn(async (row: any, _account: string, work: unknown) => { state.shopify.push({ listing: row.channelListing?.id, work }); return 'ok' }),
}))

import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

const A = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const scoped = <T>(work: () => Promise<T>) => withWorkspace(A, work)
let app: FastifyInstance
const id: Record<string, string> = {}

const product = async (sku: string, counted: number | null, reserved = 0, extra: Record<string, unknown> = {}) => {
  const p = await prisma.product.create({ data: { sku, name: `Test ${sku}`, basePrice: 10, totalStock: counted ?? 0, ...extra } as never })
  if (counted !== null) await prisma.stockLevel.create({ data: { locationId: id.warehouse, productId: p.id, quantity: counted, reserved, available: counted - reserved } as never })
  return p.id
}
/** A live Shopify listing showing 7, of a product with 7 counted (a new one unless `productId` names it). */
const listing = (data: Record<string, unknown> = {}) => scoped(async () => (await prisma.channelListing.create({ data: {
  productId: data.productId ?? await product(`TEST-PUSH-${randomUUID().slice(0, 8)}`, 7), channel: 'SHOPIFY', marketplace: 'GLOBAL', region: 'GLOBAL', channelMarket: `SHOPIFY_GLOBAL_${randomUUID().slice(0, 6)}`, listingStatus: 'ACTIVE', isPublished: true,
  externalListingId: '900', quantity: 7, price: 10, channelConnectionId: id.shop, platformAttributes: { variantId: '1', inventoryItemId: '2', shopifyProductId: '3' }, ...data,
} as never })).id)
const read = (listingId: string) => scoped(() => prisma.channelListing.findUniqueOrThrow({ where: { id: listingId } }))
const rows = (listingId?: string) => scoped(() => prisma.outboundSyncQueue.findMany({ where: { ...(listingId ? { channelListingId: listingId } : {}), syncStatus: 'PENDING' } }))
const post = (listingIds: string[], extra: Record<string, unknown> = {}) => app.inject({ method: 'POST', url: '/api/listings/bulk-action', payload: { action: 'resync', listingIds, ...extra } })
/** The press, and the answer the page polls until the job is done. */
async function pushNow(listingIds: string[]) {
  const res = await post(listingIds)
  expect(res.statusCode, res.body).toBe(202)
  expect(res.json()).toMatchObject({ jobId: expect.any(String), status: 'QUEUED', total: listingIds.length })
  for (let i = 0; i < 400; i++) {
    const job = (await app.inject(`/api/listings/bulk-action/${res.json().jobId}`)).json()
    if (['COMPLETED', 'FAILED', 'PARTIALLY_COMPLETED'].includes(job.status)) return job
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error('the job did not finish')
}
const dispatchAll = () => scoped(async () => {
  const { OutboundSyncService } = await import('../services/outbound-sync.service.js')
  await prisma.outboundSyncQueue.updateMany({ data: { holdUntil: null } })
  await new OutboundSyncService().processPendingSyncs()
})

beforeAll(async () => {
  await scoped(async () => {
    id.warehouse = (await prisma.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'MAIN', name: 'Main' } as never })).id
    id.seven = await product('TEST-PUSH-7', 7)
    id.held = await product('TEST-PUSH-HELD', 10, 4)
    id.uncounted = await product('TEST-PUSH-NONE', null)
    id.fba = await product('TEST-PUSH-FBA', 5, 0, { fulfillmentMethod: 'FBA' })
    const account = async (channelType: string) => (await prisma.channelConnection.create({ data: { channelType, accountLabel: `${channelType} test`, externalAccountId: randomUUID(), isActive: true, isPrimary: true, authStatus: 'connected' } as never })).id
    id.shop = await account('SHOPIFY'); id.amazon = await account('AMAZON'); id.ebay = await account('EBAY')
    for (const [channel, code] of [['SHOPIFY', 'GLOBAL'], ['AMAZON', 'IT'], ['EBAY', 'IT']]) await prisma.marketplace.create({ data: { channel, code, name: code, region: 'EU', currency: 'EUR', language: 'it', languages: ['it'] } as never })
  })
  app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => { Object.assign(request, { __rbacResolved: { isOwner: true, permissions: new Set<string>() } }); withWorkspace(A, done) })
  await app.register((await import('./listings-syndication.routes.js')).listingsSyndicationRoutes, { prefix: '/api' })
  await app.register((await import('./dashboard.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await state.db?.close() }, 60_000)
beforeEach(async () => {
  state.shopify = []
  vi.stubEnv('NEXUS_ENABLE_SHOPIFY_PUBLISH', 'true'); vi.stubEnv('SHOPIFY_PUBLISH_MODE', 'live')
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('no network in this test') }))
  await scoped(async () => { await prisma.outboundSyncQueue.deleteMany({}); await prisma.sharedListingMembership.deleteMany({}); await prisma.channelListing.deleteMany({}) })
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

describe('Push now (Stock › Push health)', () => {
  it('🔴 the stock number really goes to the shop, and the price does not', async () => {
    const lid = await listing()
    expect(await pushNow([lid])).toMatchObject({ status: 'COMPLETED', succeeded: 1, failed: 0, errors: [] })
    expect((await rows(lid)).map((r) => [r.syncType, r.channelConnectionId])).toEqual([['QUANTITY_UPDATE', id.shop]])
    await dispatchAll()
    expect(state.shopify).toEqual([{ listing: lid, work: { quantity: 7 } }])
  })

  it('🔴 a listing that holds an old number sends the counted one, and Nexus shows it: held units are not promised', async () => {
    const lid = await listing({ productId: id.held, quantity: 2 })
    const before = await read(lid)
    await pushNow([lid])
    expect(await read(lid)).toMatchObject({ quantity: 6, masterQuantity: 10, version: before.version + 1, lastSyncStatus: 'PENDING' })
    await dispatchAll()
    expect(state.shopify).toEqual([{ listing: lid, work: { quantity: 6 } }])
  })

  it('🔴 what may not go is never "queued": each listing by its reason, and no row of it', async () => {
    const good = await listing()
    const paused = await listing({ syncPaused: true })
    const closed = await listing({ offerClosedAt: new Date() })
    const draft = await listing({ listingStatus: 'DRAFT', isPublished: false, externalListingId: null })
    const uncounted = await listing({ productId: id.uncounted, quantity: 4 })
    const fba = await listing({ productId: id.fba, channel: 'AMAZON', marketplace: 'IT', region: 'IT', channelMarket: 'AMAZON_IT', fulfillmentMethod: 'FBA', channelConnectionId: id.amazon })
    const ids = [good, paused, closed, draft, uncounted, fba, 'gone']
    const job = await pushNow(ids)
    expect(job).toMatchObject({ status: 'PARTIALLY_COMPLETED', succeeded: 1, failed: 6 })
    const why = new Map(job.errors.map((e: { listingId: string; reason: string }) => [e.listingId, e.reason]))
    expect(why.get(paused)).toMatch(/paused/); expect(why.get(closed)).toMatch(/Inactive|paused/); expect(why.get(draft)).toMatch(/draft/i)
    expect(why.get(uncounted)).toMatch(/never counted/); expect(why.get(fba)).toMatch(/FBA/); expect(why.get('gone')).toMatch(/not here any more/)
    expect((await rows()).map((r) => r.channelListingId)).toEqual([good])
    // A listing that sends nothing does not read "Pending" for ever.
    expect((await read(paused)).lastSyncStatus).not.toBe('PENDING')
  })

  it('the question reads the same answer and changes nothing', async () => {
    const good = await listing({ productId: id.held, quantity: 2 }); const paused = await listing({ syncPaused: true })
    const res = await post([good, paused, 'gone'], { dryRun: true })
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json()).toMatchObject({
      totals: { stock: 1, prices: 0 }, missing: ['gone'],
      lines: [{ channelListingId: good, sku: 'TEST-PUSH-HELD', stockWas: 2, stock: { sends: true, value: 6 }, price: { sends: false, reason: null } }, { channelListingId: paused, stock: { sends: false, reason: expect.stringMatching(/paused/) } }],
    })
    expect(await rows()).toEqual([])
    expect(await read(good)).toMatchObject({ quantity: 2 })
    expect(await scoped(() => prisma.bulkActionJob.count({ where: { targetProductIds: { has: 'gone' }, status: 'QUEUED' } }))).toBe(0)
  })

  it('only this action can be asked first: any other with dryRun is refused, never run', async () => {
    const lid = await listing()
    const res = await app.inject({ method: 'POST', url: '/api/listings/bulk-action', payload: { action: 'set-price', listingIds: [lid], payload: { price: 1 }, dryRun: true } })
    expect(res.statusCode).toBe(400)
    expect(Number((await read(lid)).price)).toBe(10)
  })

  it('two presses, one number: the waiting row is replaced', async () => {
    const lid = await listing()
    await pushNow([lid]); await pushNow([lid])
    expect(await rows(lid)).toHaveLength(1)
  })

  it('250 listings go in parts; the job counts every one', async () => {
    const ids: string[] = []
    for (let i = 0; i < 250; i++) ids.push(await listing({ externalListingId: String(1000 + i) }))
    expect(await pushNow(ids)).toMatchObject({ total: 250, processed: 250, succeeded: 250, failed: 0 })
    expect(await rows()).toHaveLength(250)
  }, 120_000)
})

describe('an eBay item of the shared stock', () => {
  const shared = (data: Record<string, unknown>) => scoped(() => prisma.sharedListingMembership.create({ data: { marketplace: 'IT', sku: 'TEST-PUSH-7', itemId: '5500', parentSku: 'P', productId: id.seven, variationSpecifics: {}, status: 'ACTIVE', channelConnectionId: id.ebay, ...data } as never }))
  const ebay = () => listing({ productId: id.seven, channel: 'EBAY', marketplace: 'IT', region: 'IT', channelMarket: 'EBAY_IT', externalListingId: '5500', channelConnectionId: id.ebay, platformAttributes: {} })

  it('the same number: queued, marked as asked for by a person, so the sender does not leave it to the shared stock', async () => {
    await shared({}); const lid = await ebay()
    expect(await pushNow([lid])).toMatchObject({ succeeded: 1 })
    expect((await rows(lid))[0].payload).toMatchObject({ source: 'STOCK_PUSH_NOW', quantity: 7 })
  })

  it('excluded from the shared stock, or a number of its own there: not overwritten, and said', async () => {
    const lid = await ebay()
    await shared({ followPool: false })
    expect((await pushNow([lid])).errors).toEqual([{ listingId: lid, reason: expect.stringMatching(/left out of the shared stock/) }])
    await scoped(() => prisma.sharedListingMembership.updateMany({ data: { followPool: true, pinnedQuantity: 3 } }))
    expect((await pushNow([lid])).errors).toEqual([{ listingId: lid, reason: expect.stringMatching(/own number there \(3\)/) }])
    expect(await rows()).toEqual([])
  })
})

describe('Resync of the drift panel', () => {
  const resync = (listingId: string) => app.inject({ method: 'POST', url: `/api/dashboard/stock-drift/${listingId}/resync`, payload: { kind: 'quantity' } })

  it('🔴 sends what may be sold (10 counted, 4 held: 6), not the gross count', async () => {
    const lid = await listing({ productId: id.held, quantity: 2, masterQuantity: 10 })
    const res = await resync(lid)
    expect(res.json()).toEqual({ success: true, kind: 'quantity', newValue: 6 })
    expect((await read(lid)).quantity).toBe(6)
    expect((await rows(lid)).map((r) => [r.syncType, r.channelConnectionId, (r.payload as any).quantity])).toEqual([['QUANTITY_UPDATE', id.shop, 6]])
  })

  it('🔴 a paused listing: refused with its reason, nothing queued, its number untouched', async () => {
    const lid = await listing({ quantity: 2, masterQuantity: 7, syncPaused: true })
    const res = await resync(lid)
    expect(res.statusCode).toBe(409)
    expect(res.json().error).toMatch(/paused/)
    expect(await rows()).toEqual([])
    expect((await read(lid)).quantity).toBe(2)
  })
})
