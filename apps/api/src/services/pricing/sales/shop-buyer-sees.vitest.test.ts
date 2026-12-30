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
import { MasterPriceService } from '../../master-price.service.js'
import { sendHeldPrices, writeChannelPrices } from '../../pim/channel-price-write.service.js'
import type { SaleAsk } from './sale-plan.js'
import { salesList } from './sales-read.js'
import { runAdsRetentionOnce } from '../../../jobs/ads-retention.job.js'
import { endSale, makeSale, putBack, tickSales, undoEnd } from './sale-write.js'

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

describe('🔴 what else can move a price while a sale ends, and after it', () => {
  const today = { firstDay: '2027-03-01', lastDay: '2027-03-02' }
  const lineOf = (saleId: string | null) => prisma.priceSaleLine.findFirstOrThrow({ where: { saleId: saleId! } })
  const row = async (saleId: string | null) => { forgetPrices(); return (await salesList(true, new Date())).rows.find((r) => r.id === saleId)! }
  const master = (productId: string, price: number) => new MasterPriceService(prisma as never).update(productId, price, { actor: 'person-1' } as never)
  const send = (at: Date) => { vi.setSystemTime(at); return outboundSyncService.processPendingSyncs() }
  /** The store says no to the old price, for good. Answers the sale that is over and not back. */
  const notBack = async (one: { productId: string }) => {
    const { saleId } = await sale([one.productId], { ...today, name: 'A' })
    await clock(rome('2027-03-01', '12:05'))
    await endSale(saleId!, 'person-1')
    shop.trouble = () => { throw new Error('Shopify request failed (HTTP 402).') }
    await clock(rome('2027-03-01', '12:20'))
    await prisma.outboundSyncQueue.updateMany({ where: { syncStatus: 'FAILED' }, data: { isDead: true, nextRetryAt: null } })
    await clock(rome('2027-03-01', '12:25'))
    expect((await lineOf(saleId)).state).toBe('NOT_BACK')
    shop.trouble = null; __resetShopifyPublishGateForTests()
    return saleId!
  }

  it.each([['at the same price', 20, '80.00 (was 100.00)'], ['at another price', 40, '60.00 (was 100.00)']])('"put it back" of a sale that is over, while another one runs %s: nothing is written, its line is closed, and the other sale ends as it should', (_words, value, during) => scoped(async () => {
    const one = await sells(`B-OVER-${value}`, {}, ['100.00', '130.00'])
    const a = await notBack(one)
    const { saleId: b } = await sale([one.productId], { firstDay: '2027-03-01', lastDay: '2027-03-05', value, name: 'B' })
    await send(rome('2027-03-01', '12:40'))
    expect(shop.buyerSees(`B-OVER-${value}`)).toBe(during)
    const writes = shop.writes.length
    expect(await putBack(a, 'person-1')).toEqual({ ended: true, failed: [] })
    await clock(rome('2027-03-01', '12:50'))
    expect([shop.buyerSees(`B-OVER-${value}`), shop.writes.length]).toEqual([during, writes])
    expect([await lineOf(a), await lineOf(b)]).toEqual([expect.objectContaining({ state: 'ENDED', words: expect.stringContaining('Another sale') }), expect.objectContaining({ state: 'ON' })])
    await clock(rome('2027-03-06', '00:05'))
    expect(shop.buyerSees(`B-OVER-${value}`)).toBe('100.00 (was 130.00)')
  }))
  it('"Undo" of an end, after another sale took the price: refused with its name, and nothing changes', () => scoped(async () => {
    const one = await sells('B-UNDO-LATE')
    const { saleId: a } = await sale([one.productId], { ...today, name: 'A' })
    await endSale(a!, 'person-1')
    const { saleId: b } = await sale([one.productId], { ...today, name: 'B', value: 30 })
    await expect(undoEnd(a!, 'person-1')).rejects.toThrow('B-UNDO-LATE: Already in "B" until 2 Mar. Make a new sale for the others.')
    expect([(await lineOf(a)).state, (await lineOf(b)).state]).toEqual(['ENDED', 'ON'])
  }))

  it('a new master price in the 30 seconds after the end (both clocks run at midnight): no crossed-out price of the sale stays', () => scoped(async () => {
    const one = await sells('B-MIDNIGHT', {}, ['100.00', null])
    const { saleId } = await sale([one.productId], today)
    await clock(rome('2027-03-01', '12:05'))
    const midnight = rome('2027-03-03', '00:00')
    vi.setSystemTime(midnight); await tickSales(midnight)
    vi.setSystemTime(new Date(midnight.getTime() + 5_000)); await master(one.productId, 90)
    await send(new Date(midnight.getTime() + 60_000))
    expect(shop.buyerSees('B-MIDNIGHT')).toBe('90.00')
    expect([...shop.variants.values()].map((v) => v.compareAtPrice)).toEqual([null])
    expect((await row(saleId)).state).toEqual({ code: 'ENDED', words: 'Every price is back' })
  }))
  it('two new master prices one after the other, and one in a pause: the crossed-out price from before the sale goes along each time', () => scoped(async () => {
    const [twice, paused] = [await sells('B-TWICE', {}, ['100.00', '130.00']), await sells('B-PAUSE-MASTER', {}, ['100.00', '130.00'])]
    await sale([twice.productId, paused.productId], today)
    await clock(rome('2027-03-01', '12:05'))
    await prisma.channelListing.update({ where: { id: paused.listingId }, data: { syncPaused: true } })
    const midnight = rome('2027-03-03', '00:00')
    vi.setSystemTime(midnight); await tickSales(midnight)
    for (const [i, price] of [90, 95].entries()) for (const one of [twice, paused]) { vi.setSystemTime(new Date(midnight.getTime() + 5_000 * (i + 1))); await master(one.productId, price) }
    await send(new Date(midnight.getTime() + 60_000))
    expect(shop.buyerSees('B-TWICE')).toBe('95.00 (was 130.00)')
    expect(shop.buyerSees('B-PAUSE-MASTER')).toBe('80.00 (was 100.00)')
    await prisma.channelListing.update({ where: { id: paused.listingId }, data: { syncPaused: false } })
    await sendHeldPrices({ listingIds: [paused.listingId], actor: 'person-1', cause: 'resume' })
    await clock(rome('2027-03-03', '00:10'))
    expect(shop.buyerSees('B-PAUSE-MASTER')).toBe('95.00 (was 130.00)')
  }))
  it('the store refused the old price for good, then the master price moves: the crossed-out price of the sale goes too, and the sale is over', () => scoped(async () => {
    const one = await sells('B-DEAD', {}, ['100.00', null])
    const saleId = await notBack(one)
    await master(one.productId, 90)
    await send(rome('2027-03-01', '12:40'))
    expect(shop.buyerSees('B-DEAD')).toBe('90.00')
    expect([...shop.variants.values()].map((v) => v.compareAtPrice)).toEqual([null])
    await clock(rome('2027-03-01', '12:45'))
    expect((await row(saleId)).state).toEqual({ code: 'ENDED', words: 'Every price is back' })
  }))

  it('the old price was refused, the listing is paused, "put it back" is pressed: it is kept, said, and goes when the pause ends', () => scoped(async () => {
    const one = await sells('B-PAUSED-BACK', {}, ['100.00', '130.00'])
    const saleId = await notBack(one)
    await prisma.channelListing.update({ where: { id: one.listingId }, data: { syncPaused: true } })
    await putBack(saleId, 'person-1')
    expect((await row(saleId))).toMatchObject({ state: { code: 'NOT_BACK', words: '1 price not back: its listing is paused' }, problems: [expect.objectContaining({ words: expect.stringMatching(/paused/i) })] })
    await prisma.channelListing.update({ where: { id: one.listingId }, data: { syncPaused: false } })
    await sendHeldPrices({ listingIds: [one.listingId], actor: 'person-1', cause: 'resume' })
    await clock(rome('2027-03-01', '12:50'))
    expect(shop.buyerSees('B-PAUSED-BACK')).toBe('100.00 (was 130.00)')
  }))

  it('the sale ended well, and a later price is refused: that is no matter of the sale. When the price that took its place in the 30 seconds is refused, it is', () => scoped(async () => {
    const [well, never] = [await sells('B-WELL'), await sells('B-NEVER')]
    const a = (await sale([well.productId], today)).saleId, b = (await sale([never.productId], { ...today, name: 'Never' })).saleId
    await clock(rome('2027-03-01', '12:05'))
    await endSale(a!, 'person-1'); await send(new Date(Date.now() + 31_000))
    expect(shop.buyerSees('B-WELL')).toBe('100.00')
    vi.setSystemTime(rome('2027-03-01', '12:10')); await master(well.productId, 60)
    await endSale(b!, 'person-1'); vi.setSystemTime(new Date(Date.now() + 5_000)); await master(never.productId, 60)
    shop.trouble = () => { throw new Error('Shopify request failed (HTTP 402).') }
    await send(rome('2027-03-01', '12:20'))
    await prisma.outboundSyncQueue.updateMany({ where: { syncStatus: 'FAILED' }, data: { isDead: true, nextRetryAt: null } })
    await clock(rome('2027-03-01', '12:25'))
    expect([shop.buyerSees('B-WELL'), (await lineOf(a)).state]).toEqual(['100.00', 'ENDED'])
    expect([shop.buyerSees('B-NEVER'), (await lineOf(b)).state]).toEqual(['80.00 (was 100.00)', 'NOT_BACK'])
  }))

  it('the master price falls under the sale while it runs: the list says it, and after the sale buyers pay the new one', () => scoped(async () => {
    const one = await sells('B-FALLS', {}, ['100.00', null])
    const { saleId } = await sale([one.productId], today)
    await clock(rome('2027-03-01', '12:05'))
    await master(one.productId, 70)
    expect((await row(saleId)).problems).toEqual([{ sku: 'B-FALLS', where: 'Shopify', words: 'The price without the sale is €70.00 now: buyers pay more in the sale. End it, or change the price.' }])
    await clock(rome('2027-03-03', '00:05'))
    expect(shop.buyerSees('B-FALLS')).toBe('70.00')
  }))

  it('a store that sells in other money than the master price, with a price of its own that nobody typed as such: it comes back too', () => scoped(async () => {
    await prisma.marketplace.updateMany({ where: { channel: 'SHOPIFY' }, data: { currency: 'USD' } })
    try {
      const one = await sells('B-DOLLAR', { price: 110 }, ['110.00', null])
      const { saleId } = await makeSale({ name: 'Dollar', how: 'PERCENT', value: 20, endsIn90: false, ...today, productIds: [one.productId], where: ['SHOPIFY:GLOBAL'] }, { by: 'person-1', lowToo: true })
      await clock(rome('2027-03-01', '12:05'))
      expect(shop.buyerSees('B-DOLLAR')).toBe('88.00 (was 110.00)')
      await clock(rome('2027-03-03', '00:05'))
      expect(shop.buyerSees('B-DOLLAR')).toBe('110.00')
      expect(await prisma.channelListing.findUniqueOrThrow({ where: { id: one.listingId }, select: { followMasterPrice: true, priceOverride: true } })).toEqual({ followMasterPrice: true, priceOverride: null })
      expect((await lineOf(saleId)).state).toBe('ENDED')
    } finally { await prisma.marketplace.updateMany({ where: { channel: 'SHOPIFY' }, data: { currency: 'EUR' } }) }
  }))
})

