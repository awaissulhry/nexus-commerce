/** Reports with money of two currencies: every line its own, one total for each, never one sum. On the production schema, made-up names. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { moneyFrom } from './ads-report-currency.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const DAY = '2026-12-01', day = new Date(`${DAY}T00:00:00Z`)
beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    for (const [code, currency] of [['IT', 'EUR'], ['DE', 'EUR'], ['UK', 'GBP']] as const) {
      await database.client.marketplace.upsert({ where: { channel_code: { channel: 'AMAZON', code } }, create: { channel: 'AMAZON', code, name: code, region: 'EU', currency, language: 'en' } as never, update: { currency } }).catch(async () => { await database.client.marketplace.create({ data: { channel: 'AMAZON', code, name: code, region: 'EU', currency, language: 'en' } as never }) })
      await database.client.campaign.create({ data: { id: `c-${code}`, name: `Lamp ${code}`, type: 'SP', marketplace: code, status: 'ENABLED', startDate: day, dailyBudget: 10, dailyBudgetCurrency: currency, externalCampaignId: `x-${code}` } as never })
      await database.client.amazonAdsDailyPerformance.create({ data: { profileId: 'p', marketplace: code, adProduct: 'SPONSORED_PRODUCTS', currencyCode: currency, date: day, entityType: 'CAMPAIGN', entityId: `x-${code}`, localEntityId: `c-${code}`, costMicros: 10_000_000n, clicks: 10, impressions: 100, sales7dCents: 5_000, orders7d: 1, reportRunId: 'r', reportedAt: day } as never })
    }
  })
}, 180_000)
afterAll(async () => { await database?.close() })

const run = async (marketplaces: string[], groupBy: string[] = []) => { const { runReport } = await import('./ads-report-runner.service.js'); return inside(() => runReport({ reportId: 'campaign', from: DAY, to: DAY, marketplaces, adProducts: [], search: null, groupBy, columns: ['cost', 'sales'], sort: null, page: 1, pageSize: 50 })) }

describe('a report with markets of two currencies', () => {
  it('every line says its currency, and there is one total for each', async () => {
    const r = await run([])
    expect([r.currencies, r.currency, r.totals]).toEqual([['EUR', 'GBP'], 'EUR', null])
    expect(r.rows.map((x) => x.currency).sort()).toEqual(['EUR', 'EUR', 'GBP'])
    expect(r.totalsPer).toEqual([expect.objectContaining({ currency: 'EUR', cost: 20 }), expect.objectContaining({ currency: 'GBP', cost: 10 })])
    expect(r.noTotalsReason).toContain('EUR and GBP')
  })
  it('one line for each day is then two lines: never one sum of both', async () => {
    const r = await run([], ['date'])
    expect([r.total, r.rows.map((x) => [x.currency, x.cost])]).toEqual([2, [['EUR', 20], ['GBP', 10]]])
  })
  it('one currency: the report as before, and a market in pounds is said in pounds', async () => {
    const eur = await run(['IT', 'DE']), gbp = await run(['UK'])
    expect([eur.totals!.cost, eur.currencies, eur.columns.some((c) => c.id === 'currency')]).toEqual([20, ['EUR'], false])
    expect([gbp.totals!.cost, gbp.currency]).toEqual([10, 'GBP'])
  })
  it('the tiles tell one currency at a time, with its markets alone', async () => {
    const { reportSummary } = await import('./ads-report-summary.service.js'), sum = (currency?: string) => inside(() => reportSummary({ reportId: 'campaign', from: DAY, to: DAY, marketplaces: [], adProducts: [], search: null, groupBy: [], columns: [], sort: null, page: 1, compare: 'none', metrics: ['cost'], currency }))
    const eur = await sum(), gbp = await sum('GBP')
    expect([eur.currency, eur.metrics[0]!.current, eur.series[0]!.cost, gbp.currency, gbp.metrics[0]!.current]).toEqual(['EUR', 20, 20, 'GBP', 10])
  })
  it('the file has a line of totals for each currency', async () => {
    const { exportReport } = await import('./ads-report-export.service.js'), f = await inside(() => exportReport({ reportId: 'campaign', from: DAY, to: DAY, marketplaces: [], adProducts: [], search: null, groupBy: ['marketplace'], columns: ['cost'], sort: null }, 'csv'))
    expect(f.body.toString('utf8').split('\r\n')[0]).toContain('Currency')
    expect(f.manifest.currency).toBe('each line its own: EUR, GBP')
  })
  it('the business numbers: a market in pounds stands only in the lines by market', async () => {
    const { businessContext } = await import('./ads-business-context.service.js'), b = await inside(() => businessContext({ from: DAY, to: DAY, marketplaces: ['IT', 'DE', 'UK'] }))
    expect([b.currency, b.totals.adSpend, b.otherCurrency]).toEqual(['EUR', 20, ['UK']])
    expect(b.byMarket.map((m) => [m.marketplace, m.currency, m.adSpend]).sort()).toEqual([['DE', 'EUR', 10], ['IT', 'EUR', 10], ['UK', 'GBP', 10]])
  })
})
it('a market nobody knows keeps the currency of the report, and no strange code reaches the SQL', () => {
  const spec = { currency: 'EUR', marketCol: 'm' }, m = moneyFrom(spec, [{ market: 'IT', lines: 5 }, { market: "X'; DROP", lines: 1 }, { market: 'UK', lines: 9 }, { market: null, lines: 1 }], (x) => (x === 'UK' ? 'GBP' : null))
  expect([m.currencies, m.marketsOf('EUR'), m.sql]).toEqual([['GBP', 'EUR'], ['IT', "X'; DROP"], "CASE WHEN m = 'UK' THEN 'GBP' ELSE 'EUR' END"])
})
