/**
 * GET /api/advertising/manager/lines, /compare, /tabs and /choices on a real PostgreSQL (PGlite, production schema), business
 * profiles ON. One small business, every number checked by hand:
 *
 *   totals     count ALL lines that fit, not the page; one for each channel and currency; pages never share a line
 *   zero       a line without a row is zero where the place was read, and nothing (with a reason) where it was not, or where the
 *              shop gives no such number
 *   below      ad groups, ads and products add up to their campaigns: by the shop's report, in equal parts only without one
 *   held       who sets the bids, may Nexus write, bids held low with their normal bid
 *   filters    one, several together, and each count is the count of the tab
 *   compare    only days that were read on both sides
 *   money      stripped, and no order and no filter gives it away
 *
 * Values are made up (public repo).
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type {
  AdsManagerAdLine, AdsManagerAnswer, AdsManagerCampaignLine, AdsManagerChoices, AdsManagerCompareAnswer, AdsManagerGroupLine, AdsManagerKeywordLine, AdsManagerLine, AdsManagerPortfolioLine, AdsManagerProductLine,
  AdsManagerSearchLine, AdsManagerTabs,
} from '@nexus/shared/ads-manager'
import { ALONE, isAlone } from '@nexus/shared/ads-manager'
import { FIELDS } from '@nexus/shared/permissions'
import { financialFilterHook } from '../lib/auth/field-filter.js'
import type { ResolvedPermissions } from '../lib/auth/rbac.js'
import { withWorkspace } from '../lib/workspace-context.js'
import { formulaDatabase } from '../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../lib/queue.js', () => ({ redis: { connection: { get: async () => null, set: async () => 'OK', scan: async () => ['0', []], del: async () => 0 } } }))

const A = 'ads_manager_alpha'
const OWNER: ResolvedPermissions = { isOwner: true, permissions: new Set() }
let permissions = OWNER
let app: FastifyInstance

/** The 10 days to 20 March, compared with the 10 before. */
const FROM = '2026-03-11', TO = '2026-03-20'
const day = (d: string) => new Date(`${d}T00:00:00Z`)

const ask = async <T>(path: string, status = 200): Promise<T> => {
  const r = await app.inject({ url: `/api/advertising/manager/${path}` })
  expect([r.statusCode, status === 200 ? '' : r.body]).toEqual([status, status === 200 ? '' : r.body])
  return r.json() as T
}
const lines = <L extends AdsManagerLine = AdsManagerCampaignLine>(q: string) => ask<AdsManagerAnswer<L>>(`lines?from=${FROM}&to=${TO}&${q}`)
const names = (a: AdsManagerAnswer) => a.lines.map((l) => l.name)
const by = <L extends { name: string }>(a: { lines: L[] }, name: string) => a.lines.find((l) => l.name === name)!

