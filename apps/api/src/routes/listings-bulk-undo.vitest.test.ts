/**
 * The Undo of the listings bulk "Unfollow master" puts back only what the action changed (2026-10-13).
 *
 * 🔴 WHAT THIS GUARDS. The listings page's Undo ran "follow-master" on EVERY selected listing: one whose unfollow had
 * failed, and one that was already unfollowed before the action, were handed back to the master too — its own price
 * pin and quantity pin wiped, and the master's price and the stock sent to the channel. Now the action's job records,
 * per listing, the follow flags it changed and what they were (its answer lists those listings, `changed`), and
 * `action: "undo"` puts back exactly those flags on exactly those listings — whatever listings the caller sends.
 *
 * Real PostgreSQL in-process (PGlite), the routes through Fastify inject. Every id and SKU is invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'

const state = vi.hoisted(() => ({ db: null as any, failQuantity: new Set<string>() }))
vi.mock('@nexus/database', async (importOriginal) => {
  const { formulaDatabase } = await import('../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { ...await importOriginal<any>(), default: state.db.client, prisma: state.db.client }
})
vi.mock('../services/outbound-enqueue.js', async (importOriginal) => ({ ...await importOriginal<any>(), fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: vi.fn(async () => null) }))
vi.mock('../services/listing-events.service.js', () => ({ publishListingEvent: vi.fn(), subscribeListingEvents: vi.fn() }))
vi.mock('../services/product-event.service.js', () => ({ productEventService: { emit: vi.fn(async () => undefined), emitMany: vi.fn(), emitManyTx: vi.fn() } }))
vi.mock('../services/product-read-cache.service.js', () => ({ productReadCacheService: { refresh: vi.fn(), refreshMany: vi.fn(async () => undefined), refreshInTransaction: vi.fn() } }))
// A listing whose quantity write fails: its whole unfollow is rolled back and the job records it as failed.
vi.mock('../services/listings/listing-matrix-cell.service.js', async (importOriginal) => {
  const actual = await importOriginal<any>()
  return {
    ...actual,
    setListingQuantityFollow: vi.fn(async (input: { listingId: string }) => {
      if (state.failQuantity.has(input.listingId)) throw new Error('The quantity write failed (test).')
      return actual.setListingQuantityFollow(input)
    }),
  }
})

import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { applyListingBulkPricing, restoreBulkFollowFlags } from '../services/listings/listing-pricing-edit.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
let account = ''
let warehouse = ''
let app: ReturnType<typeof Fastify>

/** The stock every product holds in its one warehouse: what a FOLLOWING listing publishes. */
const STOCK = 12
const ALL_FOLLOW = { followMasterPrice: true, followMasterQuantity: true, followMasterTitle: true, followMasterDescription: true, followMasterImages: true, followMasterBulletPoints: true }

beforeAll(async () => {
  await scoped(async () => {
    await prisma.marketplace.create({ data: { channel: 'EBAY', code: 'DE', name: 'EBAY DE', currency: 'EUR', region: 'EU', language: 'en', languages: ['en'] } })
    account = (await prisma.channelConnection.create({ data: { channelType: 'EBAY', accountLabel: 'bulk-undo-EBAY', isActive: true, isPrimary: true } as never })).id
    warehouse = (await prisma.stockLocation.create({ data: { code: 'TEST-BULK-UNDO-WH', name: 'Bulk undo warehouse', type: 'WAREHOUSE' } })).id
  })
  const { listingsSyndicationRoutes } = await import('./listings-syndication.routes.js')
  app = Fastify()
  // The request runs in the business, by the Owner as the RBAC gate resolves him (price writes check permissions).
  app.addHook('onRequest', (request, _reply, done) => {
    Object.assign(request, { __rbacResolved: { isOwner: true, permissions: new Set<string>() } })
    withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, done)
  })
  await app.register(listingsSyndicationRoutes, { prefix: '/api' })
}, 180_000)
afterAll(async () => { await app?.close(); await state.db?.close() }, 60_000)

type Seed = { price?: { own: number }; quantity?: { own: number }; texts?: boolean }
/**
 * A product at master 10 with STOCK units, and one live eBay DE listing showing 10 and 5. It follows the master in
 * everything unless told: `price.own` pins its price, `quantity.own` its quantity, `texts: false` unfollows the rest.
 */
