/**
 * What a buyer of the Shopify store sees while a sale of Nexus runs and after it, with nobody at a page: only the clock (`tickSales`) and the sender
 * of the queue work. From the sale to the store and back: the real price door, the real queue, the real Shopify sender; the store is made up and
 * keeps its prices (test-support/shop-variants.ts). The clock is set: 3 to 5 March 2027, in Rome.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { shopVariants } from '../../../test-support/shop-variants.js'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async (importOriginal) => {
  const { formulaDatabase } = await import('../../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { ...await importOriginal<any>(), default: state.db.client, prisma: state.db.client }
})
const { shop, client } = shopVariants()
vi.mock('../../shopify/admin-client.js', async (importOriginal) => ({ ...await importOriginal<object>(), shopifyAdmin: () => client.shopifyAdmin(), shopifyAdminReader: () => client.shopifyAdminReader() }))
vi.mock('../../outbound-enqueue.js', async (importOriginal) => ({ ...await importOriginal<object>(), fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: vi.fn(async () => null) }))
vi.mock('../../product-event.service.js', () => ({ productEventService: { emit: vi.fn(async () => undefined), emitMany: vi.fn(), emitManyTx: vi.fn() } }))

import prisma from '../../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'
import outboundSyncService from '../../outbound-sync.service.js'
import { __resetShopifyPublishGateForTests } from '../../shopify-publish-gate.service.js'
import { resetSaleWindowColumnCache } from '../../pim/sale-window.js'
import { forgetPrices } from '../prices/prices-read.js'
import { sendHeldPrices } from '../../pim/channel-price-write.service.js'
import type { SaleAsk } from './sale-plan.js'
import { salesList } from './sales-read.js'
import { endSale, makeSale, putBack, tickSales } from './sale-write.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
let account = ''
/** An hour of a day in Rome (winter: UTC+1). */
const rome = (day: string, time: string) => new Date(`${day}T${time}:00+01:00`)
/** The clock runs, then the sender 31 seconds later (a price is held for 30 seconds). Nobody else does anything. */
const clock = async (at: Date) => {
  vi.setSystemTime(at); await tickSales(at)
  vi.setSystemTime(new Date(at.getTime() + 31_000)); return outboundSyncService.processPendingSyncs()
}
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: rome('2027-03-01', '12:00') })
  await state.db.db.exec('ALTER TABLE "ChannelListing" ADD COLUMN IF NOT EXISTS "salePriceStart" DATE; ALTER TABLE "ChannelListing" ADD COLUMN IF NOT EXISTS "salePriceEnd" DATE;')
  resetSaleWindowColumnCache()
  await scoped(async () => {
    await prisma.marketplace.create({ data: { channel: 'SHOPIFY', code: 'GLOBAL', name: 'Shopify', currency: 'EUR', vatRate: 22, region: 'EU', language: 'en', languages: ['en'] } })
    account = (await prisma.channelConnection.create({ data: { channelType: 'SHOPIFY', accountLabel: 'Store', isActive: true, isPrimary: true } })).id
  })
}, 180_000)
beforeEach(() => { shop.reset(); __resetShopifyPublishGateForTests(); vi.setSystemTime(rome('2027-03-01', '12:00')); vi.stubEnv('NEXUS_ENABLE_SHOPIFY_PUBLISH', 'true'); vi.stubEnv('SHOPIFY_PUBLISH_MODE', 'live') })
afterEach(() => vi.unstubAllEnvs())
afterAll(async () => { vi.useRealTimers(); await state.db?.close() }, 60_000)

let n = 10
/** A product of 100 euro that sells in the store; `store`: what a buyer sees there now. */
async function sells(sku: string, over: Record<string, unknown> = {}, store: [string, string | null] = ['100.00', null], attributes: Record<string, unknown> = {}) {
  const ids = shop.add(++n, sku, ...store)
  const product = await prisma.product.create({ data: { sku, name: sku, basePrice: 100, costPrice: 20 } as never })
  const listing = await prisma.channelListing.create({ data: {
    productId: product.id, channel: 'SHOPIFY', marketplace: 'GLOBAL', region: 'GLOBAL', channelMarket: 'SHOPIFY_GLOBAL', channelConnectionId: account, listingStatus: 'ACTIVE', isPublished: true, externalListingId: ids.shopifyProductId,
    price: 100, followMasterPrice: true, platformAttributes: { ...ids, ...attributes }, ...over,
  } as never })
  return { productId: product.id, listingId: listing.id }
}
const sale = (productIds: string[], over: Partial<SaleAsk> = {}) => {
  forgetPrices()
  return makeSale({ name: 'March', how: 'PERCENT', value: 20, endsIn90: false, firstDay: '2027-03-03', lastDay: '2027-03-05', productIds, where: ['SHOPIFY:GLOBAL'], ...over }, { by: 'person-1' })
}

