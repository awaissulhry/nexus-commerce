/**
 * A sale is one only when it is lower than everything a buyer could pay in the 30 days before it (EU rule on old prices).
 * One reading of "the lowest price" for the window, "Send", "Do again", a new day, the clock, a sale typed on the listing,
 * an event, an eBay discount from Claude and the old files. Real PostgreSQL in-process (PGlite), the real price door; eBay
 * is a stand-in. Every id is invented.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any, ebay: 0 }))
vi.mock('@nexus/database', async (importOriginal) => {
  const { formulaDatabase } = await import('../../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { ...await importOriginal<any>(), default: state.db.client, prisma: state.db.client }
})
vi.mock('../../outbound-enqueue.js', async (importOriginal) => ({ ...await importOriginal<any>(), fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: vi.fn(async () => null) }))
vi.mock('../../product-event.service.js', () => ({ productEventService: { emit: vi.fn(async () => undefined), emitMany: vi.fn(), emitManyTx: vi.fn() } }))
vi.mock('../../ebay-auth.service.js', () => ({ EbayAuthService: class { getValidToken = async () => 'token' }, ebayAuthService: {} }))
vi.mock('../../gateway/ebay.js', () => ({ ebaySend: vi.fn(async (_id: string, _url: string, init: RequestInit) => { state.ebay++; return new Response(null, { status: init.method === 'POST' ? 201 : 204, headers: { location: `https://api.ebay.com/x/P${state.ebay}` } }) }) }))

import prisma from '../../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'
import { masterPriceService } from '../../master-price.service.js'
import { saveAmazonOfferDrafts } from '../../pim/amazon-offer-draft.service.js'
import { writeChannelPrices } from '../../pim/channel-price-write.service.js'
import { resetSaleWindowColumnCache } from '../../pim/sale-window.js'
import { draftMarkdown } from '../ebay-price-promotion.service.js'
import { flatFilePriceProblems } from '../flat-file-prices.js'
import { forgetPrices } from '../prices/prices-read.js'
import { whyThisPrice } from '../prices/price-why.js'
import type { SaleAsk } from './sale-plan.js'
import { changeSale, checkSale, endSale, makeSale, tickSales, undoEnd } from './sale-write.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const NOW = new Date(), DAY = 86_400_000
const at = (days: number) => new Date(NOW.getTime() + days * DAY)
const day = (n: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(at(n))
const accounts: Record<string, string> = {}
beforeAll(async () => {
  await state.db.db.exec('ALTER TABLE "ChannelListing" ADD COLUMN IF NOT EXISTS "salePriceStart" DATE; ALTER TABLE "ChannelListing" ADD COLUMN IF NOT EXISTS "salePriceEnd" DATE;')
  resetSaleWindowColumnCache()
  await scoped(async () => {
    for (const [channel, code] of [['AMAZON', 'IT'], ['EBAY', 'IT'], ['SHOPIFY', 'GLOBAL']]) await prisma.marketplace.create({ data: { channel, code, name: code, currency: 'EUR', vatRate: 22, region: 'EU', language: 'en', languages: ['en'] } })
    for (const channel of ['AMAZON', 'EBAY', 'SHOPIFY']) accounts[channel] = (await prisma.channelConnection.create({ data: { channelType: channel, accountLabel: channel, isActive: true, isPrimary: true } })).id
  })
}, 180_000)
beforeEach(() => vi.stubEnv('NEXUS_EBAY_MARKDOWN_LIVE', '1'))
afterEach(() => vi.unstubAllEnvs())
afterAll(async () => { await state.db?.close() }, 60_000)

const make = async (id: string, channel = 'AMAZON', over: Record<string, unknown> = {}, listing: Record<string, unknown> = {}) => {
  if (!(await prisma.product.findUnique({ where: { id } }))) await prisma.product.create({ data: { id, sku: id.toUpperCase(), name: id, basePrice: 64.9, costPrice: 10, images: { create: [{ url: 'https://photos.test/a.jpg', type: 'MAIN' }] }, ...over } as never })
  const marketplace = channel === 'SHOPIFY' ? 'GLOBAL' : 'IT'
  return (await prisma.channelListing.create({ data: { productId: id, channel, marketplace, region: 'IT', channelMarket: `${channel}_IT`, channelConnectionId: accounts[channel], listingStatus: 'ACTIVE', isPublished: true, externalListingId: `ITEM-${id}-${channel}`, price: Number(over.basePrice ?? 64.9), followMasterPrice: true, ...listing } as never })).id
}
/** The price of this listing changed so many days ago. */
const changed = (productId: string, days: number, oldPrice: number, newPrice: number, channel = 'AMAZON', ms = 0) => prisma.priceChangeEvent.create({ data: { productId, sku: productId, channel, marketplace: channel === 'SHOPIFY' ? 'GLOBAL' : 'IT', oldPrice, newPrice, currency: 'EUR', source: 'MANUAL_OVERRIDE', reason: 'test', changedAt: new Date(at(-days).getTime() + ms) } as never })
const ask = (productIds: string[], where: string[], over: Partial<SaleAsk> = {}): SaleAsk => ({ name: 'Sale', how: 'PERCENT', value: 20, endsIn90: true, firstDay: day(0), lastDay: day(5), productIds, where, ...over })
const who = { by: 'user-1', lowToo: true }
const look = (a: SaleAsk, saleId?: string) => { forgetPrices(); return checkSale(a, new Date(), saleId) }
const typed = async (listingId: string, value: number, start = day(0)) => (await writeChannelPrices({ targets: [{ listingId, sale: { value, start, end: day(9) }, unguardedReason: 'listing-patch-unversioned' }], actor: 'user-1', source: 'MANUAL_OVERRIDE', reason: 'typed' })).results[0]
const WORDS = 'Not lower than the last 30 days: €49.90'

