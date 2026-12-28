/**
 * The page Business (places/) and the report "Campaigns" (ads-report-summary) get the same days and say the same change: also when the last
 * days have not come yet, when only one market is late, and when the numbers have just begun. PGlite; every name and amount is made up.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { reportSummary } from './ads-report-summary.service.js'
import { adsPlacesSummary } from './places/places.service.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client as any, ALL = (() => true) as never, D = (n: number) => new Date(Date.UTC(2026, 2, n)), day = (n: number) => D(n).toISOString().slice(0, 10)
// The window: 11 to 20 March. The days before: 1 to 10 March.
const FROM = day(11), TO = day(20)
/** Clicks, spend, sales and orders of each day: a little other on each one, so that a wrong day shows. */
const rows = async (market: string, days: readonly number[], times = 1) => {
  for (const n of days) await db().amazonAdsDailyPerformance.create({ data: { profileId: `P-${market}`, marketplace: market, adProduct: 'SPONSORED_PRODUCTS', date: D(n), entityType: 'CAMPAIGN', entityId: `X-${market}`, impressions: 1000 * n * times, clicks: (10 + n) * times, costMicros: BigInt((5 + n) * times) * 1_000_000n, sales7dCents: (3000 + n * 100) * times, orders7d: (2 + n) * times, currencyCode: 'EUR', reportedAt: D(21) } })
}
const span = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i)
const pct = (x: number | null | undefined) => (x == null ? null : Math.round(x * 100) / 100)
/** The report says a share (0.12), the page a percent with two digits. */
const share = (x: { deltaPct: number | null } | undefined) => (x?.deltaPct == null ? null : pct(x.deltaPct * 100))
async function both(over: { from?: string; to?: string; markets?: string[] } = {}) {
  const from = over.from ?? FROM, to = over.to ?? TO
  const page = await inside(() => adsPlacesSummary({ from, to, channels: ['AMAZON'], ...(over.markets ? { markets: over.markets } : {}) } as never)), c = page.total.compare, one = page.channels[0]!.sales[0]
  const report = await inside(() => reportSummary({ reportId: 'campaign', from, to, marketplaces: over.markets ?? [], metrics: ['impressions', 'clicks', 'cost', 'sales', 'orders'] } as never, ALL)), m = Object.fromEntries(report.metrics.map((x) => [x.id, x]))
  return {
    page: { views: pct(c?.views?.pct), clicks: pct(c?.clicks?.pct), orders: pct(c?.orders?.pct), spend: pct(c?.cost[0]?.spendChangePct), sales: pct(one?.salesChangePct), spentBefore: c?.cost[0]?.previousSpendCents ?? null },
    report: { views: share(m.impressions), clicks: share(m.clicks), orders: share(m.orders), spend: share(m.cost), sales: share(m.sales), spentBefore: m.cost!.previous === null ? null : Math.round(m.cost!.previous * 100) },
    left: report.comparedWindow,
  }
}

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => { for (const market of ['IT', 'DE']) {
    await db().amazonAdsConnection.create({ data: { profileId: `P-${market}`, marketplace: market, region: 'EU', isActive: true } })
    await db().campaign.create({ data: { id: `c-${market}`, name: `Blue lamps ${market}`, type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: market, status: 'ENABLED', dailyBudget: 5, startDate: D(1), externalCampaignId: `X-${market}` } })
  } })
}, 180_000)
beforeEach(async () => { vi.resetModules(); await inside(async () => { await db().amazonAdsDailyPerformance.deleteMany({}); await db().amazonAdsReportJob.deleteMany({}) }) })
afterAll(async () => { await database?.close() })

describe('🔴 the same days, the same change', () => {
  it('all days are there', async () => {
    await inside(async () => { await rows('IT', span(1, 20)); await rows('DE', span(1, 20), 3) })
    const a = await both(); expect(a.report).toEqual(a.page); expect(a.page.spend).toBe(95.24); expect(a.left).toEqual({ from: FROM, to: TO, todayLeftOut: false })
  })
  it('the last three days have not come', async () => {
    await inside(async () => { await rows('IT', span(1, 17)); await rows('DE', span(1, 17), 3) })
    const a = await both(); expect(a.report).toEqual(a.page); expect(a.page.spend).toBeGreaterThan(0); expect(a.left).toMatchObject({ lateDays: 3 })
  })
  it('only one market is late, by four days', async () => {
    await inside(async () => { await rows('IT', span(1, 16)); await rows('DE', span(1, 20), 3) })
    const a = await both(); expect(a.report).toEqual(a.page); expect(a.left).toMatchObject({ leftOut: [{ market: 'IT', days: 4 }] })
    const it = await both({ markets: ['IT'] }); expect(it.report).toEqual(it.page)
  })
  it('the numbers have just begun: one market on day 7, the other on day 12', async () => {
    await inside(async () => { await rows('IT', span(7, 20)); await rows('DE', span(12, 20), 3) })
    const a = await both(); expect(a.report).toEqual(a.page); expect(a.left).toMatchObject({ leftOut: [{ market: 'DE', days: 10 }, { market: 'IT', days: 6 }] })
  })
  it('no day has both sides: neither says a change', async () => {
    await inside(async () => { await rows('IT', span(9, 17)) })
    const a = await both(); expect(a.report).toEqual(a.page); expect([a.page.spend, a.left]).toEqual([null, null])
  })
  it('a day that Amazon sent and that had no ads is a real zero, not a late one', async () => {
    await inside(async () => {
      await rows('IT', span(1, 15)); await db().amazonAdsReportJob.create({ data: { profileId: 'P-IT', adProduct: 'SPONSORED_PRODUCTS', reportTypeId: 'spCampaigns', externalReportId: 'r-1', startDate: D(16), endDate: D(20), configuration: {}, status: 'COMPLETED', ingestedAt: D(21) } })
    })
    const a = await both(); expect(a.report).toEqual(a.page); expect(a.page.spend).toBeLessThan(0); expect(a.left).toEqual({ from: FROM, to: TO, todayLeftOut: false })
  })
  it('a gap in the middle of one market', async () => {
    await inside(async () => { await rows('IT', [...span(1, 13), ...span(16, 20)]); await rows('DE', [...span(1, 4), ...span(6, 20)], 3) })
    const a = await both(); expect(a.report).toEqual(a.page); expect(a.left).toMatchObject({ leftOut: [{ market: 'IT', days: 2 }, { market: 'DE', days: 1 }] })
  })
})
