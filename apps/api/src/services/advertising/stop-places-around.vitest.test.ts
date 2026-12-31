/**
 * What stands around a stop's percents: a campaign that leaves the bid brain in the middle of it, an hourly plan that may not write, an hour without a percent, a
 * change at Amazon itself, an answer that never came, a refusal for good, a copy, Claude's own tool. The real stops, door, jobs, queue and worker on PGlite; Amazon is a map
 * (test-support/low-bid-world.ts). Random sequences of all of it: stop-places-gate.vitest.test.ts. Made-up names and amounts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { OPEN, amazonMock, atAmazon, closeWorld, db, dbMock, gateMock, inside, later, openWorld, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'
vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('./ads-write-gate.js', (original) => gateMock(original as never))
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
const told = vi.hoisted(() => [] as string[])
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async (n: { type: string; body: string }) => { told.push(`${n.type}: ${n.body}`); return 1 }) }))
const engine = vi.hoisted(() => ({ off: false }))
vi.mock('./ads-engine-lock.js', async (original) => ({ ...(await original<object>()), engineLockHeld: async () => ({ held: false }), guardLiveRun: async (_e: string, fn: () => Promise<unknown>) => (engine.off ? { ran: false, reason: 'Hourly bid plans is switched off for this business' } : { ran: true, value: await fn() }), liveRunRefusal: async () => (engine.off ? 'Hourly bid plans is switched off for this business' : null) }))
const dial = vi.hoisted(() => ({ autonomy: 'AUTO' }))
vi.mock('./ads-automation-state.service.js', async (original) => ({ ...(await original<object>()), getAutomationState: async () => ({ autonomy: dial.autonomy, halted: false, degraded: false, haltReason: null }) }))

const { runRankDefendCron } = await import('../../jobs/ad-rank-defend.job.js'), { runLowBidWatchOnce } = await import('../../jobs/ads-low-bid-watch.job.js'), { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js')
const { restoreCampaignBids, suppressCampaignBids } = await import('./ads-bid-suppression.service.js'), { updatePlacementBidding } = await import('./ads-create.service.js'), { placesAfter } = await import('./stop-places.js'), { getTool } = await import('../agents/tool-registry.js'), { SET_PLACEMENTS_UNDO } = await import('../agents/tools/ads-change.tools.js')
const { giveBackPlan } = await import('./bid-brain/enrollment.js'), { putBack } = await import('../agents/tools/ads-bid-brain-enrollment.tools.js')

type Lanes = Record<string, number>
const T = 'PLACEMENT_TOP', R = 'PLACEMENT_REST_OF_SEARCH', P = 'PLACEMENT_PRODUCT_PAGE', KIM = 'user:kim' as const, BUDGET = 'automation:budget-manager-cron' as const
const list = (l: Lanes) => Object.entries(l).map(([placement, percentage]) => ({ placement, percentage })), map = (l: ReadonlyArray<{ placement: string; percentage: number }> = []): Lanes => Object.fromEntries([...l].filter((x) => x.percentage > 0).map((x) => [x.placement, x.percentage]).sort())
const amazon = () => map(world.lanes.get('X-c')), campaign = () => inside(() => db().campaign.findUniqueOrThrow({ where: { id: 'c' } })), memory = async () => (await campaign()).suppressedFromPlacements
const have = async (l: Lanes) => { world.lanes.set('X-c', list(l)); await inside(() => db().campaign.update({ where: { id: 'c' }, data: { dynamicBidding: { strategy: 'LEGACY_FOR_SALES', placementBidding: list(l) } } })) }
const drain = () => inside(() => drainAdsSyncOnce(200)), watch = async () => { const line = await inside(() => runLowBidWatchOnce()); await drain(); return line }
const stop = async (actor: string = BUDGET, over: object = {}) => { await inside(() => suppressCampaignBids('c', { actor: actor as never, reason: 'test', ...over })); await drain() }
const end = async (actor: string = BUDGET, over: object = {}) => { await inside(() => restoreCampaignBids('c', { actor: actor as never, reason: 'test', ...over })); await drain() }
vi.setConfig({ testTimeout: 60_000 })
beforeAll(async () => { await openWorld(); await inside(() => db().amazonAdsConnection.create({ data: { profileId: 'P-TEST', marketplace: 'IT', region: 'EU', isActive: true, accountLabel: 'Test' } as never })) }, 180_000)
afterAll(closeWorld, 30_000)
beforeEach(async () => { await resetWorld(); world.gate = () => OPEN; engine.off = false; dial.autonomy = 'AUTO'; told.length = 0 })

/** The campaign has just left the brain in the middle of a stop: the brain had set 0 % and kept `had` (its own list, without `since`). */
const leftBrainInStop = async (had: Lanes) => { await have({}); await stop(); await inside(() => db().campaign.update({ where: { id: 'c' }, data: { suppressedFromPlacements: list(had) as never } })) }
const giveBack = (snapshot: Lanes) => inside(async () => {
  const s = { takenAt: '2026-12-01T00:00:00.000Z', adGroups: [{ id: 'g', defaultBidCents: 40 }], targets: [{ id: 't1', bidCents: 35 }, { id: 't2', bidCents: 60 }], placements: list(snapshot) }
  return putBack('c', await giveBackPlan('c', s), { actor: KIM, reason: 'test', changeSetId: 'cs', manual: true, confirmOwnLimits: false })
})
describe('op give-back in the middle of a stop', () => {
  it('the campaign had NO percent when it went LIVE; the plan under the brain had top 300', async () => {
    await leftBrainInStop({ [T]: 300, [P]: 200 }); const r = await giveBack({}); await watch(); await end(); await watch()
    expect(r).toBeTruthy(); expect({ amazon: amazon(), bids: atAmazon() }).toEqual({ amazon: {}, bids: { g: 40, t1: 35, t2: 60 } })
  })
  it('it had top 50 only', async () => { await leftBrainInStop({ [T]: 300, [P]: 200 }); await giveBack({ [T]: 50 }); await watch(); await end(); await watch(); expect(amazon()).toEqual({ [T]: 50 }) })
  it('it had top 50 and product pages 0, in words', async () => { await leftBrainInStop({ [T]: 300, [P]: 200 }); await giveBack({ [T]: 50, [P]: 0, [R]: 0 }); await watch(); await end(); await watch(); expect(amazon()).toEqual({ [T]: 50 }) })
  it('no stop: the same give-back', async () => { await have({ [T]: 300, [P]: 200 }); await giveBack({ [T]: 50 }); await drain(); await watch(); expect(amazon()).toEqual({ [T]: 50 }) })
})

