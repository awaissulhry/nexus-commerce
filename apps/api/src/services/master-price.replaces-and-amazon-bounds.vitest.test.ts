/**
 * SAFE-2 (Bulk Operations) — the master price cascade sends ONE price per listing, and never a price Amazon refuses.
 *
 * 🔴 WHAT THIS GUARDS.
 *   1. An undo inside the 30 s hold sent two prices. Each master change queued a NEW PENDING row and cancelled only the
 *      held (SKIPPED) ones, while the send reads the price stored in the row (`payload.price`). So a change and its undo
 *      left two rows, and a first row that failed and waited for its retry could land AFTER the undo: the channel kept
 *      the wrong price. Now the newest price replaces the listing's older price rows in the same transaction (the price
 *      door's rule, `priceRowsReplacedBy`), and an Amazon sale removal one of them carried is carried forward.
 *   2. A master change stored and queued a follower price outside the seller's own minimum or maximum price on Amazon.
 *      The send refused it (not retried), so Nexus showed a price Amazon never took. Now such a listing keeps its price,
 *      nothing is queued, and the refusal is in the result (`amazonBoundsRefused`) and the audit row.
 *
 * Real PostgreSQL in-process (PGlite). Every id is invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client, prisma: state.db.client }
})
vi.mock('./outbound-enqueue.js', () => ({ fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, addJobSafely: vi.fn(async () => null) }))
vi.mock('./product-event.service.js', () => ({ productEventService: { emit: vi.fn(), emitMany: vi.fn(), emitManyTx: vi.fn() } }))
vi.mock('./product-read-cache.service.js', () => ({ productReadCacheService: { refresh: vi.fn(async () => undefined), refreshMany: vi.fn(async () => undefined), refreshInTransaction: vi.fn(async () => undefined) } }))

import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { MasterPriceService } from './master-price.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const service = new MasterPriceService(prisma as never)
let ebay = ''
let amazon = ''

beforeAll(() => scoped(async () => {
  await prisma.marketplace.create({ data: { channel: 'EBAY', code: 'DE', name: 'EBAY DE', currency: 'EUR', region: 'EU', language: 'de', languages: ['de'] } })
  await prisma.marketplace.create({ data: { channel: 'AMAZON', code: 'IT', name: 'AMAZON IT', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'], marketplaceId: 'TEST_AMAZON_IT' } as never })
  ebay = (await prisma.channelConnection.create({ data: { channelType: 'EBAY', accountLabel: 'safe2-ebay', isActive: true } })).id
  amazon = (await prisma.channelConnection.create({ data: { channelType: 'AMAZON', accountLabel: 'safe2-amazon', isActive: true, externalAccountId: 'SELLER-SAFE2' } as never })).id
}), 120_000)
afterAll(async () => { await state.db?.close() }, 60_000)

/** A product at master 10 (no floor, no ceiling) with one live listing that follows it (FIXED). */
async function seed(id: string, channel: 'EBAY' | 'AMAZON', platformAttributes: Record<string, unknown> = {}) {
  await prisma.product.create({ data: { id, sku: id.toUpperCase(), name: id, basePrice: 10 } })
  return prisma.channelListing.create({ data: {
    productId: id, channel, channelConnectionId: channel === 'EBAY' ? ebay : amazon,
    channelMarket: channel === 'EBAY' ? 'EBAY_DE' : 'AMAZON_IT', marketplace: channel === 'EBAY' ? 'DE' : 'IT', region: 'EU',
    listingStatus: 'ACTIVE', isPublished: true, externalListingId: `EXT-${id}`,
    price: 10, masterPrice: 10, followMasterPrice: true, pricingRule: 'FIXED', platformAttributes,
  } as never })
}
const priceRows = (channelListingId: string) => prisma.outboundSyncQueue.findMany({
  where: { channelListingId, syncType: 'PRICE_UPDATE' }, orderBy: { createdAt: 'asc' },
  select: { syncStatus: true, errorMessage: true, payload: true },
})

