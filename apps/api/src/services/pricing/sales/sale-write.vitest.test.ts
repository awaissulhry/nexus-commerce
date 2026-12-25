/**
 * Sales on every channel: looked at first, sent the way each channel does it, ended at the channel too, with Undo; and
 * what the clock does. Real PostgreSQL in-process (PGlite), the real price door; eBay is a stand-in. Every id is invented.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any, ebay: [] as string[], refuse: '', refusePrice: '', meanwhile: null as null | (() => Promise<unknown>) }))
vi.mock('@nexus/database', async (importOriginal) => {
  const { formulaDatabase } = await import('../../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { ...await importOriginal<any>(), default: state.db.client, prisma: state.db.client }
})
vi.mock('../../outbound-enqueue.js', async (importOriginal) => ({ ...await importOriginal<any>(), fireOutboundJobs: vi.fn(async () => { const work = state.meanwhile; state.meanwhile = null; await work?.() }) }))
vi.mock('../../pim/channel-price-write.service.js', async (importOriginal) => {
  const real = await importOriginal<any>()
  return { ...real, writeChannelPrices: async (input: any) => (state.refusePrice ? { results: input.targets.map((t: any) => ({ listingId: t.listingId, outcome: 'refused', reason: state.refusePrice })) } : real.writeChannelPrices(input)) }
})
vi.mock('../../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: vi.fn(async () => null) }))
vi.mock('../../product-event.service.js', () => ({ productEventService: { emit: vi.fn(async () => undefined), emitMany: vi.fn(), emitManyTx: vi.fn() } }))
vi.mock('../../ebay-auth.service.js', () => ({ EbayAuthService: class { getValidToken = async () => 'token' }, ebayAuthService: {} }))
vi.mock('../../gateway/ebay.js', () => ({ ebaySend: vi.fn(async (_id: string, url: string, init: RequestInit) => {
  const body = init.body ? JSON.parse(String(init.body)) : null
  state.ebay.push(`${init.method} ${new URL(url).pathname.replace('/sell/marketing/v1', '')}${body?.selectedInventoryDiscounts ? ` ${JSON.stringify(body.selectedInventoryDiscounts[0].discountBenefit)}` : ''}`)
  if (state.refuse) return new Response(JSON.stringify({ errors: [{ errorId: 1, message: state.refuse }] }), { status: 400 })
  if (url.includes('markdown')) { const work = state.meanwhile; state.meanwhile = null; await work?.() }
  return new Response(null, { status: init.method === 'POST' ? 201 : 204, headers: init.method === 'POST' ? { location: `https://api.ebay.com/x/P${state.ebay.length}` } : {} })
}) }))

import prisma from '../../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'
import { resetSaleWindowColumnCache } from '../../pim/sale-window.js'
import { forgetPrices, readPriceTable } from '../prices/prices-read.js'
import { downTo90, ebayCut, salePriceOf, type SaleAsk } from './sale-plan.js'
import { dayWords } from '../days-words.js'
import { changeSale, checkSale, endSale, makeSale, putBack, tickSales, undoEnd } from './sale-write.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const NOW = new Date()
const DAY = 86_400_000
const at = (days: number) => new Date(NOW.getTime() + days * DAY)
const day = (n: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(at(n))
const accounts: Record<string, string> = {}

beforeAll(async () => {
  await state.db.db.exec('ALTER TABLE "ChannelListing" ADD COLUMN IF NOT EXISTS "salePriceStart" DATE; ALTER TABLE "ChannelListing" ADD COLUMN IF NOT EXISTS "salePriceEnd" DATE;')
  resetSaleWindowColumnCache()
  await scoped(async () => {
    for (const [channel, code, currency] of [['AMAZON', 'IT', 'EUR'], ['AMAZON', 'UK', 'GBP'], ['EBAY', 'IT', 'EUR'], ['SHOPIFY', 'GLOBAL', 'EUR'], ['ETSY', 'GLOBAL', 'EUR']]) await prisma.marketplace.create({ data: { channel, code, name: code, currency, vatRate: 22, region: 'EU', language: 'en', languages: ['en'] } })
    for (const channel of ['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY']) accounts[channel] = (await prisma.channelConnection.create({ data: { channelType: channel, accountLabel: channel, isActive: true, isPrimary: true } })).id
  })
}, 180_000)
beforeEach(() => { state.ebay.length = 0; state.refuse = ''; state.refusePrice = ''; state.meanwhile = null; vi.stubEnv('NEXUS_EBAY_MARKDOWN_LIVE', '1') })
afterEach(() => vi.unstubAllEnvs())
afterAll(async () => { await state.db?.close() }, 60_000)

const product = (id: string, over: Record<string, unknown> = {}) => prisma.product.create({ data: { id, sku: id.toUpperCase(), name: id, basePrice: 100, costPrice: 20, images: { create: [{ url: 'https://photos.test/a.jpg', type: 'MAIN' }] }, ...over } as never })
const listing = async (productId: string, channel: string, over: Record<string, unknown> = {}) => (await prisma.channelListing.create({ data: {
  productId, channel, marketplace: ['SHOPIFY', 'ETSY'].includes(channel) ? 'GLOBAL' : 'IT', region: 'IT', channelMarket: `${channel}_IT`, channelConnectionId: accounts[channel], listingStatus: 'ACTIVE', isPublished: true,
  externalListingId: `ITEM-${productId}-${channel}`, price: 100, followMasterPrice: true, ...over,
} as never })).id
const now = async (id: string) => { const l = await prisma.channelListing.findUniqueOrThrow({ where: { id } }); return { price: Number(l.price), sale: l.salePrice === null ? null : Number(l.salePrice), follow: l.followMasterPrice } }
const waiting = async (channelListingId: string) => (await prisma.outboundSyncQueue.findMany({ where: { channelListingId, syncStatus: 'PENDING' } })).map((q) => q.payload as any)
const lines = async (saleId: string) => (await prisma.priceSaleLine.findMany({ where: { saleId }, orderBy: { sku: 'asc' } })).map((l) => `${l.way} ${l.state}`)
const ask = (productIds: string[], where: string[], over: Partial<SaleAsk> = {}): SaleAsk => ({ name: 'January sale', how: 'PERCENT', value: 20, endsIn90: false, firstDay: day(0), lastDay: day(5), productIds, where, ...over })
const who = { by: 'user-1' }
/** The table is kept for 15 seconds; a test makes products faster than that. */
const look = (a: SaleAsk) => { forgetPrices(); return checkSale(a) }

