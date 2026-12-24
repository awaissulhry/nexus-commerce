/**
 * A typed sale is held to the rules of a price: above 0, inside the product's own floor and ceiling (master currency
 * only) and below the price it takes off. The promotions already did this; the Matrix's Sale cell did not, so a sale of
 * 4990 on a price of 54.90 (a lost decimal comma) and a sale under the floor were both stored and queued.
 * In-process PostgreSQL, the pattern of `price-door-sale-removal.vitest.test.ts`.
 */
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client }
})
vi.mock('../outbound-enqueue.js', () => ({ fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: vi.fn() }))
vi.mock('../product-event.service.js', () => ({ productEventService: { emitMany: vi.fn(), emitManyTx: vi.fn() } }))
vi.mock('../product-read-cache.service.js', () => ({ productReadCacheService: { refreshMany: vi.fn() } }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { writeChannelPrices, type PriceWriteTarget } from './channel-price-write.service.js'
import { resetSaleWindowColumnCache } from './sale-window.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
let account = ''
beforeAll(async () => {
  await state.db.db.exec('ALTER TABLE "ChannelListing" ADD COLUMN IF NOT EXISTS "salePriceStart" DATE; ALTER TABLE "ChannelListing" ADD COLUMN IF NOT EXISTS "salePriceEnd" DATE;')
  resetSaleWindowColumnCache()
  await scoped(async () => {
    for (const [code, currency] of [['IT', 'EUR'], ['UK', 'GBP']]) await prisma.marketplace.create({ data: { channel: 'AMAZON', code, name: code, currency, region: 'EU', language: 'en', languages: ['en'] } } as never)
    account = (await prisma.channelConnection.create({ data: { channelType: 'AMAZON', accountLabel: 'sale-bounds', isActive: true } })).id
  })
}, 120_000)
afterAll(async () => { await state.db?.close() }, 60_000)

let n = 0
/** A listing at 54.90; the product's floor is 40 and its ceiling 80. */
async function seed(marketplace: 'IT' | 'UK' = 'IT') {
  const id = `sale-bounds-${++n}`
  await prisma.product.create({ data: { id, sku: id, name: id, basePrice: 54.9, minPrice: 40, maxPrice: 80 } as never })
  return prisma.channelListing.create({ data: { productId: id, channel: 'AMAZON', channelConnectionId: account, channelMarket: `AMAZON_${marketplace}`, marketplace, region: 'EU', isPublished: true, listingStatus: 'ACTIVE',
    price: 54.9, priceOverride: 54.9, followMasterPrice: false } as never })
}
const put = async (listing: { id: string; version: number }, value: number, more: Partial<PriceWriteTarget> = {}) =>
  (await writeChannelPrices({ targets: [{ listingId: listing.id, sale: { value, start: '2026-11-01', end: '2026-11-30' }, expectedVersion: listing.version, ...more }], actor: 'test', source: 'MANUAL_OVERRIDE' })).results[0]
const stored = async (id: string) => (await prisma.channelListing.findUniqueOrThrow({ where: { id } })).salePrice
const queued = (channelListingId: string) => prisma.outboundSyncQueue.count({ where: { channelListingId } })

it('a sale above the ceiling (a lost decimal comma) is refused with the reason: nothing stored, nothing queued', () => scoped(async () => {
  const listing = await seed()
  const result = await put(listing, 4990)
  expect(result.outcome).toBe('refused')
  expect(result.reason).toBe(`${listing.productId} on AMAZON IT: the sale was not set — 4990.00 is above its pricing ceiling of 80.00. Change the sale price, or the floor or ceiling on the product. Nothing was changed.`)
  expect(await stored(listing.id)).toBeNull()
  expect(await queued(listing.id)).toBe(0)
}))

it('a sale under the floor is refused, as a price under the floor is', () => scoped(async () => {
  const listing = await seed()
  expect((await put(listing, 39)).reason).toContain('39.00 is below its pricing floor of 40.00')
  expect(await stored(listing.id)).toBeNull()
}))

it('a sale that is not below the price is refused; a new higher price beside it does not make it one: buyers paid 54.90 before', () => scoped(async () => {
  const listing = await seed()
  expect((await put(listing, 60)).reason).toContain('60.00 is not below the price 54.90')
  expect((await put(listing, 60, { price: 70 })).reason).toContain('not lower than the last 30 days: €54.90')
  expect((await put(listing, 52, { price: 70 })).outcome).toBe('applied')
  expect(Number(await stored(listing.id))).toBe(52)
}))

it('a good sale is stored and queued; the floor and ceiling do not speak for a market in another currency', () => scoped(async () => {
  const good = await seed()
  expect((await put(good, 45)).outcome).toBe('applied')
  expect(await queued(good.id)).toBe(1)
  const pounds = await seed('UK')
  expect((await put(pounds, 30)).outcome).toBe('applied')
}))