describe('🔴 a crossed-out price is said again only when it is still the one that Nexus holds', () => {
  const today = { firstDay: '2027-03-01', lastDay: '2027-03-02' }
  const master = (productId: string, price: number) => new MasterPriceService(prisma as never).update(productId, price, { actor: 'person-1' } as never)
  const typed = (listingId: string, price: number) => writeChannelPrices({ targets: [{ listingId, price, unguardedReason: 'test' as never }], actor: 'person-1', source: 'MANUAL_OVERRIDE', reason: 'typed' })
  const send = (at: Date) => { vi.setSystemTime(at); return outboundSyncService.processPendingSyncs() }
  const inStore = (sku: string) => [...shop.variants.values()].find((v) => v.sku === sku)!
  const no = () => { throw new Error('Shopify request failed (HTTP 402).') }
  const forGood = () => prisma.outboundSyncQueue.updateMany({ where: { syncStatus: 'FAILED' }, data: { isDead: true, nextRetryAt: null } })
  /** What a person writes in Shopify, and Nexus reads from the file of the store. */
  const fromTheFile = async (listingId: string, sku: string, compareAt: number) => {
    inStore(sku).compareAtPrice = compareAt.toFixed(2)
    await writeChannelPrices({ targets: [{ listingId, compareAt, unguardedReason: 'channel-file-import' as never }], recordOnly: 'channel-file-import', actor: 'person-1', source: 'CHANNEL_FILE_IMPORT' as never, reason: 'file' })
  }

  it('the store refused the START for good, the sale ended well, and the clean-up took the good rows: weeks later a new price brings nothing back', () => scoped(async () => {
    const [byMaster, byHand] = [await sells('B-WEEKS'), await sells('B-WEEKS-HAND')]
    await sale([byMaster.productId, byHand.productId], today)
    shop.trouble = no
    await clock(rome('2027-03-01', '12:05')); await forGood()
    shop.trouble = null; __resetShopifyPublishGateForTests()
    await clock(rome('2027-03-03', '00:05'))
    vi.setSystemTime(rome('2027-04-08', '12:00'))
    await runAdsRetentionOnce({ dryRun: false })
    const left = await prisma.outboundSyncQueue.findMany({ where: { channelListingId: { in: [byMaster.listingId, byHand.listingId] } }, select: { syncStatus: true, payload: true } })
    expect(left.map((q) => [q.syncStatus, (q.payload as { compareAtPrice?: number }).compareAtPrice])).toEqual([['FAILED', 100], ['FAILED', 100]])
    await master(byMaster.productId, 95); await typed(byHand.listingId, 95)
    await send(rome('2027-04-08', '12:01'))
    expect([inStore('B-WEEKS'), inStore('B-WEEKS-HAND')].map((v) => [v.price, v.compareAtPrice])).toEqual([['95.00', null], ['95.00', null]])
  }))
  it('the store refused the END for good, a person repaired it there with 140, and Nexus read that: the next prices leave it alone, also a late retry', () => scoped(async () => {
    const all = [await sells('B-HAND-MASTER'), await sells('B-HAND-TYPED'), await sells('B-HAND-RETRY')]
    const { saleId } = await sale(all.map((one) => one.productId), today)
    await clock(rome('2027-03-01', '12:05'))
    await endSale(saleId!, 'person-1')
    shop.trouble = no
    await clock(rome('2027-03-01', '12:10')); await forGood()
    shop.trouble = null; __resetShopifyPublishGateForTests()
    for (const [i, sku] of ['B-HAND-MASTER', 'B-HAND-TYPED', 'B-HAND-RETRY'].entries()) await fromTheFile(all[i].listingId, sku, 140)
    await master(all[0].productId, 105); await typed(all[1].listingId, 105)
    // This one is not dead yet: its retry comes after the person was there.
    await prisma.outboundSyncQueue.updateMany({ where: { channelListingId: all[2].listingId, syncStatus: 'FAILED' }, data: { isDead: false, nextRetryAt: new Date(), retryCount: 1 } })
    await send(rome('2027-03-01', '12:30'))
    expect(['B-HAND-MASTER', 'B-HAND-TYPED', 'B-HAND-RETRY'].map((sku) => shop.buyerSees(sku))).toEqual(['105.00 (was 140.00)', '105.00 (was 140.00)', '100.00 (was 140.00)'])
  }))
  it('an old file of the store is read in while the sale price is on its way: beside the sale price stands what the sale says', () => scoped(async () => {
    const one = await sells('B-OLD-FILE')
    await sale([one.productId], today)
    await writeChannelPrices({ targets: [{ listingId: one.listingId, compareAt: 150, unguardedReason: 'channel-file-import' as never }], recordOnly: 'channel-file-import', actor: 'person-1', source: 'CHANNEL_FILE_IMPORT' as never, reason: 'file' })
    await clock(rome('2027-03-01', '12:05'))
    expect(shop.buyerSees('B-OLD-FILE')).toBe('80.00 (was 100.00)')
  }))
  it('the end is on its way and fails after a newer price went out: its retry takes the crossed-out price of the sale away, but never one that a person made since', () => scoped(async () => {
    const [open, hand] = [await sells('B-LATE'), await sells('B-LATE-HAND')]
    const { saleId } = await sale([open.productId, hand.productId], today)
    await clock(rome('2027-03-01', '12:05'))
    await endSale(saleId!, 'person-1')
    // On its way at the moment the new prices are saved, so these cannot carry it.
    await prisma.outboundSyncQueue.updateMany({ where: { syncStatus: 'PENDING' }, data: { syncStatus: 'IN_PROGRESS' } })
    vi.setSystemTime(rome('2027-03-01', '12:10')); await master(open.productId, 95); await master(hand.productId, 95)
    await send(rome('2027-03-01', '12:12'))
    await fromTheFile(hand.listingId, 'B-LATE-HAND', 140)
    await prisma.outboundSyncQueue.updateMany({ where: { syncStatus: 'IN_PROGRESS' }, data: { syncStatus: 'FAILED', nextRetryAt: new Date(), retryCount: 1 } })
    await send(rome('2027-03-01', '12:20'))
    expect([shop.buyerSees('B-LATE'), shop.buyerSees('B-LATE-HAND')]).toEqual(['95.00', '95.00 (was 140.00)'])
  }))
  it('the note of the crossed-out price is gone from the listing: the end of a sale is still said, a refused start never', () => scoped(async () => {
    const [end, start] = [await sells('B-NO-NOTE-END'), await sells('B-NO-NOTE-START')]
    const { saleId } = await sale([end.productId], today)
    await clock(rome('2027-03-01', '12:05'))
    await endSale(saleId!, 'person-1')
    await sale([start.productId], { ...today, name: 'Start' })
    shop.trouble = no
    await clock(rome('2027-03-01', '12:10')); await forGood()
    shop.trouble = null; __resetShopifyPublishGateForTests()
    await prisma.priceSaleLine.updateMany({ where: { channelListingId: start.listingId }, data: { state: 'ENDED', endedAt: new Date() } })
    for (const one of [end, start]) {
      const { platformAttributes } = await prisma.channelListing.findUniqueOrThrow({ where: { id: one.listingId } })
      const { compareAtPrice: _gone, ...bag } = platformAttributes as Record<string, unknown>
      await prisma.channelListing.update({ where: { id: one.listingId }, data: { platformAttributes: bag as never } })
    }
    await typed(end.listingId, 95); await typed(start.listingId, 95)
    await send(rome('2027-03-01', '12:20'))
    expect([inStore('B-NO-NOTE-END'), inStore('B-NO-NOTE-START')].map((v) => [v.price, v.compareAtPrice])).toEqual([['95.00', null], ['95.00', null]])
  }))
})

