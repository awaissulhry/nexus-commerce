/**
 * GET /api/advertising/places and /summary on a real PostgreSQL (PGlite, production schema), business profiles ON:
 *
 *   places    one per channel and market, from the business's own accounts, campaigns and listings; may Nexus write there;
 *             the currency; when it was read; a market sold in without ads; a channel without a market (Google)
 *   summary   the three ways to choose (places, channels, markets); the stream's copies are never counted twice; each
 *             channel's days read; eBay's sales by the market of the listing; profit only where fees and cost are known
 *   the query a day or a place that is none is a 400 with the reason; a channel nobody knows is an empty answer that names it
 *   money     stripped for a person without the financials permissions, and the order does not give it away
 *
 * Values are made up (public repo).
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { AdsPlacesAnswer, AdsPlacesSummary } from '@nexus/shared/ads-places'
import { FIELDS } from '@nexus/shared/permissions'
import { financialFilterHook } from '../lib/auth/field-filter.js'
import type { ResolvedPermissions } from '../lib/auth/rbac.js'
import { withWorkspace } from '../lib/workspace-context.js'
import { countsFrom } from '../test-support/counts-from.js'
import { formulaDatabase } from '../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))

const A = 'ads_places_alpha'
const business = (workspaceId: string) => ({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] })
const OWNER: ResolvedPermissions = { isOwner: true, permissions: new Set() }
let permissions = OWNER
let app: FastifyInstance

/** Fixed days of the past: the 10 days to 20 March, compared with the 10 before. */
const FROM = '2026-03-11', TO = '2026-03-20'
const day = (d: string) => new Date(`${d}T00:00:00Z`)

const get = async <T>(url: string, status = 200): Promise<T> => {
  const r = await app.inject({ url: `/api/advertising/places${url}` })
  expect([r.statusCode, status === 200 ? '' : r.body]).toEqual([status, status === 200 ? '' : r.body])
  return r.json() as T
}
const places = (q = `?from=${FROM}&to=${TO}`) => get<AdsPlacesAnswer>(q)
const summary = (q = '') => get<AdsPlacesSummary>(`/summary?from=${FROM}&to=${TO}${q}`)