describe('the sums of a sale', () => {
  it('goes down to the next .90, never up', () => expect([8792, 8790, 8785, 10392].map(downTo90)).toEqual([8790, 8790, 8690, 10390]))
  it('percent, amount, new price', () => {
    expect(salePriceOf(10990, { how: 'PERCENT', value: 20, endsIn90: true })).toBe(8790)
    expect(salePriceOf(10990, { how: 'AMOUNT', value: 1000 })).toBe(9990)
    expect(salePriceOf(10990, { how: 'PRICE', value: 7500, endsIn90: true })).toBe(7500)
  })
  it('eBay takes one discount for the whole listing: a whole amount, else a whole percent', () => {
    const l = (nowCents: number, saleCents: number) => ({ nowCents, saleCents, currency: 'EUR' })
    expect(ebayCut([l(10990, 8790), l(10990, 8790)])).toEqual({ type: 'AMOUNT', value: 2200 })
    expect(ebayCut([l(10990, 8790), l(11990, 9590)])).toEqual({ type: 'PERCENTAGE', value: 20 })
    expect(ebayCut([l(10000, 9800)])).toBeNull()
  })
})

describe('look first', () => {
  it('🔴 each line says what the buyer pays, what is left, the old price to show, and why it stays out', () => scoped(async () => {
    await product('sl-a')
    await product('sl-wall', { minPrice: 90 })
    await product('sl-low', { costPrice: 60 })
    for (const id of ['sl-a', 'sl-wall', 'sl-low']) { await listing(id, 'AMAZON'); await listing(id, 'ETSY') }
    await listing('sl-a', 'AMAZON', { marketplace: 'UK', region: 'UK', channelMarket: 'AMAZON_UK', price: 90, followMasterPrice: false, priceOverride: 90 })
    const plan = await look(ask(['sl-a', 'sl-wall', 'sl-low'], ['AMAZON:IT', 'AMAZON:UK', 'ETSY:GLOBAL'], { how: 'AMOUNT', value: 2000, currency: 'EUR' }))
    const line = (id: string, column: string) => plan.lines.find((l) => l.productId === id && l.column === column)!
    expect(line('sl-a', 'AMAZON:IT')).toMatchObject({ ok: true, nowCents: 10000, saleCents: 8000, oldCents: 10000, shownPercent: 20 })
    expect(line('sl-a', 'AMAZON:UK')).toMatchObject({ ok: false, no: 'CURRENCY', words: 'Sells in GBP, not in EUR' })
    expect(line('sl-wall', 'AMAZON:IT')).toMatchObject({ ok: false, no: 'FLOOR', useCents: 9000 })
    expect(line('sl-low', 'AMAZON:IT').ask).toMatch(/^You (lose|keep) €/)
    expect(plan).toMatchObject({ count: 4, low: 2, left: 3 })
    expect(plan.columns.find((c) => c.key === 'ETSY:GLOBAL')).toMatchObject({ way: 'BY_HAND', words: expect.stringContaining('by hand') })
    expect(await prisma.priceSale.count()).toBe(0)
  }))
  it('🔴 eBay is switched off here: said before, not after', () => scoped(async () => {
    vi.stubEnv('NEXUS_EBAY_MARKDOWN_LIVE', '')
    await product('sl-off'); await listing('sl-off', 'EBAY')
    const plan = await look(ask(['sl-off'], ['EBAY:IT']))
    expect(plan.columns[0].held).toContain('may not send')
    expect(plan.lines[0]).toMatchObject({ ok: false, no: 'CHANNEL' })
  }))
  it('🔴 eBay would discount a size that may not go down: the whole listing stays out, and the size is named', () => scoped(async () => {
    await product('sl-eb', { isParent: true })
    for (const [size, minPrice] of [['S', null], ['XL', 95]] as const) {
      await product(`sl-eb-${size}`, { parentId: 'sl-eb', minPrice, variantAttributes: { Size: size } })
      await listing(`sl-eb-${size}`, 'EBAY', { externalListingId: 'ITEM-EB' })
    }
    const plan = await look(ask(['sl-eb-S'], ['EBAY:IT']))
    expect(plan.lines[0]).toMatchObject({ ok: false, words: expect.stringContaining('size XL would go under its floor') })
  }))
})

