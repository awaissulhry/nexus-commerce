/**
 * The database is slow at the moment a change is saved. Nexus's copy and the queue row are written together or not at all: a
 * bid never reads 2¢ here while Amazon holds the full one and nothing is on its way. What was not saved is not counted as
 * sent, and the engine that wanted it asks again at its next look — also when the low-bid watch only tells.
 * The real mutation layer, engines, queue and worker on PGlite; Amazon is a map (test-support/low-bid-world.ts).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { amazonMock, atAmazon, closeWorld, db, dbMock, destinationMock, gateMock, hoursPass, inside, later, nexus, openWorld, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'

vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('../outbound-destination.js', (original) => destinationMock(original as never))
vi.mock('./ads-write-gate.js', (original) => gateMock(original as never))
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
vi.mock('./ads-engine-lock.js', async (original) => ({ ...(await original<object>()), guardLiveRun: async (_e: string, fn: () => Promise<unknown>) => ({ ran: true, value: await fn() }) }))
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async () => 0) }))
vi.mock('./ads-automation-state.service.js', async (original) => ({ ...(await original<object>()), getAutomationState: async () => ({ halted: false, autonomy: 'AUTO', degraded: false, haltReason: null }) }))

const stops = await import('./ads-bid-suppression.service.js')
const { NotSentError, bulkUpdateAdTargetBids, updateAdGroupWithSync, updateAdTargetWithSync, updateCampaignWithSync, updateProductAdWithSync } = await import('./ads-mutation.service.js')
const { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js')
const { runRankDefendOnce } = await import('../../jobs/ad-rank-defend.job.js')
const { runDaypartingOnce } = await import('../../jobs/ad-dayparting.job.js')
const { applyBudgetEnforcement } = await import('./ads-budget-enforce.service.js')
const { applyPacing } = await import('./ads-budget-pacing.service.js')
await import('./automation-action-handlers.js')
const { ACTION_HANDLERS } = (await import('../automation-rule.service.js')) as unknown as { ACTION_HANDLERS: Record<string, (...a: unknown[]) => Promise<{ ok: boolean; output?: unknown }>> }

const FLOORED = { g: 2, t1: 2, t2: 2 }, LOW = { g: [2, 40], t1: [2, 35], t2: [2, 60] }
const RULE_ID = 'c0123456789abcdefghijklmn'
const drain = () => inside(() => drainAdsSyncOnce(200))
/** The second bid of what follows finds no connection, however often it is tried. */
const secondBidNotSaved = () => { world.noTransaction = { after: 1, times: 3 } }
const schedule = (over: object) => inside(() => db().adSchedule.create({ data: { id: 's', campaignId: 'c', name: 's', enabled: true, timezone: 'UTC', windows: [], ...over } as never }))

vi.setConfig({ testTimeout: 60_000 })
beforeAll(openWorld, 180_000)
afterAll(closeWorld, 30_000)
beforeEach(async () => { vi.stubEnv('NEXUS_ENABLE_RANK_DEFEND', '1'); await resetWorld() })

