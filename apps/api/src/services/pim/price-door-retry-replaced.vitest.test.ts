/**
 * A newer price takes away the older one that failed and waits for its retry (24 December 2026).
 *
 * Price 15 fails for a moment (the channel does not answer, or its sign-in ended) and waits for its retry. A person sets 25. The
 * channel price door took away only the rows that wait or are held, so 25 went out and the retry of 15 came after it: Nexus showed
 * 25, buyers saw 15. The master price door takes such a row away already (`priceRowsReplacedBy`); now this door does the same.
 *
 * Real PostgreSQL in-process (PGlite); only the call to the channel is a stand-in.
 */
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'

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
      accounts[name] = (await prisma.channelConnection.create({ data: { channelType: name, accountLabel: `replaced-${name}`, isActive: true } })).id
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

async function seed(id: string, name: 'EBAY' | 'AMAZON' = 'EBAY') {
  await prisma.product.create({ data: { id, sku: id, name: id, basePrice: 20 } })
  return prisma.channelListing.create({ data: { productId: id, channel: name, channelConnectionId: accounts[name], channelMarket: `${name}_IT`, marketplace: 'IT', region: 'EU',
    listingStatus: 'ACTIVE', isPublished: true, externalListingId: `EXT-${id}`, price: 20, priceOverride: 20, followMasterPrice: false } as never })
}
const set = async (listingId: string, change: Record<string, unknown>) => {
  const answer = await writeChannelPrices({ targets: [{ listingId, ...change } as never], actor: 'test', source: 'MANUAL_OVERRIDE' })
  expect(answer.results[0].outcome, answer.results[0].reason).toBe('applied')
}
const rows = async (channelListingId: string) => (await prisma.outboundSyncQueue.findMany({ where: { channelListingId }, orderBy: { createdAt: 'asc' } }))
  .map((r) => ({ price: (r.payload as { price?: number }).price, status: r.syncStatus, words: r.errorMessage, code: r.errorCode }))
/** The 30 seconds are over and every retry is due, the older ones last, as their jitter can have it; then the drain runs. */
async function tick(channelListingId: string) {
  await prisma.outboundSyncQueue.updateMany({ where: { channelListingId }, data: { holdUntil: null } })
  const waits = await prisma.outboundSyncQueue.findMany({ where: { channelListingId, syncStatus: 'FAILED', isDead: false, nextRetryAt: { not: null } }, orderBy: { createdAt: 'desc' } })
  for (const [i, row] of waits.entries()) await prisma.outboundSyncQueue.update({ where: { id: row.id }, data: { nextRetryAt: new Date(Date.now() - 60_000 + i * 1000) } })
  await service.processPendingSyncs()
}
const BUSY = { error: 'HTTP 503 from the channel', retryable: true }

it('15 fails for a moment, 25 is saved: only 25 leaves', () => scoped(async () => {
  const l = await seed('replaced-retry')
  await set(l.id, { price: 15 })
  channel.down = BUSY
  await tick(l.id)
  expect(await rows(l.id)).toMatchObject([{ price: 15, status: 'FAILED', code: 'RETRY_SCHEDULED' }])

  channel.down = null
  await set(l.id, { price: 25 })
  expect(await rows(l.id)).toMatchObject([{ price: 15, status: 'CANCELLED', words: 'Replaced by a newer price change for this listing' }, { price: 25, status: 'PENDING' }])
  await tick(l.id); await tick(l.id)
  expect(channel.took.map((p) => p.price)).toEqual([25])
}))

it('two prices while the sign-in is ended, then a new sign-in: the newest one only', () => scoped(async () => {
  const l = await seed('replaced-sign-in')
  channel.down = { error: 'eBay asks for the account to sign in again', errorCode: 'AUTH_REQUIRED', retryable: true }
  await set(l.id, { price: 15 }); await tick(l.id)
  await set(l.id, { price: 25 }); await tick(l.id)
  channel.down = null
  await tick(l.id); await tick(l.id)
  expect(channel.took.map((p) => p.price)).toEqual([25])
}))

it('Amazon: the removal of a sale that failed goes with the newer price', () => scoped(async () => {
  const l = await seed('replaced-sale', 'AMAZON')
  await prisma.channelListing.update({ where: { id: l.id }, data: { salePrice: 18 } })
  await prisma.$transaction((tx) => writeSaleWindow(tx, l.id, { start: '2026-12-01', end: '2026-12-31' }))
  await set(l.id, { sale: { value: null, start: null, end: null } })
  channel.down = BUSY
  await tick(l.id)
  channel.down = null
  await set(l.id, { price: 25 })
  await tick(l.id); await tick(l.id)
  expect(channel.took).toMatchObject([{ price: 25, saleRemoved: true }])
}))