describe('🔴 a sale never puts the price up', () => {
  const today = { firstDay: '2027-03-01', lastDay: '2027-03-05' }
  const master = (productId: string, price: number) => new MasterPriceService(prisma as never).update(productId, price, { actor: 'person-1' } as never)
  const lineOf = (saleId: string | null) => prisma.priceSaleLine.findFirstOrThrow({ where: { saleId: saleId! } })
  const said = (saleId: string | null) => lineOf(saleId).then((l) => [l.state, l.words])

  it('the master price falls under the sale price at midnight of the first day: the clock leaves the price alone and says why', () => scoped(async () => {
    const one = await sells('B-UP')
    const { saleId } = await sale([one.productId])
    vi.setSystemTime(rome('2027-03-03', '00:00')); await master(one.productId, 70)
    await clock(rome('2027-03-03', '00:05'))
    expect([shop.buyerSees('B-UP'), await said(saleId)]).toEqual(['70.00', ['REFUSED', '€80.00 is not below the price €70.00']])
    forgetPrices()
    expect((await salesList(true, new Date())).rows.find((r) => r.id === saleId)).toMatchObject({ state: { code: 'NOT_SENT', words: '€80.00 is not below the price €70.00' } })
  }))
  it('the master price falls to the very sale price: that is no sale either', () => scoped(async () => {
    const one = await sells('B-SAME')
    const { saleId } = await sale([one.productId])
    vi.setSystemTime(rome('2027-03-03', '00:00')); await master(one.productId, 80)
    await clock(rome('2027-03-03', '00:05'))
    expect([shop.buyerSees('B-SAME'), await said(saleId)]).toEqual(['80.00', ['REFUSED', '€80.00 is not below the price €80.00']])
  }))
  it('"Undo" of an end, after the master price fell: refused in words, and the store keeps the new price', () => scoped(async () => {
    const one = await sells('B-UP-UNDO')
    const { saleId } = await sale([one.productId], today)
    await clock(rome('2027-03-01', '12:05'))
    await endSale(saleId!, 'person-1'); await master(one.productId, 70)
    await clock(rome('2027-03-01', '12:10'))
    expect(await undoEnd(saleId!, 'person-1')).toMatchObject({ count: 0, refused: [{ sku: 'B-UP-UNDO', words: '€80.00 is not below the price €70.00' }] })
    await clock(rome('2027-03-01', '12:15'))
    expect([shop.buyerSees('B-UP-UNDO'), (await said(saleId))[0]]).toEqual(['70.00', 'REFUSED'])
  }))
  it('it waited behind another sale, and the master price fell in between', () => scoped(async () => {
    const one = await sells('B-UP-WAITS')
    const { saleId: a } = await sale([one.productId], { firstDay: '2027-03-01', lastDay: '2027-03-02', name: 'A' })
    const { saleId: b } = await sale([one.productId], { value: 30, name: 'B' })
    await clock(rome('2027-03-01', '12:05'))
    // The old price of A could not be written, so Nexus still has the sale price of A, and B waits.
    await prisma.priceSaleLine.updateMany({ where: { saleId: a! }, data: { state: 'NOT_BACK', words: 'refused' } })
    await clock(rome('2027-03-03', '00:05'))
    expect((await said(b))[0]).toBe('PLANNED')
    await putBack(a!, 'person-1'); await master(one.productId, 65)
    await clock(rome('2027-03-03', '00:10'))
    expect([shop.buyerSees('B-UP-WAITS'), await said(b)]).toEqual(['65.00', ['REFUSED', '€70.00 is not below the price €65.00']])
  }))
  it('the master price falls in the very second the sale begins: the second look sees it', () => scoped(async () => {
    const one = await sells('B-UP-SECOND')
    const { saleId } = await sale([one.productId])
    shop.meanwhile = () => master(one.productId, 70)
    await clock(rome('2027-03-03', '00:05'))
    expect([shop.meanwhile, shop.buyerSees('B-UP-SECOND'), await said(saleId)]).toEqual([null, '70.00', ['REFUSED', '€80.00 is not below the price €70.00']])
  }))
})