describe('🔴 not lower than the last 30 days is no sale', () => {
  it('the line stays out with its words and a price that would do; that price goes out', () => scoped(async () => {
    const id = await make('nl-a'); await changed('nl-a', 10, 49.9, 64.9)
    const [line] = (await look(ask(['nl-a'], ['AMAZON:IT']))).lines
    expect(line).toMatchObject({ ok: false, no: 'NOT_LOWER', saleCents: 5190, oldCents: 4990, words: WORDS, useCents: 4890 })
    expect(await makeSale(ask(['nl-a'], ['AMAZON:IT']), who)).toMatchObject({ saleId: null, count: 0, left: [{ no: 'NOT_LOWER' }] })
    // The same price as the lowest one is no discount either.
    expect((await look(ask(['nl-a'], ['AMAZON:IT'], { own: { [id]: 4990 } }))).lines[0].no).toBe('NOT_LOWER')
    expect(await makeSale(ask(['nl-a'], ['AMAZON:IT'], { own: { [id]: 4890 } }), who)).toMatchObject({ count: 1, left: [] })
  }))
  it('more off than the price: said in words, never "€0.00" or a price under it', () => scoped(async () => {
    await make('nl-more')
    expect((await look(ask(['nl-more'], ['AMAZON:IT'], { how: 'AMOUNT', value: 123_456, currency: 'EUR' }))).lines[0]).toMatchObject({ ok: false, no: 'NOT_BELOW', saleCents: null, words: 'That is more off than the price €64.90' })
  }))
  it('the floor is above it: the line says so and offers nothing', () => scoped(async () => {
    await make('nl-floor', 'AMAZON', { minPrice: 49.9 }); await changed('nl-floor', 10, 49.9, 64.9)
    const [line] = (await look(ask(['nl-floor'], ['AMAZON:IT']))).lines
    expect(line).toMatchObject({ no: 'NOT_LOWER', words: `${WORDS}. Lower goes under the floor of €49.90` })
    expect(line.useCents).toBeUndefined()
  }))
  it('a master price that was raised counts, for every market that follows it', () => scoped(async () => {
    const id = await make('nl-master', 'AMAZON', { basePrice: 100 })
    await masterPriceService.update('nl-master', 140, { actor: 'user-1', reason: 'raise' })
    expect((await look(ask(['nl-master'], ['AMAZON:IT'], { value: 25, endsIn90: false, firstDay: day(1) }))).lines[0]).toMatchObject({ no: 'NOT_LOWER', saleCents: 10500, oldCents: 10000 })
    expect((await whyThisPrice(id, null, at(0.5)))!.lowest30Cents).toBe(10000)
  }))
  it('a price that was taken back before it left was never asked of a buyer', () => scoped(async () => {
    await make('nl-undo'); await changed('nl-undo', 3, 64.9, 9.5); await changed('nl-undo', 3, 9.5, 64.9, 'AMAZON', 12_000)
    expect((await look(ask(['nl-undo'], ['AMAZON:IT']))).lines[0]).toMatchObject({ ok: true, oldCents: 6490 })
    await make('nl-stood'); await changed('nl-stood', 3, 64.9, 9.5); await changed('nl-stood', 3, 9.5, 64.9, 'AMAZON', 60_000)
    expect((await look(ask(['nl-stood'], ['AMAZON:IT']))).lines[0]).toMatchObject({ ok: false, oldCents: 950 })
  }))
  it('🔴 a lower price in the second eBay account is not a price of the main one', () => scoped(async () => {
    await make('nl-two', 'EBAY', { basePrice: 100 })
    const outlet = (await prisma.channelConnection.create({ data: { channelType: 'EBAY', accountLabel: 'Outlet', externalAccountId: 'outlet', isActive: true } })).id
    const id = await make('nl-two', 'EBAY', { basePrice: 100 }, { channelConnectionId: outlet, externalListingId: 'ITEM-OUTLET' })
    await writeChannelPrices({ targets: [{ listingId: id, price: 70, unguardedReason: 'listing-patch-unversioned' }], actor: 'user-1', source: 'MANUAL_OVERRIDE' })
    await prisma.$executeRaw`UPDATE "PriceChangeEvent" SET "changedAt" = "changedAt" - interval '2 days' WHERE "productId" = 'nl-two'`
    await prisma.$executeRaw`UPDATE "ChannelListingOverride" SET "createdAt" = "createdAt" - interval '2 days' WHERE "channelListingId" = ${id}`
    expect((await look(ask(['nl-two'], ['EBAY:IT'], { value: 20, endsIn90: false }))).lines).toMatchObject([{ ok: true, oldCents: 10000 }])
    expect((await whyThisPrice(id, null))!.lowest30Cents).toBe(7000)
  }))
  it('"Do again" with the same price; a sale that is planned before this one counts too', () => scoped(async () => {
    await make('nl-again', 'SHOPIFY')
    const first = await makeSale(ask(['nl-again'], ['SHOPIFY:GLOBAL'], { firstDay: day(2), lastDay: day(4) }), who)
    expect((await look(ask(['nl-again'], ['SHOPIFY:GLOBAL'], { firstDay: day(6), lastDay: day(9) }))).lines[0]).toMatchObject({ no: 'NOT_LOWER', oldCents: 5190, useCents: 5090 })
    // Taken back before its first day: no buyer saw it.
    await endSale(first.saleId!, 'user-1')
    expect((await look(ask(['nl-again'], ['SHOPIFY:GLOBAL'], { firstDay: day(6), lastDay: day(9) }))).lines[0].ok).toBe(true)
  }))
  it('a new day: the move is refused and the sale stays where it was; its own price never counts against it', () => scoped(async () => {
    await make('nl-move', 'AMAZON', { basePrice: 100 }); await changed('nl-move', 20, 60, 100)
    const a = ask(['nl-move'], ['AMAZON:IT'], { value: 30, endsIn90: false, firstDay: day(12), lastDay: day(14) })
    const made = await makeSale(a, who)
    expect(made.count).toBe(1)
    expect(await changeSale(made.saleId!, { ...a, firstDay: day(5), lastDay: day(7) }, who)).toMatchObject({ count: 0, left: [{ no: 'NOT_LOWER', words: 'Not lower than the last 30 days: €60.00' }] })
    expect((await prisma.priceSale.findUniqueOrThrow({ where: { id: made.saleId! } })).firstDay.toISOString().slice(0, 10)).toBe(day(12))
    expect(await changeSale(made.saleId!, { ...a, firstDay: day(13), lastDay: day(15) }, who)).toMatchObject({ count: 1, left: [] })
  }))
  it('a sale that runs and is no discount cannot run longer; it can end earlier', () => scoped(async () => {
    await make('nl-long')
    const a = ask(['nl-long'], ['AMAZON:IT']), made = await makeSale(a, who)
    await changed('nl-long', 10, 49.9, 64.9)
    await expect(changeSale(made.saleId!, { ...a, lastDay: day(9) }, who)).rejects.toThrow(`This sale cannot run longer. NL-LONG: ${WORDS}`)
    expect(await changeSale(made.saleId!, { ...a, lastDay: day(3) }, who)).toMatchObject({ count: 1, refused: [] })
  }))
  it('"End now" and its Undo: the same sale goes on', () => scoped(async () => {
    await make('nl-end', 'SHOPIFY')
    const made = await makeSale(ask(['nl-end'], ['SHOPIFY:GLOBAL']), who)
    await prisma.priceSaleLine.updateMany({ where: { saleId: made.saleId! }, data: { startedAt: at(-2) } })
    await endSale(made.saleId!, 'user-1')
    expect(await undoEnd(made.saleId!, 'user-1')).toMatchObject({ count: 1, refused: [] })
  }))
  it('the clock looks again: a planned sale that is no discount on its first day does not go out', () => scoped(async () => {
    const id = await make('nl-clock', 'SHOPIFY')
    const made = await makeSale(ask(['nl-clock'], ['SHOPIFY:GLOBAL'], { firstDay: day(1), lastDay: day(4) }), who)
    await writeChannelPrices({ targets: [{ listingId: id, price: 45, unguardedReason: 'listing-patch-unversioned' }], actor: 'user-1', source: 'MANUAL_OVERRIDE', reason: 'lower' })
    await tickSales(at(1))
    expect(await prisma.priceSaleLine.findFirstOrThrow({ where: { saleId: made.saleId! } })).toMatchObject({ state: 'REFUSED', words: 'Not lower than the last 30 days: €45.00' })
    expect(Number((await prisma.channelListing.findUniqueOrThrow({ where: { id } })).priceOverride)).toBe(45)
  }))
})

