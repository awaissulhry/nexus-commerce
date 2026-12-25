/**
 * Pricing › Prices, the read: each price with the reason that really counts, what it leaves, its floor, what the channel
 * shows and what waits. The reasons must be the ones the price door sends by, and a second product may not cost a query.
 *
 * Real PostgreSQL in-process (PGlite). Every id and amount is invented.
 */
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async (importOriginal) => {
  const { formulaDatabase } = await import('../../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { ...await importOriginal<any>(), default: state.db.client, prisma: state.db.client }
})
vi.mock('../../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: vi.fn(async () => null) }))

import prisma from '../../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'
import { resetSaleWindowColumnCache } from '../../pim/sale-window.js'
import type { PriceBook } from './price-book.js'
import { pageOf, readPriceTable, type PriceCell, type PriceTable } from './prices-read.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const NOW = new Date('2026-12-24T09:00:00Z')
const ago = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000)
const accounts: Record<string, string> = {}
let table: PriceTable

const book: PriceBook = {
  ctx: { rates: { set: [], markets: new Map([['IT', 22], ['UK', 20], ['DE', 19]]) }, home: 'IT', perEuro: (c: string) => (c === 'EUR' ? 1 : c === 'GBP' ? 0.8 : null), channelSplitsVat: false, place: { timeZone: 'Europe/Rome', country: 'IT' } } as never,
  today: '2026-12-24', costs: { feeShare: () => ({ share: 0.15, perOrderCents: 0, measured: true }), usualLabel: () => 500 }, returnsShare: 0, returnsKnown: true, sold: new Map([['pr-a-m', 7]]),
}
const listing = (productId: string, channel: string, marketplace: string, over: Record<string, unknown> = {}, days?: [string, string]) => prisma.channelListing.create({ data: {
  productId, channel, marketplace, region: marketplace, channelMarket: `${channel}_${marketplace}`, channelConnectionId: accounts[channel], listingStatus: 'ACTIVE', isPublished: true, externalListingId: `X-${productId}-${channel}-${marketplace}`,
  price: 100, followMasterPrice: true, ...over,
} as never }).then(async (l) => { if (days) await prisma.$executeRawUnsafe('UPDATE "ChannelListing" SET "salePriceStart" = $2::date, "salePriceEnd" = $3::date WHERE id = $1', l.id, ...days); return l })
const product = (id: string, over: Record<string, unknown> = {}) => prisma.product.create({ data: { id, sku: id.toUpperCase(), name: 'Jacket', basePrice: 100, costPrice: 40, ...over } as never })
const own = (price: number) => ({ followMasterPrice: false, price, priceOverride: price })
const cell = (productId: string, key: string): PriceCell => table.rows.flatMap((r) => r.sizes).find((s) => s.productId === productId)!.cells[key]