describe('send, end, Undo', () => {
  it('🔴 Amazon gets the days, eBay one discount for the listing, Shopify the lower price beside the old one', () => scoped(async () => {
    await product('sl-all')
    const [a, e, s] = [await listing('sl-all', 'AMAZON'), await listing('sl-all', 'EBAY'), await listing('sl-all', 'SHOPIFY')]
    const made = await makeSale(ask(['sl-all'], ['AMAZON:IT', 'EBAY:IT', 'SHOPIFY:GLOBAL']), who)
    expect(made).toMatchObject({ count: 3, refused: [], left: [] })
    expect(await waiting(a)).toEqual([expect.objectContaining({ price: 100, salePrice: 80, salePriceStart: day(0), salePriceEnd: day(5) })])
    expect(state.ebay).toEqual(['POST /item_price_markdown {"amountOffItem":{"value":"20.00","currency":"EUR"}}'])
    expect(await waiting(s)).toEqual([expect.objectContaining({ price: 80, compareAtPrice: 100 })])
    const table = await readPriceTable()
    expect(table.rows.find((r) => r.name === 'sl-all')!.sizes[0].cells).toMatchObject({ 'AMAZON:IT': { why: 'SALE', priceCents: 8000, sale: { name: 'January sale' } }, 'EBAY:IT': { why: 'SALE', priceCents: 8000 }, 'SHOPIFY:GLOBAL': { why: 'SALE', priceCents: 8000, normalCents: 10000 } })

    expect(await endSale(made.saleId!, 'user-1')).toEqual({ ended: true, undoId: made.saleId, failed: [] })
    expect(await waiting(a)).toEqual([expect.objectContaining({ salePrice: null, saleRemoved: true })])
    // It starts at eBay in a minute from now, so it can still be taken away as a whole.
    expect(state.ebay.at(-1)).toBe('DELETE /item_price_markdown/P1')
    expect(await waiting(s)).toEqual([expect.objectContaining({ price: 100, compareAtPrice: null })])
    expect(await now(s)).toEqual({ price: 100, sale: null, follow: true })
    expect(await prisma.ebayMarkdown.findFirstOrThrow({ where: { channelListingId: e } })).toMatchObject({ status: 'ENDED' })

    expect(await undoEnd(made.saleId!, 'user-1')).toMatchObject({ count: 3, refused: [] })
    expect(await lines(made.saleId!)).toEqual(['AMAZON SENT', 'EBAY SENT', 'SHOPIFY ON'])
    expect((await now(a)).sale).toBe(80)
  }))
  it('🔴 eBay does not end it: the sale is not shown as ended, with eBay\'s words', () => scoped(async () => {
    await product('sl-no'); await listing('sl-no', 'EBAY')
    const made = await makeSale(ask(['sl-no'], ['EBAY:IT']), who)
    state.refuse = 'Try later.'
    expect(await endSale(made.saleId!, 'user-1')).toMatchObject({ ended: false, failed: [{ sku: 'SL-NO', words: expect.stringContaining('Try later.') }] })
    expect(await lines(made.saleId!)).toEqual(['EBAY SENT'])
    expect((await prisma.priceSale.findUniqueOrThrow({ where: { id: made.saleId! } })).endedAt).toBeNull()
  }))
  it('🔴 a price in another sale stays there; one with a typed sale of its own too', () => scoped(async () => {
    await product('sl-two'); await listing('sl-two', 'AMAZON')
    await makeSale(ask(['sl-two'], ['AMAZON:IT'], { name: 'First' }), who)
    expect((await makeSale(ask(['sl-two'], ['AMAZON:IT'], { name: 'Second', firstDay: day(3), lastDay: day(9) }), who))).toMatchObject({ saleId: null, count: 0, left: [{ no: 'OTHER_SALE', words: `Already in "First" until ${dayWords(day(5))}` }] })
  }))
  it('🔴 a sale after another one: Amazon holds one, so the second waits and goes out when the first is over', () => scoped(async () => {
    await product('sl-next'); const a = await listing('sl-next', 'AMAZON')
    const first = await makeSale(ask(['sl-next'], ['AMAZON:IT'], { name: 'First' }), who)
    const second = await makeSale(ask(['sl-next'], ['AMAZON:IT'], { name: 'Second', value: 30, firstDay: day(7), lastDay: day(9) }), who)
    expect([await lines(first.saleId!), await lines(second.saleId!)]).toEqual([['AMAZON SENT'], ['AMAZON PLANNED']])
    await tickSales(at(6))
    expect([await lines(first.saleId!), await lines(second.saleId!)]).toEqual([['AMAZON ENDED'], ['AMAZON SENT']])
    expect((await now(a)).sale).toBe(70)
  }))
  it('🔴 a loss is asked about first; with the yes it goes, and the change log keeps it', () => scoped(async () => {
    await product('sl-loss', { costPrice: 70 }); await listing('sl-loss', 'AMAZON')
    const first = await makeSale(ask(['sl-loss'], ['AMAZON:IT']), who)
    expect(first).toMatchObject({ saleId: null, count: 0, question: expect.stringMatching(/^You lose €.* for each piece\. Send it\?$/) })
    const yes = await makeSale(ask(['sl-loss'], ['AMAZON:IT']), { ...who, lowToo: true })
    expect(yes.count).toBe(1)
    expect((await prisma.auditLog.findFirstOrThrow({ where: { entityId: yes.saleId!, action: 'make' } })).metadata).toMatchObject({ saidYesTo: [{ sku: 'SL-LOSS' }] })
  }))
})