beforeAll(async () => {
  database = await formulaDatabase()
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
  vi.stubEnv('NEXUS_AMAZON_ADS_MODE', 'live') // what the lists say about writing; nothing here calls Amazon
  await database.db.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, CURRENT_TIMESTAMP)`, [A])
  await withWorkspace({ workspaceId: A, actorUserId: null, membershipId: null, roleKeys: [] }, async () => {
    const c = database.client as any
    for (const [channel, code, currency] of [['AMAZON', 'IT', 'EUR'], ['AMAZON', 'DE', 'EUR'], ['AMAZON', 'UK', 'GBP'], ['EBAY', 'IT', 'EUR']]) await c.marketplace.create({ data: { channel, code, name: `${channel} ${code}`, region: 'EU', currency, language: 'en' } })
    await c.amazonAdsConnection.create({ data: { profileId: 'P-IT', marketplace: 'IT', isActive: true, mode: 'production', writesEnabledAt: new Date() } })
    for (const m of ['DE', 'UK']) await c.amazonAdsConnection.create({ data: { profileId: `P-${m}`, marketplace: m, isActive: true, mode: 'sandbox' } })

    // Two families with ads (a glove in two sizes, a scarf) and one without.
    const product = (id: string, name: string, data = {}) => c.product.create({ data: { id, sku: id.toUpperCase(), name, basePrice: '50.00', status: 'ACTIVE', ...data } })
    await product('glove', 'Test glove')
    await product('glove-m', 'Test glove M', { parentId: 'glove', amazonAsin: 'B0GLOVEM00' })
    await product('glove-l', 'Test glove L', { parentId: 'glove', amazonAsin: 'B0GLOVEL00' })
    await product('scarf', 'Test scarf')
    await product('hat', 'Test hat')

    const campaign = (id: string, name: string, marketplace: string, data = {}) => c.campaign.create({
      data: { id, name, type: 'SP', adProduct: 'SPONSORED_PRODUCTS', targetingType: 'MANUAL', marketplace, externalCampaignId: `X-${id}`, dailyBudget: '10.00', startDate: day('2026-01-01'), liveBidWritesEnabled: true, deliveryStatus: 'DELIVERING', ...data },
    })
    await campaign('words', 'Words', 'IT', { portfolioId: 'pf1', dynamicBidding: { targetAcos: 0.25, placementBidding: [{ placement: 'PLACEMENT_TOP', percentage: 50 }] } })
    await campaign('brand', 'Brand', 'IT', { type: 'SB', adProduct: 'SPONSORED_BRANDS', liveBidWritesEnabled: false })
    await campaign('night', 'Night', 'IT', { targetingType: 'AUTO', minBidCents: 10, maxBidCents: 190, bidsSuppressedAt: day('2026-03-19'), bidsSuppressedFloorCents: 2, bidsSuppressedBy: 'automation:rank-defend-plan1', deliveryReasons: ['CAMPAIGN_OUT_OF_BUDGET'], deliveryStatus: 'NOT_DELIVERING' })
    await campaign('pounds', 'Pounds', 'UK')
    await campaign('unread', 'Unread', 'DE')
    await campaign('gone', 'Gone', 'IT', { status: 'ARCHIVED' })
    await c.adSchedule.create({ data: { id: 'plan1', campaignId: 'night', name: 'Quiet nights', enabled: true, windows: [] } })
    await c.amazonAdsPortfolio.create({ data: { profileId: 'P-IT', externalPortfolioId: 'pf1', name: 'Winter', state: 'ENABLED', budgetAmount: '100.00', budgetCurrencyCode: 'EUR', budgetPolicy: 'MONTHLY_RECURRING', lastSyncedAt: day('2026-03-20') } })
    await c.amazonAdsPortfolio.create({ data: { profileId: 'P-IT', externalPortfolioId: 'local-pf-new', name: 'New one', state: 'ENABLED' } })

    const adGroup = (id: string, campaignId: string, data = {}) => c.adGroup.create({ data: { id, campaignId, externalAdGroupId: `X-${id}`, name: `Group ${id}`, defaultBidCents: 40, ...data } })
    await adGroup('g1', 'words')
    await adGroup('g2', 'words')
    await adGroup('gb', 'brand')
    await adGroup('gn', 'night', { defaultBidCents: 2, suppressedFromBidCents: 50 })
    const ad = (id: string, adGroupId: string, productId: string) => c.adProductAd.create({ data: { id, adGroupId, productId, asin: `B0-${id}`, sku: productId.toUpperCase(), externalAdId: `X-${id}` } })
    await ad('a1', 'g1', 'glove-m')
    await ad('a2', 'g1', 'glove-l')
    await ad('a3', 'g2', 'scarf')
    await ad('b1', 'gb', 'glove-m')
    await ad('b2', 'gb', 'scarf')
    await ad('n1', 'gn', 'glove-m')
    const target = (id: string, adGroupId: string, expressionValue: string, data = {}) => c.adTarget.create({ data: { id, adGroupId, externalTargetId: `X-${id}`, kind: 'KEYWORD', expressionType: 'EXACT', expressionValue, bidCents: 35, ...data } })
    await target('t1', 'g1', 'Warm Glove')
    await target('t2', 'g1', 'winter glove', { status: 'PAUSED', expressionType: 'BROAD' })
    await target('t3', 'gn', '', { kind: 'AUTO', expressionType: 'SEARCH_CLOSE_MATCH', bidCents: 2, suppressedFromBidCents: 35 })
    await target('t4', 'gb', 'brand word')
    await target('neg', 'g1', 'cheap glove', { isNegative: true, negativeLevel: 'AD_GROUP' })

    const row = (entityType: string, entityId: string, localEntityId: string | null, marketplace: string, date: string, spend: number, sales: number, data = {}) => c.amazonAdsDailyPerformance.create({
      data: { profileId: `P-${marketplace}`, marketplace, adProduct: 'SPONSORED_PRODUCTS', date: day(date), entityType, entityId, localEntityId, impressions: spend * 2, clicks: spend / 10, costMicros: BigInt(spend) * 10_000n, sales7dCents: sales, orders7d: sales ? 1 : 0, currencyCode: marketplace === 'UK' ? 'GBP' : 'EUR', reportedAt: new Date(), ...data },
    })
    await row('CAMPAIGN', 'X-words', 'words', 'IT', '2026-03-12', 600, 5000)
    await row('CAMPAIGN', 'X-words', null, 'IT', '2026-03-13', 400, 0) // never tied to the campaign: Amazon's id says it
    await row('CAMPAIGN', 'X-words', 'words', 'IT', '2026-03-12', 9999, 9999, { profileId: 'ams', reportRunId: 'ams-stream' }) // the stream's copy
    await row('CAMPAIGN', 'X-words', 'words', 'IT', '2026-03-02', 500, 1000)
    await row('CAMPAIGN', 'X-words', 'words', 'IT', '2026-03-05', 800, 0) // its pair, the 15th, was never read
    await row('CAMPAIGN', 'X-brand', 'brand', 'IT', '2026-03-12', 300, 0, { adProduct: 'SPONSORED_BRANDS', ntbOrders14d: 0, ntbSalesCents14d: 0, ntbUnits14d: 0 })
    await row('CAMPAIGN', 'X-pounds', 'pounds', 'UK', '2026-03-12', 400, 800)
    await row('CAMPAIGN', 'X-gone', 'gone', 'IT', '2026-03-12', 700, 0)
    // The product report knows 8.00 of the 10.00: the glove 2 and 2, the scarf 4.
    await row('PRODUCT_AD', 'X-a1', 'a1', 'IT', '2026-03-12', 200, 2500)
    await row('PRODUCT_AD', 'X-a2', 'a2', 'IT', '2026-03-12', 200, 0)
    await row('PRODUCT_AD', 'X-a3', 'a3', 'IT', '2026-03-12', 400, 0)
    await row('AD_TARGET', 'X-t1', 't1', 'IT', '2026-03-12', 500, 5000)
    const job = (market: string, reportTypeId: string, from: string, to: string) => c.amazonAdsReportJob.create({ data: { profileId: `P-${market}`, adProduct: 'SPONSORED_PRODUCTS', reportTypeId, externalReportId: `${market}-${reportTypeId}-${from}`, startDate: day(from), endDate: day(to), configuration: {}, status: 'COMPLETED', ingestedAt: new Date() } })
    await job('IT', 'spCampaigns', '2026-03-01', '2026-03-14')
    await job('IT', 'spTargeting', '2026-03-11', '2026-03-20')
    await job('IT', 'spSearchTerm', '2026-03-11', '2026-03-20')
    await job('UK', 'spCampaigns', '2026-03-11', '2026-03-20')

    const search = (query: string, clicks: number, sales: number) => c.amazonAdsSearchTerm.create({ data: { profileId: 'P-IT', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', date: day('2026-03-12'), campaignId: 'X-words', adGroupId: 'X-g1', matchType: 'BROAD', query, impressions: 100, clicks, costMicros: BigInt(clicks) * 100_000n, currencyCode: 'EUR', sales7dCents: sales, orders7d: sales ? 1 : 0 } })
    await search('warm glove', 5, 2000)
    await search('blue scarf', 4, 3000)
    await search('cheap glove', 9, 0)

    // eBay: one General campaign with the glove's listing.
    const connection = (await c.channelConnection.create({ data: { channelType: 'EBAY', isActive: true, isPrimary: true, externalAccountId: 'SELLER' } })).id
    await c.ebayCampaign.create({ data: { id: 'rates', channelConnectionId: connection, marketplace: 'EBAY_IT', externalCampaignId: 'E-1', name: 'Rates', fundingStrategy: 'STANDARD', fundingModel: 'COST_PER_SALE', bidPercentage: '6.50', status: 'RUNNING', startDate: day('2026-01-01') } })
    await c.ebayAd.create({ data: { id: 'l1', campaignId: 'rates', marketplace: 'EBAY_IT', listingId: '1001', status: 'ACTIVE' } })
    await c.channelListing.create({ data: { productId: 'glove', channel: 'EBAY', channelMarket: 'EBAY_IT', region: 'IT', marketplace: 'IT', externalListingId: '1001', channelConnectionId: connection } })
    const fees = (entityType: string, entityId: string, extra = {}) => c.ebayAdsDailyPerformance.create({ data: { marketplace: 'EBAY_IT', fundingModel: 'COST_PER_SALE', entityType, entityId, date: day('2026-03-12'), impressions: 100, clicks: 10, adFeesCents: 200, salesCents: 4000, soldQty: 2, reportedAt: new Date(), extra } })
    await fees('CAMPAIGN', 'E-1')
    await fees('LISTING', '1001', { campaign_id: 'E-1' })

    // The glove sells 100.00 in Italy, a cost is known for all of it; 40.00 are left before ads.
    await c.dailySalesAggregate.create({ data: { sku: 'GLOVE-M', channel: 'AMAZON', marketplace: 'IT', day: day('2026-03-12'), unitsSold: 2, grossRevenue: '100.00', ordersCount: 2 } })
    await c.productProfitDaily.create({ data: { productId: 'glove-m', marketplace: 'IT', date: day('2026-03-12'), unitsSold: 2, grossRevenueCents: 10_000, cogsCents: 4500, referralFeesCents: 1500, trueProfitCents: 4000 } })
  })
  app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => { ;(request as any).__rbacResolved = permissions; withWorkspace({ workspaceId: A, actorUserId: null, membershipId: null, roleKeys: [] }, async () => done()) })
  app.addHook('preSerialization', financialFilterHook)
  await app.register((await import('./advertising-manager.routes.js')).default, { prefix: '/api' })
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close?.(); vi.unstubAllEnvs() })

describe('campaigns', () => {
  it('one list over the channels, the largest cost first; archived campaigns are said, not shown', async () => {
    const a = await lines('level=campaigns')
    expect(a.lines.map((l) => [l.name, l.place, l.currency, l.numbers.spendCents])).toEqual([
      ['Words', 'amazon-IT', 'EUR', 1000], ['Pounds', 'amazon-UK', 'GBP', 400], ['Brand', 'amazon-IT', 'EUR', 300], ['Rates', 'ebay-IT', 'EUR', 200], ['Night', 'amazon-IT', 'EUR', 0], ['Unread', 'amazon-DE', 'EUR', null],
    ])
    expect(a.hidden).toEqual({ lines: 1, cost: [{ currency: 'EUR', spendCents: 700 }] })
    expect(names(await lines('level=campaigns&status=archived'))).toEqual(['Gone'])
  })

  it('one total for each channel and currency, over all lines and not only the page', async () => {
    const totals = [{ channel: 'AMAZON', currency: 'EUR', lines: 4 }, { channel: 'AMAZON', currency: 'GBP', lines: 1 }, { channel: 'EBAY', currency: 'EUR', lines: 1 }]
    const a = await lines('level=campaigns&size=25')
    expect(a.totals.map(({ channel, currency, lines: n }) => ({ channel, currency, lines: n }))).toEqual(totals)
    expect(a.totals[0]).toMatchObject({ numbers: { spendCents: 1300, salesCents: 5000, acos: 26, orders: 1 }, budgetsCents: 4000 })
    expect(a.totals[2]!.numbers).toMatchObject({ spendCents: 200, salesCents: 4000, acos: 5 })
    expect(a.page).toEqual({ number: 1, size: 25, pages: 1, lines: 6 })
  })

  it('zero is a number that was read; a place nobody read has none and says why', async () => {
    const a = await lines('level=campaigns')
    expect(by(a, 'Night')).toMatchObject({ notRead: null, numbers: { spendCents: 0, clicks: 0, acos: null } })
    expect(by(a, 'Unread')).toMatchObject({ notRead: 'not_in_window', numbers: { spendCents: null, clicks: null, orders: null } })
    expect(a.places.find((p) => p.id === 'amazon-DE')!.read).toEqual({ days: 0, of: 10 })
    expect(a.places.find((p) => p.id === 'amazon-IT')!.read).toEqual({ days: 4, of: 10 })
  })

  it('may Nexus write, and why not; who sets the bids; a bid held low says who and since when', async () => {
    const a = await lines('level=campaigns&sets=settings,auto,delivery')
    expect(by(a, 'Words').access).toEqual({ mayWrite: 'yes', why: null })
    expect(by(a, 'Brand').access).toMatchObject({ mayWrite: 'only_you', why: expect.stringContaining('not on the list') })
    expect(by(a, 'Pounds').access).toMatchObject({ mayWrite: 'read', why: expect.stringContaining('sandbox') })
    expect(by(a, 'Night')).toMatchObject({ status: 'sleeping', setBy: { kind: 'plan', name: 'Quiet nights' }, low: { since: '2026-03-19T00:00:00.000Z', by: { kind: 'plan', name: 'Quiet nights' }, floorCents: 2 }, delivery: { shop: 'budget_used_up' } })
    expect(by(a, 'Words')).toMatchObject({ portfolio: { id: 'pf1', name: 'Winter' }, products: { count: 2 }, settings: { budgetCents: 1000, targetAcosPct: 25, places: { top: 50, rest: 0, page: 0 }, biddingType: 'down_only', products: 3 }, delivery: { shop: 'shows', lastChange: { state: 'nothing_sent' } } })
    expect(by(a, 'Rates')).toMatchObject({ kind: 'ebay_general', settings: { budgetCents: null, ratePct: 6.5, rateBy: 'fixed' }, auto: { ebay: { posture: 'INHERIT', protected: false } } })
  })

  it('only the asked sets are there; new buyers only for the kinds that have them', async () => {
    const plain = (await lines('level=campaigns')).lines[0]!
    expect(['settings', 'delivery', 'auto', 'orders', 'new'].filter((k) => k in plain)).toEqual([])
    const a = await lines('level=campaigns&sets=new')
    expect(by(a, 'Brand').new).toMatchObject({ orders: 0, salesCents: 0 })
    expect(by(a, 'Words').new).toMatchObject({ orders: null, salesCents: null })
  })

  it.each([
    ['status=sleeping', ['Night']], ['status=budget_used_up', ['Night']], ['low=yes', ['Night']], ['kind=sb,ebay_general', ['Brand', 'Rates']], ['portfolio=pf1', ['Words']], ['portfolio=none&markets=IT', ['Brand', 'Night']],
    ['may=only_you', ['Brand']], ['who=plan', ['Night']], ['product=scarf', ['Words', 'Brand']], ['product=glove&channels=ebay', ['Rates']], ['target=yes', ['Words']], ['target=20..30', ['Words']],
    ['spend=3..5', ['Pounds', 'Brand']], ['acos=..30', ['Words', 'Rates']], ['q=oUnD', ['Pounds']], ['at=amazon-UK,ebay-IT', ['Pounds', 'Rates']],
    ['product=glove&kind=sp_manual,sp_auto&spend=1..&portfolio=pf1', ['Words']], ['product=glove&who=plan&status=paused', []],
  ])('filter %s', async (q, expected) => {
    const a = await lines(`level=campaigns&${q}`)
    expect(names(a)).toEqual(expected)
    expect(a.page.lines).toBe(expected.length)
    expect(a.totals.reduce((n, t) => n + t.lines, 0)).toBe(expected.length)
  })
})

describe('every filter and every order', () => {
  it.each([
    ['campaigns', 'rule=yes', 0], ['campaigns', 'rule=no&channels=amazon,ebay', 6], ['campaigns', 'lock=none&channels=amazon', 5], ['campaigns', 'lock=bids,places,budget', 0], ['campaigns', 'self=on', 0], ['campaigns', 'self=off', 5],
    ['campaigns', 'shop=shows', 5], ['campaigns', 'shop=budget_used_up,portfolio_cap', 1], ['campaigns', 'hide=gone,no_stock,budget_yesterday', 0], ['campaigns', 'low=no&channels=amazon', 4], ['campaigns', 'target=no&channels=amazon', 4],
    ['campaigns', 'budget=5..15', 5], ['campaigns', 'ctr=1..&cvr=0.5..&roas=2..&cpc=..1&orders=1..&clicks=1..&views=1..&sales=1..', 3], ['campaigns', 'who=nobody,person,rule,brain,engine,shop', 5], ['campaigns', 'who=nobody&channels=ebay', 1],
    ['groups', 'who=plan', 1], ['groups', 'product=scarf', 2], ['groups', 'low=no&channels=amazon', 3], ['keywords', 'product=scarf', 1], ['keywords', 'campaign=words', 2], ['ads', 'product=scarf', 2], ['ads', 'q=glove m', 3], ['ads', 'low=yes', 1],
    ['searches', 'match=broad', 3], ['searches', 'job=clicks_no_sale', 1], ['searches', 'q=SCARF', 1], ['searches', 'product=glove&channels=amazon', 3], ['searches', 'kind=sb', 0],
    ['products', 'q=scarf', 1], ['products', 'goal=grow', 0], ['products', 'type=shoes', 0], ['products', 'show=low_stock', 3], ['products', 'portfolio=pf1', 2], ['products', 'spend=7..', 1],
    ['portfolios', 'cap=none&markets=IT', 1], ['portfolios', 'cap=over_90', 0], ['portfolios', 'show=only_in_nexus', 1], ['portfolios', 'status=archived', 0], ['portfolios', 'spend=5..&markets=IT', 1], ['portfolios', 'product=scarf&markets=IT', 2],
  ])('%s: %s', async (level, q, expected) => {
    const a = await lines(`level=${level}&${q}`)
    expect([a.page.lines, a.lines.length]).toEqual([expected, expected])
  })

  it('a level can be sorted by each of its numbers, both ways', { timeout: 90_000 }, async () => {
    for (const level of ['campaigns', 'groups', 'keywords', 'searches', 'ads', 'products', 'portfolios']) for (const sort of ['name', 'spend', 'sales', 'acos', 'roas', 'orders', 'clicks', 'views', 'cpc', 'ctr', 'cvr', 'cpa', 'aov', 'budget', 'bid', ...(level === 'searches' ? [] : ['status']), 'market', ...(level === 'products' ? ['tacos', 'profit', 'stock'] : [])]) {
      const [up, down] = await Promise.all(['asc', 'desc'].map((dir) => lines(`level=${level}&sort=${sort}&dir=${dir}`)))
      expect([level, sort, up!.lines.map((l) => l.key).sort()]).toEqual([level, sort, down!.lines.map((l) => l.key).sort()])
    }
    const spend = (await lines('level=campaigns&sort=spend&dir=asc')).lines.map((l) => l.numbers.spendCents)
    expect(spend).toEqual([0, 200, 300, 400, 1000, null])
  })
})

describe('below the campaign', () => {
  it('ads add up to their campaign: by the parts of the report, in equal parts where there is none', async () => {
    const a = await lines<AdsManagerAdLine>('level=ads&channels=amazon&markets=IT&campaign=words,brand&sort=name&dir=asc')
    expect(a.lines.map((l) => [l.campaign.name, l.product!.name, l.numbers.spendCents, l.made])).toEqual([
      ['Words', 'Test glove L', 250, 'by_report'], ['Words', 'Test glove M', 250, 'by_report'], ['Brand', 'Test glove M', 150, 'equal_parts'], ['Words', 'Test scarf', 500, 'by_report'], ['Brand', 'Test scarf', 150, 'equal_parts'],
    ])
    expect(a.totals).toMatchObject([{ channel: 'AMAZON', lines: 5, numbers: { spendCents: 1300 } }])
  })

  it('ad groups too, with the normal start bid beside the low one', async () => {
    const a = await lines<AdsManagerGroupLine>('level=groups&channels=amazon&markets=IT')
    expect(a.lines.map((l) => [l.name, l.numbers.spendCents, l.made, l.keywords, l.products])).toEqual([['Group g1', 500, 'by_report', 2, 2], ['Group g2', 500, 'by_report', 0, 1], ['Group gb', 300, 'read', 1, 2], ['Group gn', 0, null, 1, 1]])
    expect(by(a, 'Group gn')).toMatchObject({ status: 'sleeping', startBid: { bidCents: 50, lowNowCents: 2 }, low: { floorCents: 2 }, setBy: { kind: 'plan' } })
    expect(by(a, 'Group g1').startBid).toEqual({ bidCents: 40 })
  })

  it('keywords: their own report; "low now, normal 0.35"; a kind without a report has no number', async () => {
    const a = await lines<AdsManagerKeywordLine>('level=keywords&sort=name')
    expect(by(a, 'Warm Glove')).toMatchObject({ match: 'exact', bid: { bidCents: 35 }, numbers: { spendCents: 500, salesCents: 5000, acos: 10 }, targetAcosPct: 25, group: { id: 'g1' } })
    expect(by(a, 'winter glove')).toMatchObject({ status: 'paused', notRead: null, numbers: { spendCents: 0 } })
    expect(by(a, 'Close match')).toMatchObject({ status: 'sleeping', match: 'auto', bid: { bidCents: 35, lowNowCents: 2 }, bidLimits: { minBidCents: 10, maxBidCents: 190 }, low: { by: { kind: 'plan' } } })
    // A campaign without limits says none: nobody is asked about a limit that is not there.
    expect(by(a, 'Warm Glove').bidLimits).toBeUndefined()
    expect(by(a, 'brand word')).toMatchObject({ notRead: 'no_report', numbers: { spendCents: null } })
    expect(a.lines).toHaveLength(4)
    expect(names(await lines<AdsManagerKeywordLine>('level=keywords&who=plan'))).toEqual(['Close match'])
    expect(names(await lines<AdsManagerKeywordLine>('level=keywords&match=broad&status=paused'))).toEqual(['winter glove'])
    expect(names(await lines<AdsManagerKeywordLine>('level=keywords&bid=0.30..0.40&low=yes'))).toEqual(['Close match'])
  })

  it('searches: new, a keyword already, or blocked', async () => {
    const a = await lines<AdsManagerSearchLine>('level=searches')
    expect(a.lines.map((l) => [l.name, l.state, l.via, l.group?.id, l.numbers.clicks])).toEqual([['cheap glove', 'blocked', 'broad', 'g1', 9], ['warm glove', 'keyword', 'broad', 'g1', 5], ['blue scarf', 'new', 'broad', 'g1', 4]])
    expect(names(await lines<AdsManagerSearchLine>('level=searches&job=sold_no_keyword'))).toEqual(['blue scarf'])
    expect(names(await lines<AdsManagerSearchLine>('level=searches&state=keyword,blocked&clicks=6..'))).toEqual(['cheap glove'])
    // A shop can name money without an order: such a search brought something, and is no "clicks, no sale".
    const orders = (orders7d: number) => withWorkspace({ workspaceId: A, actorUserId: null, membershipId: null, roleKeys: [] }, () => (database.client as any).amazonAdsSearchTerm.updateMany({ where: { query: 'blue scarf' }, data: { orders7d } }))
    await orders(0); expect(names(await lines<AdsManagerSearchLine>('level=searches&job=clicks_no_sale'))).toEqual(['cheap glove']); await orders(1)
    expect(names(await ask<AdsManagerAnswer>('lines?level=searches&from=2026-03-13&to=2026-03-20'))).toEqual([])
  })

  it('an eBay listing says its product and its rate', async () => {
    const a = await lines<AdsManagerAdLine>('level=ads&channels=ebay')
    expect(a.lines[0]).toMatchObject({ product: { familyId: 'glove' }, listing: { label: 'Main listing', linked: true, ratePct: 6.5, gone: false }, shopItem: '1001', made: 'read', numbers: { spendCents: 200 } })
  })
})

describe('products and portfolios', () => {
  it('a family over all channels: cost added, sales apart, and how the cost was made', async () => {
    const a = await lines<AdsManagerProductLine>('level=products&channels=amazon,ebay&markets=IT')
    expect(names(a)).toEqual(['Test glove', 'Test scarf', 'Test hat'])
    // The glove: 5.00 of Words, 1.50 of Brand, 2.00 of eBay. The scarf: 5.00 and 1.50.
    expect(by(a, 'Test glove')).toMatchObject({
      variations: 2, cost: [{ currency: 'EUR', spendCents: 850 }], made: { how: 'mixed', sharedPct: 17.65 }, campaigns: { AMAZON: 3, EBAY: 1 },
      sales: [{ channel: 'AMAZON', salesCents: 5000, spendCents: 650, acos: 13 }, { channel: 'EBAY', salesCents: 4000, spendCents: 200, acos: 5 }],
      shop: [{ currency: 'EUR', grossRevenueCents: 10_000, tacos: 6.5 }], profit: [{ profitAfterAdsCents: 3350, knownPct: 100, losesOverPct: 40 }], stock: { units: 0, days: 0 },
    })
    expect(by(a, 'Test hat')).toMatchObject({ cost: [], orders: null, campaigns: {}, made: { how: null } })
    // Everything the campaigns cost is on a product or named: the archived one has no ad Nexus knows.
    expect(a.totals.map((t) => [t.channel, t.numbers.spendCents])).toEqual([['AMAZON', 1300], ['EBAY', 200]])
    expect(a.withoutProduct).toEqual([{ channel: 'AMAZON', currency: 'EUR', spendCents: 700, campaigns: 0 }])
    expect(names(await lines<AdsManagerProductLine>('level=products&show=no_ads'))).toEqual(['Test hat'])
    // Only eBay chosen: the products it advertises, with its numbers alone.
    expect((await lines<AdsManagerProductLine>('level=products&channels=ebay')).lines.find((l) => l.name === 'Test glove')).toMatchObject({ cost: [{ spendCents: 200 }], sales: [{ channel: 'EBAY', salesCents: 4_000 }] })
    expect(names(await lines<AdsManagerProductLine>('level=products&show=loses_money&markets=IT'))).toEqual(['Test scarf'])
  })

  it('portfolios from the stored copy, with the campaigns in none', async () => {
    const a = await lines<AdsManagerPortfolioLine>('level=portfolios&markets=IT')
    expect(a.lines.map((l) => [l.name, l.numbers.spendCents, l.campaigns.all, l.campaigns.archived])).toEqual([['Winter', 1000, 1, 0], ['No portfolio', 300, 2, 1], ['New one', 0, 0, 0]])
    expect(by(a, 'Winter')).toMatchObject({ cap: { amountCents: 10_000, policy: 'month', reached: false }, portfolio: { state: 'on', atShop: true, readAt: '2026-03-20T00:00:00.000Z' }, campaigns: { mayWrite: 1 } })
    expect(by(a, 'New one').portfolio).toMatchObject({ atShop: false })
    expect(a.leftOut).toEqual([{ place: 'ebay-IT', why: 'no_such_level' }])
    expect(names(await lines<AdsManagerPortfolioLine>('level=portfolios&cap=has'))).toEqual(['Winter'])
  })
})

describe('pages, tabs and choices', () => {
  it('pages in a stable order: every line once, also when all are equal', async () => {
    await withWorkspace({ workspaceId: A, actorUserId: null, membershipId: null, roleKeys: [] }, async () => {
      const c = database.client as any
      await c.adTarget.createMany({ data: Array.from({ length: 60 }, (_, i) => ({ id: `same${i}`, adGroupId: 'g2', kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: 'same words', bidCents: 35 })) })
    })
    try {
      const pages = await Promise.all([1, 2, 3].map((n) => lines<AdsManagerKeywordLine>(`level=keywords&group=g2&size=25&page=${n}&sort=clicks`)))
      expect(pages.map((p) => p.lines.length)).toEqual([25, 25, 10])
      expect(new Set(pages.flatMap((p) => p.lines.map((l) => l.key))).size).toBe(60)
      expect(pages.map((p) => p.page)).toEqual([1, 2, 3].map((number) => ({ number, size: 25, pages: 3, lines: 60 })))
    } finally {
      await withWorkspace({ workspaceId: A, actorUserId: null, membershipId: null, roleKeys: [] }, () => (database.client as any).adTarget.deleteMany({ where: { id: { startsWith: 'same' } } }))
    }
  })

  it('the numbers on the tabs are the lines of the lists', async () => {
    const t = await ask<AdsManagerTabs>(`tabs?from=${FROM}&to=${TO}`)
    for (const level of ['products', 'campaigns', 'groups', 'keywords', 'searches', 'ads'] as const) expect([level, t.tabs[level]]).toEqual([level, (await lines(`level=${level}`)).page.lines])
    expect(t.tabs.portfolios).toBe(2) // "No portfolio" is a line, not a portfolio
    expect(t.byChannel.EBAY).toMatchObject({ campaigns: 1, ads: 1 })
  })

  it('🔴 "nobody sets the bids": the number the Control room asks for is what the one function keeps of the lines', async () => {
    const number = `level=campaigns&${new URLSearchParams({ status: ALONE.status.join(), who: ALONE.who.join(), kind: ALONE.kind.join(), size: '25' })}`, both = async () => {
      const [n, all] = [await lines(number), await lines('level=campaigns&status=on,sleeping,paused&sets=settings,delivery,auto&size=200')], kept = names({ ...all, lines: all.lines.filter(isAlone) }).sort()
      expect(n.page.lines).toBe(kept.length); expect(names(n).sort()).toEqual(kept); return kept
    }
    const before = await both(); expect(before).toEqual(expect.arrayContaining(['Pounds', 'Rates'])); expect(before).not.toContain('Night')
    await withWorkspace({ workspaceId: A, actorUserId: null, membershipId: null, roleKeys: [] }, async () => {
      const c = database.client as any, rule = (autonomyLevel: string) => c.automationRule.create({ data: { id: `alone-${autonomyLevel}`, name: `Test ${autonomyLevel}`, domain: 'advertising', trigger: 'SCHEDULE', enabled: true, dryRun: autonomyLevel !== 'AUTO', autonomyLevel, conditions: [], actions: [{ type: 'bid_down', percent: 5 }] } })
      try {
        // For all campaigns: one that asks first sets nothing, one on Auto sets the bids wherever Nexus may write.
        await rule('PROPOSE'); expect(await both()).toEqual(before)
        await rule('AUTO'); const after = await both(); expect(after).not.toContain('Pounds'); expect(after).toContain('Rates')
      } finally { await c.automationRule.deleteMany({ where: { id: { startsWith: 'alone-' } } }) }
    })
  })

  it('names for the filters come from the stored copy, with the time it was read', async () => {
    const c = await ask<AdsManagerChoices>('choices?channels=amazon&markets=IT')
    expect(c.portfolios).toEqual([{ id: 'local-pf-new', name: 'New one', market: 'IT', state: 'enabled', campaigns: 0, readAt: null }, { id: 'pf1', name: 'Winter', market: 'IT', state: 'enabled', campaigns: 1, readAt: '2026-03-20T00:00:00.000Z' }])
    expect(c.portfoliosReadAt).toBe('2026-03-20T00:00:00.000Z')
    expect(c.products.map((p) => [p.id, p.campaigns])).toEqual([['glove', 3], ['hat', 0], ['scarf', 2]])
    expect(c.campaigns.map((x) => x.name)).toEqual(['Brand', 'Night', 'Words'])
  })
})

describe('against the days before', () => {
  it('compares only days that were read on both sides', async () => {
    const a = await lines('level=campaigns')
    const c = await ask<AdsManagerCompareAnswer>(`compare?from=${FROM}&to=${TO}&level=campaigns&keys=${a.lines.map((l) => l.key).join(',')}`)
    expect(c.comparison).toMatchObject({ from: FROM, to: TO, previousFrom: '2026-03-01', previousTo: '2026-03-10', days: 10 })
    // Italy was read to the 14th: 4 pairs. The 12th stands against the 2nd; the 5th has no pair.
    expect(c.lines['amazon:words']).toMatchObject({ read: { days: 4, of: 10 }, spendCents: { now: 1000, before: 500, pct: 100 }, salesCents: { now: 5000, before: 1000, pct: 400 }, acos: { now: 20, before: 50 } })
    expect(c.lines['amazon:unread']).toBeUndefined()
    expect(c.totals.find((t) => t.channel === 'AMAZON' && t.currency === 'EUR')).toMatchObject({ spendCents: { now: 1300, before: 500 } })
    expect(c.totals.some((t) => t.currency === 'GBP')).toBe(true)
  })

  it('follows the filters, and works for products and portfolios', async () => {
    const narrow = await ask<AdsManagerCompareAnswer>(`compare?from=${FROM}&to=${TO}&level=campaigns&markets=IT&channels=amazon&spend=5..`)
    expect(narrow.totals).toMatchObject([{ spendCents: { now: 1000, before: 500 } }])
    const products = await ask<AdsManagerCompareAnswer>(`compare?from=${FROM}&to=${TO}&level=products&markets=IT&channels=amazon&keys=glove`)
    expect(products.lines.glove).toMatchObject({ salesCents: null, spendCents: { now: 650 } })
    const portfolios = await ask<AdsManagerCompareAnswer>(`compare?from=${FROM}&to=${TO}&level=portfolios&markets=IT&keys=amazon:pf1`)
    expect(portfolios.lines['amazon:pf1']).toMatchObject({ spendCents: { now: 1000, before: 500 } })
  })
})

describe('eBay Priority and Amazon Display, each with reports of its own', () => {
  const inside = <T>(work: (c: any) => Promise<T>) => withWorkspace({ workspaceId: A, actorUserId: null, membershipId: null, roleKeys: [] }, () => work(database.client as any))
  beforeAll(() => inside(async (c) => {
    const { channelConnectionId } = await c.ebayCampaign.findFirst()
    await c.ebayCampaign.create({ data: { id: 'prio', channelConnectionId, marketplace: 'EBAY_IT', externalCampaignId: 'E-2', name: 'Priority', fundingStrategy: 'ADVANCED', fundingModel: 'COST_PER_CLICK', campaignTargetingType: 'MANUAL', dailyBudget: '6.00', budgetCurrency: 'EUR', status: 'RUNNING', startDate: day('2026-01-01') } })
    await c.ebayAdGroup.create({ data: { id: 'eg', campaignId: 'prio', externalAdGroupId: 'EG', name: 'Main words', status: 'ACTIVE', defaultBidCents: 30 } })
    for (const [id, text, status] of [['ek1', 'moto glove', 'ACTIVE'], ['ek2', 'old glove', 'PAUSED']]) await c.ebayKeyword.create({ data: { id, campaignId: 'prio', adGroupId: 'eg', externalKeywordId: `K-${id}`, text, matchType: 'PHRASE', bidCents: 25, status } })
    await c.ebayNegativeKeyword.create({ data: { campaignId: 'prio', externalId: 'N', text: 'free glove', matchType: 'EXACT', status: 'ACTIVE' } })
    await c.ebayCampaignAutomationPolicy.create({ data: { campaignId: 'prio' } })
    await c.marketingAutomationState.create({ data: { channel: 'EBAY', globalMode: 'AUTO' } })
    await c.ebayAdsRule.create({ data: { name: 'Steady bids', enabled: true, mode: 'AUTOPILOT', scope: { campaignIds: ['prio'] }, trigger: {}, action: {} } })
    const row = (entityType: string, entityId: string, date: string, fees: number, sales: number, extra = {}) => c.ebayAdsDailyPerformance.create({ data: { marketplace: 'EBAY_IT', fundingModel: 'COST_PER_CLICK', entityType, entityId, date: day(date), impressions: 200, clicks: 4, adFeesCents: fees, salesCents: sales, soldQty: sales ? 1 : 0, reportedAt: new Date(), extra } })
    await row('CAMPAIGN', 'E-2', '2026-03-12', 90, 3000)
    await row('KEYWORD', 'K-ek1', '2026-03-12', 90, 3000)
    // eBay's searches are one sum of 30 days: the newest one counts, never both.
    for (const [date, fees] of [['2026-03-18', 70], ['2026-03-19', 80]] as const) await row('SEARCH_QUERY', 'E-2::moto glove', date, fees, 3000, { campaign_id: 'E-2', search_query: 'moto glove' })
    await row('SEARCH_QUERY', 'E-2::free glove', '2026-03-19', 5, 0, { campaign_id: 'E-2', search_query: 'free glove' })

    await c.campaign.create({ data: { id: 'show', name: 'Show', type: 'SD', adProduct: 'SPONSORED_DISPLAY', marketplace: 'IT', externalCampaignId: 'X-show', dailyBudget: '10.00', startDate: day('2026-01-01') } })
    await c.adGroup.create({ data: { id: 'gs', campaignId: 'show', externalAdGroupId: 'X-gs', name: 'Group gs' } })
    await c.adTarget.create({ data: { id: 'ts', adGroupId: 'gs', kind: 'AUDIENCE', expressionType: 'AUDIENCE', expressionValue: 'views 30 days' } })
    await c.amazonAdsSdDailyPerformance.create({ data: { profileId: 'P-IT', marketplace: 'IT', date: day('2026-03-12'), entityType: 'AD_TARGET', entityId: 'X-ts', localEntityId: 'ts', campaignId: 'X-show', currencyCode: 'EUR', impressions: 10, clicks: 1, costMicros: 60_000n, sales14dCents: 900, orders14d: 1, reportedAt: new Date() } })
  }))
  afterAll(() => inside(async (c) => {
    await c.ebayCampaign.delete({ where: { id: 'prio' } }); await c.ebayAdsRule.deleteMany(); await c.marketingAutomationState.deleteMany(); await c.ebayAdsDailyPerformance.deleteMany({ where: { fundingModel: 'COST_PER_CLICK' } })
    await c.campaign.delete({ where: { id: 'show' } }); await c.amazonAdsSdDailyPerformance.deleteMany()
  }))

  it('eBay: ad groups add up their keywords; keywords, searches and who sets it', async () => {
    const c = await lines('level=campaigns&channels=ebay&kind=ebay_priority&sets=settings,auto,delivery')
    expect(c.lines).toMatchObject([{ name: 'Priority', setBy: { kind: 'rule', name: 'Steady bids' }, settings: { budgetCents: 600, ratePct: null, biddingType: 'click' }, auto: { rules: [{ name: 'Steady bids' }] }, delivery: { budgetUsed: { day: 'yesterday' } } }])
    // The numbers of a window are kept for five minutes; these rows are new, so they are asked for (`fresh`).
    const groups = await lines<AdsManagerGroupLine>('level=groups&channels=ebay&fresh=1')
    expect(groups.lines).toMatchObject([{ name: 'Main words', startBid: { bidCents: 30 }, keywords: 2, numbers: { spendCents: 90, salesCents: 3000, acos: 3 }, made: 'read' }])
    const words = await lines<AdsManagerKeywordLine>('level=keywords&channels=ebay&sort=name&fresh=1')
    expect(words.lines.map((l) => [l.name, l.match, l.status, l.bid, l.numbers.spendCents, l.setBy?.kind])).toEqual([['moto glove', 'phrase', 'on', { bidCents: 25 }, 90, 'rule'], ['old glove', 'phrase', 'paused', { bidCents: 25 }, 0, 'rule']])
    const searches = await lines<AdsManagerSearchLine>('level=searches&channels=ebay')
    expect(searches.lines.map((l) => [l.name, l.state, l.numbers.spendCents])).toEqual([['moto glove', 'keyword', 80], ['free glove', 'blocked', 5]])
    expect(searches.otherWindows).toEqual([{ channel: 'EBAY', from: '2026-02-18', to: '2026-03-19' }])
    expect(names(await lines('level=campaigns&channels=ebay&who=rule'))).toEqual(['Priority'])
    expect(names(await lines<AdsManagerKeywordLine>('level=keywords&channels=ebay,amazon&who=rule'))).toEqual(['moto glove', 'old glove'])
    const t = await ask<AdsManagerTabs>(`tabs?from=${FROM}&to=${TO}&channels=ebay`)
    expect(t.byChannel.EBAY).toEqual({ campaigns: 2, groups: 1, keywords: 2, searches: 2, ads: 1 })
  })

  it('Display: the numbers of its own report, 14 days after a click or a view', async () => {
    const a = await lines<AdsManagerKeywordLine>('level=keywords&kind=sd&fresh=1')
    expect(a.lines).toMatchObject([{ name: 'views 30 days', match: 'audience', numbers: { spendCents: 6, salesCents: 900, orders: 1 } }])
  })
})

describe('a channel that Nexus only looks at', () => {
  const inside = <T>(work: (c: any) => Promise<T>) => withWorkspace({ workspaceId: A, actorUserId: null, membershipId: null, roleKeys: [] }, () => work(database.client as any))
  let connection = ''
  beforeAll(() => inside(async (c) => {
    connection = (await c.channelConnection.create({ data: { channelType: 'GOOGLE', isActive: true, externalAccountId: 'g' } })).id
    await c.googleAccountLink.create({ data: { connectionId: connection, product: 'ADS', externalId: '111', label: 'Test', selectedByUserId: 'x' } })
    await c.googleAdsCustomer.create({ data: { connectionId: connection, customerId: '111', currencyCode: 'EUR', timeZone: 'Europe/Rome', status: 'ENABLED', metricsReadFrom: day('2026-03-01'), metricsReadThrough: day('2026-03-20') } })
    await c.googleAdsCampaign.create({ data: { customerId: '111', campaignId: '9', name: 'Search ads', status: 'ENABLED', primaryStatus: 'ELIGIBLE', channelType: 'SEARCH', budgetAmountMicros: 5_000_000n, currencyCode: 'EUR', lastSeenAt: new Date() } })
    await c.googleAdsDailyMetric.create({ data: { customerId: '111', date: day('2026-03-12'), entityType: 'CAMPAIGN', entityId: '9', campaignId: '9', impressions: 50, clicks: 5, costMicros: 1_230_000n, conversions: '1.5', conversionsValueMicros: 10_500_000n, currencyCode: 'EUR', pulledAt: new Date() } })
  }))
  afterAll(() => inside(async (c) => { await c.googleAdsDailyMetric.deleteMany(); await c.googleAdsCampaign.deleteMany(); await c.channelConnection.delete({ where: { id: connection } }) }))

  it('Google stands in the list of campaigns, with its own sales, and is named as missing on the levels it does not have', async () => {
    const a = await lines('level=campaigns&channels=amazon,google')
    expect(by(a, 'Search ads')).toMatchObject({ place: 'google', market: null, kind: 'google', access: { mayWrite: 'read' }, setBy: null, numbers: { spendCents: 123, salesCents: 1050, orders: 1.5 } })
    expect(a.totals.find((t) => t.channel === 'GOOGLE')).toMatchObject({ lines: 1, numbers: { spendCents: 123 } })
    const none = await lines<AdsManagerKeywordLine>('level=keywords&channels=google')
    expect(none).toMatchObject({ lines: [], totals: [], leftOut: [{ place: 'google', why: 'own_page' }] })
    expect((await lines<AdsManagerProductLine>('level=products&channels=google')).leftOut).toEqual([{ place: 'google', why: 'own_page' }])
  })
})

describe('who may see what', () => {
  it('without the money rights: no money, the order is by name, and a filter by money is refused', async () => {
    permissions = { isOwner: false, permissions: new Set() }
    try {
      const a = await lines('level=campaigns&sort=spend&sets=settings')
      expect(a.sorted).toEqual({ by: 'name', dir: 'asc', instead: 'spend' })
      expect(names(a)).toEqual(['Brand', 'Night', 'Pounds', 'Rates', 'Unread', 'Words'])
      const text = JSON.stringify(a)
      for (const key of ['spendCents', 'salesCents', 'acos', 'roas', 'cpcCents', 'budgetCents', 'budgetsCents', 'targetAcosPct', 'ratePct', 'floorCents', 'cost']) expect([key, text.includes(`"${key}"`)]).toEqual([key, false])
      expect(a.lines.find((l) => l.name === 'Words')!.numbers.clicks).toBe(100)
      for (const q of ['level=campaigns&spend=1..', 'level=campaigns&acos=..20', 'level=products&show=loses_money', 'level=portfolios&cap=over_90']) await ask(`lines?${q}`, 403)
      permissions = { isOwner: false, permissions: new Set([FIELDS.financialsAdspendView]) }
      const p = await lines<AdsManagerProductLine>('level=products&sort=profit')
      expect([p.sorted.instead, 'profit' in p.lines[0]!, p.lines[0]!.cost != null]).toEqual(['profit', false, true])
    } finally { permissions = OWNER }
  })

  it('says what is wrong with a question', async () => {
    for (const q of ['level=nothing', 'level=campaigns&size=7', 'level=campaigns&spend=abc', 'level=campaigns&status=asleep', 'level=campaigns&from=2026-02-31&to=2026-03-01', 'level=campaigns&from=2026-03-01', 'level=ads&sort=tacos', '']) {
      const r = await ask<{ error: string }>(`lines?${q}`, 400)
      expect(r.error.length).toBeGreaterThan(5)
    }
  })

  it('a channel Nexus does not know (an old address): no lines, and the answer names it', async () => {
    const none = await lines('level=campaigns&channels=shop')
    expect([none.lines, none.choice.places, none.choice.unknown]).toEqual([[], [], ['shop']])
    const both = await lines('level=campaigns&channels=shop,ebay')
    expect([both.choice.unknown, names(both)]).toEqual([['shop'], names(await lines('level=campaigns&channels=ebay'))])
  })
})
