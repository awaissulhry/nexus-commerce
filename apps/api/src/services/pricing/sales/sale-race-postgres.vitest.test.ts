/**
 * Sales — the clock, a press and another server at the same moment, on a REAL multi-connection PostgreSQL: a line is sent by one hand,
 * the old price is noted once and is never the sale price, one discount goes to eBay. No channel is reached: eBay is a stand-in that
 * counts. Needs NEXUS_TEST_CONCURRENT_PG_URL (scripts/run-real-postgres-tests.mjs); SKIPS without it.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../../test-support/concurrent-database.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../../db.js', async () => {
  const { contextualDatabase } = await import('../../../lib/database-context.js')
  let wrapped: Record<string, unknown> | null = null
  return { default: new Proxy({} as Record<string, unknown>, { get: (_t, property) => (wrapped ??= contextualDatabase(database.client as never) as unknown as Record<string, unknown>)[property as string] }) }
})
const ebay = vi.hoisted(() => ({ made: 0, ended: 0 }))
vi.mock('../../outbound-enqueue.js', async (importOriginal) => ({ ...await importOriginal<object>(), fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: vi.fn(async () => null) }))
vi.mock('../../product-event.service.js', () => ({ productEventService: { emit: vi.fn(async () => undefined), emitMany: vi.fn(), emitManyTx: vi.fn() } }))
vi.mock('../../ebay-auth.service.js', () => ({ EbayAuthService: class { getValidToken = async () => 'token' }, ebayAuthService: {} }))
vi.mock('../../gateway/ebay.js', () => ({ ebaySend: vi.fn(async (_id: string, url: string, init: RequestInit) => {
  await new Promise((done) => setTimeout(done, 60))
  if (init.method === 'POST' && url.includes('markdown')) ebay.made++
  return new Response(null, { status: init.method === 'POST' ? 201 : 204, headers: init.method === 'POST' ? { location: `https://api.ebay.com/x/P${ebay.made}` } : {} })
}) }))

import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const many = <T>(n: number, work: () => Promise<T>) => Promise.all(Array.from({ length: n }, () => inside(work)))
const NOW = new Date()
const at = (days: number) => new Date(NOW.getTime() + days * 86_400_000)
const day = (n: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(at(n))
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED

describe.skipIf(!concurrentDatabaseUrl())(`Sales, at the same moment (needs ${CONCURRENT_PG_ENV})`, () => {
  vi.setConfig({ testTimeout: 60_000 })
  let db: any
  const accounts: Record<string, string> = {}
  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'; vi.stubEnv('NEXUS_EBAY_MARKDOWN_LIVE', '1')
    database = await concurrentDatabase({ maxConnections: 16 })
    await database.pool.query('ALTER TABLE "ChannelListing" ADD COLUMN IF NOT EXISTS "salePriceStart" DATE; ALTER TABLE "ChannelListing" ADD COLUMN IF NOT EXISTS "salePriceEnd" DATE;')
    db = (await import('../../../db.js')).default
    await inside(async () => {
      for (const [channel, code] of [['EBAY', 'IT'], ['SHOPIFY', 'GLOBAL']]) {
        await db.marketplace.create({ data: { channel, code, name: code, currency: 'EUR', vatRate: 22, region: 'EU', language: 'en', languages: ['en'] } })
        accounts[channel] = (await db.channelConnection.create({ data: { channelType: channel, accountLabel: channel, isActive: true, isPrimary: true } })).id
      }
    })
  }, 180_000)
  afterAll(async () => { vi.unstubAllEnvs(); if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED; else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore; await database?.close() }, 60_000)

  const sells = (sku: string, channel: 'EBAY' | 'SHOPIFY') => inside(async () => {
    // eBay takes no discount without a picture (`ebay-markdown.service.ts`).
    const product = await db.product.create({ data: { sku, name: sku, basePrice: 100, costPrice: 20, images: { create: [{ url: 'https://photos.test/a.jpg', type: 'MAIN' }] } } })
    const marketplace = channel === 'EBAY' ? 'IT' : 'GLOBAL'
    const listing = await db.channelListing.create({ data: { productId: product.id, channel, marketplace, region: 'IT', channelMarket: `${channel}_IT`, channelConnectionId: accounts[channel], listingStatus: 'ACTIVE', isPublished: true, externalListingId: `ITEM-${sku}`, price: 100, followMasterPrice: true } })
    return { productId: product.id as string, listingId: listing.id as string, column: `${channel}:${marketplace}` }
  })
  const sale = async (productId: string, column: string, firstDay: string, value = 20) => {
    const [{ makeSale }, { forgetPrices }] = await Promise.all([import('./sale-write.js'), import('../prices/prices-read.js')])
    forgetPrices()
    return inside(() => makeSale({ name: 'Race', how: 'PERCENT', value, endsIn90: false, firstDay, lastDay: day(9), productIds: [productId], where: [column] } as never, { by: 'person-1' } as never))
  }
  const lineOf = (saleId: string) => inside<any>(() => db.priceSaleLine.findFirstOrThrow({ where: { saleId } }))

  it('🔴 the first day comes, six clocks at once: the old price is noted as it was, and "End now" puts it back', async () => {
    const { tickSales, endSale } = await import('./sale-write.js')
    for (let round = 0; round < 3; round++) {
      const shop = await sells(`RACE-SHOP-${round}`, 'SHOPIFY')
      const { saleId } = await sale(shop.productId, shop.column, day(1))
      expect((await lineOf(saleId!)).state).toBe('PLANNED')
      await many(6, () => tickSales(at(1.5)))
      expect(await lineOf(saleId!)).toMatchObject({ state: 'ON', putBack: { follow: true, priceCents: 10_000 } })
      const price = async () => { const l: any = await inside(() => db.channelListing.findUniqueOrThrow({ where: { id: shop.listingId } })); return [l.followMasterPrice, Number(l.priceOverride ?? l.price)] }
      expect(await price()).toEqual([false, 80])
      expect(await inside(() => endSale(saleId!, 'person-1', at(2)))).toMatchObject({ ended: true })
      expect((await price())[0]).toBe(true)
    }
  })

  it('🔴 Undo of "End now" pressed by six at once: one discount at eBay, and the sale runs', async () => {
    const { endSale, undoEnd } = await import('./sale-write.js')
    const item = await sells('RACE-EBAY', 'EBAY')
    const { saleId } = await sale(item.productId, item.column, day(0))
    expect(ebay.made).toBe(1)
    await inside(() => endSale(saleId!, 'person-1'))
    await many(6, () => undoEnd(saleId!, 'person-1'))
    expect(ebay.made).toBe(2)
    expect(await lineOf(saleId!)).toMatchObject({ state: 'SENT' })
    expect(await inside(() => db.ebayMarkdown.count({ where: { channelListingId: item.listingId, status: { not: 'ENDED' } } }))).toBe(1)
  })

  it('🔴 "Put it back" of a sale that is over, at the moment the next sale takes the price: the running sale keeps its price, and after it the old one is back', async () => {
    const { tickSales, putBack, endSale } = await import('./sale-write.js')
    for (let round = 0; round < 6; round++) {
      const shop = await sells(`RACE-BACK-${round}`, 'SHOPIFY')
      const { saleId: over } = await sale(shop.productId, shop.column, day(0))
      await inside(() => endSale(over!, 'person-1'))
      // Lower than the first one: by the EU rule it is no sale else.
      const { saleId: next } = await sale(shop.productId, shop.column, day(1), 30)
      // The store refused the old price of the first one.
      await inside(() => db.priceSaleLine.updateMany({ where: { saleId: over }, data: { state: 'NOT_BACK', words: 'refused' } }))
      const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
      await Promise.all([...[0, 5, 15].map((ms) => inside(async () => { await wait(ms * round); return putBack(over!, 'person-1') })), ...[0, 10].map((ms) => inside(async () => { await wait(ms * round); return tickSales(at(1.5)) }))])
      await inside(() => tickSales(at(1.5)))
      expect(await lineOf(next!), `round ${round}: ${JSON.stringify(await lineOf(next!))}`).toMatchObject({ state: 'ON', putBack: { follow: true, priceCents: 10_000 } })
      const price = async () => { const l: any = await inside(() => db.channelListing.findUniqueOrThrow({ where: { id: shop.listingId } })); return [l.followMasterPrice, Number(l.priceOverride ?? l.price)] }
      expect(await price(), `round ${round}`).toEqual([false, 70])
      await inside(() => endSale(next!, 'person-1', at(2)))
      expect((await price())[0]).toBe(true)
    }
  })

  it('🔴 the same sale asked for by six at once (two requests approved together, a page beside them): one sale, one line for the price, one discount at eBay', async () => {
    const { makeSale } = await import('./sale-write.js')
    for (const channel of ['SHOPIFY', 'EBAY'] as const) {
      const one = await sells(`RACE-ONCE-${channel}`, channel), before = ebay.made
      const answers = await many(6, () => makeSale({ name: 'Once', how: 'PERCENT', value: 20, endsIn90: false, firstDay: day(0), lastDay: day(9), productIds: [one.productId], where: [one.column] } as never, { by: 'person-1', source: 'CLAUDE' }))
      expect(answers.filter((a) => a.count === 1)).toHaveLength(1)
      for (const a of answers.filter((x) => x.count === 0)) expect(a).toMatchObject({ saleId: null, left: [expect.objectContaining({ no: 'OTHER_SALE', words: expect.stringContaining('Already in "Once"') })] })
      expect(await inside(() => db.priceSaleLine.count({ where: { channelListingId: one.listingId } }))).toBe(1)
      expect(ebay.made - before).toBe(channel === 'EBAY' ? 1 : 0)
    }
  })
})
