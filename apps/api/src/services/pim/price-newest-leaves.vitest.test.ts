/**
 * An older price never reaches a channel after a newer one (24 December 2026).
 *
 * Price 15 fails for a moment (the channel does not answer, or its sign-in ended) and waits for its retry. A person sets 25.
 * The channel price door took away only the rows that wait or are held, so the row of 15 stayed: 25 went out after its 30
 * seconds, and the retry of 15 came later. Nexus showed 25, buyers saw 15. Two locks now:
 *   1. the door takes away every older row that still waits, one with a retry too (`priceRowsReplacedBy`, as the master price does);
 *   2. the sender asks once more, because a row that is on its way while the newer price is saved can fail after that.
 *
 * Real PostgreSQL in-process (PGlite); only the call to the channel is a stand-in. Run it also with NEXUS_WORKSPACES_ENABLED=1.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client, prisma: state.db.client }
})
vi.mock('../outbound-enqueue.js', () => ({ fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: { connection: null }, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, addJobSafely: vi.fn(async () => null) }))
vi.mock('../product-event.service.js', () => ({ productEventService: { emit: vi.fn(async () => undefined), emitMany: vi.fn(async () => undefined), emitManyTx: vi.fn(async () => undefined) } }))
vi.mock('../product-read-cache.service.js', () => ({ productReadCacheService: { refreshMany: vi.fn(async () => undefined) } }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { OutboundSyncService } from '../outbound-sync.service.js'
import { planQueueRetryNamed } from '../sync-logs/queue-retry.service.js'
import { writeChannelPrices } from './channel-price-write.service.js'
import { resetSaleWindowColumnCache, writeSaleWindow } from './sale-window.js'

vi.setConfig({ testTimeout: 60_000 }) // each test writes, fails and drains several times
const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const accounts: Record<string, string> = {}
const service = new OutboundSyncService() as any
/** What the stand-in channel took, in order. `down` = why it takes nothing now. */
const channel = { took: [] as Array<Record<string, unknown>>, down: null as null | { error: string; errorCode?: string; retryable?: boolean } }