describe('🔴 "not back: its listing is paused" is said of the sale whose end waits there, and of no other', () => {
  const today = { firstDay: '2027-03-01', lastDay: '2027-03-02' }
  const row = async (saleId: string | null) => { forgetPrices(); return (await salesList(true, new Date())).rows.find((r) => r.id === saleId)! }
  const typed = (listingId: string, price: number) => writeChannelPrices({ targets: [{ listingId, price, unguardedReason: 'test' as never }], actor: 'person-1', source: 'MANUAL_OVERRIDE', reason: 'typed' })
  const pause = (id: string, syncPaused: boolean) => prisma.channelListing.update({ where: { id }, data: { syncPaused } })
  const BACK = { code: 'ENDED', words: 'Every price is back' }, WAITS = { code: 'NOT_BACK', words: '1 price not back: its listing is paused' }

  it('a sale of seven weeks ago with a word on its line, and a pause of today with a normal price in it, then with a new sale in it', () => scoped(async () => {
    const one = await sells('B-OLD-WORDS')
    const { saleId: a } = await sale([one.productId], { ...today, name: 'A' })
    await clock(rome('2027-03-01', '12:05'))
    await prisma.channelListing.update({ where: { id: one.listingId }, data: { price: 85, priceOverride: 85 } })
    await clock(rome('2027-03-03', '00:05'))
    expect([shop.buyerSees('B-OLD-WORDS'), (await prisma.priceSaleLine.findFirstOrThrow({ where: { saleId: a! } })).words]).toEqual(['85.00', 'The price was changed during the sale. It stays.'])
    vi.setSystemTime(rome('2027-04-20', '12:00'))
    const { saleId: b } = await sale([one.productId], { firstDay: '2027-04-21', lastDay: '2027-04-22', value: 40, name: 'B' })
    await pause(one.listingId, true); await typed(one.listingId, 90)
    expect(await row(a)).toMatchObject({ state: BACK, problems: [] })
    // The price of another sale waits in the same pause: that is no old price of the first one.
    await clock(rome('2027-04-21', '00:05'))
    expect((await prisma.priceSaleLine.findFirstOrThrow({ where: { saleId: b! } })).state).toBe('ON')
    expect(await row(a)).toMatchObject({ state: BACK, problems: [] })
    // B ends in the pause: its old price waits, and only B says it.
    await endSale(b!, 'person-1')
    expect([(await row(a)).state, (await row(b)).state]).toEqual([BACK, WAITS])
  }))
  it('the sale ended in the pause, and other prices came in that pause: it is still not back, until the pause ends', () => scoped(async () => {
    const one = await sells('B-STILL-WAITS')
    const { saleId } = await sale([one.productId], today)
    await clock(rome('2027-03-01', '12:05'))
    await pause(one.listingId, true)
    await clock(rome('2027-03-03', '00:05'))
    vi.setSystemTime(rome('2027-03-10', '12:00')); await typed(one.listingId, 95)
    expect((await row(saleId)).state).toEqual(WAITS)
    await pause(one.listingId, false)
    await sendHeldPrices({ listingIds: [one.listingId], actor: 'person-1', cause: 'resume' })
    await clock(rome('2027-03-10', '12:05'))
    expect([shop.buyerSees('B-STILL-WAITS'), (await row(saleId)).state]).toEqual(['95.00', BACK])
    // The next pause is no matter of it.
    await pause(one.listingId, true); await typed(one.listingId, 97)
    expect((await row(saleId)).state).toEqual(BACK)
  }))
})
