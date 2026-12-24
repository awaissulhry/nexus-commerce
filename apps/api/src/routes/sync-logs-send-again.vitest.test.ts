/**
 * "Send again" of the listing window in Sync Logs (`POST /api/sync-logs/failing-listings/retry`).
 *
 * 🔴 WHAT THIS GUARDS. The button wrote FULL_SYNC rows that named no listing and carried no number; the Shopify sender
 * read "no number" as 0 and could empty the shop. Each row it writes now goes through the REAL dispatcher here (only the
 * Shopify call itself is a fake that records): the number that reaches Shopify is the counted stock, never 0.
 *
 * A disposable PostgreSQL (PGlite); the route through Fastify. Every id and SKU is invented; nothing leaves the process.
 */
import { randomUUID } from 'node:crypto'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any, shopify: [] as Array<{ listing: string | undefined; work: any }> }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client, prisma: state.db.client }
})
vi.mock('../lib/queue.js', () => ({ outboundSyncQueue: null, adsSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, searchIndexQueue: null, readCacheQueue: null, redis: { connection: null }, addJobSafely: vi.fn(async () => null) }))
vi.mock('../services/shopify/listing-write.service.js', () => ({
  syncShopifyLinkedListing: vi.fn(async (row: any, _account: string, work: unknown) => { state.shopify.push({ listing: row.channelListing?.id, work }); return 'ok' }),
}))

import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

const A = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const scoped = <T>(work: () => Promise<T>) => withWorkspace(A, work)
let app: FastifyInstance
const id: Record<string, string> = {}

const listing = (data: Record<string, unknown> = {}) => scoped(async () => (await prisma.channelListing.create({ data: {
  productId: id.product, channel: 'SHOPIFY', marketplace: 'GLOBAL', region: 'GLOBAL', channelMarket: `SHOPIFY_GLOBAL_${randomUUID().slice(0, 6)}`, listingStatus: 'ERROR', isPublished: true,
  externalListingId: '900', quantity: 4, price: 10, followMasterPrice: true, channelConnectionId: id.shop,
  platformAttributes: { variantId: '1', inventoryItemId: '2', shopifyProductId: '3' }, syncRetryCount: 3, ...data,
} as never })).id)
const rowsOf = (listingId: string) => scoped(() => prisma.outboundSyncQueue.findMany({ where: { OR: [{ channelListingId: listingId }, { payload: { path: ['channelListingId'], equals: listingId } }] }, orderBy: { syncType: 'asc' } }))
const sendAgain = async (channelListingIds: string[], extra: Record<string, unknown> = {}) => {
  const res = await app.inject({ method: 'POST', url: '/api/sync-logs/failing-listings/retry', payload: { channelListingIds, ...extra } })
  return { status: res.statusCode, body: res.json() }
}
/** Each queued row through the real dispatcher. */
const dispatchAll = () => scoped(async () => {
  const { OutboundSyncService } = await import('../services/outbound-sync.service.js')
  await prisma.outboundSyncQueue.updateMany({ data: { holdUntil: null } })
  await new OutboundSyncService().processPendingSyncs()
})

beforeAll(async () => {
  await scoped(async () => {
    const location = await prisma.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'MAIN', name: 'Main' } as never })
    const product = async (sku: string, counted: number | null, extra: Record<string, unknown> = {}) => {
      const p = await prisma.product.create({ data: { sku, name: `Test ${sku}`, basePrice: 10, ...extra } as never })
      if (counted !== null) await prisma.stockLevel.create({ data: { locationId: location.id, productId: p.id, quantity: counted, reserved: 0, available: counted } as never })
      return p.id
    }
    id.product = await product('TEST-SEND-1', 4)
    id.uncounted = await product('TEST-SEND-2', null)
    id.empty = await product('TEST-SEND-3', 0)
    id.deleted = await product('TEST-SEND-4', 4, { deletedAt: new Date() })
    const account = async (channelType: string, extra: Record<string, unknown> = {}) => (await prisma.channelConnection.create({ data: { channelType, accountLabel: `${channelType} test`, externalAccountId: randomUUID(), isActive: true, isPrimary: true, authStatus: 'connected', ...extra } as never })).id
    id.shop = await account('SHOPIFY')
    id.amazon = await account('AMAZON')
    for (const [channel, code] of [['SHOPIFY', 'GLOBAL'], ['AMAZON', 'IT']]) {
      await prisma.marketplace.create({ data: { channel, code, name: code, region: 'EU', currency: 'EUR', language: 'it', languages: ['it'] } as never })
    }
  })
  const { default: routes } = await import('./sync-logs.routes.js')
  app = Fastify()
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(A, done) })
  await app.register(routes, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await state.db?.close() }, 60_000)