beforeAll(async () => {
  await state.db.db.exec('ALTER TABLE "ChannelListing" ADD COLUMN IF NOT EXISTS "salePriceStart" DATE; ALTER TABLE "ChannelListing" ADD COLUMN IF NOT EXISTS "salePriceEnd" DATE;')
  resetSaleWindowColumnCache()
  await scoped(async () => {
    for (const name of ['AMAZON', 'EBAY']) {
      await prisma.marketplace.create({ data: { channel: name, code: 'IT', name: 'Italy', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'] } })
      accounts[name] = (await prisma.channelConnection.create({ data: { channelType: name, accountLabel: `newest-${name}`, isActive: true } })).id
    }
  })
  const send = async (item: any) => channel.down
    ? { success: false, queueId: item.id, channel: item.targetChannel, status: 'FAILED', message: channel.down.error, ...channel.down }
    : (channel.took.push(item.payload), { success: true, queueId: item.id, channel: item.targetChannel, status: 'SUCCESS', message: 'ok' })
  vi.spyOn(service, 'syncToEbay').mockImplementation(send)
  vi.spyOn(service, 'syncToAmazon').mockImplementation(send)
}, 120_000)
afterAll(async () => { await state.db?.close() }, 60_000)
beforeEach(() => { channel.took = []; channel.down = null })

const SIGN_IN = { error: 'eBay asks for the account to sign in again', errorCode: 'AUTH_REQUIRED', retryable: true }
const BUSY = { error: 'HTTP 503 from the channel', retryable: true }
async function seed(id: string, name: 'EBAY' | 'AMAZON' = 'EBAY') {
  await prisma.product.create({ data: { id, sku: id, name: id, basePrice: 20 } })
  return prisma.channelListing.create({ data: { productId: id, channel: name, channelConnectionId: accounts[name], channelMarket: `${name}_IT`, marketplace: 'IT', region: 'EU',
    listingStatus: 'ACTIVE', isPublished: true, externalListingId: `EXT-${id}`, price: 20, priceOverride: 20, followMasterPrice: false } as never })
}
const set = async (listingId: string, change: Record<string, unknown>) => {
  const answer = await writeChannelPrices({ targets: [{ listingId, ...change } as never], actor: 'test', source: 'MANUAL_OVERRIDE' })
  expect(answer.results[0].outcome, answer.results[0].reason).toBe('applied')
}
const rows = async (channelListingId: string) => (await prisma.outboundSyncQueue.findMany({ where: { channelListingId, syncType: 'PRICE_UPDATE' }, orderBy: { createdAt: 'asc' } }))
  .map((r) => ({ price: (r.payload as { price?: number }).price, status: r.syncStatus, words: r.errorMessage, code: r.errorCode }))
/** The clock goes on: the 30 seconds are over, and every retry is due (the older ones LAST, as their jitter can have it). */
async function timePasses(channelListingId: string) {
  await prisma.outboundSyncQueue.updateMany({ where: { channelListingId }, data: { holdUntil: null } })
  const waits = await prisma.outboundSyncQueue.findMany({ where: { channelListingId, syncStatus: 'FAILED', isDead: false, nextRetryAt: { not: null } }, orderBy: { createdAt: 'desc' } })
  for (const [i, row] of waits.entries()) await prisma.outboundSyncQueue.update({ where: { id: row.id }, data: { nextRetryAt: new Date(Date.now() - 60_000 + i * 1000) } })
}
const tick = async (channelListingId: string) => { await timePasses(channelListingId); await service.processPendingSyncs() }
const prices = () => channel.took.map((p) => p.price)

describe('the door: a newer price takes away every older one that still waits', () => {
  it('15 fails for a moment, 25 is saved: only 25 leaves', () => scoped(async () => {
    const l = await seed('newest-retry')
    await set(l.id, { price: 15 })
    channel.down = BUSY
    await tick(l.id)
    expect(await rows(l.id)).toMatchObject([{ price: 15, status: 'FAILED', code: 'RETRY_SCHEDULED' }])

    channel.down = null
    await set(l.id, { price: 25 })
    expect(await rows(l.id)).toMatchObject([{ price: 15, status: 'CANCELLED', words: 'Replaced by a newer price change for this listing' }, { price: 25, status: 'PENDING' }])
    await tick(l.id); await tick(l.id)
    expect(prices()).toEqual([25])
  }))

  it('two prices while the sign-in is ended, then "Sign in again": the newest one only', () => scoped(async () => {
    const l = await seed('newest-sign-in')
    channel.down = SIGN_IN
    await set(l.id, { price: 15 }); await tick(l.id)
    await set(l.id, { price: 25 }); await tick(l.id)
    await tick(l.id)
    expect((await rows(l.id)).filter((r) => r.status !== 'CANCELLED')).toMatchObject([{ price: 25, status: 'FAILED', code: 'AUTH_REQUIRED' }])

    channel.down = null
    await tick(l.id); await tick(l.id)
    expect(prices()).toEqual([25])
  }))

  it('Amazon: the removal of a sale that failed goes with the newer price', () => scoped(async () => {
    const l = await seed('newest-sale', 'AMAZON')
    await prisma.channelListing.update({ where: { id: l.id }, data: { salePrice: 18 } })
    await prisma.$transaction((tx) => writeSaleWindow(tx, l.id, { start: '2026-12-01', end: '2026-12-31' }))
    await set(l.id, { sale: { value: null, start: null, end: null } })
    channel.down = BUSY
    await tick(l.id)
    channel.down = null
    await set(l.id, { price: 25 })
    await tick(l.id)
    expect(channel.took).toMatchObject([{ price: 25, saleRemoved: true }])
  }))

  it('the price of the channel is not taken over while an own price waits for its retry: the retry would write over it', () => scoped(async () => {
    const l = await seed('newest-import')
    await set(l.id, { price: 15 })
    channel.down = BUSY
    await tick(l.id)
    const answer = await writeChannelPrices({ targets: [{ listingId: l.id, price: 30 }], actor: 'test', source: 'CHANNEL_FILE_IMPORT', recordOnly: 'channel-file-import' })
    expect(answer.results[0]).toMatchObject({ outcome: 'refused', reason: expect.stringContaining('A price change is waiting to be sent to EBAY') })
  }))
})

describe('the sender: a price that is not the newest any more stays here', () => {
  /** The row is on its way at the moment the newer price is saved: the door leaves it, and then the channel refuses it for a moment. */
  async function overtakenOnTheWay(id: string, name: 'EBAY' | 'AMAZON' = 'EBAY', older: Record<string, unknown> = {}) {
    const l = await seed(id, name)
    await set(l.id, { price: 15 })
    const first = await prisma.outboundSyncQueue.findFirstOrThrow({ where: { channelListingId: l.id } })
    await prisma.outboundSyncQueue.update({ where: { id: first.id }, data: { syncStatus: 'IN_PROGRESS', payload: { ...(first.payload as object), ...older } } })
    await set(l.id, { price: 25 })
    await prisma.outboundSyncQueue.update({ where: { id: first.id }, data: { syncStatus: 'FAILED', errorCode: 'RETRY_SCHEDULED', retryCount: 1, nextRetryAt: new Date() } })
    return l
  }

  it('its retry after the newer price is skipped, with words', () => scoped(async () => {
    const l = await overtakenOnTheWay('newest-on-the-way')
    await prisma.outboundSyncQueue.updateMany({ where: { channelListingId: l.id, syncStatus: 'FAILED' }, data: { nextRetryAt: new Date(Date.now() + 3600_000) } })
    await prisma.outboundSyncQueue.updateMany({ where: { channelListingId: l.id }, data: { holdUntil: null } })
    await service.processPendingSyncs()
    expect(prices()).toEqual([25])
    await tick(l.id)
    expect(prices()).toEqual([25])
    expect(await rows(l.id)).toMatchObject([{ price: 15, status: 'SKIPPED', code: 'PRICE_REPLACED', words: 'Replaced by a newer price change for this listing' }, { price: 25, status: 'SUCCESS' }])
  }))

  it('the same through the job of one row (`processSingle`), while the newer one still waits its 30 seconds', () => scoped(async () => {
    const l = await overtakenOnTheWay('newest-single')
    const old = await prisma.outboundSyncQueue.findFirstOrThrow({ where: { channelListingId: l.id }, orderBy: { createdAt: 'asc' } })
    await prisma.outboundSyncQueue.update({ where: { id: old.id }, data: { syncStatus: 'PENDING', holdUntil: null } })
    expect(await service.processSingle(old.id)).toMatchObject({ success: true, status: 'SKIPPED', errorCode: 'PRICE_REPLACED' })
    expect(prices()).toEqual([])
  }))

  it('the newer price was cancelled by a person: the older one does not go out in its place', () => scoped(async () => {
    const l = await overtakenOnTheWay('newest-cancelled')
    await prisma.outboundSyncQueue.updateMany({ where: { channelListingId: l.id, syncStatus: 'PENDING' }, data: { syncStatus: 'CANCELLED' } })
    await tick(l.id)
    expect(prices()).toEqual([])
    // "Send again" of Channels says the same before anybody presses.
    const [old] = await prisma.outboundSyncQueue.findMany({ where: { channelListingId: l.id }, orderBy: { createdAt: 'asc' } })
    await prisma.outboundSyncQueue.update({ where: { id: old.id }, data: { syncStatus: 'FAILED', isDead: true } })
    expect(await planQueueRetryNamed({ ids: [old.id] })).toMatchObject({ count: 0, leftOut: { newer: 1 } })
  }))

  it('the newer price was refused by Nexus itself (over the ceiling): the older one goes, as without its failure', () => scoped(async () => {
    const l = await overtakenOnTheWay('newest-refused')
    await prisma.outboundSyncQueue.updateMany({ where: { channelListingId: l.id, syncStatus: 'PENDING' }, data: { syncStatus: 'FAILED', isDead: true, errorCode: 'PRICE_OUT_OF_BOUNDS', holdUntil: null } })
    await tick(l.id)
    expect(prices()).toEqual([15])
  }))

  it('the clock of the server that wrote the newest price was a moment behind: that price still goes', () => scoped(async () => {
    const l = await seed('newest-clock')
    await set(l.id, { price: 15 })
    await prisma.outboundSyncQueue.updateMany({ where: { channelListingId: l.id }, data: { createdAt: new Date(Date.now() + 60_000) } })
    await set(l.id, { price: 25 })
    await tick(l.id)
    expect(prices()).toEqual([25])
  }))

  it('Amazon: it carried the removal of a sale. The newer price that waits takes it over', () => scoped(async () => {
    const l = await overtakenOnTheWay('newest-carry-waits', 'AMAZON', { salePrice: null, saleRemoved: true })
    await prisma.outboundSyncQueue.updateMany({ where: { channelListingId: l.id, syncStatus: 'PENDING' }, data: { holdUntil: new Date(Date.now() + 3600_000) } })
    await service.processPendingSyncs()
    expect(prices()).toEqual([])
    await tick(l.id)
    expect(channel.took).toMatchObject([{ price: 25, saleRemoved: true }])
  }))

  it('Amazon: the newer price went already. The removal still goes, with the NEWER price', () => scoped(async () => {
    const l = await overtakenOnTheWay('newest-carry-gone', 'AMAZON', { salePrice: null, saleRemoved: true })
    await prisma.outboundSyncQueue.updateMany({ where: { channelListingId: l.id, syncStatus: 'PENDING' }, data: { syncStatus: 'SUCCESS', holdUntil: null } })
    await tick(l.id)
    expect(channel.took).toMatchObject([{ price: 25, saleRemoved: true }])
    expect(await rows(l.id)).toMatchObject([{ price: 25, status: 'SUCCESS' }, { price: 25, status: 'SUCCESS' }])
  }))

  it('a younger row without a price (a bulk "sync" row) hides no price', () => scoped(async () => {
    const l = await seed('newest-no-number')
    await set(l.id, { price: 15 })
    await prisma.outboundSyncQueue.create({ data: { productId: 'newest-no-number', channelListingId: l.id, targetChannel: 'EBAY', syncType: 'PRICE_UPDATE', syncStatus: 'SUCCESS', payload: { kind: 'LISTING_SYNC' }, createdAt: new Date(Date.now() + 1000) } as never })
    await tick(l.id)
    expect(prices()).toEqual([15])
  }))

  it('another listing of the same product keeps its own price', () => scoped(async () => {
    const l = await seed('newest-other')
    const second = await prisma.channelListing.create({ data: { productId: 'newest-other', channel: 'EBAY', channelConnectionId: accounts.EBAY, channelMarket: 'EBAY_IT', marketplace: 'IT', region: 'EU', aliasKey: 'second',
      listingStatus: 'ACTIVE', isPublished: true, externalListingId: 'EXT-second', price: 20, priceOverride: 20, followMasterPrice: false } as never })
    await set(l.id, { price: 15 }); await set(second.id, { price: 40 })
    await timePasses(l.id); await timePasses(second.id)
    await service.processPendingSyncs()
    expect(prices().sort()).toEqual([15, 40])
  }))
})