describe('the clock', () => {
  it('🔴 Shopify: in on the first day, back after the last one, and only once', () => scoped(async () => {
    await product('sl-shop'); const s = await listing('sl-shop', 'SHOPIFY', { followMasterPrice: false, priceOverride: 95, price: 95, platformAttributes: { compareAtPrice: 120 } })
    const made = await makeSale(ask(['sl-shop'], ['SHOPIFY:GLOBAL'], { firstDay: day(2), lastDay: day(4) }), who)
    expect(await lines(made.saleId!)).toEqual(['SHOPIFY PLANNED'])
    expect(await waiting(s)).toEqual([])
    await tickSales(at(1)); expect((await now(s)).price).toBe(95)
    await tickSales(at(2)); expect((await now(s)).price).toBe(76)
    expect(await waiting(s)).toEqual([expect.objectContaining({ price: 76, compareAtPrice: 95 })])
    await tickSales(at(3))
    await tickSales(at(5))
    expect(await now(s)).toEqual({ price: 95, sale: null, follow: false })
    expect(await waiting(s)).toEqual([expect.objectContaining({ price: 95, compareAtPrice: 120 })])
    const rows = await prisma.outboundSyncQueue.count({ where: { channelListingId: s } })
    await tickSales(at(6))
    expect(await prisma.outboundSyncQueue.count({ where: { channelListingId: s } })).toBe(rows)
    expect((await prisma.priceSale.findUniqueOrThrow({ where: { id: made.saleId! } })).endedAt).not.toBeNull()
  }))
  it('🔴 a price typed during the sale stays when it ends', () => scoped(async () => {
    await product('sl-typed'); const s = await listing('sl-typed', 'SHOPIFY')
    const made = await makeSale(ask(['sl-typed'], ['SHOPIFY:GLOBAL']), who)
    await prisma.channelListing.update({ where: { id: s }, data: { price: 70, priceOverride: 70 } })
    await endSale(made.saleId!, 'user-1')
    expect((await now(s)).price).toBe(70)
    expect(await waiting(s)).toEqual([expect.objectContaining({ price: 70, compareAtPrice: null })])
  }))
  it('🔴 the shop refused the old price: "not back", and "Put it back" sends it again', () => scoped(async () => {
    await product('sl-back'); const s = await listing('sl-back', 'SHOPIFY')
    const made = await makeSale(ask(['sl-back'], ['SHOPIFY:GLOBAL']), who)
    await endSale(made.saleId!, 'user-1')
    await prisma.outboundSyncQueue.updateMany({ where: { channelListingId: s, syncStatus: 'PENDING' }, data: { syncStatus: 'FAILED', isDead: true, errorMessage: 'The shop is locked.' } })
    expect((await tickSales()).notBack).toBe(1)
    expect((await prisma.priceSaleLine.findFirstOrThrow({ where: { saleId: made.saleId! } }))).toMatchObject({ state: 'NOT_BACK', words: 'The shop is locked.' })
    expect(await putBack(made.saleId!, 'user-1')).toEqual({ ended: true, failed: [] })
    expect(await waiting(s)).toEqual([expect.objectContaining({ price: 100, compareAtPrice: null })])
  }))
})

