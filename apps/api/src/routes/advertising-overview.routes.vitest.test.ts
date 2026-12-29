/**
 * GET /api/advertising/overview/… on a real PostgreSQL (PGlite, production schema), business profiles ON. One small business, every
 * number checked by hand:
 *
 *   today      the day of Rome, not of UTC; the same weekday a week ago; an hour not told yet is no zero
 *   movers     against an average day, where a day nobody read is not a day without a sale
 *   profit     by day and by line: the sums are over all lines, an unknown cost is no profit
 *   flags      a day somebody changed something, by the day of Rome
 *   gaps       who has no ad, no cost, no product, nobody who watches it; and a rate over what the sale earns
 *   file       all lines, only the columns a person may see
 *
 * Values are made up (public repo).
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { AdsOverviewDays, AdsOverviewFlags, AdsOverviewGapLines, AdsOverviewGaps, AdsOverviewMovers, AdsOverviewProduct, AdsOverviewProfit, AdsOverviewStands, AdsOverviewToday } from '@nexus/shared/ads-overview'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { financialFilterHook } from '../lib/auth/field-filter.js'
import { permissionForRoute } from '../lib/auth/permissions-manifest.js'
import { countsFrom } from '../test-support/counts-from.js'
import type { ResolvedPermissions } from '../lib/auth/rbac.js'
import { withWorkspace } from '../lib/workspace-context.js'
import { formulaDatabase } from '../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../lib/queue.js', () => ({ redis: { connection: { get: async () => null, set: async () => 'OK', scan: async () => ['0', []], del: async () => 0 } } }))

const A = 'ads_overview_alpha', OWNER: ResolvedPermissions = { isOwner: true, permissions: new Set() }
let permissions = OWNER, app: FastifyInstance
/** A Friday, half past two in Rome. */
const NOW = new Date('2026-03-20T13:30:00Z'), day = (d: string) => new Date(`${d}T00:00:00Z`)
const ask = async <T>(path: string, status = 200): Promise<T> => { const r = await app.inject({ url: `/api/advertising/overview/${path}` }); expect([r.statusCode, status === 200 ? '' : r.body]).toEqual([status, status === 200 ? '' : r.body]); return r.json() as T }

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  database = await formulaDatabase()
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
  await database.db.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, CURRENT_TIMESTAMP)`, [A])
  await withWorkspace({ workspaceId: A, actorUserId: null, membershipId: null, roleKeys: [] }, async () => {
    const c = database.client as any
    for (const [channel, code] of [['AMAZON', 'IT'], ['EBAY', 'IT']]) await c.marketplace.create({ data: { channel, code, name: `${channel} ${code}`, region: 'EU', currency: 'EUR', language: 'en' } })
    await c.amazonAdsConnection.create({ data: { profileId: 'P-IT', marketplace: 'IT', isActive: true, mode: 'sandbox' } })
    const product = (id: string, name: string, data = {}) => c.product.create({ data: { id, sku: id.toUpperCase(), name, basePrice: '50.00', status: 'ACTIVE', ...data } })
    await product('lamp', 'Test lamp'); await product('lamp-s', 'Test lamp S', { parentId: 'lamp', costPrice: '20.00' }); await product('lamp-l', 'Test lamp L', { parentId: 'lamp' }); await product('cup', 'Test cup', { costPrice: '5.00' })

    const campaign = (id: string, name: string, data = {}) => c.campaign.create({ data: { id, name, type: 'SP', adProduct: 'SPONSORED_PRODUCTS', targetingType: 'MANUAL', marketplace: 'IT', externalCampaignId: `X-${id}`, dailyBudget: '10.00', startDate: day('2026-01-01'), deliveryStatus: 'DELIVERING', ...data } })
    await campaign('words', '=Words'); await campaign('cups', 'Cups')
    for (const [g, p] of [['words', 'lamp-s'], ['cups', 'cup']]) { await c.adGroup.create({ data: { id: `g-${g}`, campaignId: g, externalAdGroupId: `X-g-${g}`, name: g } }); await c.adProductAd.create({ data: { id: `a-${g}`, adGroupId: `g-${g}`, productId: p, asin: `B0-${g}`, sku: p!.toUpperCase(), externalAdId: `X-a-${g}` } }) }
    await c.adTarget.create({ data: { id: 't1', adGroupId: 'g-words', externalTargetId: 'X-t1', kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: 'warm lamp', bidCents: 35 } })

    const row = (entityType: string, id: string, local: string, date: string, spend: number, sales: number, data = {}) => c.amazonAdsDailyPerformance.create({ data: { profileId: 'P-IT', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', date: day(date), entityType, entityId: id, localEntityId: local, impressions: 100, clicks: 10, costMicros: BigInt(spend) * 10_000n, sales7dCents: sales, orders7d: sales ? 1 : 0, currencyCode: 'EUR', reportedAt: NOW, reportRunId: 'r1', ...data } })
    // Of the 14 days before the 19th only the 17th and the 18th were read. An average day of "Words" sold 10.00, of "Cups" 30.00.
    for (const d of ['2026-03-17', '2026-03-18']) { await row('CAMPAIGN', 'X-words', 'words', d, 200, 1_000); await row('AD_TARGET', 'X-t1', 't1', d, 200, 1_000); await row('PRODUCT_AD', 'X-a-words', 'a-words', d, 200, 1_000); await row('CAMPAIGN', 'X-cups', 'cups', d, 100, 3_000); await row('PRODUCT_AD', 'X-a-cups', 'a-cups', d, 100, 3_000) }
    await row('CAMPAIGN', 'X-words', 'words', '2026-03-19', 500, 5_000); await row('AD_TARGET', 'X-t1', 't1', '2026-03-19', 500, 5_000); await row('PRODUCT_AD', 'X-a-words', 'a-words', '2026-03-19', 500, 5_000); await row('CAMPAIGN', 'X-cups', 'cups', '2026-03-19', 100, 0)

    for (const [placement, spend, sales] of [['Top of Search on-Amazon', 300, 3_000], ['Detail Page on-Amazon', 100, 0], ['Somewhere new', 50, 0]] as const) await c.amazonAdsPlacementReport.create({ data: { profileId: 'P-IT', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', date: day('2026-03-19'), campaignId: 'X-words', placement, impressions: 100, clicks: 10, costMicros: BigInt(spend) * 10_000n, currencyCode: 'EUR', sales7dCents: sales, orders7d: sales ? 1 : 0 } })

    const change = (at: string, field: string, by: string, before = '10', after = '12') => c.campaignBidHistory.create({ data: { entityType: 'CAMPAIGN', entityId: 'words', campaignId: 'words', field, oldValue: before, newValue: after, changedBy: by, changedAt: new Date(at) } })
    // Half past eleven at night in London is the next day in Rome. Bids and the plans of the day are no flag.
    await change('2026-03-17T10:00:00Z', 'dailyBudget', 'automation:rule-1'); await change('2026-03-18T23:30:00Z', 'status', 'user:somebody', 'ENABLED', 'PAUSED'); await change('2026-03-19T09:00:00Z', 'bid', 'user:somebody'); await change('2026-03-20T09:00:00Z', 'dailyBudget', 'automation:budget-schedule-1')

    // Hours are kept in UTC: 23:00 of the 19th is already the first hour of the 20th in Rome, 22:00 is not.
    const hour = (date: string, h: number, spend: number, sales: number, views = 100) => c.amazonAdsHourlyPerformance.create({ data: { profileId: 'P-IT', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', date: day(date), hour: h, entityType: 'CAMPAIGN', entityId: 'X-words', impressions: views, clicks: 5, costMicros: BigInt(spend) * 10_000n, sales7dCents: sales, orders7d: sales ? 1 : 0, currencyCode: 'EUR', reportedAt: NOW } })
    await hour('2026-03-19', 22, 9_999, 0); await hour('2026-03-19', 23, 100, 0); await hour('2026-03-20', 11, 300, 2_000)
    await hour('2026-03-12', 23, 50, 0); await hour('2026-03-13', 11, 150, 0); await hour('2026-03-13', 20, 700, 0); await hour('2026-03-13', 23, 9_999, 0)

    // Italy sold 100.00 of the small lamp on the 18th, and on the 19th 100.00 of it and 25.00 of the large one, whose cost nobody knows.
    const sold = async (id: string, date: string, units: number, gross: number, cost: number, ads: number, known = true) => {
      await c.dailySalesAggregate.create({ data: { sku: id.toUpperCase(), channel: 'AMAZON', marketplace: 'IT', day: day(date), unitsSold: units, grossRevenue: String(gross / 100), ordersCount: units } })
      await c.productProfitDaily.create({ data: { productId: id, marketplace: 'IT', date: day(date), unitsSold: units, grossRevenueCents: gross, cogsCents: cost, referralFeesCents: gross / 10, advertisingSpendCents: ads, /* What is stored is not what is shown: the page counts it itself. */ trueProfitCents: known ? 1 : null, coverage: { hasCostPrice: known, hasReferralFee: true, hasFbaFee: false } } })
    }
    await sold('lamp-s', '2026-03-18', 2, 10_000, 4_000, 200); await sold('lamp-s', '2026-03-19', 2, 10_000, 4_000, 500); await sold('lamp-l', '2026-03-19', 1, 2_500, 0, 0, false)

    const connection = (await c.channelConnection.create({ data: { channelType: 'EBAY', isActive: true, isPrimary: true, externalAccountId: 'SELLER' } })).id
    await c.ebayCampaign.create({ data: { id: 'rates', channelConnectionId: connection, marketplace: 'EBAY_IT', externalCampaignId: 'E-1', name: 'Rates', fundingStrategy: 'STANDARD', fundingModel: 'COST_PER_SALE', bidPercentage: '12.00', status: 'RUNNING', startDate: day('2026-01-01') } })
    const listing = (itemId: string, title: string, productIds: string[], data = {}) => c.ebayListingIndex.create({ data: { marketplace: 'IT', itemId, title, price: '40.00', currency: 'EUR', productIds, ...data } })
    await listing('1001', 'Lamp with a high rate', ['lamp-s']); await listing('1002', 'Lamp without an ad', ['lamp-s']); await listing('1003', 'Lamp without a cost', ['lamp-l']); await listing('1004', 'Belongs to nothing', []); await listing('1005', 'Is over', [], { endedAt: day('2026-03-01') })
    for (const [actionType, at] of [['bulk_update_ad_rates', '2026-03-17T11:00:00Z'], ['bulk_update_keywords', '2026-03-18T11:00:00Z']]) await c.campaignAction.create({ data: { channel: 'EBAY', actionType, entityType: 'CAMPAIGN', entityId: 'E-1', userId: 'automation:ebay', payloadBefore: {}, payloadAfter: {}, createdAt: new Date(at!) } })
    for (const id of ['1001', '1003', '1004', '1005']) await c.ebayAd.create({ data: { campaignId: 'rates', marketplace: 'EBAY_IT', listingId: id, status: 'ACTIVE', ...(id === '1001' ? {} : { bidPercentage: '5.00' }) } })
    for (const [itemId, dataStatus, earns] of [['1001', 'COMPLETE', '8.00'], ['1002', 'COMPLETE', '8.00'], ['1003', 'MISSING_COGS', null]] as const) await c.ebayListingEconomics.create({ data: { marketplace: 'IT', itemId, dataStatus, breakEvenAdRatePct: earns } })
  })
  app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => { (request as any).__rbacResolved = permissions; void withWorkspace({ workspaceId: A, actorUserId: null, membershipId: null, roleKeys: [] }, async () => done()) })
  app.addHook('preSerialization', financialFilterHook)
  await app.register((await import('./advertising-overview.routes.js')).default, { prefix: '/api' }); await app.ready()
}, 180_000)
afterAll(async () => { vi.useRealTimers(); vi.unstubAllEnvs(); await app?.close(); await database?.close() }, 60_000)

describe('today', () => {
  it('counts from the midnight of Rome, and stands against the same weekday until the same hour', async () => {
    const t = await ask<AdsOverviewToday>('today')
    expect(t).toMatchObject({ day: '2026-03-20', until: '2026-03-20T12:00:00.000Z', orders: 1, clicks: 10, views: 200, markets: [{ market: 'IT', pct: 100 }] })
    const [m] = t.money; expect(m).toMatchObject({ currency: 'EUR', spendCents: 400, salesCents: 2_000, usualCents: 200, usualDayCents: 900 })
    expect([m!.hours[0], m!.hours[5], m!.hours[12], m!.hours[13], m!.hours[21]]).toEqual([{ h: 0, spendCents: 100, usualCents: 50 }, { h: 5, spendCents: 0, usualCents: 0 }, { h: 12, spendCents: 300, usualCents: 150 }, { h: 13, spendCents: null, usualCents: 0 }, { h: 21, spendCents: null, usualCents: 700 }])
  })
  it('eBay tells nothing by the hour', async () => { expect(await ask<AdsOverviewToday>('today?channels=ebay')).toMatchObject({ until: null, money: [], markets: [] }) })
})

describe('winners and losers', () => {
  it('a normal day is the average of the days that were read', async () => {
    const m = await ask<AdsOverviewMovers>('movers?by=campaigns')
    expect(m.days).toEqual([{ channel: 'AMAZON', day: '2026-03-19', before: 2 }])
    expect(m.up).toMatchObject([{ id: 'words', name: '=Words', market: 'IT', salesCents: 5_000, usualCents: 1_000, spendCents: 500, acos: 10 }]); expect(m.down).toMatchObject([{ id: 'cups', salesCents: 0, usualCents: 3_000, acos: null }])
  })
  it('by product it is the family, by keyword it names the campaign', async () => {
    expect((await ask<AdsOverviewMovers>('movers')).up).toMatchObject([{ id: 'lamp', name: 'Test lamp', channel: 'AMAZON', salesCents: 5_000, usualCents: 1_000 }])
    expect((await ask<AdsOverviewMovers>('movers?by=keywords')).up).toMatchObject([{ id: 't1', name: 'warm lamp', campaign: { id: 'words' } }])
  })
})

describe('profit', () => {
  it('of a day: what the known sales leave, minus all ads there; a day nobody read has none', async () => {
    const p = await ask<AdsOverviewProfit>('profit?from=2026-03-17&to=2026-03-20')
    expect(p.places).toEqual(['amazon-IT']); expect(p.knownPct).toBeCloseTo((20_000 / 22_500) * 100)
    expect(p.days.map((d) => [d.date, d.sums[0]!.profitCents, d.sums[0]!.spendCents])).toEqual([['2026-03-17', null, 300], ['2026-03-18', 5_000 - 300, 300], ['2026-03-19', 5_000 - 600, 600], ['2026-03-20', null, 0]])
  })
  it('one line for each product and day; the sums are of all lines, not of the page', async () => {
    const d = await ask<AdsOverviewDays>('days?from=2026-03-17&to=2026-03-20&size=1&sort=profit')
    expect(d.page).toEqual({ number: 1, size: 1, pages: 3, lines: 3 }); expect(d.items).toMatchObject([{ date: '2026-03-18', units: 2, grossRevenueCents: 10_000, productCostCents: 4_000, feesCents: 1_000, spendCents: 200, profitAfterAdsCents: 4_800, marginPct: 48, missing: ['shipping'], product: { sku: 'LAMP-S', familyId: 'lamp' } }])
    expect(d.sums).toMatchObject([{ currency: 'EUR', lines: 3, unknown: 1, units: 5, grossRevenueCents: 22_500, spendCents: 700, profitAfterAdsCents: 9_300, marginPct: 46.5 }]); expect(d.adsThrough).toBe('2026-03-19')
  })
  it('finds words as they are typed, the lines without a cost, and one product with all its sizes', async () => {
    const n = async (q: string) => (await ask<AdsOverviewDays>(`days?from=2026-03-17&to=2026-03-20&${q}`)).page.lines
    expect([await n('q=lamp%20l'), await n('q=%25'), await n('cost=missing'), await n('cost=known'), await n('product=lamp'), await n('product=cup'), await n('channels=ebay')]).toEqual([1, 0, 1, 2, 3, 0, 0])
  })
  it('of one product: the line of the list, what it cost, and its days', async () => {
    const p = await ask<AdsOverviewProduct>('product?id=lamp-l&from=2026-03-17&to=2026-03-20')
    expect(p).toMatchObject({ id: 'lamp', priceCents: 5_000, sums: [{ currency: 'EUR', grossRevenueCents: 22_500, productCostCents: 8_000, feesCents: 2_250, ads: [{ channel: 'AMAZON', spendCents: 900, salesCents: 7_000 }] }] })
    expect(p.days.map((d) => [d.date, d.profitAfterAdsCents])).toEqual([['2026-03-18', 4_800], ['2026-03-19', null]]); await ask('product?id=nobody', 404)
  })
  it('🔴 with the tax taken out: the curve, the lines and one product lose the same tax, and off again nothing is different', async () => {
    const c = database.client as any, all = async () => [(await ask<AdsOverviewProfit>('profit?from=2026-03-17&to=2026-03-20')).days, await ask<AdsOverviewDays>('days?from=2026-03-17&to=2026-03-20&sort=profit'), (await ask<AdsOverviewProduct>('product?id=lamp&from=2026-03-17&to=2026-03-20')).days] as const
    const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: A, actorUserId: null, membershipId: null, roleKeys: [] }, work), before = JSON.stringify(await all())
    await inside(async () => { await c.marketplace.updateMany({ where: { channel: 'AMAZON' }, data: { vatRate: '25.00', taxInclusive: true } }) })
    // The rate alone changes nothing: the switch is off.
    expect(JSON.stringify(await all())).toBe(before)
    await inside(async () => { await c.adsAutomationState.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', taxOutAt: NOW, taxOutMarkets: ['IT', 'DE', 'FR', 'ES', 'UK'] }, update: { taxOutAt: NOW, taxOutMarkets: ['IT', 'DE', 'FR', 'ES', 'UK'] } }) })
    // 100.00 with 25% tax inside is 80.00 and 20.00.
    const [curve, lines, one] = await all()
    expect(curve.map((d) => [d.date, d.sums[0]!.profitCents])).toEqual([['2026-03-17', null], ['2026-03-18', 5_000 - 2_000 - 300], ['2026-03-19', 5_000 - 2_000 - 600], ['2026-03-20', null]])
    expect(lines.items).toMatchObject([{ date: '2026-03-18', grossRevenueCents: 10_000, profitAfterAdsCents: 2_800, marginPct: 35 }, { date: '2026-03-19', profitAfterAdsCents: 2_500, marginPct: expect.closeTo(31.25, 6) }, { profitAfterAdsCents: null }]); expect(lines.sums).toMatchObject([{ grossRevenueCents: 22_500, profitAfterAdsCents: 5_300, marginPct: expect.closeTo(33.125, 6) }])
    expect(one.map((d) => [d.date, d.profitAfterAdsCents, d.marginPct])).toEqual([['2026-03-18', 2_800, 35], ['2026-03-19', null, null]])
    await inside(async () => { await c.adsAutomationState.updateMany({ data: { taxOutAt: null, taxOutMarkets: [] } }); await c.marketplace.updateMany({ where: { channel: 'AMAZON' }, data: { vatRate: null, taxInclusive: false } }) })
    expect(JSON.stringify(await all())).toBe(before)
  })
})

describe('where the ads stood', () => {
  it('by place, the most expensive first; a place without a known name is counted and not guessed', async () => {
    const a = await ask<AdsOverviewStands>('places?from=2026-03-17&to=2026-03-20')
    expect(a.places).toMatchObject([{ place: 'top', currency: 'EUR', spendCents: 300, salesCents: 3_000, acos: 10 }, { place: 'page', spendCents: 100, acos: null }]); expect(a.unknown).toBe(10); expect((await ask<AdsOverviewStands>('places?channels=ebay')).places).toEqual([])
  })
})

describe('the flags of the chart', () => {
  it('one for each day of Rome on which somebody changed something, and none for what moves all day', async () => {
    const f = await ask<AdsOverviewFlags>('flags?from=2026-03-17&to=2026-03-20')
    expect(f.days).toEqual([
      { date: '2026-03-17', n: 2, byPerson: 0, first: [{ channel: 'EBAY', field: 'rate', before: null, after: null, name: 'Rates', currency: 'EUR' }, { channel: 'AMAZON', field: 'dailyBudget', before: '10', after: '12', name: '=Words', currency: 'EUR' }] },
      { date: '2026-03-19', n: 1, byPerson: 1, first: [{ channel: 'AMAZON', field: 'status', before: 'ENABLED', after: 'PAUSED', name: '=Words', currency: 'EUR' }] },
    ])
    expect((await ask<AdsOverviewFlags>('flags?from=2026-03-17&to=2026-03-20&channels=ebay')).days.map((d) => d.n)).toEqual([1]); expect((await ask<AdsOverviewFlags>('flags?from=2026-03-17&to=2026-03-20&markets=DE')).days).toEqual([])
  })
})

describe('not set up yet', () => {
  it('counts each thing by shop; a listing that is over is not for sale', async () => {
    const g = await ask<AdsOverviewGaps>('gaps')
    expect(g.gaps.map((x) => [x.id, x.amazon, x.ebay])).toEqual([['no_ad', 0, 1], ['cost', 1, 1], ['match', 0, 1], ['rules', 2, 1]]); expect(g.covered).toEqual({ withAd: 3, live: 4 }); expect(g.campaigns).toEqual([{ channel: 'AMAZON', on: 2, paused: 0 }, { channel: 'EBAY', on: 1, paused: 0 }])
    expect(g.rates).toMatchObject({ over: 1, worst: { name: 'Lamp with a high rate', ratePct: 12, earnsPct: 8 }, highest: { ratePct: 12 } }); expect(g.gaps[0]!.names).toEqual(['Lamp without an ad'])
    expect(await ask<AdsOverviewGaps>('gaps?channels=amazon')).toMatchObject({ covered: null, rates: null })
  })
  it('its lines carry what the window needs; the cost of another size is only a hint', async () => {
    const cost = await ask<AdsOverviewGapLines>('gaps/cost'); expect(cost.total).toBe(2); expect(cost.lines.map((l) => [l.key, l.nearCents])).toEqual([['ebay|IT|1003', 2_000], ['amazon|lamp-l', 2_000]])
    expect((await ask<AdsOverviewGapLines>('gaps/no_ad')).lines).toMatchObject([{ id: '1002', priceCents: 4_000, earnsPct: 8 }]); await ask('gaps/else', 400)
  })
  it('a rule of the market watches its campaign, a rule with campaigns only those', async () => {
    const { watchedBy } = await import('../services/advertising/overview/gaps.js'), c = { id: 'a', marketplace: 'EBAY_IT' }
    expect([watchedBy(c, [{ marketplace: null, scope: null }]), watchedBy(c, [{ marketplace: 'EBAY_DE', scope: null }]), watchedBy(c, [{ marketplace: null, scope: { campaignIds: ['b'] } }]), watchedBy(c, [{ marketplace: 'EBAY_DE', scope: { campaignIds: ['a'] } }])]).toEqual([true, false, false, true])
  })
})

describe('the file, and what a person may see', () => {
  const file = (q: string) => app.inject({ url: `/api/advertising/overview/export?from=2026-03-17&to=2026-03-20&${q}` })
  it('has all lines, and a name that begins with "=" is no formula', async () => {
    const r = await file('what=table&by=campaign'); expect(r.headers['content-disposition']).toContain('ads-campaigns.csv'); const lines = r.body.trim().split('\r\n')
    expect(lines).toHaveLength(4); expect(lines[1]).toBe("'=Words,Amazon,Italy,On,EUR,10,9,70,12.86,3,30,300")
    const x = await file('what=page'); expect(x.headers['content-type']).toContain('spreadsheetml'); const { default: ExcelJS } = await import('exceljs'), wb = new ExcelJS.Workbook(); await wb.xlsx.load(x.rawPayload as never)
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Numbers', 'Days', 'Products', 'Portfolios', 'Campaigns', 'Channels', 'Markets', 'Profit by day'])
  })
  it('without the right to money there is no amount, no order and no column of it', async () => {
    permissions = { isOwner: false, permissions: new Set() }
    try {
      await ask('movers', 403); const d = await ask<AdsOverviewDays>('days?from=2026-03-17&to=2026-03-20&sort=profit&dir=asc'); expect(d.items[0]!.date).toBe('2026-03-19'); expect(JSON.stringify(d)).not.toMatch(/Cents|marginPct/)
      expect(JSON.stringify(await ask('product?id=lamp&from=2026-03-17&to=2026-03-20'))).not.toMatch(/(revenue|cost|fees|spend|sales|ads)Cents|losesOver|acos/i); expect((await file('what=table&by=day')).body.split('\r\n')[0]).toBe('\uFEFFDay,Product,SKU,Market,Currency,Sold,Not known')
      permissions = { isOwner: false, permissions: new Set([FIELDS.financialsAdspendView]) }; expect((await file('what=table&by=campaign')).body.split('\r\n')[0]).toContain('ACoS'); expect((await file('what=table&by=day')).body.split('\r\n')[0]).toBe('\uFEFFDay,Product,SKU,Market,Currency,Sold,Ads,Not known')
    } finally { permissions = OWNER }
  })
  it('🔴 with margins and without the sales of the shop: nobody can count the sales of a day or of a product, on the page or in the file', async () => {
    const DAYS = 'days?from=2026-03-17&to=2026-03-20', PRODUCT = 'product?id=lamp&from=2026-03-17&to=2026-03-20', all = await ask<AdsOverviewDays>(DAYS), secrets = [...all.items, ...all.sums].map((d) => d.grossRevenueCents!); expect(secrets.length).toBeGreaterThan(1)
    const heads = async () => (await file('what=table&by=day')).body.split('\r\n')[0]!; expect(await heads()).toContain('Profit of sales %')
    permissions = { isOwner: false, permissions: new Set([FIELDS.financialsMarginsView]) }
    try {
      const days = await ask<AdsOverviewDays>(DAYS); for (const d of [...days.items, ...days.sums]) { expect(d.profitAfterAdsCents).toBeDefined(); expect(countsFrom(d, secrets)).toEqual([]) }
      // No order by a number that this person does not see: the newest day first, as without an order. By the profit they may.
      const order = async (q: string) => (await ask<AdsOverviewDays>(`${DAYS}${q}`)).items.map((d) => d.key); expect(await order('&sort=margin&dir=asc')).toEqual(await order('')); expect(await order('&sort=profit&dir=asc')).not.toEqual(await order(''))
      const product = await ask<{ days?: unknown[] }>(PRODUCT); expect(JSON.stringify(product)).not.toContain('marginPct'); expect(await heads()).toBe('\uFEFFDay,Product,SKU,Market,Currency,Sold,Product cost,Fees and shipping,Profit,Not known')
    } finally { permissions = OWNER }
  })
  it('reads ask for the right to see ads, the file for the right to export', () => {
    for (const p of ['today', 'movers', 'profit', 'days', 'places', 'flags', 'product', 'gaps', 'gaps/no_ad']) expect([p, permissionForRoute('GET', `/api/advertising/overview/${p}`)]).toEqual([p, FEATURES.adsView])
    expect(permissionForRoute('GET', '/api/advertising/overview/export')).toBe(FEATURES.adsExport)
  })
})
