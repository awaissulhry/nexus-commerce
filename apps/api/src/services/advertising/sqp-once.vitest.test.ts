/**
 * One search, one market: Amazon repeats the whole market of a search on the row of each of our products, so the market is counted
 * once and only our own counts are added. Coverage, Market share and the report "Share of each search" read the same rows here, on the
 * production schema, and have to say the same part. Every name and number is made up.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { SEES_ALL } from './ads-report-rights.js'
let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const WEEK = '2026-12-06', BEFORE = '2026-11-29'
/** `ours` of 10 products on a market of `market` views; every stage is a part of them. */
const rows = (term: string, market: number, ours: number[], startDate = WEEK, more: object = {}) => ours.map((n, i) => ({
  marketplace: 'IT', reportPeriod: 'WEEK', startDate: new Date(`${startDate}T00:00:00Z`), searchQuery: term, asin: `B0MADEUP0${i}`, searchQueryVolume: market / 20,
  impressionsTotal: market, impressionsBrand: n, impressionShare: n / market, clicksTotal: market / 100, clicksBrand: n / 100, clickShare: n / market, cartAddsTotal: market / 1000, cartAddsBrand: i ? 0 : 1, cartAddShare: 0, purchasesTotal: market / 2000, purchasesBrand: i ? 0 : 1, purchaseShare: 0, ...more,
}))

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(() => database.client.searchQueryPerformance.createMany({ data: [
    ...rows('red lamp', 100_000, Array.from({ length: 10 }, () => 1_000)), // 10 products of ours: 10% of the search
    ...rows('blue lamp', 60_000, [6_000]), // one product: 10%
    ...rows('red lamp', 100_000, [500, 500], BEFORE), // the week before: 1%
    ...rows('red lamp', 900_000, [9], WEEK, { reportPeriod: 'MONTH' }), // a month that begins on the same day is no week
  ] as never }))
}, 180_000)
afterAll(async () => { await database?.close() })

describe('the market of a search is counted once', () => {
  it('Coverage, Market share and the report say the same part', async () => {
    const [{ getCoverageScoreboard }, { marketShare }, { runReport }] = await Promise.all([import('./ads-coverage.service.js'), import('./ads-market-share.service.js'), import('./ads-report-runner.service.js')])
    const coverage = await inside(() => getCoverageScoreboard({ marketplace: 'IT' })), share = await inside(() => marketShare({ marketplace: 'IT' }))
    const report = await inside(() => runReport({ reportId: 'sqp', from: WEEK, to: WEEK, marketplaces: ['IT'], adProducts: [], search: null, groupBy: ['searchQuery'], columns: ['searchQuery', 'impressionsTotal', 'impressionsBrand', 'impressionShare'], sort: null, page: 1, pageSize: 50 }, SEES_ALL))
    expect(coverage.totals).toMatchObject({ terms: 2, marketImpressions: 160_000, ourImpressions: 16_000, share: 0.1 })
    expect(share.funnel.map((s) => [s.id, s.ours, s.market, s.share])).toEqual([['impressions', 16_000, 160_000, 0.1], ['clicks', 160, 1_600, 0.1], ['cartAdds', 2, 160, 0.0125], ['purchases', 2, 80, 0.025]])
    expect(report.totals).toMatchObject({ impressionsTotal: 160_000, impressionsBrand: 16_000, impressionShare: 0.1 })
    const each = (q: string) => [coverage.rows.find((r) => r.term === q)!.share, share.queries.find((r) => r.query === q)!.impressionShare, Number((report.rows as Array<Record<string, unknown>>).find((r) => r.searchQuery === q)!.impressionShare)]
    expect([each('red lamp'), each('blue lamp')]).toEqual([[0.1, 0.1, 0.1], [0.1, 0.1, 0.1]])
  })
  it('week by week: how many searches Amazon sent, and the month is not among them', async () => {
    const { marketShare } = await import('./ads-market-share.service.js'), share = await inside(() => marketShare({ marketplace: 'IT' }))
    expect(share.series.map((w) => [w.week, w.rows, w.impressionShare])).toEqual([[BEFORE, 1, 0.01], [WEEK, 2, 0.1]])
    expect(share.freshness).toMatchObject([{ marketplace: 'IT', lastWeek: WEEK, weeks: 2, queries: 2 }])
  })
})