beforeAll(async () => {
  database = await formulaDatabase()
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
  vi.stubEnv('NEXUS_AMAZON_ADS_MODE', 'live') // what the page says about writing; nothing here calls Amazon
  await database.db.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, CURRENT_TIMESTAMP)`, [A])
  await withWorkspace(business(A), async () => {
    const c = database.client as any
    for (const [channel, code, currency] of [['AMAZON', 'IT', 'EUR'], ['AMAZON', 'DE', 'EUR'], ['AMAZON', 'UK', 'GBP'], ['EBAY', 'IT', 'EUR'], ['EBAY', 'DE', 'EUR'], ['EBAY', 'UK', 'GBP'], ['EBAY', 'ES', 'EUR']]) {
      await c.marketplace.create({ data: { channel, code, name: `${channel} ${code}`, region: 'EU', currency, language: 'en' } })
    }

    // Amazon: Italy (written), the UK (only read, pounds), Germany (an account without campaigns).
    await c.amazonAdsConnection.create({ data: { profileId: 'P-IT', marketplace: 'IT', isActive: true, mode: 'production', writesEnabledAt: new Date() } })
    await c.amazonAdsConnection.create({ data: { profileId: 'P-UK', marketplace: 'UK', isActive: true, mode: 'sandbox' } })
    await c.amazonAdsConnection.create({ data: { profileId: 'P-DE', marketplace: 'DE', isActive: true, mode: 'sandbox' } })
    const campaign = (id: string, marketplace: string) => c.campaign.create({ data: { id, name: `Test ${id}`, type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace, externalCampaignId: `EXT-${id}`, dailyBudget: '20.00', startDate: day('2026-01-01') } })
    await campaign('c-it', 'IT')
    await campaign('c-it2', 'IT')
    await campaign('c-uk', 'UK')
    const amazon = (id: string, marketplace: string, date: string, spend: number, sales: number, extra: Record<string, unknown> = {}) => c.amazonAdsDailyPerformance.create({
      data: { profileId: `P-${marketplace}`, marketplace, adProduct: 'SPONSORED_PRODUCTS', date: day(date), entityType: 'CAMPAIGN', entityId: `EXT-${id}`, localEntityId: id, impressions: 1000, clicks: 20, costMicros: BigInt(spend) * 10_000n, sales7dCents: sales, orders7d: 2, currencyCode: marketplace === 'UK' ? 'GBP' : 'EUR', reportedAt: new Date('2026-03-21T04:00:00Z'), ...extra },
    })
    await amazon('c-it', 'IT', '2026-03-12', 1000, 5000)
    await amazon('c-it2', 'IT', '2026-03-12', 500, 1000, { reportRunId: 'job-1' })
    await amazon('c-it', 'IT', '2026-03-02', 750, 3000)
    // Not the campaign's own report: the stream's copy of the same day, and a keyword of the same campaign.
    await amazon('c-it', 'IT', '2026-03-12', 9999, 9999, { profileId: 'ams', reportRunId: 'ams-stream' })
    await amazon('kw', 'IT', '2026-03-12', 8888, 8888, { entityType: 'AD_TARGET' })
    await amazon('c-uk', 'UK', '2026-03-13', 300, 900)
    const job = (profileId: string, from: string, to: string, extra: Record<string, unknown> = {}) => c.amazonAdsReportJob.create({ data: { profileId, adProduct: 'SPONSORED_PRODUCTS', reportTypeId: 'spCampaigns', externalReportId: `${profileId}-${from}`, startDate: day(from), endDate: day(to), configuration: {}, status: 'COMPLETED', ingestedAt: new Date('2026-03-21T05:00:00Z'), ...extra } })
    await job('P-IT', '2026-03-01', '2026-03-20')
    await job('P-UK', '2026-03-12', '2026-03-14')
    await job('P-UK', '2026-03-15', '2026-03-20', { ingestedAt: null }) // asked for, never taken in

    // Amazon's shop: Italy sells from 1 March on; a cost is known for 90 of 100.
    const sale = (channel: string, marketplace: string, date: string, amount: string, sku = 'S1') => c.dailySalesAggregate.create({ data: { sku, channel, marketplace, day: day(date), unitsSold: 1, grossRevenue: amount, ordersCount: 1 } })
    await sale('AMAZON', 'IT', '2026-03-01', '40.00')
    await sale('AMAZON', 'IT', '2026-03-12', '100.00')
    await sale('AMAZON', 'IT', '2026-03-12', '50.00', 'S2')
    await c.product.create({ data: { id: 'p1', sku: 'S1', name: 'Test glove', basePrice: '50.00' } })
    await c.product.create({ data: { id: 'p2', sku: 'S2', name: 'Test scarf', basePrice: '50.00' } })
    const profit = (productId: string, gross: number, cogs: number, left: number | null) => c.productProfitDaily.create({ data: { productId, marketplace: 'IT', date: day('2026-03-12'), unitsSold: 1, grossRevenueCents: gross, cogsCents: cogs, referralFeesCents: 1500, trueProfitCents: left } })
    await profit('p1', 13_500, 4000, 8000)
    await profit('p2', 1500, 0, null)

    // eBay: campaigns in Italy and the UK, listings in Spain without an ad.
    const connection = (await c.channelConnection.create({ data: { channelType: 'EBAY', isActive: true, isPrimary: true, externalAccountId: 'SELLER-PLACES' } })).id
    const ebayCampaign = (id: string, marketplace: string) => c.ebayCampaign.create({ data: { channelConnectionId: connection, marketplace, externalCampaignId: id, name: id, fundingStrategy: 'STANDARD', fundingModel: 'COST_PER_SALE', status: 'RUNNING', startDate: day('2026-01-01') } })
    await ebayCampaign('E-IT', 'EBAY_IT')
    await ebayCampaign('E-GB', 'EBAY_GB')
    const ebay = (id: string, marketplace: string, date: string, fees: number, sales: number, currency = 'EUR', entityType = 'CAMPAIGN') => c.ebayAdsDailyPerformance.create({ data: { marketplace, fundingModel: 'COST_PER_SALE', entityType, entityId: id, date: day(date), impressions: 400, clicks: 8, adFeesCents: fees, salesCents: sales, soldQty: 1, currency, reportedAt: new Date('2026-03-21T03:00:00Z') } })
    await ebay('E-IT', 'EBAY_IT', '2026-03-12', 200, 4000)
    await ebay('L-1', 'EBAY_IT', '2026-03-12', 200, 4000, 'EUR', 'LISTING')
    const task = (marketplaces: string[], date: string) => c.ebayAdsReportTask.create({ data: { reportType: 'LISTING_PERFORMANCE_REPORT', fundingModel: 'COST_PER_SALE', marketplaces, dateFrom: day(date), dateTo: day(date), dimensions: [], metrics: [], externalTaskId: `t-${marketplaces[0]}-${date}`, status: 'INGESTED', ingestedAt: new Date('2026-03-21T03:00:00Z') } })
    for (let n = 11; n <= 20; n++) await task(['EBAY_IT', 'EBAY_GB'], `2026-03-${n}`) // the old kind: it read Italy only
    const listing = (itemId: string, marketplace: string, detailSyncAt: Date | null = new Date()) => c.ebayListingIndex.create({ data: { itemId, marketplace, detailSyncAt } })
    await listing('1001', 'IT')
    await listing('1002', 'ES')
    await listing('1003', 'IT', null) // the market of this one was never read from eBay
    await c.channelListing.create({ data: { productId: 'p1', channel: 'EBAY', channelMarket: 'EBAY_IT', region: 'IT', marketplace: 'IT', externalListingId: '1004', channelConnectionId: connection } })
    const order = (id: string, total: string, items: Array<[string | null, number]>, extra: Record<string, unknown> = {}) => c.order.create({
      data: { channel: 'EBAY', marketplace: 'EBAY-GLOBAL', channelOrderId: id, status: 'SHIPPED', totalPrice: total, currencyCode: 'EUR', customerName: 'x', customerEmail: 'x@example.test', shippingAddress: {}, purchaseDate: new Date('2026-03-12T10:00:00Z'), ...extra, items: { create: items.map(([item, quantity], i) => ({ sku: `S${i}`, quantity, price: '1.00', externalLineItemId: `${id}-${i}`, ebayMetadata: item ? { legacyItemId: item } : {} })) } },
    })
    await order('o1', '40.00', [['1001', 1]])
    await order('o2', '30.00', [['1002', 1], ['1004', 2]]) // Spain 10, Italy 20
    await order('o3', '7.00', [['1003', 1]])
    await order('o4', '99.00', [['1001', 1]], { status: 'CANCELLED' })
    await order('o5', '5.00', [['1001', 1]], { purchaseDate: new Date('2026-03-20T23:30:00Z') }) // already the 21st in Rome
    await sale('EBAY', 'EBAY-GLOBAL', '2026-03-01', '1.00')
    await sale('EBAY', 'EBAY-GLOBAL', '2026-03-20', '1.00')

    // Google: read from the 10th to the 19th.
    const google = (await c.channelConnection.create({ data: { channelType: 'GOOGLE', isActive: true, externalAccountId: 'g-1' } })).id
    await c.googleAccountLink.create({ data: { connectionId: google, product: 'ADS', externalId: '111', label: 'Test shop', selectedByUserId: 'u1' } })
    await c.googleAdsCustomer.create({ data: { connectionId: google, customerId: '111', currencyCode: 'EUR', timeZone: 'Europe/Rome', status: 'ENABLED', metricsReadFrom: day('2026-03-10'), metricsReadThrough: day('2026-03-19'), lastSuccessAt: new Date('2026-03-20T05:00:00Z') } })
    await c.googleAdsDailyMetric.create({ data: { customerId: '111', date: day('2026-03-12'), entityType: 'CAMPAIGN', entityId: '1', campaignId: '1', impressions: 50, clicks: 5, costMicros: 6_000_000n, conversions: '1.5', conversionsValueMicros: 30_000_000n, currencyCode: 'EUR', pulledAt: new Date() } })
  })
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { request.__rbacResolved = permissions; withWorkspace(business(A), done) })
  app.addHook('preSerialization', financialFilterHook)
  const { default: routes } = await import('./advertising-places.routes.js')
  await app.register(routes, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); vi.unstubAllEnvs(); await database?.close() })

describe('GET /advertising/places', () => {
  it('every place of the business, the largest cost first, places without ads last', async () => {
    const x = await places()
    expect(x.window).toEqual({ from: FROM, to: TO, days: 10 })
    expect(x.places.map((p) => [p.id, p.name, p.currency, p.hasAds, p.access])).toEqual([
      ['amazon-IT', 'Amazon Italy', 'EUR', true, 'write'],
      ['google', 'Google', 'EUR', true, 'read'],
      ['ebay-IT', 'eBay Italy', 'EUR', true, 'read'],
      ['amazon-UK', 'Amazon United Kingdom', 'GBP', true, 'read'],
      ['ebay-UK', 'eBay United Kingdom', 'GBP', true, 'read'],
      ['amazon-DE', 'Amazon Germany', 'EUR', false, 'read'],
      ['ebay-ES', 'eBay Spain', 'EUR', false, 'read'],
    ])
    expect(x.channels.map((c) => [c.channel, c.hasOwnShop, c.ordersAre])).toEqual([['AMAZON', true, 'orders'], ['EBAY', true, 'items_sold'], ['GOOGLE', false, 'conversions']])
  })

  it('what was read, and when; a market nobody read has no numbers', async () => {
    const by = new Map((await places()).places.map((p) => [p.id, p]))
    expect(by.get('amazon-IT')).toMatchObject({ lastReadAt: '2026-03-21T05:00:00.000Z', readThrough: TO, read: { days: 10, of: 10 }, numbers: { cost: [{ currency: 'EUR', spendCents: 1500 }], clicks: 40, views: 2000, orders: 4 } })
    expect(by.get('amazon-UK')).toMatchObject({ read: { days: 3, of: 10 }, readThrough: '2026-03-14' })
    expect(by.get('ebay-IT')).toMatchObject({ read: { days: 10, of: 10 }, numbers: { cost: [{ currency: 'EUR', spendCents: 200 }] } })
    expect(by.get('ebay-UK')).toMatchObject({ read: { days: 0, of: 10 }, lastReadAt: null, readThrough: null, numbers: { cost: [], clicks: null, views: null, orders: null } })
    expect(by.get('ebay-ES')).toMatchObject({ numbers: { cost: [{ currency: 'EUR', spendCents: 0 }], clicks: 0 } })
    expect(by.get('google')).toMatchObject({ market: null, read: { days: 9, of: 10 }, readThrough: '2026-03-19' })
  })

  it('says why Nexus changes nothing in a place', async () => {
    const by = new Map((await places()).places.map((p) => [p.id, p.whyReadOnly]))
    expect(by.get('amazon-IT')).toBeNull()
    expect(by.get('amazon-UK')).toMatch(/sandbox mode/)
    expect(by.get('ebay-IT')).toMatch(/not sent to eBay/)
    expect(by.get('google')).toMatch(/only read Google/)
    vi.stubEnv('NEXUS_MARKETING_WRITES_EBAY', '1')
    expect((await places()).places.find((p) => p.id === 'ebay-IT')).toMatchObject({ access: 'write', whyReadOnly: null })
    vi.stubEnv('NEXUS_MARKETING_WRITES_EBAY', '')
    vi.stubEnv('NEXUS_AMAZON_ADS_MODE', 'sandbox')
    expect((await places()).places.find((p) => p.id === 'amazon-IT')).toMatchObject({ access: 'read', whyReadOnly: expect.stringContaining('not sent to Amazon') })
    vi.stubEnv('NEXUS_AMAZON_ADS_MODE', 'live')
  })
})

describe('GET /advertising/places/summary', () => {
  it('everything: cost, clicks, views and orders over all channels, one amount per currency', async () => {
    const s = await summary()
    expect(s.choice.places).toHaveLength(7)
    expect(s.total.numbers).toEqual({ cost: [{ currency: 'EUR', spendCents: 2300 }, { currency: 'GBP', spendCents: 300 }], clicks: 73, views: 3450, orders: 8.5 })
    expect(s.channels.map((c) => [c.channel, c.sales.map((x) => [x.currency, x.salesCents, x.acos])])).toEqual([
      ['AMAZON', [['EUR', 6000, 25], ['GBP', 900, 33.33]]], ['GOOGLE', [['EUR', 3000, 20]]], ['EBAY', [['EUR', 4000, 5]]],
    ])
    expect(s.days).toHaveLength(10)
    expect(s.days.find((d) => d.date === '2026-03-12')!.numbers.cost).toEqual([{ currency: 'EUR', spendCents: 2300 }])
  })

  it('by channels, by markets, by single places; single places win', async () => {
    expect((await summary('&channels=ebay,AMAZON&markets=it')).choice).toMatchObject({ places: ['amazon-IT', 'ebay-IT'], noMarket: [] })
    expect((await summary('&markets=IT')).choice).toMatchObject({ places: ['amazon-IT', 'ebay-IT'], noMarket: ['google'] })
    expect((await summary('&at=ebay-IT,amazon-uk,amazon-FR&channels=google')).choice).toMatchObject({ places: ['amazon-UK', 'ebay-IT'], unknown: ['amazon-FR'] })
    expect((await summary('&channels=all&markets=all')).choice.places).toHaveLength(7)
    const nothing = await summary('&channels=google&markets=IT')
    expect(nothing).toMatchObject({ choice: { places: [] }, total: { numbers: { cost: [], clicks: null } }, parts: [], channels: [], shop: { sums: [] } })
  })

  it('split by market: the parts of every day have the same keys as the parts', async () => {
    const s = await summary('&channels=amazon,ebay&split=market')
    expect(s.parts.map((p) => [p.key, p.numbers.cost])).toEqual([
      ['IT', [{ currency: 'EUR', spendCents: 1700 }]], ['DE', [{ currency: 'EUR', spendCents: 0 }]], ['ES', [{ currency: 'EUR', spendCents: 0 }]], ['UK', [{ currency: 'GBP', spendCents: 300 }]],
    ])
    expect(Object.keys(s.days[1]!.parts)).toEqual(['IT', 'DE', 'ES', 'UK'])
    expect(s.days[1]!.parts.UK).toEqual({ cost: [{ currency: 'GBP', spendCents: 0 }], clicks: 0, views: 0, orders: 0 })
    expect(s.days[0]!.parts.UK).toEqual({ cost: [], clicks: null, views: null, orders: null })
  })

  it('the change: only what was read on both sides', async () => {
    const s = await summary('&channels=amazon,ebay')
    expect(s.comparison).toEqual({ from: FROM, to: TO, previousFrom: '2026-03-01', previousTo: '2026-03-10', days: 10, todayLeftOut: false })
    // Italy was read on all 20 days: 1500 against 750. The UK and eBay were not read before.
    expect(s.total.compare!.cost.find((c) => c.currency === 'EUR')).toEqual({ currency: 'EUR', spendCents: 1500, previousSpendCents: 750, spendChangePct: 100 })
    expect(s.total.compare!.leftOut.sort()).toEqual(['amazon-UK', 'ebay-IT', 'ebay-UK'])
  })

  it('ads cost out of all sales: Amazon by its market, eBay by the market of the listing', async () => {
    const it = await summary('&at=amazon-IT,ebay-IT')
    // Amazon 150.00; eBay 40.00 + 20.00. The order of the unknown listing is said, not given to Italy.
    expect(it.shop.sums).toEqual([{ currency: 'EUR', grossRevenueCents: 21_000, spendCents: 1700, tacos: 8.1 }])
    expect(it.shop.byPlace).toEqual([{ place: 'amazon-IT', currency: 'EUR', grossRevenueCents: 15_000, spendCents: 1500, tacos: 10 }, { place: 'ebay-IT', currency: 'EUR', grossRevenueCents: 6000, spendCents: 200, tacos: 3.33 }])
    // Before, eBay was not read: Amazon stands against itself, 150.00 against 40.00. Its last sale is of the 12th, so the
    // 20th, more than a week later, is not known.
    expect(it.shop.compare).toEqual({ read: { days: 9, of: 20 }, sums: [{ currency: 'EUR', grossRevenueCents: 15_000, previousGrossRevenueCents: 4000, revenueChangePct: 275, tacos: 10, previousTacos: 18.75 }] })
    expect(it.shop.withoutMarket).toEqual([{ channel: 'EBAY', currency: 'EUR', grossRevenueCents: 700, counted: false }])
    const ebay = await summary('&channels=ebay')
    expect(ebay.shop.leftOut).toEqual([{ place: 'ebay-UK', why: 'ads_not_read' }])
    expect(ebay.shop.sums[0]!.grossRevenueCents).toBe(7000)
    const spain = await summary('&at=ebay-ES')
    expect(spain.shop.sums).toEqual([expect.objectContaining({ grossRevenueCents: 1000, spendCents: 0, tacos: 0 })])
  })

  it('profit only where fees and product cost are known, with the share they are known for', async () => {
    const s = await summary('&at=amazon-IT,amazon-UK,ebay-IT')
    // 135.00 − 40.00 − 15.00 = 80.00; ads 15.00. A cost is known for 135 of 150.
    expect(s.shop.profit.sums).toEqual([{ currency: 'EUR', shopSalesCents: 15_000, knownSalesCents: 13_500, profitBeforeAdsCents: 8000, spendCents: 1500, profitAfterAdsCents: 6500, leavesPct: 59.3, costKnownPct: 90, costEstimatedPct: 0 }])
    // 🔴 With the tax of the market on record both numbers stand there: 135.00 with 24.34 of tax inside leave 55.66 of 110.66. Before, nobody knew it, and no pair was there.
    const italy = (data: object) => withWorkspace(business(A), () => database.client.marketplace.updateMany({ where: { channel: 'AMAZON', code: 'IT' }, data }))
    await italy({ vatRate: '22.00', taxInclusive: true }); expect((await summary('&at=amazon-IT')).shop.profit.sums[0]).toMatchObject({ leavesPct: 59.3, leavesTax: { withTax: 59.3, withoutTax: 50.3, held: 'off' } }); await italy({ vatRate: null, taxInclusive: false })
    expect(s.shop.profit.leftOut).toEqual([{ place: 'amazon-UK', why: 'no_sales_read' }, { place: 'ebay-IT', why: 'fees_not_known' }])
  })

  it('no days asked: the last 30 finished days', async () => {
    const s = await get<AdsPlacesSummary>('/summary')
    expect(s.window.days).toBe(30)
    expect(s.comparison).toMatchObject({ days: 30, todayLeftOut: false })
  })

  it('a query that makes no sense is refused with the reason', async () => {
    for (const [q, why] of [
      [`?from=${FROM}`, /go together/], ['?from=2026-02-30&to=2026-03-01', /from: no such day/], ['?from=x&to=y', /YYYY-MM-DD/], ['?from=2020-01-01&to=2026-01-01', /at most 400/],
      ['?markets=Italy', /"Italy" is not a market/], ['?at=amazon_IT', /not a place/], ['?split=day', /split/],
    ] as const) expect((await get<{ error: string }>(`/summary${q}`, 400)).error).toMatch(why)
  })

  it('a channel Nexus does not know (an old address): no places and its name, not an error; the known ones beside it still count', async () => {
    const none = await summary('&channels=tiktok')
    expect(none.choice).toMatchObject({ places: [], unknown: ['tiktok'] })
    expect(none.total.numbers).toMatchObject({ cost: [], clicks: null })
    const both = await summary('&channels=tiktok,ebay')
    expect(both.choice.unknown).toEqual(['tiktok'])
    expect(both.choice.places).toEqual((await summary('&channels=ebay')).choice.places)
  })
})

describe('money', () => {
  const see = async <T>(p: string[], work: () => Promise<T>) => { permissions = { isOwner: false, permissions: new Set(p) }; try { return await work() } finally { permissions = OWNER } }
  it('without the financials permissions there is no amount, no share and no order by cost', async () => {
    const [list, s] = await see([], async () => [await places(), await summary('&split=channel')] as const)
    for (const x of [list, s]) expect(JSON.stringify(x)).not.toMatch(/Cents"|"acos"|acos"|ChangePct"/i)
    expect(s.total.numbers.clicks).toBe(73)
    expect(s.parts.map((p) => p.key)).toEqual(['AMAZON', 'EBAY', 'GOOGLE'])
    expect(list.places.map((p) => p.name)).toEqual(['Amazon Italy', 'Amazon United Kingdom', 'eBay Italy', 'eBay United Kingdom', 'Google', 'Amazon Germany', 'eBay Spain'])
  })
  it('🔴 with margins and without the sales of the shop: nobody can count the sales from the numbers that are left, and a market that loses money keeps its name only', async () => {
    const italy = (data: object) => withWorkspace(business(A), () => database.client.marketplace.updateMany({ where: { channel: 'AMAZON', code: 'IT' }, data }))
    const cost = (cogsCents: number) => withWorkspace(business(A), () => database.client.productProfitDaily.updateMany({ where: { marketplace: 'IT', trueProfitCents: { not: null } }, data: { cogsCents } }))
    await italy({ vatRate: '22.00', taxInclusive: true }); const was = await withWorkspace(business(A), () => database.client.productProfitDaily.findMany({ where: { marketplace: 'IT', trueProfitCents: { not: null } }, select: { id: true, cogsCents: true } }))
    const both = [FIELDS.financialsMarginsView, FIELDS.financialsRevenueView], ask = (p: string[]) => see(p, () => summary('&at=amazon-IT'))
    try {
      const all = (await ask(both)).shop.profit!.sums[0]!, s = await ask([FIELDS.financialsMarginsView]); expect(all).toMatchObject({ knownSalesCents: 13_500, leavesPct: 59.3 }); expect(countsFrom(s, [all.shopSalesCents!, all.knownSalesCents!], [0.22])).toEqual([]); expect(s.shop.profit!.sums[0]).toMatchObject({ profitBeforeAdsCents: 8000 })
      await cost(200_000); const lost = (await ask(both)).shop.profit!.sums[0]!, l = await ask([FIELDS.financialsMarginsView])
      expect(lost.losing).toEqual([{ id: 'amazon-IT', soldCents: 13_500, costsCents: expect.any(Number), taxCents: 2434 }]); expect(l.shop.profit!.sums[0]!.losing).toEqual([{ id: 'amazon-IT' }]); expect(countsFrom(l, [lost.shopSalesCents!, lost.knownSalesCents!], [0.22])).toEqual([])
      expect((await ask([FIELDS.financialsRevenueView])).shop.profit!.sums[0]).not.toHaveProperty('losing')
    } finally { for (const x of was) await withWorkspace(business(A), () => database.client.productProfitDaily.update({ where: { id: x.id }, data: { cogsCents: x.cogsCents } })); await italy({ vatRate: null, taxInclusive: false }) }
  })
  it('with ad spend alone: the ads money, not the sales of the shop and not the profit', async () => {
    const s = await see([FIELDS.financialsAdspendView], () => summary('&at=amazon-IT'))
    expect(s.total.numbers.cost).toEqual([{ currency: 'EUR', spendCents: 1500 }])
    expect(JSON.stringify(s.shop)).not.toMatch(/grossRevenueCents|previousGrossRevenueCents|revenueChangePct|profitBeforeAdsCents|profitAfterAdsCents|leavesPct|leavesTax/)
  })
})

describe('a currency without cents', () => {
  it('Japan: every amount is in whole yen, so cost, sales and profit can be put beside each other', async () => {
    await withWorkspace(business(A), async () => {
      const c = database.client as any
      await c.marketplace.create({ data: { channel: 'AMAZON', code: 'JP', name: 'AMAZON JP', region: 'FE', currency: 'JPY', language: 'ja' } })
      await c.campaign.create({ data: { id: 'c-jp', name: 'Test c-jp', type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'JP', externalCampaignId: 'X-JP', status: 'ENABLED', dailyBudget: '1000', startDate: new Date('2026-01-01') } })
      // As the reports and the orders are stored: an amount × 100, whatever the currency. ¥500 of ads, ¥2,000 of ad sales, ¥8,000 of sales, ¥3,000 left before ads.
      await c.amazonAdsDailyPerformance.create({ data: { profileId: 'P-JP', marketplace: 'JP', adProduct: 'SPONSORED_PRODUCTS', date: day('2026-03-12'), entityType: 'CAMPAIGN', entityId: 'X-JP', localEntityId: 'c-jp', impressions: 100, clicks: 10, costMicros: 500_000_000n, currencyCode: 'JPY', sales7dCents: 200_000, orders7d: 1, reportedAt: new Date() } })
      await c.dailySalesAggregate.create({ data: { sku: 'S-JP', channel: 'AMAZON', marketplace: 'JP', day: day('2026-03-12'), unitsSold: 1, ordersCount: 1, grossRevenue: '8000.00' } })
      await c.productProfitDaily.create({ data: { productId: 'p1', marketplace: 'JP', date: day('2026-03-12'), unitsSold: 1, grossRevenueCents: 800_000, cogsCents: 500_000, trueProfitCents: 300_000, coverage: {} } })
    })
    const s = await summary('&at=amazon-JP')
    expect(s.channels[0]!.sales).toMatchObject([{ currency: 'JPY', salesCents: 2000, acos: 25 }])
    expect(s.shop.sums).toMatchObject([{ currency: 'JPY', grossRevenueCents: 8000 }])
    expect(s.shop.profit).toMatchObject({ sums: [{ currency: 'JPY', profitBeforeAdsCents: 3000, profitAfterAdsCents: 2500 }] })
  })
})
