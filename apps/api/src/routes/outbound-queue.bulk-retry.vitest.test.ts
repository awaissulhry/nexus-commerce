/**
 * F8 — "Retry all failed" follows the screen, and never sends an old value over a newer one.
 *
 * 🔴 WHAT THIS GUARDS. `POST /api/outbound-queue/bulk-retry` without ids took every failed and dead row of a channel, of any
 * age and any kind: the Dead tab's button also sent the rows of the Active tab, a type filter did nothing, and a price of
 * last month went out again over today's. It now takes the screen's own filter, leaves out what is old or overtaken and says
 * how many, and refuses a request that names nothing.
 *
 * Real PostgreSQL in-process (PGlite); the routes through Fastify; the queue (Redis) is a fake. Every id is invented.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any, jobs: vi.fn(async () => null) }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client, prisma: state.db.client }
})
vi.mock('../lib/queue.js', () => ({ outboundSyncQueue: null, adsSyncQueue: { add: vi.fn(async () => null) }, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: state.jobs }))

import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

const A = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const scoped = <T>(work: () => Promise<T>) => withWorkspace(A, work)
const DAY = 24 * 3600_000
let app: FastifyInstance
let listings: string[] = []

const add = (data: Record<string, unknown>, ageDays = 1) => scoped(async () => {
  const at = new Date(Date.now() - ageDays * DAY)
  return (await prisma.outboundSyncQueue.create({ data: { targetChannel: 'EBAY', syncType: 'PRICE_UPDATE', payload: { price: 21 }, syncStatus: 'FAILED', channelListingId: listings[0], createdAt: at, updatedAt: at, ...data } as never })).id
})
const statusOf = (id: string) => scoped(async () => (await prisma.outboundSyncQueue.findUniqueOrThrow({ where: { id } })).syncStatus)
const post = async (payload: Record<string, unknown>) => {
  const res = await app.inject({ method: 'POST', url: '/api/outbound-queue/bulk-retry', payload })
  return { status: res.statusCode, body: res.json() }
}
const dead = { isDead: true, diedAt: new Date() }

beforeAll(async () => {
  await scoped(async () => {
    const product = await prisma.product.create({ data: { sku: 'TEST-RETRY-1', name: 'Test', basePrice: 10 } as never })
    for (const market of ['IT', 'DE', 'FR', 'ES']) {
      listings.push((await prisma.channelListing.create({ data: { productId: product.id, channel: 'EBAY', marketplace: market, region: market, channelMarket: `EBAY_${market}`, listingStatus: 'ACTIVE', isPublished: true } as never })).id)
    }
  })
  const { default: routes } = await import('./outbound-queue.routes.js')
  app = Fastify()
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(A, done) })
  await app.register(routes)
  await app.ready()
}, 120_000)
afterAll(async () => { await app?.close(); await state.db?.close() }, 60_000)
beforeEach(async () => { state.jobs.mockClear(); await scoped(() => prisma.outboundSyncQueue.deleteMany({})) })

describe('🔴 the bulk retry follows the screen', () => {
  it('the Dead tab with a type filter: only those rows, never the failed rows of the other tab or another type', async () => {
    const price = await add({ ...dead })
    const stock = await add({ ...dead, syncType: 'QUANTITY_UPDATE', payload: { quantity: 3 }, channelListingId: listings[1] })
    const active = await add({ channelListingId: listings[2] })
    const amazon = await add({ ...dead, targetChannel: 'AMAZON', channelListingId: listings[3] })
    const { body } = await post({ filter: { tab: 'dead', channel: 'EBAY', syncType: 'PRICE_UPDATE' } })
    expect(body).toMatchObject({ ok: true, count: 1, kinds: { price: 1, stock: 0, other: 0 }, leftOut: {}, more: false })
    expect(await statusOf(price)).toBe('PENDING')
    for (const id of [stock, active, amazon]) expect(await statusOf(id)).toBe('FAILED')
    expect(state.jobs).toHaveBeenCalledTimes(1)
  })

  it('rows older than 7 days stay behind, and it says how many', async () => {
    const old = await add({ ...dead }, 9)
    const fresh = await add({ ...dead, channelListingId: listings[1] }, 2)
    const { body } = await post({ filter: { tab: 'dead' } })
    expect(body).toMatchObject({ count: 1, leftOut: { old: 1 } })
    expect(await statusOf(old)).toBe('FAILED')
    expect(await statusOf(fresh)).toBe('PENDING')
  })

  // 25 December 2026 — a newer price that a person cancelled counts too: Nexus holds that price, and the older one would go over it.
  it('an old price with a newer one for the same listing stays behind, whatever became of the newer one; another field or listing does not count', async () => {
    const overtaken = await add({ payload: { price: 10 } }, 3)
    await add({ payload: { price: 12 }, syncStatus: 'SUCCESS' }, 1)
    const otherField = await add({ syncType: 'QUANTITY_UPDATE', payload: { quantity: 2 } }, 3)
    const otherListing = await add({ channelListingId: listings[1] }, 3)
    const cancelledPrice = await add({ channelListingId: listings[2] }, 3)
    await add({ channelListingId: listings[2], syncStatus: 'CANCELLED' }, 1)
    // The price door took this newer row away for another price, and that other price is not here: it says nothing.
    const cancelledByDoor = await add({ channelListingId: listings[3] }, 3)
    await add({ channelListingId: listings[3], syncStatus: 'CANCELLED', errorMessage: 'Replaced by a newer price change for this listing' }, 1)
    const { body } = await post({ filter: { tab: 'active' } })
    expect(body).toMatchObject({ count: 3, leftOut: { newer: 2 } })
    for (const id of [overtaken, cancelledPrice]) expect(await statusOf(id)).toBe('FAILED')
    for (const id of [otherField, otherListing, cancelledByDoor]) expect(await statusOf(id)).toBe('PENDING')
  })

  it('two failed prices of one listing: only the newest goes', async () => {
    const first = await add({}, 3)
    const second = await add({}, 2)
    expect((await post({ ids: [first, second] })).body).toMatchObject({ count: 1, leftOut: { newer: 1 } })
    expect([await statusOf(first), await statusOf(second)]).toEqual(['FAILED', 'PENDING'])
  })

  it('rows without a listing: a newer change of the same ad or shared eBay item overtakes, of another one does not', async () => {
    const ad = (entityId: string, age: number, extra = {}) => add({ channelListingId: null, targetChannel: 'AMAZON', syncType: 'AD_BID_UPDATE', payload: { entityType: 'KEYWORD', entityId }, ...extra }, age)
    const oldBid = await ad('kw-1', 3)
    await ad('kw-1', 1, { syncStatus: 'SUCCESS' })
    const ownBid = await ad('kw-2', 3)
    const shared = await add({ channelListingId: null, externalListingId: '110', syncType: 'QUANTITY_UPDATE', payload: { pushVia: 'TRADING', itemId: '110', updates: [] } }, 3)
    await add({ channelListingId: null, externalListingId: '111', syncType: 'QUANTITY_UPDATE', syncStatus: 'SUCCESS', payload: { pushVia: 'TRADING', itemId: '111', updates: [] } }, 1)
    expect((await post({ filter: { tab: 'active' } })).body).toMatchObject({ count: 2, leftOut: { newer: 1 } })
    expect([await statusOf(oldBid), await statusOf(ownBid), await statusOf(shared)]).toEqual(['FAILED', 'PENDING', 'PENDING'])
  })

  it('a delete or an end of a listing is never sent again in bulk; a row that went out is not sent twice', async () => {
    const removal = await add({ ...dead, syncType: 'DELETE_LISTING', payload: {} })
    const sent = await add({ syncStatus: 'SUCCESS', channelListingId: listings[1] })
    expect((await post({ ids: [removal, sent] })).body).toMatchObject({ count: 0, leftOut: { removal: 1, not_failed: 1 } })
    expect([await statusOf(removal), await statusOf(sent)]).toEqual(['FAILED', 'SUCCESS'])
  })

  it('Stock sync: the failed and the given-up stock rows of the listings on its screen, nothing else', async () => {
    const mine = await add({ ...dead, syncType: 'QUANTITY_UPDATE', payload: { quantity: 3 } })
    const minePrice = await add({ ...dead })
    const hidden = await add({ syncType: 'QUANTITY_UPDATE', payload: { quantity: 3 }, channelListingId: listings[1] })
    expect((await post({ filter: { tab: 'failed', syncType: 'QUANTITY_UPDATE', channelListingIds: [listings[0]] } })).body).toMatchObject({ count: 1, kinds: { stock: 1 } })
    expect([await statusOf(mine), await statusOf(minePrice), await statusOf(hidden)]).toEqual(['PENDING', 'FAILED', 'FAILED'])
  })

  it('dryRun counts and changes nothing; a row that fails after the question is not in the press', async () => {
    const before = await add({})
    const asked = (await post({ filter: { tab: 'active' }, dryRun: true })).body
    expect(asked).toMatchObject({ count: 1 })
    expect(await statusOf(before)).toBe('FAILED')
    expect(state.jobs).not.toHaveBeenCalled()
    const after = await scoped(async () => (await prisma.outboundSyncQueue.create({ data: { targetChannel: 'EBAY', syncType: 'PRICE_UPDATE', payload: { price: 1 }, syncStatus: 'FAILED', channelListingId: listings[1], updatedAt: new Date(Date.now() + 5000) } as never })).id)
    expect((await post({ filter: { tab: 'active' }, askedAt: asked.askedAt })).body).toMatchObject({ count: 1 })
    expect([await statusOf(before), await statusOf(after)]).toEqual(['PENDING', 'FAILED'])
  })

  it('a request that names nothing is refused: never every row', async () => {
    const id = await add({})
    for (const payload of [{}, { channel: 'EBAY' }, { ids: [] }, { filter: 'dead' }]) expect((await post(payload)).status).toBe(400)
    expect(await statusOf(id)).toBe('FAILED')
  })
})

describe('Retry on one row', () => {
  const retry = async (id: string) => { const res = await app.inject({ method: 'POST', url: `/api/outbound-queue/${id}/retry` }); return { status: res.statusCode, body: res.json() } }
  it('🔴 an old price with a newer one after it: 409 in plain words, untouched', async () => {
    const old = await add({}, 3)
    await add({ syncStatus: 'SUCCESS' }, 1)
    expect(await retry(old)).toMatchObject({ status: 409, body: { code: 'NEWER_VALUE', error: expect.stringMatching(/holds the old value/) } })
    expect(await statusOf(old)).toBe('FAILED')
  })
  it('a stock row reads its number again, so it may go; so may an old price that nothing replaced', async () => {
    const stock = await add({ syncType: 'QUANTITY_UPDATE', payload: { quantity: 1 } }, 3)
    await add({ syncType: 'QUANTITY_UPDATE', payload: { quantity: 2 }, syncStatus: 'SUCCESS' }, 1)
    const lonely = await add({ channelListingId: listings[1] }, 20)
    expect((await retry(stock)).status).toBe(200)
    expect((await retry(lonely)).status).toBe(200)
  })
})