describe('SAFE-2 — one price per listing', () => {
  it('a change and its undo inside the 30 s hold leave exactly ONE pending price row, carrying the old price', () => scoped(async () => {
    const listing = await seed('safe2-undo', 'EBAY')
    await service.update('safe2-undo', 12, { reason: 'bulk-grid-patch' })
    await service.update('safe2-undo', 10, { reason: 'bulk-grid-patch' }) // ⌘Z, a few seconds later

    const rows = await priceRows(listing.id)
    const pending = rows.filter((row) => row.syncStatus === 'PENDING')
    expect(pending).toHaveLength(1)
    expect((pending[0].payload as { price: number }).price).toBe(10)
    expect(rows.filter((row) => row.syncStatus === 'CANCELLED')).toEqual([
      expect.objectContaining({ errorMessage: 'Replaced by a newer price change for this listing' }),
    ])
  }))

  it('a newer price cancels an older one that failed and waits for its retry (the retry would land after it)', () => scoped(async () => {
    const listing = await seed('safe2-retry', 'EBAY')
    await prisma.outboundSyncQueue.create({ data: {
      productId: 'safe2-retry', channelListingId: listing.id, targetChannel: 'EBAY', targetRegion: 'EU', syncType: 'PRICE_UPDATE',
      syncStatus: 'FAILED', isDead: false, retryCount: 1, nextRetryAt: new Date(Date.now() + 120_000), errorCode: 'RETRY_SCHEDULED',
      payload: { price: 9 },
    } as never })
    await service.update('safe2-retry', 11)

    const rows = await priceRows(listing.id)
    expect(rows.map((row) => [row.syncStatus, (row.payload as { price: number }).price])).toEqual([['CANCELLED', 9], ['PENDING', 11]])
  }))

  it('an Amazon sale removal a replaced row carried is carried forward to the new row', () => scoped(async () => {
    const listing = await seed('safe2-sale', 'AMAZON')
    await prisma.outboundSyncQueue.create({ data: {
      productId: 'safe2-sale', channelListingId: listing.id, targetChannel: 'AMAZON', targetRegion: 'EU', syncType: 'PRICE_UPDATE',
      syncStatus: 'PENDING', holdUntil: new Date(Date.now() + 30_000), payload: { price: 10, salePrice: null, saleRemoved: true },
    } as never })
    await service.update('safe2-sale', 12)

    const pending = (await priceRows(listing.id)).filter((row) => row.syncStatus === 'PENDING')
    expect(pending).toHaveLength(1)
    expect(pending[0].payload).toMatchObject({ price: 12, saleRemoved: true })
  }))
})

describe('SAFE-2 — the seller\'s minimum and maximum price on Amazon', () => {
  it('a follower price below the Amazon minimum is neither stored nor queued, and is recorded; inside it, it is', () => scoped(async () => {
    const listing = await seed('safe2-bounds', 'AMAZON', { amazonOffer: { minimum_seller_allowed_price: 9, maximum_seller_allowed_price: 11 } })

    const refused = await service.update('safe2-bounds', 8)
    expect(refused.amazonBoundsRefused).toEqual([{
      listingId: listing.id, channel: 'AMAZON', marketplace: 'IT', price: 8,
      reason: 'SAFE2-BOUNDS: 8.00 is below the minimum price on Amazon (9.00), so Amazon would refuse it. Change the price or the minimum price.',
    }])
    expect(refused.queuedSyncIds).toEqual([])
    expect(Number((await prisma.channelListing.findUniqueOrThrow({ where: { id: listing.id } })).price)).toBe(10)
    expect(await prisma.outboundSyncQueue.count({ where: { channelListingId: listing.id } })).toBe(0)
    const audit = await prisma.auditLog.findUniqueOrThrow({ where: { id: refused.auditLogId! } })
    expect(audit.metadata).toMatchObject({ amazonBoundsRefusedListingIds: [listing.id] })

    // Control: inside the bounds, the same listing is re-priced and queued.
    const sent = await service.update('safe2-bounds', 10.5)
    expect(sent.amazonBoundsRefused).toEqual([])
    expect(sent.queuedSyncIds).toHaveLength(1)
    expect(Number((await prisma.channelListing.findUniqueOrThrow({ where: { id: listing.id } })).price)).toBe(10.5)
  }))
})