describe('it has just left the brain, and somebody changes one place', () => {
  it('🔴 Claude sets top of search to 50: product pages keep the 200 that come back', async () => {
    const tool = getTool('set-placement-multipliers')! as unknown as { handler: (a: object, c: object) => Promise<{ preview: { current: object; proposed: Record<string, number | null> } }> }
    await leftBrainInStop({ [T]: 300, [P]: 200 }); const { preview } = await inside(() => tool.handler({ campaignId: 'c', topOfSearchPct: 50, why: 'test' }, {})); expect(preview).toMatchObject({ current: { topOfSearchPct: 300, productPagesPct: 200 }, proposed: { topOfSearchPct: 50, productPagesPct: 200 } })
    await inside(() => updatePlacementBidding({ campaignId: 'c', adjustments: list({ [T]: 50, [P]: 200 }), undo: true, actor: KIM, manual: true, reason: 'as the tool sends it' })); await end(); await watch(); expect(amazon()).toEqual({ [T]: 50, [P]: 200 })
  })
  it('🔴 what waits is noted at the hand-over itself, not at the next look', async () => {
    const { giveBackStopMemory } = await import('./bid-brain/stop-memory.js'); await leftBrainInStop({ [T]: 300 }); expect(await inside(() => giveBackStopMemory('c', { actor: KIM, reason: 'test', manual: true }))).toMatchObject({ sent: 0, owed: true, waits: true }); expect(await memory()).toEqual([expect.objectContaining({ placement: T, percentage: 300, since: expect.any(String) })]); await end(); expect(amazon()).toEqual({ [T]: 300 })
  })
})