beforeAll(async () => {
  await state.db.db.exec('ALTER TABLE "ChannelListing" ADD COLUMN IF NOT EXISTS "salePriceStart" DATE; ALTER TABLE "ChannelListing" ADD COLUMN IF NOT EXISTS "salePriceEnd" DATE;')
  resetSaleWindowColumnCache()
  await scoped(async () => {
    for (const [channel, code, currency] of [['AMAZON', 'IT', 'EUR'], ['AMAZON', 'DE', 'EUR'], ['AMAZON', 'UK', 'GBP'], ['EBAY', 'IT', 'EUR'], ['SHOPIFY', 'GLOBAL', 'EUR']]) {
      await prisma.marketplace.create({ data: { channel, code, name: code, currency, region: 'EU', language: 'en', languages: ['en'] } })
    }
    for (const channel of ['AMAZON', 'EBAY', 'SHOPIFY']) accounts[channel] = (await prisma.channelConnection.create({ data: { channelType: channel, accountLabel: channel, isActive: true, isPrimary: true } })).id
    const second = (await prisma.channelConnection.create({ data: { channelType: 'EBAY', accountLabel: 'Outlet', externalAccountId: 'outlet', isActive: true } })).id
    await product('pr-a', { isParent: true, productType: 'OUTERWEAR' })
    for (const size of ['s', 'm', 'l']) await product(`pr-a-${size}`, { parentId: 'pr-a', variantAttributes: { Color: 'Black', Size: size.toUpperCase() } })
    // M: the reasons
    await listing('pr-a-m', 'AMAZON', 'IT', { salePrice: 80 }, ['2026-12-20', '2026-12-24'])
    await listing('pr-a-m', 'AMAZON', 'DE', { salePrice: 80 }, ['2026-12-01', '2026-12-23'])
    await listing('pr-a-m', 'AMAZON', 'UK', { price: 90 })
    await listing('pr-a-m', 'EBAY', 'IT', { pricingRule: 'PERCENT_OF_MASTER', priceAdjustmentPercent: 10, price: 110 })
    await listing('pr-a-m', 'SHOPIFY', 'GLOBAL', own(95))
    await listing('pr-a-m', 'EBAY', 'IT', { ...own(70), channelConnectionId: second, externalListingId: 'OUTLET' })
    // S: what needs a person
    const it_ = await listing('pr-a-s', 'AMAZON', 'IT', own(60))
    const de = await listing('pr-a-s', 'AMAZON', 'DE', { ...own(99), salePrice: 70 }, ['2026-12-27', '2026-12-31'])
    const eb = await listing('pr-a-s', 'EBAY', 'IT')
    await prisma.buyBoxHistory.createMany({ data: [
      { productId: 'pr-a-s', channel: 'AMAZON', marketplace: 'IT', observedAt: ago(5), isOurOffer: true, buyBoxPrice: 60 },
      { productId: 'pr-a-s', channel: 'AMAZON', marketplace: 'IT', observedAt: ago(1), isOurOffer: false, buyBoxPrice: 58.5, lowestCompetitorPrice: 57.4 },
      { productId: 'pr-a-s', channel: 'AMAZON', marketplace: 'DE', observedAt: ago(1), isOurOffer: false, buyBoxPrice: 120 },
    ] })
    const row = (channelListingId: string, targetChannel: string, over: Record<string, unknown>) => prisma.outboundSyncQueue.create({ data: { channelListingId, productId: 'pr-a-s', targetChannel: targetChannel as never, syncType: 'PRICE_UPDATE', payload: { price: 99 }, ...over } as never })
    await row(de.id, 'AMAZON', { syncStatus: 'FAILED', errorMessage: 'The price is too high for this offer.', createdAt: ago(2) })
    await row(eb.id, 'EBAY', { syncStatus: 'SUCCESS', createdAt: ago(30), syncedAt: ago(30) })
    // An older price that a newer one replaced, and that newer one taken back by a person: nobody refused anything ("Shows 92" below stays).
    await row(eb.id, 'EBAY', { syncStatus: 'SKIPPED', errorCode: 'PRICE_REPLACED', errorMessage: 'A newer price took its place.', createdAt: ago(2) })
    await row(eb.id, 'EBAY', { syncStatus: 'CANCELLED', createdAt: ago(1) })
    await row(it_.id, 'AMAZON', { syncStatus: 'PENDING', payload: { price: 60 }, holdUntil: new Date(NOW.getTime() + 20_000), createdAt: NOW })
    await prisma.syncHealthLog.create({ data: { channel: 'EBAY', errorType: 'CONFLICT', severity: 'WARNING', errorMessage: 'x', productId: 'pr-a-s', conflictType: 'CHANNEL_PRICE_READBACK', resolutionStatus: 'UNRESOLVED', createdAt: ago(3), conflictData: { remote: { marketplace: 'EBAY_IT', ebayPrice: 92 } } } as never })
    const rule = await prisma.repricingRule.create({ data: { channel: 'MANY', name: 'Win', markets: ['AMAZON:IT'], strategy: 'win_buy_box' } })
    await prisma.repricingDecision.create({ data: { ruleId: rule.id, oldPrice: 60, newPrice: 57.39, reason: 'x', applied: false, state: 'WAITS', channelListingId: it_.id, waitsFor: it_.id } })
    // L: no cost, a price from a suggestion, a draft, a sale on Shopify and one that did not come back
    await prisma.product.update({ where: { id: 'pr-a-l' }, data: { costPrice: null, minPrice: 50, maxPrice: 90 } })
    const auto = await listing('pr-a-l', 'AMAZON', 'IT', own(88))
    await prisma.repricingDecision.create({ data: { ruleId: rule.id, oldPrice: 90, newPrice: 88, reason: 'x', applied: true, state: 'USED', channelListingId: auto.id, decidedAt: ago(40) } })
    await listing('pr-a-l', 'AMAZON', 'DE', { listingStatus: 'DRAFT', isPublished: false, externalListingId: null })
    const shop = await listing('pr-a-l', 'SHOPIFY', 'GLOBAL', own(75))
    const back = await listing('pr-a-l', 'EBAY', 'IT', own(66))
    const sale = async (name: string, first: string, last: string, line: Record<string, unknown>) => prisma.priceSale.create({ data: { name, how: 'PERCENT', value: 20, firstDay: new Date(first), lastDay: new Date(last), lines: { create: { productId: 'pr-a-l', sku: 'PR-A-L', currency: 'EUR', wasPrice: 100, salePrice: 75, ...line } } } as never })
    await sale('Winter sale', '2026-12-20', '2027-01-06', { channelListingId: shop.id, channel: 'SHOPIFY', marketplace: 'GLOBAL', way: 'SHOPIFY', state: 'ON' })
    await sale('Black week', '2026-11-20', '2026-12-01', { channelListingId: back.id, channel: 'EBAY', marketplace: 'IT', way: 'EBAY', state: 'NOT_BACK' })
    table = await readPriceTable(NOW, { book })
  })
}, 180_000)
afterAll(async () => { await state.db?.close() }, 60_000)

