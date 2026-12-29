/**
 * Every writer of a listing price goes through the ONE price door (`pim/channel-price-write.service.ts`).
 *
 * WHAT THIS GUARDS (24 December 2026). Four writers stood beside the door and fought with it: they queued a price of their
 * own, on every run again, past the floor and the ceiling, and left Nexus with another price than the channel:
 *   - the automation "Sync price to marketplaces";   - "copy to the other sizes" (`POST /listings/cascade`);
 *   - the bulk bar of Pricing (one number for € and £ alike);   - the eBay flat file.
 * Real PostgreSQL in-process (PGlite). Every id is invented.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async (importOriginal) => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { ...await importOriginal<any>(), default: state.db.client, prisma: state.db.client }
})
vi.mock('../outbound-enqueue.js', async (importOriginal) => ({ ...await importOriginal<any>(), fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: vi.fn(async () => null) }))
vi.mock('../product-event.service.js', () => ({ productEventService: { emit: vi.fn(async () => undefined), emitMany: vi.fn(), emitManyTx: vi.fn() } }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

const A = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const scoped = <T>(work: () => Promise<T>) => withWorkspace(A, work)
let account = ''
let app: FastifyInstance

beforeAll(async () => {
  await scoped(async () => {
    for (const [code, currency] of [['IT', 'EUR'], ['DE', 'EUR'], ['UK', 'GBP']]) {
      await prisma.marketplace.create({ data: { channel: 'AMAZON', code, name: code, currency, region: 'EU', language: 'en', languages: ['en'] } })
    }
    account = (await prisma.channelConnection.create({ data: { channelType: 'AMAZON', accountLabel: 'door', isActive: true } })).id
  })
  app = Fastify()
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(A, done) })
  await app.register((await import('../../routes/pricing.routes.js')).default)
  await app.register((await import('../../routes/listings-syndication.routes.js')).listingsSyndicationRoutes)
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await state.db?.close() }, 60_000)

const product = (id: string, over: Record<string, unknown> = {}) => prisma.product.create({ data: { id, sku: id.toUpperCase(), name: id, basePrice: 20, ...over } as never })
const listing = (productId: string, marketplace: string, over: Record<string, unknown> = {}) => prisma.channelListing.create({ data: {
  productId, channel: 'AMAZON', channelConnectionId: account, channelMarket: `AMAZON_${marketplace}`, marketplace, region: marketplace, listingStatus: 'ACTIVE', isPublished: true,
  externalListingId: `ITEM-${productId}-${marketplace}`, price: 20, masterPrice: 20, followMasterPrice: true, ...over,
} as never })
const now = (id: string) => prisma.channelListing.findUniqueOrThrow({ where: { id } })
const waiting = (channelListingId: string) => prisma.outboundSyncQueue.findMany({ where: { channelListingId, syncType: 'PRICE_UPDATE', syncStatus: 'PENDING' } })
const own = { followMasterPrice: false, price: 25, priceOverride: 25 }

describe('the automation "Sync price to marketplaces"', () => {
  const run = async (action: Record<string, unknown>, context: Record<string, unknown>) => {
    const { ACTION_HANDLERS } = await import('../automation-rule.service.js')
    await import('../listing-automation/action-handlers.js')
    return ACTION_HANDLERS.sync_price_to_marketplaces!({ type: 'sync_price_to_marketplaces', ...action } as never, context, { ruleId: 'rule-1', dryRun: false } as never)
  }
  it('🔴 the master price: Nexus and the channel get the same price, once, however often the rule runs', () => scoped(async () => {
    await product('dr-sync')
    const it_ = await listing('dr-sync', 'IT', own)
    const de = await listing('dr-sync', 'DE')
    const uk = await listing('dr-sync', 'UK', { price: 18, priceOverride: 18, followMasterPrice: false })
    const context = { product: { id: 'dr-sync', basePrice: 20 } }
    expect(await run({ referencePrice: 'master' }, context)).toMatchObject({ ok: true, output: { enqueued: 1, skippedCurrency: 1 } })
    expect(await now(it_.id)).toMatchObject({ followMasterPrice: true, priceOverride: null })
    expect(Number((await now(it_.id)).price)).toBe(20)
    expect((await waiting(it_.id)).map((r) => (r.payload as any).price)).toEqual([20])
    // Italy is right now, Germany always was, the UK has pounds: nothing to send again.
    expect(await run({ referencePrice: 'master' }, context)).toMatchObject({ output: { enqueued: 0 } })
    expect(await waiting(it_.id)).toHaveLength(1)
    expect(await waiting(de.id)).toHaveLength(0)
    expect(await waiting(uk.id)).toHaveLength(0)
  }))
  it('🔴 the lowest price of the markets is refused under the floor, and never goes to a market with other money', () => scoped(async () => {
    await product('dr-min', { minPrice: 19 })
    const it_ = await listing('dr-min', 'IT')
    const uk = await listing('dr-min', 'UK', { price: 18 })
    const result = await run({ referencePrice: 'min', onlySameCurrency: false }, { product: { id: 'dr-min', basePrice: 20 }, price: { min: 15, max: 20 } })
    expect(result).toMatchObject({ output: { enqueued: 0, skippedCurrency: 1, refused: [expect.stringContaining('below its pricing floor of 19.00')] } })
    expect(Number((await now(it_.id)).price)).toBe(20)
    expect(await waiting(uk.id)).toHaveLength(0)
  }))
})

describe('"copy to the other sizes" (POST /listings/cascade)', () => {
  it('🔴 the price goes through the door: own price in both columns, one row with the 30 seconds, and the floor says no', () => scoped(async () => {
    await product('dr-fam', { isParent: true })
    for (const [id, over] of [['dr-fam-s', {}], ['dr-fam-m', {}], ['dr-fam-l', { minPrice: 30 }]] as const) await product(id, { parentId: 'dr-fam', ...over })
    await listing('dr-fam-s', 'IT', own)
    const m = await listing('dr-fam-m', 'IT', { priceOverride: 22, price: 22, followMasterPrice: false })
    const l = await listing('dr-fam-l', 'IT')
    const res = await app.inject({ method: 'POST', url: '/listings/cascade', payload: { sourceProductId: 'dr-fam-s', channel: 'AMAZON', marketplace: 'IT', fields: ['price'] } })
    expect(res.statusCode).toBe(200)
    expect(await now(m.id)).toMatchObject({ followMasterPrice: false })
    expect([Number((await now(m.id)).price), Number((await now(m.id)).priceOverride)]).toEqual([25, 25])
    const [row] = await waiting(m.id)
    expect(row.payload).toMatchObject({ source: 'CHANNEL_PRICE_WRITE', price: 25 })
    expect(row.holdUntil).not.toBeNull()
    expect(Number((await now(l.id)).price)).toBe(20)
    expect(res.json().skipped).toEqual([expect.objectContaining({ sku: 'DR-FAM-L', reason: expect.stringContaining('below its pricing floor of 30.00') })])
  }))
})

describe('the bulk bar of Pricing (POST /pricing/bulk-override)', () => {
  const snap = (sku: string, marketplace: string, currency: string, price: number, source = 'MASTER_INHERIT') => prisma.pricingSnapshot.create({ data: { sku, channel: 'AMAZON', marketplace, currency, computedPrice: price, source } })
  const post = (payload: Record<string, unknown>) => app.inject({ method: 'POST', url: '/pricing/bulk-override', payload })

  it('🔴 one number is never € and £ at once', () => scoped(async () => {
    await product('dr-bulk')
    const it_ = await listing('dr-bulk', 'IT')
    const uk = await listing('dr-bulk', 'UK', { price: 18 })
    const ids = [(await snap('DR-BULK', 'IT', 'EUR', 20)).id, (await snap('DR-BULK', 'UK', 'GBP', 18)).id]
    const both = await post({ snapshotIds: ids, mode: 'SET_FIXED', value: 22 })
    expect(both.statusCode).toBe(400)
    expect(both.json().error).toContain('EUR and GBP')
    expect([Number((await now(it_.id)).price), Number((await now(uk.id)).price)]).toEqual([20, 18])
    const euro = await post({ snapshotIds: ids, mode: 'SET_FIXED', value: 22, currency: 'EUR' })
    expect(euro.json()).toMatchObject({ ok: true, updated: 1, refused: [expect.objectContaining({ marketplace: 'UK', reason: expect.stringContaining('GBP') })] })
  }))

  it('🔴 a price the door refuses is said, not left out', () => scoped(async () => {
    await product('dr-said', { minPrice: 15 })
    await listing('dr-said', 'IT')
    const res = await post({ snapshotIds: [(await snap('DR-SAID', 'IT', 'EUR', 20)).id], mode: 'SET_FIXED', value: 12 })
    expect(res.json()).toMatchObject({ updated: 0, refused: [{ sku: 'DR-SAID', marketplace: 'IT', reason: expect.stringContaining('below its pricing floor of 15.00') }] })
  }))

  it('🔴 % off is taken from the normal price, never from the sale price', () => scoped(async () => {
    await product('dr-off')
    const it_ = await listing('dr-off', 'IT')
    const res = await post({ snapshotIds: [(await snap('DR-OFF', 'IT', 'EUR', 10, 'SCHEDULED_SALE')).id], mode: 'SET_PERCENT_DISCOUNT', value: 10 })
    expect(res.json()).toMatchObject({ updated: 1 })
    expect(Number((await now(it_.id)).price)).toBe(18)
  }))
})

describe('the list of the old Pricing page', () => {
  it('🔴 the market filter "AMAZON_IT" finds the prices of Italy, and Italy is the main market', () => scoped(async () => {
    await product('dr-list')
    for (const [m, price] of [['DE', 21], ['IT', 20]] as const) await prisma.pricingSnapshot.create({ data: { sku: 'DR-LIST', channel: 'AMAZON', marketplace: m, currency: 'EUR', computedPrice: price, source: 'MASTER_INHERIT' } })
    const flat = (await app.inject({ url: '/pricing/matrix?marketplace=AMAZON_IT&search=DR-LIST' })).json()
    expect(flat.rows.map((r: any) => r.marketplace)).toEqual(['IT'])
    const sizes = (await app.inject({ url: '/pricing/matrix?hierarchy=children&parentId=dr-list' })).json()
    expect(sizes.rows[0].primary).toMatchObject({ marketplace: 'IT', computedPrice: '20' })
  }))
})

/** The old files of Amazon and eBay send the typed price straight to the channel: the same yes or no counts there. */
describe('the old flat files', () => {
  it('🔴 a price under the floor, over the ceiling or 0 is left out with its reason; "25,90" is 25.90', () => scoped(async () => {
    const { flatFilePriceProblems } = await import('./flat-file-prices.js')
    await product('dr-file', { minPrice: 15, maxPrice: 40 })
    const problems = (value: unknown, market = 'IT') => flatFilePriceProblems('AMAZON', market, [{ sku: 'DR-FILE', price: value }])
    expect(await problems('25,90')).toEqual([])
    expect(await problems('')).toEqual([])
    expect(await problems('12.50')).toEqual([{ sku: 'DR-FILE', error: expect.stringContaining('12.50 is below its pricing floor of 15.00') }])
    expect(await problems('2590')).toEqual([{ sku: 'DR-FILE', error: expect.stringContaining('above its pricing ceiling of 40.00') }])
    expect(await problems('0')).toEqual([{ sku: 'DR-FILE', error: expect.stringContaining('a price must be above 0') }])
    // A floor of 15 € is £12.00 today: £12.50 goes, £11.50 stays out, and a file cannot be asked. A price the listing has already is only carried along.
    await prisma.fxRate.create({ data: { fromCurrency: 'EUR', toCurrency: 'GBP', rate: 0.8, asOf: new Date('2026-12-01') } })
    expect(await problems('12.50', 'UK')).toEqual([])
    expect(await problems('11.50', 'UK')).toEqual([{ sku: 'DR-FILE', error: 'DR-FILE was left out: £11.50 is under your floor of €15.00, that is £12.00 today. A file cannot be asked: set this price in Pricing, there Nexus asks you.' }])
    await listing('dr-file', 'UK', { price: 11.5, priceOverride: 11.5, followMasterPrice: false })
    expect(await problems('11.50', 'UK')).toEqual([])
  }))
  it('🔴 the Amazon file: a row with such a price does not go into the file', () => scoped(async () => {
    const { rowsToSend } = await import('../amazon/flat-file-sheet-texts.js')
    const { sendable, held } = await rowsToSend([{ item_sku: 'DR-FILE', purchasable_offer__our_price: '9.90' }, { item_sku: 'DR-OFF', purchasable_offer__our_price: '9.90' }], 'IT')
    expect(sendable.map((r) => r.item_sku)).toEqual(['DR-OFF'])
    expect(held).toEqual([{ sku: 'DR-FILE', error: expect.stringContaining('below its pricing floor') }])
  }))
  it('🔴 the Amazon file: a typed price is the listing\'s own price in both columns, so a later "send again" sends this one', () => scoped(async () => {
    const { AmazonFlatFileService } = await import('../amazon/flat-file.service.js')
    await product('dr-row')
    const l = await listing('dr-row', 'IT', { priceOverride: 22, price: 22, followMasterPrice: false })
    await new AmazonFlatFileService(prisma as never, {} as never).syncRowsToPlatform([{ _rowId: 'r1', item_sku: 'DR-ROW', purchasable_offer__our_price: '24,50' }], 'IT', {})
    expect([Number((await now(l.id)).price), Number((await now(l.id)).priceOverride)]).toEqual([24.5, 24.5])
  }))
})

describe('the Amazon sheet', () => {
  it('🔴 a price goes out through the door, and a second save replaces the first: one row, the last price', () => scoped(async () => {
    const sheet = Fastify()
    sheet.addHook('preHandler', (_request, _reply, done) => { withWorkspace(A, done) })
    await sheet.register((await import('../../routes/amazon-flat-file.routes.js')).default)
    await product('dr-sheet')
    const uk = await listing('dr-sheet', 'UK', { price: 18, priceOverride: 18, followMasterPrice: false })
    for (const value of ['21,50', '22,50']) {
      const res = await sheet.inject({ method: 'POST', url: '/amazon/flat-file/sync-rows', payload: { marketplace: 'UK', rows: [{ _rowId: 'r1', item_sku: 'DR-SHEET', purchasable_offer__our_price: value }] } })
      expect(res.statusCode).toBe(200)
      await vi.waitFor(async () => expect((await scoped(() => waiting(uk.id))).map((r) => [(r.payload as any).price, (r.payload as any).marketplace, (r.payload as any).source])).toEqual([[Number(value.replace(',', '.')), 'UK', 'CHANNEL_PRICE_WRITE']]), { timeout: 20_000 })
    }
    await sheet.close()
  }), 60_000)
})
