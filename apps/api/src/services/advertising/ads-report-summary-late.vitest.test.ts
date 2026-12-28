/** The change of a report when the last days of a market have not come yet: they were counted as zero, and the page showed a drop. PGlite; every name is made up. */
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { changeOf } from '../agents/tools/ads-read.tools.js'
import { reportSummary } from './ads-report-summary.service.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const ALL = (() => true) as never, FROM = '2026-03-11', TO = '2026-03-20', day = (n: number) => new Date(Date.UTC(2026, 2, n))
const of = async (more: object = {}) => { const s = await inside(() => reportSummary({ reportId: 'campaign', from: FROM, to: TO, metrics: ['clicks'], ...more } as never, ALL)), m = s.metrics[0]!; return { current: m.current, ...(m.counted === undefined ? {} : { counted: m.counted }), previous: m.previous, pct: m.deltaPct, window: s.comparedWindow } }

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const db = database.client as any
    await db.campaign.create({ data: { id: 'late-c', name: 'Blue lamps', type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'IT', status: 'ENABLED', dailyBudget: 5, startDate: day(1), externalCampaignId: 'X-late' } })
    // Ten clicks on every day from 1 to 17 March; the last three days of the window have not come. A second campaign stopped on the 12th.
    for (let n = 1; n <= 17; n++) for (const id of n <= 12 ? ['X-late', 'X-old'] : ['X-late']) await db.amazonAdsDailyPerformance.create({ data: { profileId: 'P-IT', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', date: day(n), entityType: 'CAMPAIGN', entityId: id, impressions: 100, clicks: 10, costMicros: 1_000_000n, currencyCode: 'EUR', reportedAt: day(18) } })
  })
}, 180_000)
afterAll(async () => { await database?.close() })

it('🔴 the last days that have not come are left out on both sides, and the answer says how many', async () => {
  // 11 to 17 March against 1 to 7 March: 70 + 20 clicks against 140.
  expect(await of()).toEqual({ current: 90, previous: 140, pct: (90 - 140) / 140, window: { from: FROM, to: TO, todayLeftOut: false, lateDays: 3 } })
})
it('a window that is all there is compared whole', async () => {
  expect(await of({ from: '2026-03-08', to: '2026-03-14' })).toMatchObject({ current: 120, previous: 140, window: { from: '2026-03-08', to: '2026-03-14', todayLeftOut: false } })
})
it('🔴 numbers that begin inside the days before are no rise', async () => {
  // 5 to 11 March against 26 February to 4 March: only the last four days have both, 8 to 11 March against 1 to 4 March.
  expect(await of({ from: '2026-03-05', to: '2026-03-11' })).toEqual({ current: 140, counted: 80, previous: 80, pct: 0, window: { from: '2026-03-05', to: '2026-03-11', todayLeftOut: false, leftOut: [{ market: 'IT', days: 3 }] } })
})
it('no comparison: nothing is left out', async () => expect((await of({ compare: 'none' })).window).toBeNull())
it('🔴 Claude reads the same change as the page, and all days before beside it', async () => {
  const s = await inside(() => reportSummary({ reportId: 'campaign', from: FROM, to: TO, metrics: ['clicks'], wholeBefore: true } as never, ALL))
  expect(s.metrics[0]).toMatchObject({ current: 90, previous: 140, before: 200 })
  expect(changeOf(s)).toMatchObject({ clicksPct: -35.7, spendPct: null, notCounted: '3 day(s) of the window have no numbers yet, or their day before has none' })
})
