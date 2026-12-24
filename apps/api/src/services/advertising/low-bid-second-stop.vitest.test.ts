/**
 * A second stop is kept, not dropped: a person's stop at night outlives the hourly plan's, the budget stop is in force the
 * moment the plan's ends, and each owner lifts its own. And the Undo of a give-back says what it would do instead of
 * leaving a low bid with nothing to go back to. The real services, hourly loop, queue and worker on PGlite; Amazon is a map
 * (test-support/low-bid-world.ts).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { amazonMock, atAmazon, closeWorld, db, dbMock, destinationMock, gateMock, inside, nexus, openWorld, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'

vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('../outbound-destination.js', (original) => destinationMock(original as never))
vi.mock('./ads-write-gate.js', (original) => gateMock(original as never))
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async () => 0) }))
vi.mock('./ads-engine-lock.js', async (original) => ({ ...(await original<object>()), guardLiveRun: async (_e: string, fn: () => Promise<unknown>) => ({ ran: true, value: await fn() }) }))
vi.mock('./ads-automation-state.service.js', async (original) => ({ ...(await original<object>()), getAutomationState: async () => ({ autonomy: 'AUTO', halted: false, degraded: false, haltReason: null }) }))

const stops = await import('./ads-bid-suppression.service.js')
const { runRankDefendOnce } = await import('../../jobs/ad-rank-defend.job.js')
const { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js')
const { computeBudgetEnforcement, applyBudgetEnforcement } = await import('./ads-budget-enforce.service.js')
const { releasePlanCampaigns } = await import('./rank-release.service.js')
const { rollbackByActionLogId, previewRollbackOfAction, GIVE_BACK_NOT_UNDONE } = await import('./rollback.service.js')
const { listChanges } = await import('./ads-changes.service.js')

const RANK = 'automation:rank-defend-s' as const
const PERSON = 'user:budget-manager' as const
const BUDGET = 'automation:budget-manager-cron' as const
const drain = () => inside(() => drainAdsSyncOnce(200))
const plan = async (key: 'min' | 'hold') => { await inside(() => db().adSchedule.update({ where: { id: 's' }, data: { defaultTargetKey: key } })); await inside(() => runRankDefendOnce()); await drain() }
const holds = () => inside(async () => (await db().bidHold.findMany({ where: { endedAt: null } })).map((h) => h.by))
const FULL = { g: 40, t1: 35, t2: 60 }
const FLOORED = { g: 2, t1: 2, t2: 2 }

vi.setConfig({ testTimeout: 60_000 })
beforeAll(openWorld, 180_000)
afterAll(closeWorld, 30_000)
beforeEach(async () => {
  await resetWorld()
  await inside(async () => {
    await db().rankTarget.create({ data: { key: 'min', name: 'min', placement: 'PLACEMENT_TOP', pause: true, floorBidCents: 5 } as never })
    await db().rankTarget.create({ data: { key: 'hold', name: 'hold', placement: 'PLACEMENT_TOP', biasPct: 0 } as never })
    await db().adSchedule.create({ data: { id: 's', campaignId: 'c', name: 's', enabled: true, timezone: 'UTC', windows: [], defaultTargetKey: 'min' } as never })
  })
})

describe('a person stops a campaign that is low already', () => {
  it('the stop is kept, its lower bid is in force at once, and the plan\'s morning does not lift it; Restore does', async () => {
    await plan('min')
    expect(atAmazon()).toEqual({ g: 5, t1: 5, t2: 5 })
    await inside(() => stops.suppressCampaignBids('c', { actor: PERSON, reason: 'stop' })); await drain()
    expect(atAmazon()).toEqual(FLOORED)
    expect(await holds()).toEqual([PERSON])
    await inside(() => stops.suppressCampaignBids('c', { actor: PERSON, reason: 'stop' })) // pressed twice
    expect(await holds()).toEqual([PERSON])
    await plan('min') // the plan's own hour goes on
    expect(atAmazon()).toEqual(FLOORED)

    await plan('hold')
    expect(atAmazon()).toEqual(FLOORED)
    expect(await nexus()).toMatchObject({ stop: 'on', by: PERSON, t1: [2, 35] })
    expect(await holds()).toEqual([])
    await plan('hold')
    expect(atAmazon()).toEqual(FLOORED)

    await inside(() => stops.restoreCampaignBids('c', { actor: PERSON, manual: true })); await drain()
    expect(atAmazon()).toEqual(FULL)
    expect(await nexus()).toMatchObject({ stop: 'none', t1: [35, null] })
  })

  it('taken back at night: only the person\'s stop ends, and the plan\'s stays; the morning gives the bids back', async () => {
    await plan('min')
    await inside(() => stops.suppressCampaignBids('c', { actor: 'user:u-1' }))
    expect(await inside(() => stops.endPersonsStopHolds('c', 'user:u-1'))).toBe(1)
    expect(await nexus()).toMatchObject({ stop: 'on', by: RANK })
    await plan('hold')
    expect(atAmazon()).toEqual(FULL)
  })

  it('two stops at the same moment: one takes the mark, the other is kept', async () => {
    await inside(() => Promise.all([stops.suppressCampaignBids('c', { actor: PERSON }), stops.suppressCampaignBids('c', { actor: BUDGET })])); await drain()
    const by = (await nexus()).by
    expect([by, ...(await holds())].sort()).toEqual([BUDGET, PERSON])
    expect(atAmazon()).toEqual(FLOORED)
    expect(await nexus()).toMatchObject({ g: [2, 40], t1: [2, 35], t2: [2, 60] })
  })
})

describe('the budget stop over the hourly plan\'s low hour', () => {
  const month = new Date().toISOString().slice(0, 7)
  beforeEach(async () => {
    await inside(async () => {
      await db().adBudgetPlan.deleteMany({}); await db().amazonAdsDailyPerformance.deleteMany({})
      await db().adBudgetPlan.create({ data: { marketplace: 'IT', month, monthlyBudgetCents: 1_000, stopOverSpend: true, autoPacing: false } as never })
      await db().amazonAdsDailyPerformance.create({ data: { profileId: 'P', marketplace: 'IT', entityType: 'CAMPAIGN', entityId: 'X-c', localEntityId: 'c', date: new Date(`${month}-01T00:00:00Z`), costMicros: 50_000_000n, currencyCode: 'EUR', reportedAt: new Date(), reportRunId: 'run-1', adProduct: 'SPONSORED_PRODUCTS' } as never })
    })
  })
  const enforce = async () => { const r = await inside(() => applyBudgetEnforcement({ dryRun: false, actor: BUDGET })); await drain(); return r }

  it('the cap reached at night: declared then, in force when the plan\'s hour ends, given back when the cap is raised', async () => {
    await plan('min')
    expect(await enforce()).toMatchObject({ suppressed: 1 })
    expect(await holds()).toEqual([BUDGET])
    expect(await enforce()).toMatchObject({ suppressed: 0, restored: 0 })
    await plan('hold')
    expect(atAmazon()).toEqual(FLOORED)
    expect((await nexus()).by).toBe(BUDGET)
    await inside(() => db().adBudgetPlan.updateMany({ data: { monthlyBudgetCents: 100_000 } }))
    expect(await enforce()).toMatchObject({ restored: 1 })
    expect(atAmazon()).toEqual(FULL)
  })

  it('the cap raised while the plan is low: its stop ends, the plan\'s bids stay low', async () => {
    await plan('min'); await enforce()
    await inside(() => db().adBudgetPlan.updateMany({ data: { monthlyBudgetCents: 100_000 } }))
    expect((await inside(() => computeBudgetEnforcement())).plans[0]!.campaigns[0]).toMatchObject({ restore: true, suppress: false })
    await enforce()
    expect(await holds()).toEqual([])
    expect(await nexus()).toMatchObject({ stop: 'on', by: RANK })
  })
})

describe('a product rank plan is switched off, or loses a campaign', () => {
  it('what it lowered comes back at once; a campaign a schedule holds now is left to the schedule', async () => {
    const byPlan = 'automation:rank-plan-p1' as const
    await inside(() => db().adSchedule.update({ where: { id: 's' }, data: { enabled: false } }))
    await inside(() => stops.suppressCampaignBids('c', { actor: byPlan })); await drain()
    const release = (out?: string[]) => inside(() => releasePlanCampaigns({ id: 'p1', productId: 'none', marketplace: 'IT' }, 'test', out))
    expect(await release(['other'])).toMatchObject({ restored: 0 })
    await inside(() => db().adSchedule.update({ where: { id: 's' }, data: { enabled: true } }))
    expect(await release()).toMatchObject({ restored: 0 })
    await inside(() => db().adSchedule.update({ where: { id: 's' }, data: { enabled: false } }))
    expect(await release(['c'])).toMatchObject({ restored: 1, writes: 3 }); await drain()
    expect(atAmazon()).toEqual(FULL)
  })
})

describe('Undo of a give-back', () => {
  it('is refused with the reason and what to do instead; nothing moves, and the change feed offers no Undo', async () => {
    await inside(() => stops.suppressCampaignBids('c', { actor: RANK, changeSetId: 'cs-1' })); await drain()
    await inside(() => stops.restoreCampaignBids('c', { actor: RANK, changeSetId: 'cs-2' })); await drain()
    const log = await inside(() => db().advertisingActionLog.findFirstOrThrow({ where: { entityId: 't1', executionId: 'cs-2' } }))
    expect(await inside(() => previewRollbackOfAction(log.id))).toMatchObject({ eligible: false, reason: expect.stringContaining(GIVE_BACK_NOT_UNDONE) })
    const r = await inside(() => rollbackByActionLogId({ actionLogId: log.id, actor: 'user:u-1', reason: 'undo', manual: true }))
    expect(r).toMatchObject({ reversed: 0, skipped: 3, nothingToUndo: true, reason: expect.stringContaining(GIVE_BACK_NOT_UNDONE) })
    await drain()
    expect(atAmazon()).toEqual(FULL)
    const feed = await inside(() => listChanges({ entityId: 't1', from: new Date(Date.now() - 3_600_000) }))
    expect(feed.items.filter((i) => i.field === 'bid' && i.newValue === '35').map((i) => i.undoable)).toEqual([false])
  })
})