describe('🔴 eBay takes a listing as a whole', () => {
  const sizes = async (item: string, low: number) => {
    await prisma.product.create({ data: { id: item, sku: item, name: item, basePrice: 100, isParent: true } as never })
    const ids: string[] = []
    for (const size of ['S', 'M']) ids.push(await make(`${item}-${size}`, 'EBAY', { basePrice: 100, parentId: item, variantAttributes: { Size: size } }, { externalListingId: `ITEM-${item}` }))
    await changed(`${item}-S`, 10, low, 100, 'EBAY')
    return ids
  }
  it('a size that is not in the sale would get a price that is no discount: the listing stays out', () => scoped(async () => {
    await sizes('nl-eb', 78)
    expect((await look(ask(['nl-eb-M'], ['EBAY:IT'], { endsIn90: false }))).lines[0]).toMatchObject({ ok: false, no: 'CHANNEL', words: 'eBay puts the whole listing on sale, and size S would not be lower than its last 30 days (€78.00)' })
  }))
  it('one press on the size: eBay gets one discount that is enough for it, and no size goes out before', () => scoped(async () => {
    const [s] = await sizes('nl-eb2', 78)
    const a = ask(['nl-eb2-S', 'nl-eb2-M'], ['EBAY:IT'], { endsIn90: false })
    const plan = await look(a), small = plan.lines.find((l) => l.listingId === s)!
    expect(small).toMatchObject({ no: 'NOT_LOWER', useCents: 7722 })
    expect(plan.count).toBe(0)
    expect((await look({ ...a, own: { [s]: small.useCents! } })).lines.map((l) => [l.ok, l.saleCents])).toEqual([[true, 7700], [true, 7700]])
  }))
})