describe('change a sale', () => {
  it('🔴 a planned one can move: the new days go out, and the channel sees only those', () => scoped(async () => {
    await product('sl-move'); const a = await listing('sl-move', 'AMAZON')
    const made = await makeSale(ask(['sl-move'], ['AMAZON:IT'], { firstDay: day(3), lastDay: day(6) }), who)
    // The window looks first: the sale is no other sale to itself.
    const moved = ask(['sl-move'], ['AMAZON:IT'], { firstDay: day(4), lastDay: day(8), value: 10 })
    expect((await checkSale(moved)).lines[0]).toMatchObject({ ok: false, no: 'OTHER_SALE' })
    expect((await checkSale(moved, new Date(), made.saleId!)).lines[0]).toMatchObject({ ok: true })
    await changeSale(made.saleId!, ask(['sl-move'], ['AMAZON:IT'], { firstDay: day(4), lastDay: day(8), value: 10 }), who)
    expect(await waiting(a)).toEqual([expect.objectContaining({ salePrice: 90, salePriceStart: day(4), salePriceEnd: day(8) })])
    expect(await lines(made.saleId!)).toEqual(['AMAZON SENT'])
  }))
  it('🔴 a running one: a new last day goes to Amazon and eBay; another price is refused', () => scoped(async () => {
    await product('sl-longer'); const a = await listing('sl-longer', 'AMAZON'); await listing('sl-longer', 'EBAY')
    const both = ['AMAZON:IT', 'EBAY:IT']
    const made = await makeSale(ask(['sl-longer'], both), who)
    await changeSale(made.saleId!, ask(['sl-longer'], both, { lastDay: day(9), name: 'Longer' }), who)
    expect(await waiting(a)).toEqual([expect.objectContaining({ salePrice: 80, salePriceEnd: day(9) })])
    expect(state.ebay.at(-1)).toMatch(/^PUT /)
    await expect(changeSale(made.saleId!, ask(['sl-longer'], both, { value: 50, lastDay: day(9) }), who)).rejects.toThrow('This sale runs.')
  }))
})

