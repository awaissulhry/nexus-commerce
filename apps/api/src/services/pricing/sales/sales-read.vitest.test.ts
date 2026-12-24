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
import { adoptMarkdowns, followMarkdown } from './sale-records.js'
import { salesList, type SaleRow } from './sales-read.js'
import { makeSale, undoEnd } from './sale-write.js'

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
    for (const id of [`event:${event.id}`, `change:${change.id}`]) {
      expect(await endOther(id, [], 'u')).toEqual({ ended: true, undoId: id, failed: [] })
      expect((await list()).rows.some((r) => r.id === id)).toBe(false)
      expect(await undoOther(id, 'u')).toMatchObject({ count: 1 })
      expect((await list()).rows.some((r) => r.id === id)).toBe(true)
    }
  }))
})
