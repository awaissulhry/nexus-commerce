/**
 * The first minutes after a release: the clock of the sales (`tickSales`, on by default) finds a shop full of old things,
 * and does NOTHING to them. It touches only sales a person made, and sent, in Pricing.
 *
 * In the shop: an event that ended long ago and whose sale price still stands on a listing, an event that runs, a discount
 * that was ended in Nexus and still runs on eBay, one that runs, one whose last day is over, and old sale prices with and
 * without days. The leftovers are shown and wait for a person. Real PostgreSQL in-process (PGlite). Every id is invented.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any, asked: [] as string[] }))
vi.mock('@nexus/database', async (importOriginal) => {
  const { formulaDatabase } = await import('../../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { ...await importOriginal<any>(), default: state.db.client, prisma: state.db.client }
})
vi.mock('../../outbound-enqueue.js', async (importOriginal) => ({ ...await importOriginal<any>(), fireOutboundJobs: vi.fn(async (rows: unknown[]) => { state.asked.push(`queue ${rows.length}`) }) }))
vi.mock('../../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: vi.fn(async () => null) }))
vi.mock('../../product-event.service.js', () => ({ productEventService: { emit: vi.fn(async () => undefined), emitMany: vi.fn(), emitManyTx: vi.fn() } }))
vi.mock('../../ebay-auth.service.js', () => ({ EbayAuthService: class { getValidToken = async () => 'token' }, ebayAuthService: {} }))
vi.mock('../../gateway/ebay.js', () => ({ ebaySend: vi.fn(async (_id: string, url: string, init: RequestInit) => { state.asked.push(`${init.method} ${new URL(url).pathname.replace('/sell/marketing/v1', '')}`); return new Response(null, { status: 204 }) }) }))

import prisma from '../../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'
import { resetSaleWindowColumnCache } from '../../pim/sale-window.js'
import { forgetPrices } from '../prices/prices-read.js'
import { endLeftovers } from './leftovers.js'
import { salesList } from './sales-read.js'
import { tickSales } from './sale-write.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const NOW = new Date()
const at = (n: number) => new Date(NOW.getTime() + n * 86_400_000)
const day = (n: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(at(n))
const ids: Record<string, string> = {}

beforeAll(async () => {
  await state.db.db.exec('ALTER TABLE "ChannelListing" ADD COLUMN IF NOT EXISTS "salePriceStart" DATE; ALTER TABLE "ChannelListing" ADD COLUMN IF NOT EXISTS "salePriceEnd" DATE;')
  resetSaleWindowColumnCache()
  await scoped(async () => {
    const account: Record<string, string> = {}
    for (const channel of ['AMAZON', 'EBAY', 'SHOPIFY']) {
      await prisma.marketplace.create({ data: { channel, code: channel === 'SHOPIFY' ? 'GLOBAL' : 'IT', name: channel, currency: 'EUR', vatRate: 22, region: 'EU', language: 'it', languages: ['it'] } })
      account[channel] = (await prisma.channelConnection.create({ data: { channelType: channel, accountLabel: channel, isActive: true, isPrimary: true } })).id
    }
    const listing = async (id: string, channel: string, over: Record<string, unknown> = {}, days?: [string, string]) => {
      await prisma.product.create({ data: { id, sku: id.toUpperCase(), name: id, basePrice: 100, costPrice: 20, status: 'ACTIVE', images: { create: [{ url: 'https://photos.test/a.jpg', type: 'MAIN' }] } } as never })
      ids[id] = (await prisma.channelListing.create({ data: { productId: id, channel, marketplace: channel === 'SHOPIFY' ? 'GLOBAL' : 'IT', region: 'IT', channelMarket: `${channel}_IT`, channelConnectionId: account[channel], listingStatus: 'ACTIVE', isPublished: true, externalListingId: `X-${id}`, price: 100, followMasterPrice: true, ...over } as never })).id
      if (days) await state.db.db.exec(`UPDATE "ChannelListing" SET "salePriceStart" = '${days[0]}', "salePriceEnd" = '${days[1]}' WHERE id = '${ids[id]}'`)
    }
    await listing('hangs', 'AMAZON', { salePrice: 80, lastOverrideBy: 'promotion:old-event' }, [day(-60), day(-40)])
    await listing('no-days', 'AMAZON', { salePrice: 75 })
    await listing('typed', 'AMAZON', { salePrice: 70 }, [day(-3), day(3)])
    await listing('shop', 'SHOPIFY', { salePrice: 60, platformAttributes: { compareAtPrice: 120 } })
    for (const id of ['eb-alive', 'eb-runs', 'eb-over', 'eb-draft']) await listing(id, 'EBAY')
    const event = (id: string, name: string, from: number, to: number, isActive: boolean) => prisma.retailEvent.create({ data: { id, name, startDate: at(from), endDate: at(to), expectedLift: 1, isActive, priceActions: { create: [{ action: 'PERCENT_OFF', value: 20, channel: 'AMAZON', isActive }] } } as never })
    await event('old-event', 'Long ago', -60, -40, true)
    await event('now-event', 'Runs', -5, 5, true)
    const markdown = (id: string, status: string, externalPromotionId: string | null, from: number, to: number | null) => prisma.ebayMarkdown.create({ data: { id: `m-${id}`, channelListingId: ids[id], discountType: 'PERCENTAGE', discountValue: 10, originalPrice: 100, markdownPrice: 90, currency: 'EUR', status, externalPromotionId, startDate: at(from), endDate: to === null ? null : at(to) } as never })
    await markdown('eb-alive', 'ENDED', 'P-ALIVE', -30, null)
    await markdown('eb-runs', 'ACTIVE', 'P-RUNS', -5, 9)
    await markdown('eb-over', 'ACTIVE', 'P-OVER', -30, -2)
    await markdown('eb-draft', 'DRAFT', null, -5, 9)
    await prisma.ebayVolumePromotion.create({ data: { id: 'v-alive', name: 'Two pairs', marketplace: 'IT', tiers: [{ minQty: 2, percentOff: 5 }], skus: ['EB-RUNS'], status: 'ENDED', externalPromotionId: 'V-ALIVE', startDate: at(-9) } as never })
  })
}, 180_000)
afterEach(() => vi.unstubAllEnvs())
afterAll(async () => { await state.db?.close() }, 60_000)

/** Everything a buyer could feel, and what stands behind it. */
const shop = async () => JSON.stringify({
  listings: await state.db.db.query('SELECT id, price, "priceOverride", "salePrice", "salePriceStart", "salePriceEnd", "followMasterPrice", "platformAttributes", version FROM "ChannelListing" ORDER BY id').then((r: any) => r.rows),
  events: await prisma.retailEvent.findMany({ orderBy: { id: 'asc' }, include: { priceActions: true } }), markdowns: await prisma.ebayMarkdown.findMany({ orderBy: { id: 'asc' } }), volume: await prisma.ebayVolumePromotion.findMany(),
})