describe('the plan that does not run', () => {
  const target = (key: string, over: object = {}) => inside(() => db().rankTarget.create({ data: { key, name: key, placement: T, biasPct: null, ...over } as never }))
  const plan = (key: string) => inside(() => db().adSchedule.create({ data: { id: 's', campaignId: 'c', name: 's', enabled: true, timezone: 'UTC', windows: [] as never, defaultTargetKey: key } as never }))
  const tick = async () => { const r = await inside(() => runRankDefendCron()); await drain(); return r }
  it('the hourly plans are switched off for the business: the plan writes nothing, and a stop and its end neither', async () => {
    await target('top300', { biasPct: 300 }); await have({ [T]: 40 }); await plan('top300'); engine.off = true
    await tick(); expect(amazon()).toEqual({ [T]: 40 }); await stop(); await end(); await tick(); await watch(); expect(amazon()).toEqual({ [T]: 40 })
  })
  it('the dial is on SUGGEST: a person stops it and gives it back', async () => {
    await target('top300', { biasPct: 300 }); await have({ [T]: 40 }); await plan('top300'); dial.autonomy = 'SUGGEST'
    await tick(); expect(amazon()).toEqual({ [T]: 40 }); await stop(KIM, { manual: true }); await end(KIM, { manual: true }); await tick(); expect(amazon()).toEqual({ [T]: 40 })
  })
  it('🔴 a product rank plan runs the campaign, so its hourly plan does not: the percent from before', async () => {
    await target('top300', { biasPct: 300 }); await have({ [T]: 40 }); await plan('top300'); await inside(() => db().productRankPlan.create({ data: { productId: 'p-test', marketplace: 'IT', enabled: true, manualOnly: true, lastSummary: { decisions: [{ campaignId: 'c' }] } } as never })); await stop(); await end(); const back = amazon(); await inside(() => db().productRankPlan.deleteMany({})); expect(back).toEqual({ [T]: 40 })
  })
  it('🔴 an hour without a percent is 0 % for the engine, also under a highest click price: the way back says the same', async () => {
    await target('cap', { biasPct: null, maxCpcCents: 90 }); await have({ [T]: 900 }); await stop(); await plan('cap'); await end(); expect(amazon()).toEqual({}); await tick(); expect(amazon()).toEqual({})
  })
  it('🔴 an hour with a percent and a highest click price: never above it, and the engine finds nothing to do', async () => {
    await target('cap', { biasPct: 300, maxCpcCents: 90 }); await have({ [T]: 900 }); await stop(); await plan('cap'); await end(); const back = amazon(); await tick(); expect([back, amazon()]).toEqual([{ [T]: 50 }, { [T]: 50 }]) // 60 cents and 50 % are 90
  })
})
describe('an answer that never came', () => {
  it('🔴 the way back arrived, its answer is lost, and a new stop begins: 0 at its first look', async () => {
    await have({ [T]: 300 }); await stop(); world.lanesAnswer = { takes: true, error: 'fetch failed: timeout' }; await end(); world.lanesAnswer = null; expect(amazon()).toEqual({ [T]: 300 }); await stop(); await watch(); expect(amazon()).toEqual({}); await end(); await watch(); expect(amazon()).toEqual({ [T]: 300 })
  })
})
describe('a change in Amazon\'s own console', () => {
  it('during the stop somebody sets rest of search 70 there; the budget run ends the stop before the import has read it', async () => {
    await have({ [T]: 300 }); await stop(); world.lanes.set('X-c', list({ [R]: 70 }))
    await inside(() => placesAfter(() => restoreCampaignBids('c', { actor: BUDGET }))); await drain(); await watch(); expect(amazon()).toEqual({ [T]: 300, [R]: 70 })
  })
  it('the same, without a run that collects', async () => { await have({ [T]: 300 }); await stop(); world.lanes.set('X-c', list({ [R]: 70 })); await end(); await watch(); expect(amazon()).toEqual({ [T]: 300, [R]: 70 }) })
})
describe('the brake', () => {
  it('🔴 Amazon says no for good to the 0 %: it is asked again hours later, a person hears it once, and the brake counts nothing', async () => {
    await have({ [T]: 300 }); world.lanesAnswer = { takes: false, error: '[ADS-LIVE] PUT /sp/campaigns → 400: INVALID_ARGUMENT' }; const tries = () => inside(() => db().advertisingActionLog.count({ where: { actionType: 'update_placement_bidding' } }))
    await stop(); for (let i = 0; i < 4; i++) await watch(); const { engineWritesSince } = await import('./ads-anomaly-guard.service.js')
    expect([await tries(), told.length, (await inside(() => engineWritesSince(new Date(Date.now() - 3_600_000)))).filter((e) => e.writes > 0)]).toEqual([1, 1, []]); expect(told[0]).toMatch(/^ads_places_refused: .*top of search 300 % stay/)
    await later(7); await watch(); await watch(); expect([await tries(), told.length]).toEqual([2, 1])
    world.lanesAnswer = null; await later(7); await watch(); expect(amazon()).toEqual({}); await end(); expect([amazon(), await memory()]).toEqual([{ [T]: 300 }, null])
  })
})
describe('a copy', () => {
  it('a campaign copied while a stop is on has the percents from before', async () => {
    await have({ [T]: 300 }); await stop(); const m = await import('./ads-blueprint.service.js') as Record<string, unknown>
    const load = (m.loadSourceCampaigns ?? m.loadSource ?? m.loadBlueprintSource) as ((s: object) => Promise<{ campaigns: Array<{ placementBidding: []; adGroups: Array<{ defaultBidCents: number }> }> }>) | undefined
    const r = await inside(() => load!({ campaignIds: ['c'] })); expect({ bid: r.campaigns[0]!.adGroups[0]!.defaultBidCents, places: map(r.campaigns[0]!.placementBidding) }).toEqual({ bid: 40, places: { [T]: 300 } })
  })
})
describe('Claude in a stop', () => {
  const tool = getTool('set-placement-multipliers')! as unknown as { handler: (a: object, c: object) => Promise<Record<string, unknown>> }
  beforeEach(() => have({ [T]: 300 }))
  it('🔴 "set top of search to 0": 300 would come back, so it is a change, and 0 it is when the stop ends', async () => {
    await stop(); const r = await inside(() => tool.handler({ campaignId: 'c', topOfSearchPct: 0, why: 'test' }, {})) as { ok: boolean; preview: { effect: string; reachNote: string } }
    expect(r).toMatchObject({ ok: true, preview: { current: { topOfSearchPct: 300 }, proposed: { topOfSearchPct: 0 }, effect: expect.stringMatching(/^When the stop ends: sets .* from top of search 300%.* to top of search 0%/), reachNote: expect.stringMatching(/^A stop is on: nothing is sent to Amazon now/) } })
    await inside(() => updatePlacementBidding({ campaignId: 'c', adjustments: list({ [T]: 0 }), undo: true, actor: KIM, manual: true, reason: 'as the tool sends it' })); await end(); expect(amazon()).toEqual({})
  })
  it('without a stop its words are the ones of before', async () => { const r = await inside(() => tool.handler({ campaignId: 'c', topOfSearchPct: 50, why: 'test' }, {})) as { preview: { effect: string } }; expect(r.preview.effect).toMatch(/^Sets the placement adjustments of .* from top of search 300%/); expect(r.preview).not.toHaveProperty('afterStop') })
  it('"set top of search to 50": the card says 300 → 50, or that a stop is on', async () => { await stop(); const r = await inside(() => tool.handler({ campaignId: 'c', topOfSearchPct: 50, why: 'test' }, {})) as { preview?: { effect: string } }; expect(JSON.stringify(r)).toMatch(/300|a stop is on/) })
  it('the undo of a percent set in a stop, after the stop: 300 is back', async () => {
    await stop(); const undo = SET_PLACEMENTS_UNDO, before = await inside(() => undo.current({ after: { campaignId: 'c' } } as never)); await inside(() => updatePlacementBidding({ campaignId: 'c', adjustments: list({ [T]: 50 }), actor: KIM, manual: true, reason: 'x' })); await end(); expect(amazon()).toEqual({ [T]: 50 })
    expect(undo.request({ before, after: {} } as never, {} as never)).toMatchObject({ args: { topOfSearchPct: 300 } })
  })
})