describe('together or not at all', () => {
  const before = () => inside(async () => ({
    c: await db().campaign.findUniqueOrThrow({ where: { id: 'c' }, select: { dailyBudget: true, status: true, name: true } }),
    g: await db().adGroup.findUniqueOrThrow({ where: { id: 'g' }, select: { defaultBidCents: true, status: true, suppressedFromBidCents: true } }),
    t: await db().adTarget.findUniqueOrThrow({ where: { id: 't1' }, select: { bidCents: true, status: true, suppressedFromBidCents: true, baseBidFromCents: true } }),
    a: await db().adProductAd.findMany({ select: { status: true } }),
    queued: await db().outboundSyncQueue.count(), typed: await db().adMutation.count(), logged: await db().advertisingActionLog.count(),
  }))
  const WRITES: Array<[string, () => Promise<unknown>]> = [
    ['a keyword bid with its memories', () => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents: 2 }, actor: 'automation:x', force: true, remember: { suppressedFromBidCents: 35, baseBidFromCents: 30 } })],
    ['a bid that expects the one it saw', () => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents: 44 }, actor: 'user:u-1', manual: true, expected: { bidCents: 35 } })],
    ['a default bid', () => updateAdGroupWithSync({ adGroupId: 'g', patch: { defaultBidCents: 2 }, actor: 'automation:x', force: true })],
    ['a budget', () => updateCampaignWithSync({ campaignId: 'c', patch: { dailyBudget: 33 }, actor: 'automation:x' })],
    ['a campaign status', () => updateCampaignWithSync({ campaignId: 'c', patch: { status: 'PAUSED' }, actor: 'user:u-1', manual: true })],
    ['a product ad status', () => updateProductAdWithSync({ productAdId: 'pa', status: 'PAUSED', actor: 'user:u-1', manual: true })],
  ]
  for (const atEnd of [false, true]) {
    for (const [what, write] of WRITES) {
      it(`${what}, ${atEnd ? 'out of time after its last statement' : 'no connection'}: nothing is changed, nothing is queued, and the caller hears it`, async () => {
        await inside(() => db().adProductAd.create({ data: { id: 'pa', adGroupId: 'g', asin: 'B000TEST01', externalAdId: 'X-pa' } as never }))
        const was = await before()
        world.noTransaction = { after: 0, times: atEnd ? 1 : 3, atEnd }
        await expect(inside(write)).rejects.toThrow(NotSentError)
        expect(await before()).toEqual(was)
        await inside(write)
        expect((await before()).queued).toBe(was.queued + 1)
      })
    }
  }

  it('no connection twice, then one: sent once', async () => {
    world.noTransaction = { after: 0, times: 2 }
    expect(await inside(() => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents: 44 }, actor: 'automation:x', applyImmediately: true }))).toMatchObject({ ok: true, outboundQueueId: expect.any(String) })
    await drain()
    expect(world.sent).toEqual([{ id: 'X-t1', cents: 44 }])
  })

  it('an expected value that moved is still refused as before, with nothing queued', async () => {
    const r = inside(() => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents: 44 }, actor: 'user:u-1', manual: true, expected: { bidCents: 34 } }))
    expect(await r).toMatchObject({ ok: false, outboundQueueId: null })
    expect(await inside(() => db().outboundSyncQueue.count())).toBe(0)
  })

  it('one bid of many: the others are sent, and that one is a failed one that says "not sent"', async () => {
    secondBidNotSaved()
    const out = await inside(() => bulkUpdateAdTargetBids({ entries: [{ adTargetId: 't1', bidCents: 44 }, { adTargetId: 't2', bidCents: 55 }], actor: 'automation:x', applyImmediately: true }))
    expect(out).toMatchObject({ applied: 1, failed: 1, outcomes: [{ ok: true }, { ok: false, error: expect.stringMatching(/^not sent: /) }] })
    await drain()
    expect(atAmazon()).toEqual({ g: 40, t1: 44, t2: 60 })
  })

  it('a budget the pacing could not save, or was refused, is not counted as applied', async () => {
    world.noTransaction = { after: 0, times: 3 }
    expect(await inside(() => applyPacing({ changes: [{ campaignId: 'c', proposedBudgetCents: 3_300 }, { campaignId: 'gone', proposedBudgetCents: 3_300 }] }))).toEqual({ applied: 0 })
  })
})