beforeEach(async () => {
  state.shopify = []
  vi.stubEnv('NEXUS_ENABLE_SHOPIFY_PUBLISH', 'true')
  vi.stubEnv('SHOPIFY_PUBLISH_MODE', 'live')
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('no network in this test') }))
  await scoped(async () => {
    await prisma.outboundSyncQueue.deleteMany({})
    await prisma.channelListing.deleteMany({})
    await prisma.syncChannelPolicy.deleteMany({})
    await prisma.channelConnection.updateMany({ data: { authStatus: 'connected' } })
  })
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

describe('Send again in the listing window', () => {
  it('🔴 the shop gets the counted stock and the price, never 0', async () => {
    const lid = await listing()
    expect((await sendAgain([lid])).status).toBe(200)
    await dispatchAll()
    expect(state.shopify.map((s) => s.work).filter((w) => 'quantity' in w)).toEqual([{ quantity: 4 }])
    expect(state.shopify.map((s) => s.work).filter((w) => 'price' in w)).toEqual([{ price: 10 }])
    expect(state.shopify.every((s) => s.listing === lid)).toBe(true)
  })

  it('two rows of the right kinds, each naming the listing, its account and its market', async () => {
    const lid = await listing()
    const { body } = await sendAgain([lid])
    const rows = await rowsOf(lid)
    expect(rows.map((r) => [r.syncType, r.syncStatus, r.channelListingId, r.channelConnectionId, r.targetRegion])).toEqual([
      ['PRICE_UPDATE', 'PENDING', lid, id.shop, 'GLOBAL'],
      ['QUANTITY_UPDATE', 'PENDING', lid, id.shop, 'GLOBAL'],
    ])
    expect(body.lines[0]).toMatchObject({ channelListingId: lid, sku: 'TEST-SEND-1', stock: { sends: true, value: 4 }, price: { sends: true, value: 10, currency: 'EUR' } })
    expect(body.totals).toEqual({ listings: 1, stock: 1, prices: 1, nothing: 0 })
    expect(await scoped(() => prisma.channelListing.findUnique({ where: { id: lid }, select: { syncRetryCount: true, lastSyncStatus: true } }))).toEqual({ syncRetryCount: 0, lastSyncStatus: 'PENDING' })
  })

  it('a real 0 still goes out: counted, and none left', async () => {
    const lid = await listing({ productId: id.empty, quantity: 0 })
    await sendAgain([lid])
    await dispatchAll()
    expect(state.shopify.map((s) => s.work).filter((w) => 'quantity' in w)).toEqual([{ quantity: 0 }])
  })

  it('a waiting stock row of the listing is replaced: one press or two, one number goes', async () => {
    const lid = await listing()
    await sendAgain([lid])
    await sendAgain([lid])
    await dispatchAll()
    expect(state.shopify.map((s) => s.work).filter((w) => 'quantity' in w)).toHaveLength(1)
    expect(state.shopify.map((s) => s.work).filter((w) => 'price' in w)).toHaveLength(1)
  })

  it('dryRun says what goes and queues nothing', async () => {
    const lid = await listing()
    const { body } = await sendAgain([lid], { dryRun: true })
    expect(body.totals).toEqual({ listings: 1, stock: 1, prices: 1, nothing: 0 })
    expect(await rowsOf(lid)).toEqual([])
    expect(await scoped(() => prisma.channelListing.findUnique({ where: { id: lid }, select: { syncRetryCount: true } }))).toEqual({ syncRetryCount: 3 })
  })

  it('what may not go says why, and queues nothing: paused, ended, draft, uncounted, deleted, account down, policy', async () => {
    const cases = {
      paused: await listing({ syncPaused: true }),
      closed: await listing({ offerClosedAt: new Date(), marketplace: 'IT' }),
      ended: await listing({ listingStatus: 'ENDED', marketplace: 'DE' }),
      draft: await listing({ listingStatus: 'DRAFT', isPublished: false, externalListingId: null, marketplace: 'FR' }),
      deleted: await listing({ productId: id.deleted }),
    }
    const { body } = await sendAgain(Object.values(cases))
    const by = Object.fromEntries(body.lines.map((l: any) => [Object.entries(cases).find(([, v]) => v === l.channelListingId)![0], l]))
    expect(by.paused.stock.reason).toMatch(/paused/i); expect(by.paused.price.reason).toMatch(/paused/i)
    expect(by.closed.stock.reason).toMatch(/Inactive/); expect(by.closed.price.reason).toMatch(/Inactive/)
    expect(by.ended.stock.reason).toMatch(/ended/i); expect(by.ended.price.reason).toMatch(/ended/i)
    expect(by.draft.stock.reason).toMatch(/never published/); expect(by.draft.price.reason).toMatch(/never published/)
    expect(by.deleted.stock.reason).toMatch(/deleted/); expect(by.deleted.price.reason).toMatch(/deleted/)
    expect(body.totals).toEqual({ listings: 0, stock: 0, prices: 0, nothing: 5 })
    expect(await scoped(() => prisma.outboundSyncQueue.count())).toBe(0)
    // A listing that got nothing keeps its state: it does not read "waiting".
    expect(await scoped(() => prisma.channelListing.count({ where: { syncRetryCount: 3 } }))).toBe(5)

    const uncounted = await listing({ productId: id.uncounted, quantity: 7 })
    expect((await sendAgain([uncounted])).body.lines[0]).toMatchObject({ stock: { sends: false, reason: expect.stringMatching(/never counted/) }, price: { sends: true } })

    const lid = await listing({ marketplace: 'ES' })
    await scoped(() => prisma.syncChannelPolicy.create({ data: { channel: 'SHOPIFY', marketplace: 'ES', pushesPaused: true } as never }))
    expect((await sendAgain([lid])).body.lines[0].stock).toMatchObject({ sends: false, reason: expect.stringMatching(/paused/) })
    await scoped(() => prisma.channelConnection.updateMany({ data: { authStatus: 'needs_reauth' } }))
    expect((await sendAgain([lid])).body.lines[0]).toMatchObject({ stock: { sends: false, reason: expect.stringMatching(/sign-in of this account ended/) }, price: { sends: false } })
  })

  it('an FBA listing gets its price and never a quantity', async () => {
    const lid = await listing({ channel: 'AMAZON', marketplace: 'IT', region: 'IT', channelMarket: 'AMAZON_IT', fulfillmentMethod: 'FBA', channelConnectionId: id.amazon, platformAttributes: {} })
    const { body } = await sendAgain([lid])
    expect(body.lines[0]).toMatchObject({ stock: { sends: false, reason: 'Amazon counts FBA stock itself. Nexus never sends it.' }, price: { sends: true, value: 10 } })
    expect((await rowsOf(lid)).map((r) => r.syncType)).toEqual(['PRICE_UPDATE'])
  })

  it('no list of listings: refused; a whole colour is never taken', async () => {
    await listing()
    for (const payload of [{ channel: 'SHOPIFY', marketplace: 'GLOBAL', buckets: ['red'] }, {}, { channelListingIds: [] }, { channelListingIds: Array.from({ length: 201 }, () => 'x') }]) {
      const res = await app.inject({ method: 'POST', url: '/api/sync-logs/failing-listings/retry', payload })
      expect(res.statusCode).toBe(400)
    }
    expect(await scoped(() => prisma.outboundSyncQueue.count())).toBe(0)
  })
})