describe('🔴 the store during a sale and after it, by the clock alone', () => {
  it('the price and the crossed-out price change on the first day, stay, and are both back the minute after the last one', () => scoped(async () => {
    const follows = await sells('B-FOLLOWS')
    // An own price of 95, with a crossed-out price of 120 that Nexus wrote down.
    const own = await sells('B-OWN', { followMasterPrice: false, price: 95, priceOverride: 95 }, ['95.00', '120.00'], { compareAtPrice: 120 })
    // The store itself shows a crossed-out price; Nexus never heard of it.
    const theirs = await sells('B-THEIRS', {}, ['100.00', '130.00'])
    // A family that Nexus made in the store: its prices go through the other sender.
    const native = await sells('B-NATIVE', {}, ['100.00', null], { nexusFamilyId: 'family-1' })
    const seen = () => ['B-FOLLOWS', 'B-OWN', 'B-THEIRS', 'B-NATIVE'].map((sku) => shop.buyerSees(sku))
    const before = ['100.00', '95.00 (was 120.00)', '100.00 (was 130.00)', '100.00']
    expect(await sale([follows.productId, own.productId, theirs.productId, native.productId])).toMatchObject({ count: 4, refused: [] })

    await clock(rome('2027-03-02', '23:55'))
    expect(seen()).toEqual(before)
    expect(shop.writes).toEqual([])
    const during = ['80.00 (was 100.00)', '76.00 (was 95.00)', '80.00 (was 100.00)', '80.00 (was 100.00)']
    await clock(rome('2027-03-03', '00:05'))
    expect(seen()).toEqual(during)
    // The clock looks every five minutes: nothing is sent a second time.
    for (const time of ['00:10', '12:00']) await clock(rome('2027-03-04', time))
    await clock(rome('2027-03-05', '23:55'))
    expect(seen()).toEqual(during)
    expect(shop.writes).toHaveLength(4)

    await clock(rome('2027-03-06', '00:05'))
    expect(seen()).toEqual(before)
    await clock(rome('2027-03-06', '00:10'))
    expect(shop.writes).toHaveLength(8)
    const listing = (id: string) => prisma.channelListing.findUniqueOrThrow({ where: { id }, select: { price: true, followMasterPrice: true } }).then((l) => [Number(l.price), l.followMasterPrice])
    expect(await Promise.all([follows, own, theirs, native].map((one) => listing(one.listingId)))).toEqual([[100, true], [95, false], [100, true], [100, true]])
    expect(await prisma.priceSale.count({ where: { endedAt: null } })).toBe(0)
  }))
})