describe('on the way down: the owner of the stop asks again at its next look', () => {
  /** One bid of the stop is not saved: here and at Amazon it is still the full one, and remembered. */
  const oneLeft = async (stop: () => Promise<unknown>) => {
    secondBidNotSaved()
    await stop(); await drain()
    expect(atAmazon()).toEqual({ ...FLOORED, t1: 35 })
    expect(await nexus()).toMatchObject({ ...LOW, stop: 'on', t1: [35, 35] })
  }
  const allLow = async () => { expect(atAmazon()).toEqual(FLOORED); expect(await nexus()).toMatchObject({ ...LOW, stop: 'on' }) }

  it('an hourly plan in its low hour, once and no more; it counts only what it wrote', async () => {
    await inside(() => db().rankTarget.create({ data: { key: 'min', name: 'min', placement: 'PLACEMENT_TOP', pause: true, floorBidCents: 2 } as never }))
    await schedule({ defaultTargetKey: 'min' })
    await oneLeft(async () => { expect((await inside(() => runRankDefendOnce())).writes.suppress).toBe(2) })
    expect((await inside(() => runRankDefendOnce())).writes.suppress).toBe(1); await drain()
    await allLow()
    expect((await inside(() => runRankDefendOnce())).writes.suppress).toBe(0)
  })

  it('"base bid low" of an hourly plan', async () => {
    await inside(() => db().rankTarget.create({ data: { key: 'low', name: 'low', placement: 'PLACEMENT_TOP', biasPct: 0, bidMode: 'suppress' } as never }))
    await schedule({ defaultTargetKey: 'low' })
    await oneLeft(() => inside(() => runRankDefendOnce()))
    await inside(() => runRankDefendOnce()); await drain(); await allLow()
  })

  it('a classic schedule whose window is closed', async () => {
    await schedule({ windows: [{ startHour: 0, endHour: 0 }] })
    await oneLeft(() => inside(() => runDaypartingOnce()))
    await inside(() => runDaypartingOnce()); await drain(); await allLow()
  })

  it('a budget stop, on the campaign and on one ad group', async () => {
    const month = new Date().toISOString().slice(0, 7), BUDGET = 'automation:budget-manager-cron'
    await inside(async () => {
      await db().adBudgetPlan.create({ data: { marketplace: 'IT', month, monthlyBudgetCents: 100, stopOverSpend: true } as never })
      await db().amazonAdsDailyPerformance.create({ data: { profileId: 'P', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', entityType: 'CAMPAIGN', entityId: 'X-c', localEntityId: 'c', date: new Date(`${month}-01T00:00:00Z`), costMicros: 5_000_000n, currencyCode: 'EUR', reportRunId: 'r-saved', reportedAt: new Date() } as never })
    })
    const run = () => inside(() => applyBudgetEnforcement({ dryRun: false, actor: BUDGET }))
    await oneLeft(run)
    await run(); await drain(); await allLow()
    await inside(async () => { await db().adBudgetPlan.deleteMany({}); await db().amazonAdsDailyPerformance.deleteMany({}) })
  })

  it('a rule\'s low hours', async () => {
    const pause = () => inside(() => ACTION_HANDLERS.dayparting_apply!({ type: 'dayparting_apply', timezone: 'UTC', campaignIds: ['c'], windows: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '00:00', end: '00:00', adj: 'pause' })) }, {}, { ruleId: RULE_ID, dryRun: false }))
    await oneLeft(pause)
    expect(await pause()).toMatchObject({ output: { changed: 1, bidsMoved: 1 } }); await drain(); await allLow()
    expect(await pause()).toMatchObject({ output: { changed: 0 } })
  })

  it('whoever stops it once more — the stock check on every run, a person who presses Stop again — finishes their own stop, not another\'s', async () => {
    for (const actor of ['automation:retail-guard', 'user:u-1'] as const) {
      await resetWorld()
      await oneLeft(() => inside(() => stops.suppressCampaignBids('c', { actor })))
      expect(await inside(() => stops.finishStop('c', { actor: 'automation:rank-defend-s' }))).toBe(0)
      expect(await inside(() => stops.suppressCampaignBids('c', { actor }))).toBe(1); await drain(); await allLow()
      expect(await inside(() => stops.suppressCampaignBids('c', { actor }))).toBe(0)
    }
  })

  it('a low bid Amazon had no time for is finished too, and a campaign with every bid low is not listed', async () => {
    await inside(() => stops.suppressCampaignBids('c', { actor: 'automation:retail-guard' }))
    world.refuses.set('X-t1', 'HTTP 503'); await drain()
    for (let i = 0; i < 4; i++) { await later(0); await drain() }
    await later(7); await drain()
    world.refuses.clear(); await hoursPass(1); await inside(() => stops.finishStop('c', { actor: 'automation:retail-guard' })); await drain()
    expect(atAmazon()).toEqual(FLOORED)
    expect(await inside(() => stops.stopsLeftOpen(['c']))).toEqual(new Set())
  })
})

describe('a classic multiplier', () => {
  it('one bid of the window is not saved: the next run goes on with it, and the others are not multiplied twice', async () => {
    await schedule({ windows: [{ startHour: 0, endHour: 24, bidMultiplierPct: 50 }] })
    secondBidNotSaved()
    await inside(() => runDaypartingOnce()); await drain()
    expect(atAmazon()).toEqual({ g: 40, t1: 53, t2: 60 })
    for (let i = 0; i < 2; i++) { await inside(() => runDaypartingOnce()); await drain() }
    expect(atAmazon()).toEqual({ g: 40, t1: 53, t2: 90 })
    expect(world.sent.filter((s) => s.id === 'X-t1')).toHaveLength(1)
    await inside(() => db().adSchedule.update({ where: { id: 's' }, data: { windows: [{ startHour: 0, endHour: 24 }] as never } })); await inside(() => runDaypartingOnce()); await drain()
    expect(atAmazon()).toEqual({ g: 40, t1: 35, t2: 60 })
  })
})