describe('🔴 every other door', () => {
  it('a sale typed on the listing (Matrix, sheet, listing editor, Claude) is refused; a new last day of a running one is not', () => scoped(async () => {
    const id = await make('nl-door'); await changed('nl-door', 10, 49.9, 64.9)
    expect(await typed(id, 51.9)).toMatchObject({ outcome: 'refused', reason: expect.stringContaining('not lower than the last 30 days: €49.90') })
    expect((await prisma.channelListing.findUniqueOrThrow({ where: { id } })).salePrice).toBeNull()
    expect((await typed(id, 48.9)).outcome).toBe('applied')
    const longer = await writeChannelPrices({ targets: [{ listingId: id, sale: { value: 48.9, start: day(0), end: day(20) }, unguardedReason: 'listing-patch-unversioned' }], actor: 'user-1', source: 'MANUAL_OVERRIDE', reason: 'longer' })
    expect(longer.results[0].outcome).toBe('applied')
  }))
  it('a sale typed in the product sheet of a live Amazon listing, which waits for Publish', () => scoped(async () => {
    const id = await make('nl-sheet'); await changed('nl-sheet', 10, 49.9, 64.9)
    const save = async (price: number) => saveAmazonOfferDrafts({ actor: 'user-1', permissions: () => true, changes: [{ listingId: id, expectedVersion: (await prisma.channelListing.findUniqueOrThrow({ where: { id } })).version, leaf: 'sale', value: { price, start: day(1), end: day(6) } }] })
    expect(await save(51.9)).toMatchObject({ outcome: 'refused', reason: expect.stringContaining('not lower than the last 30 days: €49.90') })
    expect((await save(48.9)).outcome).toBe('applied')
  }))
  it('the price goes up and the sale comes in one press: the price of before counts', () => scoped(async () => {
    const id = await make('nl-both')
    const { results } = await writeChannelPrices({ targets: [{ listingId: id, price: 90, sale: { value: 69.9, start: day(1), end: day(9) }, unguardedReason: 'listing-patch-unversioned' }], actor: 'user-1', source: 'MANUAL_OVERRIDE', reason: 'both' })
    expect(results[0]).toMatchObject({ outcome: 'refused', reason: expect.stringContaining('€64.90') })
  }))
  it('an event is held to it; Undo and a draft that no buyer saw are not', () => scoped(async () => {
    const id = await make('nl-event'); await changed('nl-event', 10, 49.9, 64.9)
    const write = async (listingId: string, unguardedReason: 'promotion' | 'price-undo') => (await writeChannelPrices({ targets: [{ listingId, sale: { value: 51.9, start: day(0), end: day(3) }, unguardedReason }], actor: 'x', source: 'PROMO_START', reason: 'x' })).results[0].outcome
    expect(await write(id, 'promotion')).toBe('refused')
    expect(await write(id, 'price-undo')).toBe('applied')
    const draft = await make('nl-draft', 'AMAZON', {}, { listingStatus: 'DRAFT', isPublished: false, externalListingId: null }); await changed('nl-draft', 10, 49.9, 64.9)
    expect((await typed(draft, 51.9)).outcome).not.toBe('refused')
  }))
  it('an eBay discount from Claude or the old route', () => scoped(async () => {
    const id = await make('nl-md', 'EBAY'); await changed('nl-md', 10, 49.9, 64.9, 'EBAY')
    await expect(draftMarkdown({ channelListingId: id, discountType: 'PERCENTAGE', discountValue: 20, startDate: NOW, endDate: at(5) })).rejects.toThrow(WORDS)
    expect((await draftMarkdown({ channelListingId: id, discountType: 'PERCENTAGE', discountValue: 30, startDate: NOW, endDate: at(5) })).status).toBe('DRAFT')
  }))
  it('the old Amazon file: the sale price of a row', () => scoped(async () => {
    await make('nl-file'); await changed('nl-file', 10, 49.9, 64.9)
    const row = { sku: 'NL-FILE', price: '64.9' }
    expect(await flatFilePriceProblems('AMAZON', 'IT', [{ ...row, sale: { price: '51,90', start: day(0), end: day(5) } }])).toEqual([{ sku: 'NL-FILE', error: expect.stringContaining('not lower than the last 30 days: €49.90') }])
    expect(await flatFilePriceProblems('AMAZON', 'IT', [{ ...row, sale: { price: '48,90', start: day(0), end: day(5) } }, { ...row, sale: { price: '51,90', start: day(-9), end: day(-5) } }])).toEqual([])
  }))
})