describe('🔴 the server stopped between the channel and the note about it (a release in the middle of "Send")', () => {
  /** The listing has the sale, the line still says "planned". */
  const stopped = async (saleId: string) => prisma.priceSaleLine.updateMany({ where: { saleId }, data: { state: 'PLANNED', startedAt: null } })
  it('Amazon: "End now" takes the sale off the listing; the clock knows its own sale and does not wait for it', () => scoped(async () => {
    await product('sl-stop-a'); const id = await listing('sl-stop-a', 'AMAZON')
    const one = await makeSale(ask(['sl-stop-a'], ['AMAZON:IT']), who); await stopped(one.saleId!)
    await tickSales()
    expect(await lines(one.saleId!)).toEqual(['AMAZON SENT'])
    await stopped(one.saleId!)
    expect(await endSale(one.saleId!, 'user-1')).toMatchObject({ ended: true, failed: [] })
    expect((await now(id)).sale).toBeNull()
  }))
  it('Shopify: the old price comes back, not the sale price', () => scoped(async () => {
    await product('sl-stop-s'); const id = await listing('sl-stop-s', 'SHOPIFY')
    const one = await makeSale(ask(['sl-stop-s'], ['SHOPIFY:GLOBAL']), who)
    await stopped(one.saleId!)
    await tickSales()
    expect(await lines(one.saleId!)).toEqual(['SHOPIFY ON'])
    await endSale(one.saleId!, 'user-1')
    expect(await now(id)).toMatchObject({ price: 100, follow: true })
    const two = await makeSale(ask(['sl-stop-s'], ['SHOPIFY:GLOBAL'], { value: 25 }), who); await stopped(two.saleId!)
    await endSale(two.saleId!, 'user-1')
    expect(await now(id)).toMatchObject({ price: 100, follow: true })
  }))
  it('eBay: the discount that went out already is the one of this sale; no second one goes', () => scoped(async () => {
    await product('sl-stop-e'); await listing('sl-stop-e', 'EBAY')
    const one = await makeSale(ask(['sl-stop-e'], ['EBAY:IT']), who); await stopped(one.saleId!)
    const sent = state.ebay.length
    await tickSales(new Date(Date.now() + 700_000))
    expect([await lines(one.saleId!), state.ebay.length]).toEqual([['EBAY SENT'], sent])
    await stopped(one.saleId!)
    await endSale(one.saleId!, 'user-1')
    expect(state.ebay.at(-1)).toMatch(/^(DELETE|PUT) /)
  }))
})

