/**
 * One list for everything that makes a price lower for some days, whoever made it: each row says where, how long, what it
 * sold, what it leaves, and what a person can do. Real PostgreSQL in-process (PGlite). Every id is invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async (importOriginal) => {
  const { formulaDatabase } = await import('../../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { ...await importOriginal<any>(), default: state.db.client, prisma: state.db.client }
})
vi.mock('../../outbound-enqueue.js', async (importOriginal) => ({ ...await importOriginal<any>(), fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: vi.fn(async () => null) }))
vi.mock('../../product-event.service.js', () => ({ productEventService: { emit: vi.fn(async () => undefined), emitMany: vi.fn(), emitManyTx: vi.fn() } }))

import prisma from '../../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'
import { resetSaleWindowColumnCache } from '../../pim/sale-window.js'
import { forgetPrices } from '../prices/prices-read.js'
import { endOther, undoOther } from './sale-other.js'
import { changePlanned, dropPlanned, planPrices, putBackPlanned } from './planned-prices.js'
import { adoptMarkdowns, followMarkdown } from './sale-records.js'
import { salesList, type SaleRow } from './sales-read.js'
import { savePrices } from '../prices/price-change.js'
import { endSale, makeSale, undoEnd } from './sale-write.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const NOW = new Date()
const day = (n: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date(NOW.getTime() + n * 86_400_000))
const date = (n: number) => new Date(`${day(n)}T00:00:00Z`)
const accounts: Record<string, string> = {}
const ids: Record<string, string> = {}
const list = async (money = true) => { forgetPrices(); return salesList(money) }
const row = async (name: string): Promise<SaleRow> => (await list()).rows.find((r) => r.name === name)!

beforeAll(async () => {
  await state.db.db.exec('ALTER TABLE "ChannelListing" ADD COLUMN IF NOT EXISTS "salePriceStart" DATE; ALTER TABLE "ChannelListing" ADD COLUMN IF NOT EXISTS "salePriceEnd" DATE;')
  resetSaleWindowColumnCache()
  await scoped(async () => {
    for (const [channel, code] of [['AMAZON', 'IT'], ['AMAZON', 'DE'], ['EBAY', 'IT'], ['ETSY', 'GLOBAL']]) await prisma.marketplace.create({ data: { channel, code, name: code, currency: 'EUR', vatRate: 22, region: 'EU', language: 'en', languages: ['en'] } })
    for (const channel of ['AMAZON', 'EBAY', 'ETSY']) accounts[channel] = (await prisma.channelConnection.create({ data: { channelType: channel, accountLabel: channel, isActive: true, isPrimary: true } })).id
    for (const id of ['jacket', 'gloves', 'boots']) await prisma.product.create({ data: { id, sku: id.toUpperCase(), name: id, basePrice: 100, costPrice: 30, status: 'ACTIVE', productType: id === 'boots' ? 'BOOTS' : 'WEAR' } as never })
    const listing = async (productId: string, channel: string, marketplace: string, over = {}) => { ids[`${productId}-${channel}-${marketplace}`] = (await prisma.channelListing.create({ data: { productId, channel, marketplace, region: marketplace, channelMarket: `${channel}_${marketplace}`, channelConnectionId: accounts[channel], listingStatus: 'ACTIVE', isPublished: true, externalListingId: `X-${productId}-${channel}`, price: 100, followMasterPrice: true, ...over } as never })).id }
    for (const id of ['jacket', 'gloves', 'boots']) { await listing(id, 'AMAZON', 'IT'); await listing(id, 'EBAY', 'IT'); await listing(id, 'ETSY', 'GLOBAL') }
    await listing('gloves', 'AMAZON', 'DE', { price: 90, priceOverride: 90, followMasterPrice: false })
  })
}, 180_000)
afterAll(async () => { await state.db?.close() }, 60_000)

describe('the one list of sales', () => {
  it('🔴 a sale of this page: days, what it leaves, by hand on Etsy; two sales on one price are named', () => scoped(async () => {
    await makeSale({ name: 'January', how: 'PERCENT', value: 20, firstDay: day(0), lastDay: day(9), productIds: ['jacket'], where: ['AMAZON:IT', 'ETSY:GLOBAL'] }, { by: 'u' })
    expect(await row('January')).toMatchObject({ kind: 'SALE', when: 'RUNNING', whereNames: ['Amazon IT', 'Etsy'], sizes: 1, day: 1, days: 10, sold: { pieces: 0, before: 0 }, lowest: { name: 'jacket' }, actions: ['END', 'CHANGE'], ask: { how: 'PERCENT', value: 20, productIds: ['jacket'], where: ['AMAZON:IT', 'ETSY:GLOBAL'] } })
    await makeSale({ name: 'Etsy only', how: 'PERCENT', value: 10, firstDay: day(3), lastDay: day(5), productIds: ['gloves'], where: ['ETSY:GLOBAL'] }, { by: 'u' })
    expect(await row('Etsy only')).toMatchObject({ when: 'PLANNED', day: 3, state: { code: 'BY_HAND' }, actions: ['BY_HAND', 'CHANGE', 'END'] })
    // Who may not see costs reads no margin.
    expect((await list(false)).rows.find((r) => r.name === 'January')!.lowest).toBeNull()
  }))
  it('🔴 the channel refused the sale price: not "Live", and its words; one that it took before stays live', () => scoped(async () => {
    const made = await makeSale({ name: 'Refused', how: 'PERCENT', value: 20, firstDay: day(0), lastDay: day(9), productIds: ['gloves'], where: ['AMAZON:IT', 'AMAZON:DE'] }, { by: 'u' })
    const [it_, de] = [ids['gloves-AMAZON-IT'], ids['gloves-AMAZON-DE']]
    const say = (channelListingId: string, syncStatus: 'SUCCESS' | 'FAILED') => prisma.outboundSyncQueue.updateMany({ where: { channelListingId, syncStatus: 'PENDING' }, data: { syncStatus, ...(syncStatus === 'FAILED' ? { isDead: true, errorMessage: 'Amazon: price error' } : {}) } })
    await say(it_, 'FAILED'); await say(de, 'SUCCESS')
    expect(await row('Refused')).toMatchObject({ state: { code: 'LIVE', words: 'Live on 1. 1 price was not taken' }, problems: [{ sku: 'GLOVES', words: 'Amazon: price error' }] })
    // Germany took the sale; a later price of it is refused: the sale still runs there.
    await savePrices([{ listingId: de, priceCents: 9500 }], { by: 'u', yes: ['LOW'] }); await say(de, 'FAILED')
    expect((await row('Refused')).state.words).toBe('Live on 1. 1 price was not taken')
    await endSale(made.saleId!, 'u')
  }))
  it('🔴 a sale typed on listings: one row; "End now" makes it a sale of the list, so Undo works', () => scoped(async () => {
    const id = ids['boots-AMAZON-IT']
    await prisma.channelListing.update({ where: { id }, data: { salePrice: 80 } })
    await state.db.db.exec(`UPDATE "ChannelListing" SET "salePriceStart" = '${day(-1)}', "salePriceEnd" = '${day(4)}' WHERE id = '${id}'`)
    const typed = await row('boots')
    expect(typed).toMatchObject({ kind: 'TYPED', when: 'RUNNING', day: 2, days: 6, how: { type: 'PRICE', value: 80 }, listingIds: [id], actions: ['END'] })
    const ended = await endOther(typed.id, typed.listingIds!, 'u')
    expect(ended).toMatchObject({ ended: true, undoId: expect.any(String) })
    expect((await prisma.channelListing.findUniqueOrThrow({ where: { id } })).salePrice).toBeNull()
    expect(await undoEnd(ended!.undoId!, 'u')).toMatchObject({ count: 1 })
    expect(Number((await prisma.channelListing.findUniqueOrThrow({ where: { id } })).salePrice)).toBe(80)
  }))
  it('🔴 an eBay markdown from before is copied once and says the truth; one that ends on the old page ends here', () => scoped(async () => {
    const m = await prisma.ebayMarkdown.create({ data: { channelListingId: ids['gloves-EBAY-IT'], discountType: 'PERCENTAGE', discountValue: 15, originalPrice: 100, markdownPrice: 85, currency: 'EUR', status: 'SCHEDULED', externalPromotionId: 'P1', startDate: date(-2), endDate: date(6) } })
    const draft = await prisma.ebayMarkdown.create({ data: { channelListingId: ids['boots-EBAY-IT'], discountType: 'PERCENTAGE', discountValue: 5, originalPrice: 100, markdownPrice: 95, currency: 'EUR', status: 'DRAFT', startDate: date(1) } })
    expect([await adoptMarkdowns(), await adoptMarkdowns()]).toEqual([{ copied: 2 }, { copied: 0 }])
    expect(await row('Markdown GLOVES')).toMatchObject({ when: 'RUNNING', whereNames: ['eBay IT'], state: { code: 'LIVE' } })
    expect((await row('Markdown BOOTS')).state).toMatchObject({ code: 'NOT_SENT', words: 'A draft. It was never sent to eBay.' })
    await prisma.ebayMarkdown.update({ where: { id: m.id }, data: { status: 'ENDED', endDate: NOW } })
    await followMarkdown(m.id); await followMarkdown(draft.id)
    expect((await row('Markdown GLOVES')).when).toBe('ENDED')
  }))
  it('an event that has not begun, "buy more", and a price change for a later day; "End" and Undo where it can', () => scoped(async () => {
    const event = await prisma.retailEvent.create({ data: { name: 'Boots week', startDate: date(5), endDate: date(9), expectedLift: 1, isActive: true, productType: 'BOOTS', priceActions: { create: [{ action: 'PERCENT_OFF', value: 10, channel: 'AMAZON', marketplace: 'IT', productType: 'BOOTS' }] } } as never })
    await prisma.ebayVolumePromotion.create({ data: { name: 'Two pairs', marketplace: 'IT', tiers: [{ minQty: 2, percentOff: 5 }], skus: ['GLOVES'], status: 'ACTIVE', externalPromotionId: 'V1', startDate: date(-3) } as never })
    const change = await prisma.scheduledProductChange.create({ data: { productId: 'gloves', kind: 'PRICE', payload: { basePrice: 110 }, scheduledFor: date(7), status: 'PENDING' } })
    expect(await row('Boots week')).toMatchObject({ kind: 'EVENT', when: 'PLANNED', sizes: 1, whereNames: ['Amazon IT'] })
    expect(await row('Two pairs')).toMatchObject({ kind: 'BUY_MORE', when: 'RUNNING', how: { type: 'TIERS', tiers: [{ minQty: 2, percentOff: 5 }] }, sizes: 1 })
    const planned = (await list()).rows.find((r) => r.kind === 'PRICE_CHANGE')!
    expect(planned).toMatchObject({ how: { type: 'FROM_TO', fromCents: 10000, toCents: 11000 }, state: { words: 'Waits for its day. 1 market keeps its own price.' } })
    // Every market has its own price: the change still says for which product it is.
    await prisma.channelListing.updateMany({ where: { productId: 'gloves' }, data: { followMasterPrice: false } }); forgetPrices()
    expect((await list()).rows.find((r) => r.kind === 'PRICE_CHANGE')).toMatchObject({ productCount: 1, sizes: 1, where: [] })
    for (const id of [`event:${event.id}`, `change:${change.id}`]) {
      expect(await endOther(id, [], 'u')).toEqual({ ended: true, undoId: id, failed: [] })
      expect((await list()).rows.some((r) => r.id === id)).toBe(false)
      expect(await undoOther(id, 'u')).toMatchObject({ count: 1 })
      expect((await list()).rows.some((r) => r.id === id)).toBe(true)
    }
  }))
  it('🔴 Undo of an event puts on only the discounts that ran: one that a person ended before stays ended', () => scoped(async () => {
    const event = await prisma.retailEvent.create({ data: { name: 'Two discounts', startDate: date(5), endDate: date(9), expectedLift: 1, isActive: true, productType: 'BOOTS', priceActions: { create: [{ action: 'PERCENT_OFF', value: 10, channel: 'AMAZON', marketplace: 'IT', productType: 'BOOTS' }, { action: 'PERCENT_OFF', value: 50, channel: 'AMAZON', marketplace: 'IT', productType: 'BOOTS', isActive: false }] } } as never })
    const on = async () => (await prisma.retailEventPriceAction.findMany({ where: { eventId: event.id, isActive: true } })).map((a) => Number(a.value))
    const id = `event:${event.id}`
    for (let round = 0; round < 2; round++) {
      await endOther(id, [], 'u'); expect(await on()).toEqual([])
      await undoOther(id, 'u'); expect(await on()).toEqual([10])
    }
    await prisma.retailEvent.delete({ where: { id: event.id } })
  }))
  it('🔴 sizes with different planned prices: the list says from and to, and another day keeps each price', () => scoped(async () => {
    const family = await prisma.product.create({ data: { id: 'cap', sku: 'CAP', name: 'cap', basePrice: 50, status: 'ACTIVE', isParent: true } as never })
    const lines = [{ productId: 'cap-S', priceCents: 6000 }, { productId: 'cap-M', priceCents: 6600 }]
    for (const size of ['S', 'M']) { await prisma.product.create({ data: { id: `cap-${size}`, sku: `CAP-${size}`, name: 'cap', parentId: family.id, basePrice: 50, costPrice: 5, status: 'ACTIVE', variantAttributes: { size } } as never }); await prisma.channelListing.create({ data: { productId: `cap-${size}`, channel: 'AMAZON', marketplace: 'IT', region: 'IT', channelMarket: 'AMAZON_IT', channelConnectionId: accounts.AMAZON, listingStatus: 'ACTIVE', isPublished: true, externalListingId: `X-cap-${size}`, price: 50, followMasterPrice: true } as never }) }
    const made = await planPrices({ day: day(4), lines }, 'u')
    const cap = async () => (await list()).rows.find((r) => r.kind === 'PRICE_CHANGE' && r.name === 'cap')!
    expect(await cap()).toMatchObject({ how: { fromCents: 5000, toCents: 6000, toMost: 6600 }, toCents: [6000, 6600] })
    await changePlanned(made.ids, { day: day(5) })
    expect(await cap()).toMatchObject({ firstDay: day(5), toCents: [6000, 6600] })
    await dropPlanned(made.ids)
  }))
  it('🔴 a planned price outside the floor of the product is refused now, not on its day', () => scoped(async () => {
    await prisma.product.update({ where: { id: 'jacket' }, data: { minPrice: 50 } })
    await expect(planPrices({ day: day(4), lines: [{ productId: 'jacket', priceCents: 4000 }] }, 'u')).rejects.toThrow('Nothing is planned. JACKET: 40.00 is below its pricing floor of 50.00.')
    await prisma.product.update({ where: { id: 'jacket' }, data: { minPrice: null } })
  }))
  it('🔴 a new price on a later day for all sizes is one row; it moves with Undo, and is taken back with Undo', () => scoped(async () => {
    await expect(planPrices({ day: day(0), lines: [{ productId: 'boots', priceCents: 12000 }] }, 'u')).rejects.toThrow('after today')
    await expect(planPrices({ day: day(4), lines: [{ productId: 'boots', priceCents: 0 }] }, 'u')).rejects.toThrow('above 0')
    const family = await prisma.product.create({ data: { id: 'suit', sku: 'SUIT', name: 'suit', basePrice: 200, status: 'ACTIVE', isParent: true } as never })
    for (const size of ['50', '52']) {
      await prisma.product.create({ data: { id: `suit-${size}`, sku: `SUIT-${size}`, name: 'suit', parentId: family.id, basePrice: 200, costPrice: 60, status: 'ACTIVE', variantAttributes: { size } } as never })
      await prisma.channelListing.create({ data: { productId: `suit-${size}`, channel: 'AMAZON', marketplace: 'IT', region: 'IT', channelMarket: 'AMAZON_IT', channelConnectionId: accounts.AMAZON, listingStatus: 'ACTIVE', isPublished: true, externalListingId: `X-${size}`, price: 200, followMasterPrice: true } as never })
    }
    const made = await planPrices({ day: day(4), lines: ['suit-50', 'suit-52', 'gone'].map((productId) => ({ productId, priceCents: 21900 })) }, 'u')
    expect(made).toMatchObject({ count: 2, day: day(4) })
    const suits = async () => (await list()).rows.filter((r) => r.kind === 'PRICE_CHANGE' && r.name === 'suit')
    expect(await suits()).toMatchObject([{ sizes: 2, firstDay: day(4), how: { fromCents: 20000, toCents: 21900 }, whereNames: ['Amazon IT'], productIds: ['suit-50', 'suit-52'], day: 4 }])
    const [{ changeIds }] = await suits()
    expect(await changePlanned(changeIds!, { day: day(6) })).toMatchObject({ count: 2, day: day(6), fromDay: day(4) })
    expect((await suits())[0].firstDay).toBe(day(6))
    await dropPlanned(changeIds!)
    expect(await suits()).toEqual([])
    await expect(changePlanned(changeIds!, { day: day(7) })).rejects.toThrow('does not wait any more')
    expect(await putBackPlanned(changeIds!)).toEqual({ count: 2 })
    expect(await suits()).toHaveLength(1)
  }))
})
