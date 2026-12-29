/**
 * ONE BRAIN AB-6 — budget enforcement's PACING leaves a daily budget a product's brain owns (or the Owner holds), while its
 * stop over spend (a safety owner's floor) still lands there. Real PostgreSQL with the production schema (PGlite), one
 * business; the brain's holders and the budget write are stand-ins, so nothing is queued. Values are made up.
 *   held     a live run paces the other campaign only; the held one keeps its budget; the floor lands on both; counted
 *   today    nothing enrolled: both paced, exactly as before
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
const h = vi.hoisted(() => ({
  update: vi.fn(async (_args: { campaignId: string }) => ({ ok: true, outboundQueueId: 'q1', actionLogId: 'l1' })),
  suppress: vi.fn(async (_id: string, _opts: Record<string, unknown>) => 2),
  restore: vi.fn(async () => 0),
  campaignLeverOwners: vi.fn(),
  anyBrainEnrolled: vi.fn(),
}))
vi.mock('./ads-mutation.service.js', async (importOriginal) => ({ ...(await importOriginal<object>()), updateCampaignWithSync: h.update }))
vi.mock('./ads-bid-suppression.service.js', async (importOriginal) => ({ ...(await importOriginal<object>()), suppressCampaignBids: h.suppress, restoreCampaignBids: h.restore }))
vi.mock('./brain/lever-owners.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  campaignLeverOwners: (...a: unknown[]) => h.campaignLeverOwners(...a),
  anyBrainEnrolled: (...a: unknown[]) => h.anyBrainEnrolled(...a),
}))

import { applyBudgetEnforcement } from './ads-budget-enforce.service.js'

const W = 'ab6_pacing_alpha'
const inW = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: W, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const now = new Date()
const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`
const firstDay = new Date(`${month}-01T00:00:00Z`)
const ids = { gale: '', misano: '' }
const OWNED = { kind: 'owned', productId: 'gale', market: 'IT', why: 'AUTO by the Owner\'s product override' }

beforeAll(async () => {
  database = await formulaDatabase()
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
  await database.db.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, CURRENT_TIMESTAMP)`, [W])
  await inW(async () => {
    const c = database.client
    const camp = (name: string) => c.campaign.create({ data: { name, type: 'SP', marketplace: 'IT', dailyBudget: '10.00', startDate: new Date('2026-01-01T00:00:00Z'), status: 'ENABLED' } as never })
    ids.gale = (await camp('Test GALE exact')).id
    ids.misano = (await camp('Test MISANO exact')).id
    // A €100 month already €90 spent on the 1st: the pace runs far over, so pacing cuts both, and Stop Over Spend floors them.
    await c.adBudgetPlan.create({ data: { marketplace: 'IT', month, monthlyBudgetCents: 10_000, autoPacing: true, stopOverSpend: true } as never })
    for (const [id, cents] of [[ids.gale, 6_000], [ids.misano, 6_000]] as const) {
      await c.amazonAdsDailyPerformance.create({ data: {
        profileId: 'P-TEST', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', date: firstDay, entityType: 'CAMPAIGN', entityId: `EXT-${id}`,
        localEntityId: id, costMicros: BigInt(cents) * 10_000n, currencyCode: 'EUR', reportRunId: 'RUN-TEST', reportedAt: new Date(),
      } as never })
    }
    await c.adsAutomationState.create({ data: { autonomy: 'AUTO' } as never })
  })
}, 120_000)
afterAll(async () => { vi.unstubAllEnvs(); await database?.close() }, 30_000)

beforeEach(() => {
  vi.stubEnv('NEXUS_BID_BRAIN_MODE', 'live')
  h.update.mockClear(); h.suppress.mockClear(); h.restore.mockClear()
  h.anyBrainEnrolled.mockReset().mockResolvedValue(true)
  h.campaignLeverOwners.mockReset().mockResolvedValue(new Map())
})

describe('AB-6 — budget enforcement\'s pacing leaves a held daily budget; its stop does not', () => {
  it('nothing enrolled (production today): both campaigns paced as before', async () => {
    h.anyBrainEnrolled.mockResolvedValue(false)
    const run = await inW(() => applyBudgetEnforcement({ month, dryRun: false, actor: 'automation:budget-manager-cron' }))
    expect(new Set(h.update.mock.calls.map(([a]) => a.campaignId))).toEqual(new Set([ids.gale, ids.misano]))
    expect(run).not.toHaveProperty('leverHeld')
  })

  it('a held budget is not paced, the other is; the floor (the safety stop) lands on both; counted', async () => {
    h.campaignLeverOwners.mockImplementation(async (campaignIds: string[]) => new Map(campaignIds.filter((id) => id === ids.gale).map((id) => [id, { campaignId: id, name: 'Test GALE exact', market: 'IT', levers: { budgets: OWNED } }])))
    const run = await inW(() => applyBudgetEnforcement({ month, dryRun: false, actor: 'automation:budget-manager-cron' }))
    expect(h.update.mock.calls.map(([a]) => a.campaignId)).toEqual([ids.misano])
    expect(new Set(h.suppress.mock.calls.map(([id]) => id))).toEqual(new Set([ids.gale, ids.misano]))
    expect(run).toMatchObject({ budgetApplied: 1, suppressed: 2, leverHeld: { productBrain: { budgets: 1 } } })
    expect(h.campaignLeverOwners).toHaveBeenCalledTimes(1)
  })

  it('a cut that waits for a person\'s change holds the raises of the same day\'s split: never the raise alone', async () => {
    h.anyBrainEnrolled.mockResolvedValue(false)
    const c = database.client
    await inW(async () => {
      // €99,000 of a €100,000 month is spent, half by each: gale comes down from €5,000 a day, misano goes up from €1.
      await c.adBudgetPlan.updateMany({ data: { monthlyBudgetCents: 10_000_000 } }); await c.amazonAdsDailyPerformance.updateMany({ data: { costMicros: 4_950_000n * 10_000n } })
      await c.campaign.update({ where: { id: ids.gale }, data: { dailyBudget: '5000.00' } }); await c.campaign.update({ where: { id: ids.misano }, data: { dailyBudget: '1.00' } })
      const row = await c.outboundSyncQueue.create({ data: { targetChannel: 'AMAZON', syncStatus: 'PENDING', syncType: 'AD_BUDGET_UPDATE', payload: { manual: true, actor: 'user:u1' } } as never })
      await c.adMutation.create({ data: { entityType: 'CAMPAIGN', entityId: ids.gale, field: 'dailyBudget', intendedValue: '400', previousValue: '10', state: 'PENDING', actor: 'user:u1', outboundQueueId: row.id, idempotencyKey: 'k1' } as never })
    })
    const live = () => inW(() => applyBudgetEnforcement({ month, dryRun: false, actor: 'automation:budget-manager-cron' }))
    h.update.mockResolvedValueOnce({ ok: false, error: 'not sent: a person\'s change is on its way, and nothing automatic replaces it. It is looked at again after it arrived.' } as never)
    await live()
    expect(h.update.mock.calls.map(([a]) => a.campaignId)).toEqual([ids.gale]) // the cut was asked, the raise was not
    h.update.mockClear(); await inW(() => c.adMutation.updateMany({ data: { state: 'CONFIRMED' } }))
    await live()
    expect(new Set(h.update.mock.calls.map(([a]) => a.campaignId))).toEqual(new Set([ids.gale, ids.misano]))
  })

  it('a stop that ends in a low hour of the hourly plan waits for that hour to end, but not where the brain holds the bids: the plan lowers nothing there', async () => {
    const c = database.client, BY = 'automation:budget-manager-cron'
    for (const [name, value] of [['NEXUS_AMAZON_ADS_MODE', 'live'], ['NEXUS_PROCESS_ROLE', 'scheduler'], ['NEXUS_ENABLE_AMAZON_ADS_CRON', '1'], ['NEXUS_ENABLE_RANK_DEFEND', '1']] as const) vi.stubEnv(name, value)
    h.campaignLeverOwners.mockImplementation(async (campaignIds: string[]) => new Map(campaignIds.filter((id) => id === ids.gale).map((id) => [id, { campaignId: id, name: 'Test GALE exact', market: 'IT', levers: { adGroupBids: OWNED } }])))
    await inW(async () => {
      await c.adBudgetPlan.updateMany({ data: { monthlyBudgetCents: 100_000_000, autoPacing: false } })
      await c.rankTarget.create({ data: { key: 'min', name: 'Low', placement: 'PLACEMENT_TOP', biasPct: 0, pause: true } as never })
      for (const campaignId of [ids.gale, ids.misano]) {
        await c.campaign.update({ where: { id: campaignId }, data: { bidsSuppressedAt: new Date(), bidsSuppressedBy: BY, bidsSuppressedFloorCents: 2 } })
        await c.adSchedule.create({ data: { campaignId, name: 'Low all week', windows: [], defaultTargetKey: 'min', enabled: true, lastEvaluatedAt: new Date() } as never })
      }
    })
    const live = async () => { h.restore.mockClear(); await inW(() => applyBudgetEnforcement({ month, dryRun: false, actor: BY })); return h.restore.mock.calls.map((a) => (a as unknown[])[0]) }
    expect(await live()).toEqual([ids.gale])
    // The hourly job has not looked at it for more than an hour: nothing keeps the bids low, also not a level for the whole week.
    await inW(() => c.adSchedule.updateMany({ data: { lastEvaluatedAt: new Date(Date.now() - 61 * 60_000) } }))
    expect(new Set(await live())).toEqual(new Set([ids.gale, ids.misano]))
  })

  it('a dry run reads nothing', async () => {
    await inW(() => applyBudgetEnforcement({ month, dryRun: true }))
    expect(h.campaignLeverOwners).not.toHaveBeenCalled()
  })
})