async function seed(id: string, s: Seed = {}) {
  await prisma.product.create({ data: { id, sku: `TEST-${id.toUpperCase()}`, name: id, basePrice: 10, totalStock: STOCK, fulfillmentMethod: 'FBM' } as never })
  await prisma.stockLevel.create({ data: { productId: id, locationId: warehouse, quantity: STOCK, available: STOCK } })
  const texts = s.texts ?? true
  return prisma.channelListing.create({ data: {
    productId: id, channel: 'EBAY', channelConnectionId: account, channelMarket: 'EBAY_DE', marketplace: 'DE', region: 'EU',
    listingStatus: 'ACTIVE', isPublished: true, externalListingId: `ITEM-${id}`, fulfillmentMethod: 'FBM',
    price: s.price?.own ?? 10, masterPrice: 10, pricingRule: 'FIXED', followMasterPrice: !s.price, priceOverride: s.price?.own ?? null,
    quantity: s.quantity?.own ?? 5, followMasterQuantity: !s.quantity, quantityOverride: s.quantity?.own ?? null,
    followMasterTitle: texts, followMasterDescription: texts, followMasterImages: texts, followMasterBulletPoints: texts,
  } as never })
}
const listing = (id: string) => scoped(() => prisma.channelListing.findUniqueOrThrow({ where: { id } }))
const queued = (channelListingId: string) => scoped(() => prisma.outboundSyncQueue.findMany({ where: { channelListingId, syncStatus: 'PENDING' }, orderBy: { createdAt: 'asc' } }))
const flags = async (id: string) => {
  const l = await listing(id)
  return Object.fromEntries(Object.keys(ALL_FOLLOW).map((flag) => [flag, (l as Record<string, unknown>)[flag]]))
}