describe('🔴 two hands at one moment: "Send", its Undo, "End now" and the clock (`state.meanwhile` runs inside the first write)', () => {
  const back = async (id: string) => { const l = await prisma.channelListing.findUniqueOrThrow({ where: { id } }); return { price: Number(l.price), follow: l.followMasterPrice } }
  const note = async (saleId: string) => (await prisma.priceSaleLine.findFirstOrThrow({ where: { saleId, way: 'SHOPIFY' } })).putBack
  it('the clock ticks while "Send" is still at Amazon: the old price of the shop is noted once, and comes back', () => scoped(async () => {
    await product('sl-two-a'); await listing('sl-two-a', 'AMAZON'); const shop = await listing('sl-two-a', 'SHOPIFY')
    state.meanwhile = () => tickSales()
    const made = await makeSale(ask(['sl-two-a'], ['AMAZON:IT', 'SHOPIFY:GLOBAL']), who)
    expect(made).toMatchObject({ count: 2, refused: [] })
    expect([(await lines(made.saleId!)).sort(), await note(made.saleId!)]).toEqual([['AMAZON SENT', 'SHOPIFY ON'], { follow: true, compareAt: null, priceCents: 10000 }])
    await endSale(made.saleId!, 'user-1')
    expect(await back(shop)).toEqual({ price: 100, follow: true })
  }))
  it('the clock ticks while eBay is asked: one discount, not two', () => scoped(async () => {
    await product('sl-two-e'); await listing('sl-two-e', 'EBAY')
    state.meanwhile = () => tickSales(new Date(Date.now() + 700_000))
    const made = await makeSale(ask(['sl-two-e'], ['EBAY:IT']), who)
    expect([await lines(made.saleId!), state.ebay.filter((c) => c.startsWith('POST')).length, await prisma.ebayMarkdown.count({ where: { channelListing: { productId: 'sl-two-e' } } })]).toEqual([['EBAY SENT'], 1, 1])
  }))
  it('"End now" while a price is on its way: it says so and keeps the sale open; pressed again, it ends', () => scoped(async () => {
    await product('sl-two-x'); const shop = await listing('sl-two-x', 'SHOPIFY')
    let first: unknown = null
    state.meanwhile = async () => { const sale = await prisma.priceSale.findFirstOrThrow({ where: { lines: { some: { productId: 'sl-two-x' } } } }); first = await endSale(sale.id, 'user-2') }
    const made = await makeSale(ask(['sl-two-x'], ['SHOPIFY:GLOBAL']), who)
    expect(first).toEqual({ ended: false, undoId: null, failed: [{ sku: 'SL-TWO-X', column: 'SHOPIFY:GLOBAL', words: expect.stringContaining('on its way') }] })
    expect(await lines(made.saleId!)).toEqual(['SHOPIFY ON'])
    expect(await endSale(made.saleId!, 'user-2')).toMatchObject({ ended: true })
    expect(await back(shop)).toEqual({ price: 100, follow: true })
  }))
  it('Undo of "End now" pressed twice: it starts once, and the old price stays the old price', () => scoped(async () => {
    await product('sl-two-u'); const shop = await listing('sl-two-u', 'SHOPIFY')
    const made = await makeSale(ask(['sl-two-u'], ['SHOPIFY:GLOBAL']), who)
    await endSale(made.saleId!, 'user-1')
    await Promise.all([undoEnd(made.saleId!, 'user-1'), undoEnd(made.saleId!, 'user-1')])
    expect([await lines(made.saleId!), await note(made.saleId!)]).toEqual([['SHOPIFY ON'], { follow: true, compareAt: null, priceCents: 10000 }])
    await endSale(made.saleId!, 'user-1')
    expect(await back(shop)).toEqual({ price: 100, follow: true })
  }))
  it('the price before is noted anew when a sale starts again: another price typed in between is the one that comes back', () => scoped(async () => {
    await product('sl-two-n'); const shop = await listing('sl-two-n', 'SHOPIFY')
    const made = await makeSale(ask(['sl-two-n'], ['SHOPIFY:GLOBAL']), who)
    await endSale(made.saleId!, 'user-1')
    await prisma.channelListing.update({ where: { id: shop }, data: { price: 120, priceOverride: 120, followMasterPrice: false } })
    await undoEnd(made.saleId!, 'user-1'); await endSale(made.saleId!, 'user-1')
    expect(await back(shop)).toEqual({ price: 120, follow: false })
  }))
  it('the last day is over and Amazon does not let the sale go: the sale stays open, and the clock tries again', () => scoped(async () => {
    await product('sl-two-c'); const id = await listing('sl-two-c', 'AMAZON')
    const made = await makeSale(ask(['sl-two-c'], ['AMAZON:IT'], { lastDay: day(1) }), who)
    state.refusePrice = 'Amazon is paused.'
    await tickSales(at(3))
    const refused = await prisma.priceSale.findUniqueOrThrow({ where: { id: made.saleId! }, include: { lines: true } })
    expect([refused.endedAt, refused.lines[0].state, refused.lines[0].words === 'Amazon is paused.']).toEqual([null, 'SENT', true])
    state.refusePrice = ''
    await tickSales(at(3))
    expect((await prisma.priceSale.findUniqueOrThrow({ where: { id: made.saleId! } })).endedAt).not.toBeNull()
    expect((await now(id)).sale).toBeNull()
  }))
})