describe('why a price is so', () => {
  it('a sale counts on its last day too, and the price of before stays known', () => {
    expect(cell('pr-a-m', 'AMAZON:IT')).toMatchObject({ priceCents: 8000, why: 'SALE', normalCents: 10000, whyNormal: 'MASTER', sale: { priceCents: 8000, until: '2026-12-24' } })
  })
  it('a sale that ended yesterday is not the price; one of next week is only told', () => {
    expect(cell('pr-a-m', 'AMAZON:DE')).toMatchObject({ priceCents: 10000, why: 'MASTER' })
    expect(cell('pr-a-m', 'AMAZON:DE').sale).toBeUndefined()
    expect(cell('pr-a-s', 'AMAZON:DE')).toMatchObject({ priceCents: 9900, why: 'OWN', next: { priceCents: 7000, from: '2026-12-27' } })
  })
  it('a follower in pounds keeps the price it holds: 100 € is never 100 £', () => {
    expect(cell('pr-a-m', 'AMAZON:UK')).toMatchObject({ priceCents: 9000, why: 'OWN' })
  })
  it('master and 10 %, an own price, and a price taken from a suggestion', () => {
    expect(cell('pr-a-m', 'EBAY:IT')).toMatchObject({ priceCents: 11000, why: 'RULE', percent: 10 })
    expect(cell('pr-a-m', 'SHOPIFY:GLOBAL')).toMatchObject({ priceCents: 9500, why: 'OWN' })
    expect(cell('pr-a-l', 'AMAZON:IT')).toMatchObject({ priceCents: 8800, why: 'AUTO' })
  })
  it('Shopify has no sale of its own: the price Nexus put in is the sale, and the one of before is kept', () => {
    expect(cell('pr-a-l', 'SHOPIFY:GLOBAL')).toMatchObject({ priceCents: 7500, why: 'SALE', normalCents: 10000, sale: { name: 'Winter sale', until: '2027-01-06' } })
  })
})

describe('what it leaves', () => {
  it('without VAT, less fee and parcel, in the money of the market', () => {
    // 80.00 with 22 % VAT, 15 % fee, 5.00 parcel, 40.00 cost
    expect(cell('pr-a-m', 'AMAZON:IT')).toMatchObject({ keepCents: 8000 - 1443 - 1200 - 500 - 4000, margin: 13.1 })
    // 90 £, 20 % VAT, cost 40 € = 32 £, parcel 4 £
    expect(cell('pr-a-m', 'AMAZON:UK')).toMatchObject({ keepCents: 9000 - 1500 - 1350 - 400 - 3200, margin: 34 })
  })
  it('no cost: not known, never 0; the typed floor still counts', () => {
    expect(cell('pr-a-l', 'AMAZON:IT')).toMatchObject({ keepCents: null, margin: null, floorCents: 5000, floorHow: 'TYPED', ceilingCents: 9000 })
  })
  it('no typed floor: worked out from the costs and 15 %', () => {
    const c = cell('pr-a-m', 'AMAZON:IT')
    expect(c.floorHow).toBe('COSTS')
    expect(c.needs).toEqual(['UNDER'])
    expect(c.floorCents).toBeGreaterThan(8000)
  })
})