const post = (payload: Record<string, unknown>) => scoped(async () => app.inject({ method: 'POST', url: '/api/listings/bulk-action', payload }))
async function finished(jobId: string) {
  for (let i = 0; i < 200; i++) {
    const job = await scoped(() => prisma.bulkActionJob.findUniqueOrThrow({ where: { id: jobId } }))
    if (['COMPLETED', 'FAILED', 'PARTIALLY_COMPLETED'].includes(job.status)) {
      const answer = await scoped(async () => app.inject({ method: 'GET', url: `/api/listings/bulk-action/${jobId}` }))
      return { job, answer: answer.json() }
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error('the bulk job did not finish')
}
async function run(payload: Record<string, unknown>) {
  const res = await post(payload)
  expect(res.statusCode, res.body).toBe(202)
  return { ...(await finished(res.json().jobId)), accepted: res.json() }
}

describe('POST /api/listings/bulk-action — the Undo of "unfollow-master"', () => {
  it('🔴 puts back only the listings the action changed, each flag to what it was; a failed and an already-unfollowed listing are untouched', async () => {
    const { following, unfollowed, pinnedPrice, failing } = await scoped(async () => ({
      following: await seed('undo-following'),
      unfollowed: await seed('undo-unfollowed', { price: { own: 15 }, quantity: { own: 3 }, texts: false }),
      pinnedPrice: await seed('undo-pinned-price', { price: { own: 15 } }),
      failing: await seed('undo-failing'),
    }))
    state.failQuantity.add(failing.id)
    const selection = [following.id, unfollowed.id, pinnedPrice.id, failing.id]

    const unfollow = await run({ action: 'unfollow-master', listingIds: selection })
    state.failQuantity.clear()
    expect(unfollow.job).toMatchObject({ status: 'PARTIALLY_COMPLETED', processedItems: 3, failedItems: 1 })
    // The answer names what the action changed: not the listing that failed, not the one already unfollowed.
    expect(unfollow.answer.changed).toEqual([following.id, pinnedPrice.id])
    expect(unfollow.job.rollbackData).toEqual({ followFlagsBefore: [
      { listingId: following.id, before: ALL_FOLLOW },
      { listingId: pinnedPrice.id, before: { followMasterQuantity: true, followMasterTitle: true, followMasterDescription: true, followMasterImages: true, followMasterBulletPoints: true } },
    ] })
    expect(await flags(following.id)).toEqual(Object.fromEntries(Object.keys(ALL_FOLLOW).map((flag) => [flag, false])))
    expect(await flags(failing.id)).toEqual(ALL_FOLLOW)

    // What the Undo must not touch, as it stands after the action.
    const untouched = async () => ({
      unfollowed: await listing(unfollowed.id), unfollowedQueue: await queued(unfollowed.id),
      failing: await listing(failing.id), failingQueue: await queued(failing.id),
    })
    const before = await untouched()
    const pinnedQueue = await queued(pinnedPrice.id)

    // A caller that sends the whole selection still gets only the changed listings put back.
    const undo = await run({ action: 'undo', listingIds: selection, payload: { jobId: unfollow.job.id } })
    expect(undo.accepted.total).toBe(2)
    expect(undo.job).toMatchObject({ status: 'COMPLETED', processedItems: 2, failedItems: 0, targetProductIds: [following.id, pinnedPrice.id] })

    // The following listing follows again in everything: the master's price and the stock are sent.
    expect(await flags(following.id)).toEqual(ALL_FOLLOW)
    expect(await listing(following.id)).toMatchObject({ priceOverride: null, quantity: STOCK, quantityOverride: null })
    const followingQueue = await queued(following.id)
    expect(followingQueue.filter((row) => row.syncType === 'PRICE_UPDATE').map((row) => (row.payload as { price?: number }).price)).toEqual([10])
    expect(followingQueue.filter((row) => row.syncType === 'QUANTITY_UPDATE').map((row) => (row.payload as { follow?: boolean; quantity?: number })))
      .toEqual([expect.objectContaining({ follow: true, quantity: STOCK })])

    // The listing whose price was already pinned keeps its pin: only its quantity and texts follow again.
    expect(await flags(pinnedPrice.id)).toEqual({ ...ALL_FOLLOW, followMasterPrice: false })
    expect(Number((await listing(pinnedPrice.id)).priceOverride)).toBe(15)
    expect(Number((await listing(pinnedPrice.id)).price)).toBe(15)
    const pinnedAfter = await queued(pinnedPrice.id)
    expect(pinnedAfter.filter((row) => row.syncType === 'PRICE_UPDATE')).toEqual(pinnedQueue.filter((row) => row.syncType === 'PRICE_UPDATE'))
    expect(pinnedAfter.filter((row) => row.syncType === 'QUANTITY_UPDATE').map((row) => (row.payload as { follow?: boolean }).follow)).toEqual([true])

    // The failed listing and the one already unfollowed: not a column, not a version, not a queued row.
    expect(await untouched()).toEqual(before)

    // The quantity journal names the Undo.
    const journal = await scoped(() => prisma.auditLog.findMany({ where: { entityId: { in: [following.id, pinnedPrice.id] } } }))
    expect(journal.filter((row) => (row.metadata as { reason?: string } | null)?.reason === 'bulk:undo').map((row) => row.after))
      .toEqual([{ followMasterQuantity: true }, { followMasterQuantity: true }])

    // A job is undone once: its row names the Undo, and a second Undo is refused.
    expect((await scoped(() => prisma.bulkActionJob.findUniqueOrThrow({ where: { id: unfollow.job.id } }))).rollbackJobId).toBe(undo.job.id)
    const again = await post({ action: 'undo', payload: { jobId: unfollow.job.id } })
    expect(again.statusCode).toBe(409)
    expect(again.json().error).toBe('This bulk action was already undone.')
  })

  it('a caller that sends only some of the changed listings gets only those put back', async () => {
    const [a, b] = await scoped(async () => [await seed('undo-subset-a'), await seed('undo-subset-b')])
    const unfollow = await run({ action: 'unfollow-master', listingIds: [a.id, b.id] })
    expect(unfollow.answer.changed).toEqual([a.id, b.id])
    const undo = await run({ action: 'undo', listingIds: [b.id], payload: { jobId: unfollow.job.id } })
    expect(undo.job).toMatchObject({ status: 'COMPLETED', processedItems: 1 })
    expect((await flags(a.id)).followMasterPrice).toBe(false)
    expect(await flags(b.id)).toEqual(ALL_FOLLOW)
  })

  it('refused: nothing changed, a job of another kind, an unknown job', async () => {
    const already = await scoped(() => seed('undo-nothing', { price: { own: 15 }, quantity: { own: 3 }, texts: false }))
    const noop = await run({ action: 'unfollow-master', listingIds: [already.id] })
    expect(noop.job.status).toBe('COMPLETED')
    expect(noop.answer.changed).toEqual([])
    const undoJobs = () => scoped(() => prisma.bulkActionJob.count({ where: { jobName: { startsWith: 'Listings: undo' } } }))
    const undoJobsBefore = await undoJobs()
    const nothing = await post({ action: 'undo', payload: { jobId: noop.job.id } })
    expect(nothing.statusCode).toBe(409)
    expect(nothing.json().error).toBe('Nothing to undo: the action changed no listing.')

    const rule = await run({ action: 'set-pricing-rule', listingIds: [already.id], payload: { pricingRule: 'FIXED' } })
    const other = await post({ action: 'undo', payload: { jobId: rule.job.id } })
    expect(other.statusCode).toBe(409)
    expect(other.json().error).toBe('Only Set price, Follow master and Stop following master can be undone.')

    const unknown = await post({ action: 'undo', payload: { jobId: 'no-such-job' } })
    expect(unknown.statusCode).toBe(404)
    // A refused Undo creates no job.
    expect(await undoJobs()).toBe(undoJobsBefore)
  })
})

describe('POST /api/listings/bulk-action — the Undo of "set-price"', () => {
  const price = async (id: string) => { const l = await listing(id); return { price: Number(l.price), own: l.priceOverride === null ? null : Number(l.priceOverride), follow: l.followMasterPrice } }
  const waiting = async (id: string) => (await queued(id)).filter((row) => row.syncType === 'PRICE_UPDATE').map((row) => (row.payload as { price?: number }).price)

  it('🔴 every listing gets back what it had: the master price and the follow, or its own price; the quantity is never touched', async () => {
    const [follower, own, same, wall] = await scoped(async () => [
      await seed('price-follower'), await seed('price-own', { price: { own: 15 } }), await seed('price-same', { price: { own: 20 } }), await seed('price-wall'),
    ])
    await scoped(() => prisma.product.update({ where: { id: 'price-wall' }, data: { maxPrice: 12 } }))
    const set = await run({ action: 'set-price', listingIds: [follower.id, own.id, same.id, wall.id], payload: { price: 20 } })
    expect(set.job).toMatchObject({ status: 'PARTIALLY_COMPLETED', processedItems: 3, failedItems: 1 })
    expect(set.answer.changed).toEqual([follower.id, own.id])
    expect(set.answer.errors).toEqual([{ listingId: wall.id, sku: 'TEST-PRICE-WALL', where: 'eBay Germany', words: 'It is over the ceiling of this product, €12.00.', reason: 'TEST-PRICE-WALL on eBay Germany: It is over the ceiling of this product, €12.00.' }])
    expect([await price(follower.id), await price(own.id)]).toEqual([{ price: 20, own: 20, follow: false }, { price: 20, own: 20, follow: false }])

    const quantities = async () => [(await listing(follower.id)).quantity, (await listing(own.id)).quantity, (await flags(follower.id)).followMasterQuantity]
    const before = await quantities()
    const undo = await run({ action: 'undo', payload: { jobId: set.job.id } })
    expect(undo.job).toMatchObject({ status: 'COMPLETED', processedItems: 2, failedItems: 0 })
    expect([await price(follower.id), await price(own.id)]).toEqual([{ price: 10, own: null, follow: true }, { price: 15, own: 15, follow: false }])
    // Inside the 30 seconds the channel never sees 20: the row that waits carries the old price.
    expect([await waiting(follower.id), await waiting(own.id)]).toEqual([[10], [15]])
    expect(await quantities()).toEqual(before)
    const again = await post({ action: 'undo', payload: { jobId: set.job.id } })
    expect([again.statusCode, again.json().error]).toEqual([409, 'This bulk action was already undone.'])
  })

  it('🔴 a price that somebody changed since stays, and is named with the reason', async () => {
    const [a, b] = await scoped(async () => [await seed('price-later-a'), await seed('price-later-b')])
    const set = await run({ action: 'set-price', listingIds: [a.id, b.id], payload: { price: 20 } })
    await run({ action: 'set-price', listingIds: [b.id], payload: { price: 22 } })
    const undo = await run({ action: 'undo', payload: { jobId: set.job.id } })
    expect(undo.job).toMatchObject({ status: 'PARTIALLY_COMPLETED', processedItems: 1, failedItems: 1 })
    expect(undo.answer.errors).toMatchObject([{ listingId: b.id, reason: 'TEST-PRICE-LATER-B on eBay Germany: It is €22.00 now: somebody changed it after you.' }])
    expect([(await price(a.id)).price, (await price(b.id)).price]).toEqual([10, 22])
  })

  it('🔴 a listing that follows the master at the very same price stops following, as the page says, and follows again after the Undo', async () => {
    const l = await scoped(() => seed('price-equal'))
    const set = await run({ action: 'set-price', listingIds: [l.id], payload: { price: 10 } })
    expect(await price(l.id)).toEqual({ price: 10, own: 10, follow: false })
    await run({ action: 'undo', payload: { jobId: set.job.id } })
    expect(await price(l.id)).toEqual({ price: 10, own: null, follow: true })
  })

  it('more than one part is one change, also in the record of Pricing', async () => {
    const all = await scoped(async () => { const out = []; for (let i = 0; i < 53; i++) out.push(await seed(`price-part-${i}`)); return out.map((l) => l.id) })
    const set = await run({ action: 'set-price', listingIds: all, payload: { price: 20 } })
    expect(set.answer.changed).toEqual(all)
    const { undoPrices } = await import('../services/pricing/prices/price-change.js')
    expect(await scoped(() => undoPrices(set.job.id, 'person-1'))).toMatchObject({ back: 53, left: [] })
    // Taken back somewhere else already: the button on the page still ends well and changes nothing.
    expect((await run({ action: 'undo', payload: { jobId: set.job.id } })).job).toMatchObject({ status: 'COMPLETED', processedItems: 53 })
    expect((await price(all[52])).follow).toBe(true)
  }, 120_000)
})

describe('🔴 one listing of many breaks', () => {
  const brokenOn = async <T>(id: string, work: () => Promise<T>): Promise<T> => {
    await state.db.db.exec(`CREATE FUNCTION no_one() RETURNS trigger AS $$ BEGIN IF NEW.id = '${id}' THEN RAISE EXCEPTION 'broken'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql; CREATE TRIGGER no_one BEFORE UPDATE ON "ChannelListing" FOR EACH ROW EXECUTE FUNCTION no_one();`)
    try { return await work() } finally { await state.db.db.exec('DROP TRIGGER no_one ON "ChannelListing"; DROP FUNCTION no_one();') }
  }
  const priceOf = async (id: string) => Number((await listing(id)).price)
  it.each(['set-price', 'follow-master'] as const)('%s: the others are done, counted, in Change history and go back with one Undo; the broken one is named and can be tried again', async (action) => {
    const [a, b, c] = await scoped(async () => [await seed(`broken-${action}-a`, { price: { own: 15 } }), await seed(`broken-${action}-b`, { price: { own: 15 } }), await seed(`broken-${action}-c`, { price: { own: 15 } })])
    const to = action === 'set-price' ? 20 : 10, payload = action === 'set-price' ? { price: 20 } : undefined
    const done = await brokenOn(b.id, () => run({ action, listingIds: [a.id, b.id, c.id], payload }))
    expect(done.answer).toMatchObject({ status: 'PARTIALLY_COMPLETED', succeeded: 2, failed: 1, changed: [a.id, c.id] })
    expect(done.answer.errors).toEqual([expect.objectContaining({ listingId: b.id, sku: `TEST-BROKEN-${action.toUpperCase()}-B`, where: 'eBay Germany', again: true })])
    // No word of the database reaches the person.
    expect(done.answer.errors[0].words).toMatch(/could not .*Try it again/)
    expect([await priceOf(a.id), await priceOf(b.id), await priceOf(c.id)]).toEqual([to, 15, to])
    const { planUndo } = await import('../services/pricing/prices/price-change.js')
    expect((await scoped(() => planUndo(done.job.id)))!.goes.map((l) => l.listingId).sort()).toEqual([a.id, c.id].sort())
    expect((await run({ action: 'undo', payload: { jobId: done.job.id } })).job).toMatchObject({ status: 'COMPLETED', processedItems: 2 })
    expect([await priceOf(a.id), await priceOf(b.id), await priceOf(c.id)]).toEqual([15, 15, 15])
    // Settings › Change history says "undone" too: nothing goes back twice.
    expect((await scoped(() => planUndo(done.job.id)))!.goes).toEqual([])
    expect((await run({ action, listingIds: [b.id], payload })).answer).toMatchObject({ succeeded: 1, failed: 0 })
  })
})

describe('🔴 the Undo of "follow-master" gives the own price and the own number back', () => {
  it('each listing gets exactly what it had; one that followed already is not touched', async () => {
    const [own, texts, follower] = await scoped(async () => [
      await seed('follow-own', { price: { own: 15 }, quantity: { own: 3 }, texts: false }), await seed('follow-texts', { texts: false }), await seed('follow-already'),
    ])
    const follow = await run({ action: 'follow-master', listingIds: [own.id, texts.id, follower.id] })
    const untouched = await listing(follower.id)
    expect(follow.answer).toMatchObject({ status: 'COMPLETED', changed: [own.id, texts.id] })
    expect(await listing(own.id)).toMatchObject({ ...ALL_FOLLOW, priceOverride: null, quantity: STOCK })
    const undo = await run({ action: 'undo', payload: { jobId: follow.job.id } })
    expect(undo.job).toMatchObject({ status: 'COMPLETED', processedItems: 2, failedItems: 0 })
    const back = await listing(own.id)
    expect([Number(back.price), Number(back.priceOverride), back.quantity, back.quantityOverride]).toEqual([15, 15, 3, 3])
    expect(await flags(own.id)).toEqual(Object.fromEntries(Object.keys(ALL_FOLLOW).map((flag) => [flag, false])))
    expect(await flags(texts.id)).toEqual({ ...ALL_FOLLOW, followMasterTitle: false, followMasterDescription: false, followMasterImages: false, followMasterBulletPoints: false })
    // What waits for the channel is the old price and the old number, once each.
    expect((await queued(own.id)).map((r) => [r.syncType, (r.payload as { price?: number; quantity?: number }).price ?? (r.payload as { quantity?: number }).quantity]).sort()).toEqual([['PRICE_UPDATE', 15], ['QUANTITY_UPDATE', 3]])
    expect((await listing(follower.id)).version).toBe(untouched.version)
  })
  it('an own price that somebody typed since stays, the whole listing with it, and is named', async () => {
    const l = await scoped(() => seed('follow-later', { price: { own: 15 } }))
    const follow = await run({ action: 'follow-master', listingIds: [l.id] })
    await run({ action: 'set-price', listingIds: [l.id], payload: { price: 22 } })
    const undo = await run({ action: 'undo', payload: { jobId: follow.job.id } })
    expect(undo.answer).toMatchObject({ status: 'FAILED', errors: [{ sku: 'TEST-FOLLOW-LATER', words: 'Its own price is 22.00 now: somebody changed it after you.' }] })
    expect(Number((await listing(l.id)).price)).toBe(22)
  })
  it('a job from before that kept no own prices is refused with the reason', async () => {
    const old = await scoped(() => prisma.bulkActionJob.create({ data: { jobName: 'old', actionType: 'LISTING_BULK_ACTION', status: 'COMPLETED', actionPayload: { action: 'follow-master', listingIds: ['x'] }, rollbackData: { followFlagsBefore: [{ listingId: 'x', before: { followMasterPrice: false } }] }, totalItems: 1 } as never }))
    const answer = await post({ action: 'undo', payload: { jobId: old.id } })
    expect([answer.statusCode, answer.json().error]).toEqual([409, 'The own prices of before were not kept, so this cannot be undone.'])
  })
})

describe('🔴 the server was started again in the middle of a job', () => {
  it('it ends with what is done, names the rest, and its Undo works; one that still moves is left alone', async () => {
    const [a, b, c] = await scoped(async () => [await seed('stop-a'), await seed('stop-b'), await seed('stop-c')])
    const set = await run({ action: 'set-price', listingIds: [a.id], payload: { price: 20 } })
    // As it stood when the server stopped: one of three was written down.
    const left = (updatedAt: Date) => scoped(() => prisma.bulkActionJob.update({ where: { id: set.job.id }, data: { status: 'IN_PROGRESS', totalItems: 3, targetProductIds: [a.id, b.id, c.id], completedAt: null, updatedAt } }))
    await left(new Date())
    expect((await post({ action: 'undo', payload: { jobId: set.job.id } })).json().error).toBe('This bulk action is still running. Undo it once it has finished.')
    await left(new Date(Date.now() - 11 * 60_000))
    const answer = (await scoped(async () => app.inject({ method: 'GET', url: `/api/listings/bulk-action/${set.job.id}` }))).json()
    expect(answer).toMatchObject({ status: 'PARTIALLY_COMPLETED', succeeded: 1, failed: 2, changed: [a.id], errors: [{ listingId: b.id, sku: 'TEST-STOP-B', again: true }, { listingId: c.id, again: true }] })
    expect((await run({ action: 'undo', payload: { jobId: set.job.id } })).job).toMatchObject({ status: 'COMPLETED', processedItems: 1 })
    expect(Number((await listing(a.id)).price)).toBe(10)
  })
})

describe('🔴 a sale of Nexus runs on Shopify', () => {
  it('Follow master leaves that listing as it is, in the words of Set price and with its sale; the others follow', async () => {
    const { sold, free, saleId } = await scoped(async () => {
      await prisma.marketplace.create({ data: { channel: 'SHOPIFY', code: 'GLOBAL', name: 'Shopify', currency: 'EUR', region: 'EU', language: 'en', languages: ['en'] } })
      const shop = (await prisma.channelConnection.create({ data: { channelType: 'SHOPIFY', accountLabel: 'bulk-undo-shop', isActive: true, isPrimary: true } as never })).id
      const make = async (id: string) => { const l = await seed(id, { price: { own: 8 } }); return prisma.channelListing.update({ where: { id: l.id }, data: { channel: 'SHOPIFY', marketplace: 'GLOBAL', channelMarket: 'SHOPIFY_GLOBAL', region: 'GLOBAL', channelConnectionId: shop } }) }
      const sold = await make('sale-on'), free = await make('sale-none')
      const sale = await prisma.priceSale.create({ data: { name: 'Winter', how: 'PERCENT', value: 20, firstDay: new Date('2026-12-24'), lastDay: new Date('2026-12-28'), lines: { create: [{ channelListingId: sold.id, productId: 'sale-on', sku: 'TEST-SALE-ON', channel: 'SHOPIFY', marketplace: 'GLOBAL', currency: 'EUR', way: 'SHOPIFY', wasPrice: 10, salePrice: 8, state: 'ON' }] } } as never })
      return { sold, free, saleId: sale.id }
    })
    const follow = await run({ action: 'follow-master', listingIds: [sold.id, free.id] })
    expect(follow.answer).toMatchObject({ succeeded: 1, failed: 1, changed: [free.id], errors: [{ listingId: sold.id, sku: 'TEST-SALE-ON', where: 'Shopify', words: 'A sale runs here until 28 Dec. End the sale first.', saleId }] })
    expect([Number((await listing(sold.id)).price), (await queued(sold.id)).length]).toEqual([8, 0])
  })
})

describe('restoreBulkFollowFlags — one listing', () => {
  it('a flag already back where it was (changed again since) is left alone; only what is still changed is put back', async () => {
    const l = await scoped(() => seed('undo-restore-partial'))
    const applied = await scoped(() => applyListingBulkPricing({ action: 'unfollow-master', listingId: l.id, actor: 'bulk-test' }))
    expect(applied.changed).toEqual(ALL_FOLLOW)
    // Someone follows the master title again by hand in the 30 seconds.
    await scoped(() => prisma.channelListing.update({ where: { id: l.id }, data: { followMasterTitle: true } }))
    const restored = await scoped(() => restoreBulkFollowFlags({ listingId: l.id, before: applied.changed!, actor: 'bulk-test' }))
    expect(restored.restored.sort()).toEqual(Object.keys(ALL_FOLLOW).filter((flag) => flag !== 'followMasterTitle').sort())
    expect(await flags(l.id)).toEqual(ALL_FOLLOW)
  })
})
