/**
 * One offer for one wish, on a REAL multi-connection PostgreSQL: "Send" pressed by several at once, "Send" once more after the line
 * broke, and a window that was opened before somebody else changed or sent the same thing. eBay is a stand-in that keeps what it took;
 * no channel is reached. Needs NEXUS_TEST_CONCURRENT_PG_URL (scripts/run-real-postgres-tests.mjs); SKIPS without it.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../../test-support/concurrent-database.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../../db.js', async () => {
  const { contextualDatabase } = await import('../../../lib/database-context.js')
  let wrapped: Record<string, unknown> | null = null
  return { default: new Proxy({} as Record<string, unknown>, { get: (_t, property) => (wrapped ??= contextualDatabase(database.client as never) as unknown as Record<string, unknown>)[property as string] }) }
})
type Offer = { promotionId: string; name: string; startDate: string; endDate: string | null; promotionType: string; ended: boolean }
/** `line`: LOST = eBay took it, and its answer never came; GONE = it never arrived; BLIND = nothing comes back at all, a read neither. */
const ebay = vi.hoisted(() => ({ offers: [] as unknown[], line: 'OK' as 'OK' | 'LOST' | 'GONE' | 'BLIND', made: 0 }))
const offers = ebay.offers as Offer[]
vi.mock('../../outbound-enqueue.js', async (importOriginal) => ({ ...await importOriginal<object>(), fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: vi.fn(async () => null) }))
vi.mock('../../product-event.service.js', () => ({ productEventService: { emit: vi.fn(async () => undefined), emitMany: vi.fn(), emitManyTx: vi.fn() } }))
vi.mock('../../ebay-auth.service.js', () => ({ EbayAuthService: class { getValidToken = async () => 'token' }, ebayAuthService: {} }))
vi.mock('../../gateway/ebay.js', () => ({ ebaySend: vi.fn(async (_id: string, url: string, init: RequestInit) => {
  const at = new URL(url)
  await new Promise((done) => setTimeout(done, 40))
  if (init.method === 'GET') {
    if (ebay.line === 'BLIND') throw new Error('socket hang up')
    const from = Number(at.searchParams.get('offset') ?? 0), most = Number(at.searchParams.get('limit') ?? 10)
    return new Response(JSON.stringify({ total: offers.length, promotions: offers.slice(from, from + most) }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  if (init.method === 'POST' && !at.pathname.endsWith('/pause')) {
    if (ebay.line === 'GONE') throw new Error('connect ETIMEDOUT')
    const body = JSON.parse(String(init.body))
    const promotionId = `P${++ebay.made}`
    offers.push({ promotionId, name: body.name, startDate: body.startDate, endDate: body.endDate ?? null, promotionType: at.pathname.includes('markdown') ? 'MARKDOWN_SALE' : 'VOLUME_DISCOUNT', ended: false })
    if (ebay.line !== 'OK') throw new Error('socket hang up')
    return new Response(null, { status: 201, headers: { location: `https://api.ebay.com${at.pathname}/${promotionId}` } })
  }
  const one = offers.find((o) => at.pathname.includes(`/${o.promotionId}`))
  if (one) one.ended = true
  return new Response(null, { status: 204 })
}) }))

import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const many = <T>(n: number, work: (i: number) => Promise<T>) => Promise.all(Array.from({ length: n }, (_, i) => inside(() => work(i))))
const NOW = new Date()
const at = (days: number) => new Date(NOW.getTime() + days * 86_400_000)
const day = (n: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(at(n))
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const open = () => offers.filter((o) => !o.ended).length

describe.skipIf(!concurrentDatabaseUrl())(`One wish, one offer (needs ${CONCURRENT_PG_ENV})`, () => {
  vi.setConfig({ testTimeout: 60_000 })
  let db: any, app: FastifyInstance
  const accounts: Record<string, string> = {}
  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'; vi.stubEnv('NEXUS_EBAY_MARKDOWN_LIVE', '1'); vi.stubEnv('NEXUS_EBAY_VOLUME_LIVE', '1')
    database = await concurrentDatabase({ maxConnections: 16 })
    await database.pool.query('ALTER TABLE "ChannelListing" ADD COLUMN IF NOT EXISTS "salePriceStart" DATE; ALTER TABLE "ChannelListing" ADD COLUMN IF NOT EXISTS "salePriceEnd" DATE;')
    db = (await import('../../../db.js')).default
    await inside(async () => {
      for (const [channel, code] of [['EBAY', 'IT'], ['AMAZON', 'IT']]) {
        await db.marketplace.create({ data: { channel, code, name: code, currency: 'EUR', vatRate: 22, region: 'EU', language: 'en', languages: ['en'] } })
        accounts[channel] = (await db.channelConnection.create({ data: { channelType: channel, accountLabel: channel, isActive: true, isPrimary: true } })).id
      }
    })
    app = Fastify()
    app.addHook('onRequest', (_request, _reply, done) => { void inside(async () => { done() }) })
    await app.register((await import('../../../routes/ebay-volume-pricing.routes.js')).default, { prefix: '/api' })
    await app.ready()
  }, 180_000)
  beforeEach(() => { offers.length = 0; ebay.line = 'OK' })
  afterAll(async () => { await app?.close(); vi.unstubAllEnvs(); if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED; else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore; await database?.close() }, 60_000)

  const sells = (sku: string, channel: 'EBAY' | 'AMAZON' = 'EBAY') => inside(async () => {
    const product = await db.product.create({ data: { sku, name: sku, basePrice: 100, costPrice: 20, images: { create: [{ url: 'https://photos.test/a.jpg', type: 'MAIN' }] } } })
    const listing = await db.channelListing.create({ data: { productId: product.id, channel, marketplace: 'IT', region: 'IT', channelMarket: `${channel}_IT`, channelConnectionId: accounts[channel], listingStatus: 'ACTIVE', isPublished: true, externalListingId: `ITEM-${sku}`, price: 100, followMasterPrice: true } })
    return { productId: product.id as string, listingId: listing.id as string }
  })

  describe('“Buy more, pay less” on eBay', () => {
    const PATH = '/api/ebay/volume-promotions'
    const draft = async (sku: string, over: Record<string, unknown> = {}) => { await sells(sku); return inside(() => db.ebayVolumePromotion.create({ data: { name: `Two of ${sku}`, marketplace: 'IT', tiers: [{ minQty: 2, percentOff: 5 }], skus: [sku], status: 'DRAFT', ...over } })) as Promise<any> }
    const row = (id: string) => inside(() => db.ebayVolumePromotion.findUniqueOrThrow({ where: { id } })) as Promise<any>
    const push = async (id: string) => { const a = await app.inject({ method: 'POST', url: `${PATH}/${id}/push`, payload: {} }); return { status: a.statusCode, body: a.json() } }
    const change = async (id: string, payload: Record<string, unknown>) => { const a = await app.inject({ method: 'PATCH', url: `${PATH}/${id}`, payload }); return { status: a.statusCode, body: a.json() } }
    /** Four minutes go by, here and at eBay. */
    const later = async (id: string) => {
      for (const o of offers) o.startDate = new Date(new Date(o.startDate).getTime() - 240_000).toISOString()
      await inside(() => db.$executeRaw`UPDATE "EbayVolumePromotion" SET "lastSyncedAt" = "lastSyncedAt" - interval '4 minutes' WHERE id = ${id}`)
    }

    it('🔴 "Send" pressed by six at once: eBay gets one offer', async () => {
      const { id } = await draft('MORE-SIX')
      const answers = await many(6, () => push(id))
      expect(offers).toHaveLength(1)
      expect(answers.filter((a) => a.status === 200)).toHaveLength(1)
      expect(await row(id)).toMatchObject({ externalPromotionId: offers[0].promotionId, lastSyncStatus: 'SUCCESS' })
    })
    it('🔴 it is on eBay and waits for its first day: "Send" from an old window makes no second one', async () => {
      const { id } = await draft('MORE-PLANNED', { startDate: at(5) })
      expect((await push(id)).status).toBe(200)
      expect((await row(id)).status).toBe('SCHEDULED')
      const second = await push(id)
      expect(offers).toHaveLength(1)
      expect(second).toMatchObject({ status: 400, body: { ok: false, error: expect.stringContaining('on eBay already') } })
    })
    it('🔴 the line broke after eBay took it: Nexus finds it there, and says that it is sent', async () => {
      const { id } = await draft('MORE-LOST')
      ebay.line = 'LOST'
      expect(await push(id)).toMatchObject({ status: 200, body: { ok: true, externalPromotionId: expect.stringMatching(/^P/) } })
      expect(await row(id)).toMatchObject({ externalPromotionId: offers[0].promotionId, lastSyncStatus: 'SUCCESS', lastSyncError: null })
    })
    it('🔴 no answer and nothing can be read: the next "Send" looks first, and eBay has one offer', async () => {
      const { id } = await draft('MORE-BLIND')
      ebay.line = 'BLIND'
      expect(await push(id)).toMatchObject({ status: 400, body: { ok: false, error: expect.stringContaining('gave no clear answer') } })
      expect(await push(id)).toMatchObject({ body: { ok: false, error: expect.stringContaining('gave no clear answer') } })
      await later(id)
      expect(await push(id)).toMatchObject({ body: { ok: false } })
      expect(offers).toHaveLength(1)
      ebay.line = 'OK'
      expect(await push(id)).toMatchObject({ status: 200, body: { ok: true, externalPromotionId: expect.stringMatching(/^P/) } })
      expect(offers).toHaveLength(1)
    })
    it('it never arrived: after a look that finds nothing it goes out, once', async () => {
      const { id } = await draft('MORE-GONE')
      ebay.line = 'GONE'
      expect((await push(id)).body.ok).toBe(false)
      ebay.line = 'OK'
      await later(id)
      expect(await push(id)).toMatchObject({ status: 200, body: { ok: true } })
      expect(offers).toHaveLength(1)
    })
    it('🔴 a window from before: somebody else changed the steps, and they stay', async () => {
      const { id } = await draft('MORE-OLD')
      const seen = (await row(id)).updatedAt.toISOString()
      expect((await change(id, { tiers: [{ minQty: 2, percentOff: 9 }], seen })).status).toBe(200)
      const old = await change(id, { name: 'Mine', tiers: [{ minQty: 2, percentOff: 5 }], seen })
      expect(old).toMatchObject({ status: 409, body: { error: expect.stringContaining('Somebody changed this offer') } })
      expect(await row(id)).toMatchObject({ name: 'Two of MORE-OLD', tiers: [{ minQty: 2, percentOff: 9 }] })
    })
    it('🔴 a window from before: the offer is on eBay by now, so Nexus never shows other steps than buyers get', async () => {
      const { id } = await draft('MORE-SENT')
      await push(id)
      expect(await change(id, { tiers: [{ minQty: 2, percentOff: 50 }] })).toMatchObject({ status: 409, body: { error: expect.stringContaining('on eBay already') } })
      expect((await row(id)).tiers).toEqual([{ minQty: 2, percentOff: 5 }])
    })
    it('🔴 a draft whose answer was lost is taken away: first Nexus looks, and ends it on eBay', async () => {
      const { id } = await draft('MORE-AWAY')
      ebay.line = 'BLIND'
      await push(id)
      expect((await app.inject({ method: 'DELETE', url: `${PATH}/${id}` })).statusCode).toBe(409)
      ebay.line = 'OK'
      expect((await app.inject({ method: 'DELETE', url: `${PATH}/${id}` })).statusCode).toBe(200)
      expect(open()).toBe(0)
      expect((await row(id)).status).toBe('ENDED')
    })
  })

  describe('a sale', () => {
    const asks = (productId: string, over: Record<string, unknown> = {}) => ({ name: 'Once', how: 'PERCENT', value: 20, endsIn90: false, firstDay: day(0), lastDay: day(9), productIds: [productId], where: ['EBAY:IT'], ...over }) as never
    const writer = async () => { const [write, { forgetPrices }] = await Promise.all([import('./sale-write.js'), import('../prices/prices-read.js')]); forgetPrices(); return write }
    const lineOf = (saleId: string) => inside(() => db.priceSaleLine.findFirstOrThrow({ where: { saleId } })) as Promise<any>
    const letGo = (saleId: string) => inside(async () => { await db.$executeRaw`UPDATE "PriceSaleLine" SET "startedAt" = "startedAt" - interval '11 minutes' WHERE "saleId" = ${saleId}`; await db.$executeRaw`UPDATE "PriceSale" SET "updatedAt" = "updatedAt" - interval '11 minutes' WHERE id = ${saleId}`; await db.$executeRaw`UPDATE "EbayMarkdown" SET "lastSyncedAt" = "lastSyncedAt" - interval '11 minutes'` })

    it('🔴 the line broke after eBay took the discount: it is a sale, and "End now" ends it for the buyers too', async () => {
      const item = await sells('CUT-LOST')
      ebay.line = 'LOST'
      const { makeSale, endSale } = await writer()
      const made = await inside(() => makeSale(asks(item.productId), { by: 'person-1' }))
      expect(made.refused).toEqual([])
      expect(await lineOf(made.saleId!)).toMatchObject({ state: 'SENT' })
      ebay.line = 'OK'
      expect(await inside(() => endSale(made.saleId!, 'person-1'))).toMatchObject({ ended: true })
      expect(open()).toBe(0)
    })
    it('🔴 no answer and nothing can be read: it is never called "refused", it is not sent again, and the clock finds it', async () => {
      const item = await sells('CUT-BLIND')
      ebay.line = 'BLIND'
      const { makeSale, endSale, tickSales } = await writer()
      const made = await inside(() => makeSale(asks(item.productId), { by: 'person-1' }))
      expect(made.refused[0].words).toContain('gave no clear answer')
      expect((await lineOf(made.saleId!)).state).toBe('PLANNED')
      await letGo(made.saleId!)
      await inside(() => tickSales())
      expect(offers).toHaveLength(1)
      // Nobody can say that it is over while nobody knows if it runs.
      expect(await inside(() => endSale(made.saleId!, 'person-1'))).toMatchObject({ ended: false, failed: [{ words: expect.stringContaining('gave no clear answer') }] })
      ebay.line = 'OK'
      await letGo(made.saleId!)
      await inside(() => tickSales())
      expect(offers).toHaveLength(1)
      expect((await lineOf(made.saleId!)).state).toBe('SENT')
      expect(await inside(() => endSale(made.saleId!, 'person-1'))).toMatchObject({ ended: true })
      expect(open()).toBe(0)
    })
    it('it never arrived: the clock looks, finds nothing and sends it, once', async () => {
      const item = await sells('CUT-GONE')
      ebay.line = 'GONE'
      const { makeSale, tickSales } = await writer()
      const made = await inside(() => makeSale(asks(item.productId), { by: 'person-1' }))
      ebay.line = 'OK'
      await letGo(made.saleId!)
      await inside(() => tickSales())
      expect(offers).toHaveLength(1)
      expect((await lineOf(made.saleId!)).state).toBe('SENT')
    })

    const planned = async (sku: string) => {
      const item = await sells(sku, 'AMAZON')
      const { makeSale } = await writer()
      const { saleId } = await inside(() => makeSale(asks(item.productId, { firstDay: day(3), where: ['AMAZON:IT'] }), { by: 'person-1' }))
      const sale = () => inside(() => db.priceSale.findUniqueOrThrow({ where: { id: saleId! }, include: { lines: true } })) as Promise<any>
      return { item, saleId: saleId!, sale, seen: (await sale()).updatedAt.toISOString() as string }
    }
    it('🔴 a window from before: somebody made it 10 % since, and an old window does not make it 20 % again', async () => {
      const { item, saleId, sale, seen } = await planned('CUT-OLD')
      const { changeSale } = await writer()
      const next = (value: number, over = {}) => asks(item.productId, { value, firstDay: day(3), where: ['AMAZON:IT'], ...over })
      await inside(() => changeSale(saleId, next(10), { by: 'person-2', seen }))
      await expect(inside(() => changeSale(saleId, next(20, { lastDay: day(12) }), { by: 'person-1', seen }))).rejects.toThrow('Somebody changed this sale')
      expect(Number((await sale()).value)).toBe(10)
      expect(Number((await sale()).lines[0].salePrice)).toBe(90)
      // The list tells the new mark, and with it the window can save.
      const { salesList } = await import('./sales-read.js')
      const mark = (await inside(() => salesList(true))).rows.find((r) => r.id === saleId)!.seen!
      expect(await inside(() => changeSale(saleId, next(15), { by: 'person-1', seen: mark }))).toMatchObject({ count: 1 })
    })
    it('🔴 two windows save at the same moment: one of them, the other one hears it, and Amazon holds the price of the sale', async () => {
      const { item, saleId, sale, seen } = await planned('CUT-TWO')
      const { changeSale } = await writer()
      const done = await Promise.allSettled([10, 25, 30, 40].map((value) => inside(() => changeSale(saleId, asks(item.productId, { value, firstDay: day(3), where: ['AMAZON:IT'] }), { by: `person-${value}`, seen }))))
      expect(done.filter((d) => d.status === 'fulfilled')).toHaveLength(1)
      const now = await sale()
      expect(now.lines).toHaveLength(1)
      const listing: any = await inside(() => db.channelListing.findUniqueOrThrow({ where: { id: item.listingId } }))
      expect(Number(listing.salePrice)).toBe(Number(now.lines[0].salePrice))
      expect(Number(now.lines[0].salePrice)).toBe(100 - Number(now.value))
    })
  })
})