describe('what needs a person', () => {
  it('the Buy Box: the last look counts, one cent under the cheapest wins it back, and a dearer seller is no reason to go down', () => {
    expect(cell('pr-a-s', 'AMAZON:IT')).toMatchObject({ buyBox: 'LOST', sellerCents: 5740, winCents: 5739, suggestion: { priceCents: 5739 }, needs: ['UNDER', 'LOST'] })
    expect(cell('pr-a-s', 'AMAZON:DE')).toMatchObject({ buyBox: 'LOST', sellerCents: 12000, winCents: null })
  })
  it('what waits, and what the channel refused, in its words', () => {
    expect(cell('pr-a-s', 'AMAZON:IT').send).toMatchObject({ state: 'WAITS', priceCents: 6000 })
    expect(cell('pr-a-s', 'AMAZON:DE')).toMatchObject({ send: { state: 'REFUSED', words: 'The price is too high for this offer.' }, needs: ['LOST', 'REFUSED'] })
  })
  it('the channel shows another price than ours', () => {
    expect(cell('pr-a-s', 'EBAY:IT')).toMatchObject({ priceCents: 10000, liveCents: 9200, needs: ['WRONG'] })
  })
  it('a sale that is over and did not come back; a draft needs nothing', () => {
    expect(cell('pr-a-l', 'EBAY:IT').needs).toEqual(['SALE_ENDED'])
    expect(cell('pr-a-l', 'AMAZON:DE')).toMatchObject({ off: 'DRAFT' })
    expect(cell('pr-a-l', 'AMAZON:DE').needs).toBeUndefined()
  })
})

describe('the table', () => {
  it('one row for a colour with its sizes in order, one column for a market, and one for the second account', () => {
    expect(table.rows).toHaveLength(1)
    expect(table.rows[0]).toMatchObject({ familyId: 'pr-a', name: 'Jacket', type: 'OUTERWEAR', sold: 7 })
    expect(table.rows[0].sizes.map((s) => s.size)).toEqual(['S', 'M', 'L'])
    expect(table.columns.map((c) => c.account ?? c.key)).toEqual(['AMAZON:IT', 'AMAZON:DE', 'AMAZON:UK', 'EBAY:IT', 'Outlet', 'SHOPIFY:GLOBAL'])
    expect(table.counts).toMatchObject({ families: 1, sizes: 3, prices: 12, costKnown: 2, needs: { NO_COST: 1, LOST: 2, WRONG: 1, REFUSED: 1, SALE_ENDED: 1 }, buyBox: { won: 0, seen: 2 } })
  })
  it('a chip shows only its sizes; the search finds a size', () => {
    expect(pageOf(table, { need: 'WRONG' }, true).rows[0].sizes.map((s) => s.size)).toEqual(['S'])
    expect(pageOf(table, { need: 'NO_COST' }, true).rows[0].sizes.map((s) => s.size)).toEqual(['L'])
    expect(pageOf(table, { search: 'jacket m' }, true).rows[0].sizes.map((s) => s.size)).toEqual(['M'])
    expect(pageOf(table, { channels: ['SHOPIFY'] }, true).columns.map((c) => c.key)).toEqual(['SHOPIFY:GLOBAL'])
  })
  it('who may not see costs gets no cost, no margin, no worked-out floor and no count of them', () => {
    const page = pageOf(table, {}, false)
    const text = JSON.stringify(page)
    expect(page.parts).toEqual([])
    expect(text).not.toMatch(/"costCents":\d|"keepCents":-?\d|"margin":-?\d|"UNDER":[1-9]|"floorHow":"COSTS"/)
    expect(page.rows[0].sizes.find((s) => s.size === 'S')!.cells['AMAZON:IT']).toMatchObject({ priceCents: 6000, needs: ['LOST'] })
  })
  it('🔴 no question for a row: ten more products ask the database as often as three', () => scoped(async () => {
    const spy = vi.spyOn(pg.Client.prototype, 'query')
    const count = async () => { spy.mockClear(); await readPriceTable(NOW, { book }); return spy.mock.calls.filter(([q]) => /FROM/.test(typeof q === 'string' ? q : (q as { text?: string })?.text ?? '')).length }
    const before = await count()
    expect(before).toBeGreaterThan(8)
    for (let i = 0; i < 10; i++) { await product(`pr-more-${i}`, { name: `More ${i}` }); await listing(`pr-more-${i}`, 'AMAZON', 'IT') }
    expect(await count()).toBe(before)
    spy.mockRestore()
  }))
})