describe('the clock on an old shop', () => {
  it('🔴 runs three times, before and after somebody opened the list: nothing changes, no price row, no question to a channel', () => scoped(async () => {
    // Everything that could send is switched on, as it may be in the real shop.
    for (const flag of ['NEXUS_EBAY_MARKDOWN_LIVE', 'NEXUS_EBAY_VOLUME_LIVE', 'NEXUS_REPRICER_LIVE', 'NEXUS_ENABLE_PRICING_CRON']) vi.stubEnv(flag, '1')
    const before = await shop()
    for (let i = 0; i < 3; i++) expect(await tickSales(new Date(NOW.getTime() + i * 300_000))).toEqual({ begun: 0, ended: 0, notBack: 0 })
    // The list writes the old markdowns down as sales. That makes them no work for the clock, also days later.
    await salesList(true)
    expect(await prisma.priceSale.count()).toBeGreaterThan(0)
    for (const days of [0, 1, 20]) expect(await tickSales(at(days))).toEqual({ begun: 0, ended: 0, notBack: 0 })
    expect(await shop()).toBe(before)
    expect(await prisma.outboundSyncQueue.count()).toBe(0)
    expect(state.asked).toEqual([])
  }))
  it('🔴 what was ended only in Nexus is shown, and ends on eBay when a person says so', () => scoped(async () => {
    vi.stubEnv('NEXUS_EBAY_MARKDOWN_LIVE', '1'); vi.stubEnv('NEXUS_EBAY_VOLUME_LIVE', '1')
    forgetPrices()
    const { leftovers } = await salesList(true)
    expect(leftovers).toMatchObject({ count: 2, words: '2 discounts still run on eBay although they ended here.', ids: expect.arrayContaining(['markdown:m-eb-alive', 'volume:v-alive']) })
    expect(state.asked).toEqual([])
    expect(await endLeftovers(leftovers!.ids, 'user-1')).toEqual({ ended: 2, failed: [] })
    expect(state.asked).toEqual(['PUT /item_price_markdown/P-ALIVE', 'PUT /item_promotion/V-ALIVE'])
    expect((await salesList(true)).leftovers).toBeNull()
  }))
})