describe('🔴 the store when something goes wrong', () => {
  const today = { firstDay: '2027-03-01', lastDay: '2027-03-02' }
  const line = (saleId: string) => prisma.priceSaleLine.findFirstOrThrow({ where: { saleId } })
  it('the line breaks after the store did it: the price goes once more, buyers never see a wrong one, and the sale ends as it should', () => scoped(async () => {
    const one = await sells('B-LOST', {}, ['100.00', '130.00'])
    const { saleId } = await sale([one.productId], today)
    shop.lost = () => { shop.lost = null; throw new Error('Shopify request failed (HTTP 502). Retry after checking the account and request status.') }
    await clock(rome('2027-03-01', '12:05'))
    expect(shop.buyerSees('B-LOST')).toBe('80.00 (was 100.00)')
    for (const time of ['12:20', '12:40', '13:30']) await clock(rome('2027-03-01', time))
    expect(await prisma.outboundSyncQueue.findMany({ where: { channelListingId: one.listingId }, select: { syncStatus: true } })).toEqual([{ syncStatus: 'SUCCESS' }])
    await clock(rome('2027-03-03', '00:05'))
    expect(shop.buyerSees('B-LOST')).toBe('100.00 (was 130.00)')
    expect((await line(saleId!)).state).toBe('ENDED')
  }))
  it('the store takes the price and not the crossed-out one: that is no success, and the row says it', () => scoped(async () => {
    const one = await sells('B-HALF')
    await sale([one.productId], today)
    shop.forgetsCompareAt = true
    await clock(rome('2027-03-01', '12:05'))
    expect(await prisma.outboundSyncQueue.findFirstOrThrow({ where: { channelListingId: one.listingId } })).toMatchObject({ syncStatus: 'FAILED', errorMessage: 'Shopify took the price of B-HALF, but it shows no crossed-out price, not 100.00.' })
    shop.forgetsCompareAt = false
    for (const time of ['12:20', '12:40', '13:30']) await clock(rome('2027-03-01', time))
    expect(shop.buyerSees('B-HALF')).toBe('80.00 (was 100.00)')
  }))
  it('the store does not say what it shows: the sale goes all the same, and its line tells the person to look after it', () => scoped(async () => {
    const one = await sells('B-SILENT', {}, ['100.00', '130.00'])
    const reader = client.shopifyAdminReader
    client.shopifyAdminReader = async () => { throw new Error('Shopify request failed (HTTP 503).') }
    try {
      const { saleId } = await sale([one.productId], today)
      expect(await line(saleId!)).toMatchObject({ state: 'ON', words: expect.stringMatching(/did not say if it had a crossed-out price/) })
    } finally { client.shopifyAdminReader = reader }
  }))
  it('the listing is paused when the sale ends: buyers still see the sale, so the list never says that every price is back; it goes when the pause ends', () => scoped(async () => {
    const one = await sells('B-PAUSED', {}, ['100.00', '130.00'])
    const { saleId } = await sale([one.productId], today)
    await clock(rome('2027-03-01', '12:05'))
    await prisma.channelListing.update({ where: { id: one.listingId }, data: { syncPaused: true } })
    await clock(rome('2027-03-03', '00:05'))
    expect(shop.buyerSees('B-PAUSED')).toBe('80.00 (was 100.00)')
    const row = async () => { forgetPrices(); return (await salesList(true, new Date())).rows.find((r) => r.id === saleId)! }
    expect(await row()).toMatchObject({ state: { code: 'NOT_BACK', words: '1 price not back: its listing is paused' }, problems: [{ sku: 'B-PAUSED', where: 'Shopify', words: expect.stringMatching(/paused/i) }] })
    await prisma.channelListing.update({ where: { id: one.listingId }, data: { syncPaused: false } })
    await sendHeldPrices({ listingIds: [one.listingId], actor: 'person-1', cause: 'resume' })
    await clock(rome('2027-03-03', '00:10'))
    expect(shop.buyerSees('B-PAUSED')).toBe('100.00 (was 130.00)')
    expect((await row()).state).toEqual({ code: 'ENDED', words: 'Every price is back' })
  }))
  it('the listing is paused when the sale begins: its line says so, and the price goes with its crossed-out one when the pause ends', () => scoped(async () => {
    const one = await sells('B-PAUSED-FIRST', {}, ['100.00', '130.00'])
    const { saleId } = await sale([one.productId])
    await prisma.channelListing.update({ where: { id: one.listingId }, data: { syncPaused: true } })
    await clock(rome('2027-03-03', '00:05'))
    expect([shop.buyerSees('B-PAUSED-FIRST'), await line(saleId!)]).toEqual(['100.00 (was 130.00)', expect.objectContaining({ state: 'ON', words: expect.stringMatching(/paused/i) })])
    await prisma.channelListing.update({ where: { id: one.listingId }, data: { syncPaused: false } })
    await sendHeldPrices({ listingIds: [one.listingId], actor: 'person-1', cause: 'resume' })
    await clock(rome('2027-03-03', '00:10'))
    expect(shop.buyerSees('B-PAUSED-FIRST')).toBe('80.00 (was 100.00)')
    await clock(rome('2027-03-06', '00:05'))
    expect(shop.buyerSees('B-PAUSED-FIRST')).toBe('100.00 (was 130.00)')
  }))
  it('two sales one after the other: the crossed-out price of the store is back after both, never the one of the first sale', () => scoped(async () => {
    const one = await sells('B-TWO', {}, ['100.00', '130.00'])
    await sale([one.productId], today); await sale([one.productId], { firstDay: '2027-03-03', lastDay: '2027-03-04', value: 30, name: 'Next' })
    await clock(rome('2027-03-01', '12:05'))
    expect(shop.buyerSees('B-TWO')).toBe('80.00 (was 100.00)')
    // The first one ends and the second begins in the same run of the clock: the store still shows the first.
    await clock(rome('2027-03-03', '00:05'))
    // By the EU rule the old price is the lowest of the 30 days before: the one of the first sale.
    expect(shop.buyerSees('B-TWO')).toBe('70.00 (was 80.00)')
    await clock(rome('2027-03-05', '00:05'))
    expect(shop.buyerSees('B-TWO')).toBe('100.00 (was 130.00)')
  }))
  it('"End now" from a page, and an old price that the store refuses: "put it back" gives buyers both old prices', () => scoped(async () => {
    const one = await sells('B-REFUSED', {}, ['100.00', '130.00'])
    const { saleId } = await sale([one.productId], today)
    await clock(rome('2027-03-01', '12:05'))
    await endSale(saleId!, 'person-1')
    shop.trouble = () => { throw new Error('Shopify request failed (HTTP 402).') }
    await clock(rome('2027-03-01', '12:20'))
    await prisma.outboundSyncQueue.updateMany({ where: { syncStatus: 'FAILED' }, data: { isDead: true, nextRetryAt: null } })
    await clock(rome('2027-03-01', '12:25'))
    expect((await line(saleId!)).state).toBe('NOT_BACK')
    shop.trouble = null; __resetShopifyPublishGateForTests()
    expect(await putBack(saleId!, 'person-1')).toEqual({ ended: true, failed: [] })
    await clock(rome('2027-03-01', '12:30'))
    expect(shop.buyerSees('B-REFUSED')).toBe('100.00 (was 130.00)')
  }))
})
