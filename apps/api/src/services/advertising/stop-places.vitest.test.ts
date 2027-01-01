/**
 * A stop is a very low bid, and Amazon adds the percent of the place to it: 2 cents with +900 % are 20. So every stop of a whole campaign also sets the percents
 * to 0 and gives them back with the bids, whatever Amazon answers and whoever acts meanwhile; and an hour of a plan, where a person chose a low bid with percents
 * beside it, stays as it is. The real stops, door, jobs, queue and worker on PGlite; Amazon is a map (test-support/low-bid-world.ts). Made-up names and amounts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { OPEN, amazonMock, atAmazon, closeWorld, db, dbMock, denied, gateMock, hoursPass, inside, later, nexus, openWorld, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'

vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('./ads-write-gate.js', (original) => gateMock(original as never))
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
const told = vi.hoisted(() => [] as string[])
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async (n: { type: string; title: string }) => { told.push(`${n.type}: ${n.title}`); return 1 }) }))
vi.mock('./ads-engine-lock.js', async (original) => ({ ...(await original<object>()), engineLockHeld: async () => ({ held: false }), guardLiveRun: async (_e: string, fn: () => Promise<unknown>) => ({ ran: true, value: await fn() }), liveRunRefusal: async () => null }))
vi.mock('./ads-automation-state.service.js', async (original) => ({ ...(await original<object>()), getAutomationState: async () => ({ autonomy: 'AUTO', halted: false, degraded: false, haltReason: null }) }))

const { runRankDefendCron } = await import('../../jobs/ad-rank-defend.job.js'), { runDaypartingCron } = await import('../../jobs/ad-dayparting.job.js'), { runLowBidWatchOnce } = await import('../../jobs/ads-low-bid-watch.job.js'), { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js')
const { restoreCampaignBids, suppressCampaignBids } = await import('./ads-bid-suppression.service.js'), { updatePlacementBidding } = await import('./ads-create.service.js'), { rollbackByActionLogId } = await import('./rollback.service.js'), { reconcileFailedAmazonWrites } = await import('./ads-write-reconcile.service.js'), { giveBackStopMemory } = await import('./bid-brain/stop-memory.js')
const { PLACES_WAIT, placesAfter } = await import('./stop-places.js')

type Lanes = Record<string, number>
const T = 'PLACEMENT_TOP', R = 'PLACEMENT_REST_OF_SEARCH', P = 'PLACEMENT_PRODUCT_PAGE', B = 'SITE_AMAZON_BUSINESS', KIM = 'user:kim' as const, BUDGET = 'automation:budget-manager-cron' as const, PLAN = 'automation:rank-defend-s' as const
const list = (l: Lanes) => Object.entries(l).map(([placement, percentage]) => ({ placement, percentage })), map = (l: ReadonlyArray<{ placement: string; percentage: number }> = []): Lanes => Object.fromEntries([...l].filter((x) => x.percentage > 0).map((x) => [x.placement, x.percentage]).sort())
const amazon = () => map(world.lanes.get('X-c')), campaign = () => inside(() => db().campaign.findUniqueOrThrow({ where: { id: 'c' } })), memory = async () => (await campaign()).suppressedFromPlacements as Array<{ placement: string; percentage: number }> | null
const shown = async () => map((((await campaign()).dynamicBidding ?? {}) as { placementBidding?: [] }).placementBidding)
/** Amazon has these percents, and Nexus knows it. */
const have = async (l: Lanes) => { world.lanes.set('X-c', list(l)); await inside(() => db().campaign.update({ where: { id: 'c' }, data: { dynamicBidding: { strategy: 'LEGACY_FOR_SALES', placementBidding: list(l) } } })) }
/** The import has read what Amazon has now. */
const read = () => have(Object.fromEntries((world.lanes.get('X-c') ?? []).map((l) => [l.placement, l.percentage])))
const drain = () => inside(() => drainAdsSyncOnce(200)), watch = async () => { const line = await inside(() => runLowBidWatchOnce()); await drain(); return line }
const stop = async (actor: string = BUDGET, over: object = {}) => { await inside(() => suppressCampaignBids('c', { actor: actor as never, reason: 'test', ...over })); await drain() }
const end = async (actor: string = BUDGET, over: object = {}) => { await inside(() => restoreCampaignBids('c', { actor: actor as never, reason: 'test', ...over })); await drain() }
const door = (l: Lanes, over: object = {}) => inside(() => updatePlacementBidding({ campaignId: 'c', adjustments: list(l), actor: 'automation:rule-1', reason: 'test', ...over }))
const person = (l: Lanes, over: object = {}) => door(l, { actor: KIM, manual: true, partial: true, ...over })
const LOW = { g: 2, t1: 2, t2: 2 }, NORMAL = { g: 40, t1: 35, t2: 60 }, HAD = { [T]: 900, [P]: 40 }
const BUSY = { takes: false, error: 'HTTP 429 Too Many Requests' }, LOST = { takes: true, error: 'fetch failed: timeout' }, NO = { takes: false, error: '[ADS-LIVE] PUT /sp/campaigns → 400: INVALID_ARGUMENT' }

vi.setConfig({ testTimeout: 60_000 })
beforeAll(async () => { await openWorld(); await inside(() => db().amazonAdsConnection.create({ data: { profileId: 'P-TEST', marketplace: 'IT', region: 'EU', isActive: true, accountLabel: 'Test' } as never })) }, 180_000)
afterAll(closeWorld, 30_000)
beforeEach(async () => { await resetWorld(); told.length = 0; world.gate = () => OPEN; await have(HAD) })

describe('a stop, and its end', () => {
  it.each([BUDGET, 'automation:retail-guard', 'automation:dayparting-s', 'automation:rule-9', 'automation:playbook-1', KIM, 'user:claude'])('🔴 %s stops the campaign: 2 cents and every percent at 0; and all of it comes back', async (by) => {
    await stop(by); expect([atAmazon(), amazon(), await shown(), map((await memory())!)]).toEqual([LOW, {}, {}, HAD])
    // The stop stands: nothing more is sent.
    const sent = world.sentLanes.length; await stop(by); await watch(); expect(world.sentLanes.length).toBe(sent)
    await end(by, by.startsWith('user:') ? { manual: true } : {}); expect([atAmazon(), amazon(), await shown(), await memory()]).toEqual([NORMAL, HAD, HAD, null]); await watch(); expect(world.sentLanes.length).toBe(sent + 1)
  })
  it('🔴 a place that Nexus does not know by name goes to 0 too, and comes back', async () => { await have({ ...HAD, [B]: 300 }); await stop(); expect(amazon()).toEqual({}); await end(); expect(amazon()).toEqual({ ...HAD, [B]: 300 }) })
  it('🔴 Nexus holds an old copy: what Amazon has counts, for the 0 % and for what comes back', async () => { world.lanes.set('X-c', list({ [T]: 150, [R]: 70 })); await stop(); expect(amazon()).toEqual({}); await end(); expect(amazon()).toEqual({ [T]: 150, [R]: 70 }) })
  it('no percent is set: nothing is asked for, and nothing is remembered', async () => { await have({}); await stop(); await end(); expect([world.sentLanes, await memory()]).toEqual([[], null]) })
  it('🔴 two stops: the percents come back when the last one has ended', async () => {
    await stop(); await stop(KIM); await end(); expect([atAmazon(), amazon()]).toEqual([LOW, {}]); await watch(); expect(amazon()).toEqual({}); await end(KIM, { manual: true }); expect([atAmazon(), amazon()]).toEqual([NORMAL, HAD])
  })
  it('🔴 many campaigns in one run: first the bids of all, then the percents, the highest first', async () => {
    await inside(async () => { for (const [id, pct] of [['d', 100], ['e', 500]] as const) { await db().campaign.create({ data: { id, name: id, type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'IT', status: 'ENABLED', externalCampaignId: `X-${id}`, dailyBudget: '20.00', startDate: new Date('2026-01-01T00:00:00Z'), liveBidWritesEnabled: true, dynamicBidding: { placementBidding: list({ [T]: pct }) } } as never }); world.lanes.set(`X-${id}`, list({ [T]: pct })) } })
    await inside(() => placesAfter(async () => { for (const id of ['d', 'c', 'e']) await suppressCampaignBids(id, { actor: BUDGET }); expect(world.sentLanes).toEqual([]) })); expect(world.sentLanes.map((s) => s.id)).toEqual(['X-c', 'X-e', 'X-d'])
    await inside(() => placesAfter(async () => { for (const id of ['d', 'c', 'e']) await restoreCampaignBids(id, { actor: BUDGET }) })); expect(world.sentLanes.slice(3).map((s) => [s.id, map(s.lanes)])).toEqual([['X-c', HAD], ['X-e', { [T]: 500 }], ['X-d', { [T]: 100 }]])
  })
  it('🔴 Amazon is busy: after three campaigns the run asks no more, and the next look goes on', async () => {
    await inside(async () => { for (const id of ['d', 'e', 'f', 'h']) { await db().campaign.create({ data: { id, name: id, type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'IT', status: 'ENABLED', externalCampaignId: `X-${id}`, dailyBudget: '20.00', startDate: new Date('2026-01-01T00:00:00Z'), liveBidWritesEnabled: true, dynamicBidding: { placementBidding: list({ [T]: 100 }) } } as never }); world.lanes.set(`X-${id}`, list({ [T]: 100 })) } })
    world.lanesAnswer = BUSY; await inside(() => placesAfter(async () => { for (const id of ['c', 'd', 'e', 'f', 'h']) await suppressCampaignBids(id, { actor: BUDGET }) })); expect(world.sentLanes.length).toBe(3); world.lanesAnswer = null; await watch(); expect(['c', 'd', 'e', 'f', 'h'].map((id) => map(world.lanes.get(`X-${id}`)))).toEqual([{}, {}, {}, {}, {}])
  })
  it('🔴 stopped before this version: the next look of the watch sets the percents to 0', async () => { await stop(); await inside(() => db().campaign.update({ where: { id: 'c' }, data: { suppressedFromPlacements: undefined } })); await inside(() => db().$executeRawUnsafe('UPDATE "Campaign" SET "suppressedFromPlacements" = NULL')); await have(HAD); expect(await watch()).toMatch(/places: to-0=1/); expect([amazon(), map((await memory())!)]).toEqual([{}, HAD]); await end(); expect(amazon()).toEqual(HAD) })
})

describe('what Amazon answers', () => {
  it.each([['busy', BUSY], ['the answer is lost', LOST], ['no', NO]] as const)('🔴 %s at the 0 %%: the bids are low, the memory stands, and the watch asks until it is there', async (_what, answer) => {
    world.lanesAnswer = answer; await stop(); expect(atAmazon()).toEqual(LOW); for (let i = 0; i < 3; i++) await watch(); if (!answer.takes) expect([amazon(), await shown()]).toEqual([HAD, HAD]); world.lanesAnswer = null; if (answer === NO) await later(7) /* a no for good is asked again hours later */; await watch(); expect([amazon(), await shown(), map((await memory())!)]).toEqual([{}, {}, HAD])
    await end(); expect(amazon()).toEqual(HAD)
  })
  it.each([['busy', BUSY], ['the answer is lost', LOST]] as const)('🔴 %s at the way back: the memory stays until Amazon has said yes, also when the import reads 0 % meanwhile', async (_what, answer) => {
    await stop(); world.lanesAnswer = answer; await end(); expect([atAmazon(), await memory() != null]).toEqual([NORMAL, true]); for (let i = 0; i < 3; i++) { if (!answer.takes) await read(); await inside(() => reconcileFailedAmazonWrites({ limit: 50 })); await watch(); if (!answer.takes) expect(await memory()).not.toBeNull() /* else Nexus has read at Amazon that they are there */ } world.lanesAnswer = null; await read(); await watch(); expect([amazon(), await shown(), await memory()]).toEqual([HAD, HAD, null])
  })
  it.each([['busy', BUSY], ['the answer is lost', LOST]] as const)('🔴 %s at the 0 %%, and the stop ends before anybody asked again: the percents are there', async (_what, answer) => { world.lanesAnswer = answer; await stop(); world.lanesAnswer = null; await end(); expect([atAmazon(), amazon(), await memory()]).toEqual([NORMAL, HAD, null]) })
  it.each([['busy', BUSY], ['the answer is lost', LOST]] as const)('🔴 the 0 %% arrived without an answer, and the way back is %s: the percents come all the same, whoever looks in between', async (_what, answer) => {
    for (const imported of [false, true]) { world.lanesAnswer = LOST; await stop(); expect(amazon()).toEqual({}); world.lanesAnswer = answer; await end(); if (imported) await read(); await watch(); world.lanesAnswer = null; if (imported) await read(); await watch(); await watch(); expect([imported, atAmazon(), amazon(), await memory()]).toEqual([imported, NORMAL, HAD, null]) }
  })
  it('🔴 the 0 % arrived without an answer, the run ends in the middle, and the import reads the 0: the percents come', async () => {
    world.lanesAnswer = LOST; await stop(); world.lanesAnswer = null; await inside(() => placesAfter(async () => { await restoreCampaignBids('c', { actor: BUDGET }); await read() })); await drain(); await watch(); expect([amazon(), await memory()]).toEqual([HAD, null])
  })
  it('🔴 the same, and a person sets 0 while the way back waits: theirs stays', async () => { world.lanesAnswer = LOST; await stop(); world.lanesAnswer = BUSY; await end(); world.lanesAnswer = null; await person({ [T]: 0 }); await watch(); await watch(); expect([amazon(), await memory()]).toEqual([{ [P]: 40 }, null]) })
  it('🔴 a list of Amazon that is old shows the percent from before the stop again: what the person set meanwhile stays', async () => { await stop(); await person({ [T]: 200 }); world.lanes.set('X-c', list(HAD)); await read(); await watch(); expect(amazon()).toEqual({}); await end(); expect(amazon()).toEqual({ [T]: 200, [P]: 40 }) })
  it('🔴 no for good at the way back: asked once more, hours later, and then a person is told', async () => {
    await stop(); world.lanesAnswer = NO; await end(); for (let i = 0; i < 3; i++) await watch(); const asked = world.sentLanes.length; await inside(async () => { const m = (await memory()) as Array<{ refused?: { at: string } }>; await db().campaign.update({ where: { id: 'c' }, data: { suppressedFromPlacements: m.map((l) => ({ ...l, refused: { ...l.refused, at: new Date(Date.now() - 7 * 3_600_000).toISOString() } })) as never } }) })
    await watch(); expect(world.sentLanes.length).toBe(asked + 1); expect(told.filter((t) => t.startsWith('ads_places_refused')).length).toBe(1); await watch(); expect(world.sentLanes.length).toBe(asked + 1)
  })
  it('🔴 closed for Nexus while the stop ends: the percents wait, and come when it is open again', async () => { await stop(); world.gate = () => denied('campaign_allowlist'); await end(); await watch(); expect(amazon()).toEqual({}); world.gate = () => OPEN; await later(1); await watch(); await drain(); await watch(); expect(amazon()).toEqual(HAD) })
  it('🔴 the memory of the bid brain too: a busy Amazon does not end it', async () => {
    await inside(() => db().campaign.update({ where: { id: 'c' }, data: { suppressedFromPlacements: list(HAD) as never } })); await have({}); world.lanesAnswer = BUSY; expect(await inside(() => giveBackStopMemory('c', { actor: KIM, reason: 'test', manual: true }))).toMatchObject({ sent: 0, owed: true }); expect(map((await memory())!)).toEqual(HAD); world.lanesAnswer = null; await watch(); expect([amazon(), await memory()]).toEqual([HAD, null])
  })
})

describe('while a stop is on', () => {
  it('🔴 nothing automatic raises a percent: a rule, a goal, the position, the sweep of failed writes; it hears why, and a lower one may go', async () => {
    world.lanesAnswer = BUSY; await stop(); world.lanesAnswer = null; const sent = world.sentLanes.length
    for (const l of [{ [T]: 900, [P]: 50 }, { [T]: 900, [P]: 40, [R]: 5 }]) expect(await door(l)).toMatchObject({ ok: false, mode: 'blocked', deniedAt: 'stop_on', reason: PLACES_WAIT }); expect(await door(HAD, { resend: true })).toMatchObject({ ok: false, deniedAt: 'stop_on' }); expect(world.sentLanes.length).toBe(sent)
    expect(await door({ [T]: 100, [P]: 40 })).toMatchObject({ ok: true }); expect(amazon()).toEqual({ [T]: 100, [P]: 40 }); await watch(); expect(amazon()).toEqual({}); expect(await door({ [T]: 10 })).toMatchObject({ ok: false, deniedAt: 'stop_on' })
    // What the rule had lowered at Amazon is not raised again by the end of the stop: it stands as it would without one.
    await end(); expect(amazon()).toEqual({ [T]: 100, [P]: 40 })
  })
  it('🔴 a person sets a percent: it waits, comes after the stop, and "Take back" puts back what waited before', async () => {
    await stop(); const r = await person({ [T]: 200 }); expect([r, amazon()]).toMatchObject([{ ok: true, mode: 'after_stop' }, {}]); expect(map(r.keptForAfterStop)).toEqual({ [T]: 200, [P]: 40 }); await watch(); expect(amazon()).toEqual({})
    const line = async () => (await inside(() => db().advertisingActionLog.findMany({ where: { userId: KIM, actionType: 'update_placement_bidding' }, orderBy: { createdAt: 'desc' }, take: 1 })))[0]!.id; await person({ [T]: 300, [R]: 20 }); const l = await line(); expect(await inside(() => rollbackByActionLogId({ actionLogId: l, actor: KIM, reason: 'test', manual: true }))).toMatchObject({ ok: true }); expect(map((await memory())!)).toEqual({ [T]: 200, [P]: 40 })
    await end(); expect(amazon()).toEqual({ [T]: 200, [P]: 40 })
  })
  it('🔴 a person sets one where none was: it waits too; one that they set to 0 stays at 0', async () => { await have({}); await stop(); await person({ [T]: 50 }); expect(amazon()).toEqual({}); await end(); expect(amazon()).toEqual({ [T]: 50 }); await stop(); await person({ [T]: 0 }); await end(); expect(amazon()).toEqual({}) })
  it('🔴 their 20 seconds are over in the middle of a stop that began meanwhile: it waits for the end', async () => { const r = await person({ [T]: 250 }, { stopWindow: 'person' }); expect(r.mode).toBe('waiting'); await stop(); await later(1); await drain(); expect(amazon()).toEqual({}); await watch(); expect(amazon()).toEqual({}); await end(); expect(amazon()).toEqual({ [T]: 250, [P]: 40 }) })
  it('🔴 somebody sets it at Amazon during the stop: 0 % again at the next look, and theirs comes back', async () => { await stop(); world.lanes.set('X-c', list({ [T]: 120 })); await read(); await watch(); expect(amazon()).toEqual({}); await end(); expect(amazon()).toEqual({ [T]: 120, [P]: 40 }) })
  it('🔴 a higher percent is on its way to Amazon at the moment the stop begins: it does not stay', async () => { world.beforeLanes = () => inside(() => suppressCampaignBids('c', { actor: BUDGET })); await door({ [T]: 700, [P]: 40 }); await drain(); expect(amazon()).toEqual({}); await end(); expect(amazon()[T]).toBeGreaterThan(0) })
  it('🔴 "Take back" of a change from before the stop: possible while it is on, and after it', async () => {
    const line = async (l: Lanes) => { await person(l); return (await inside(() => db().advertisingActionLog.findMany({ where: { userId: KIM, actionType: 'update_placement_bidding' }, orderBy: { createdAt: 'desc' }, take: 1 })))[0]!.id }, back = (id: string) => inside(() => rollbackByActionLogId({ actionLogId: id, actor: KIM, reason: 'test', manual: true, onlyIfStillStands: true }))
    const first = await line({ [T]: 500 }); await stop(); expect(await back(first)).toMatchObject({ ok: true, reversed: 1 }); expect(amazon()).toEqual({}); await end(); expect(amazon()).toEqual(HAD)
    const second = await line({ [T]: 600 }); await stop(); await end(); expect(amazon()).toEqual({ [T]: 600, [P]: 40 }); expect(await back(second)).toMatchObject({ ok: true, reversed: 1 }); expect(amazon()).toEqual(HAD)
  })
  it('the line of the stop in the changes: what and why; it is not taken back alone', async () => {
    await stop(); const [row] = await inside(() => db().advertisingActionLog.findMany({ where: { actionType: 'update_placement_bidding' } })); expect([row!.userId, (row!.payloadBefore as { adjustments: [] }).adjustments, JSON.stringify(row!.evidence)]).toEqual([BUDGET, list(HAD), expect.stringMatching(/come back when the stop ends/)])
    expect(await inside(() => rollbackByActionLogId({ actionLogId: row!.id, actor: KIM, reason: 'test', manual: true }))).toMatchObject({ reversed: 0 }); expect(amazon()).toEqual({})
  })
})

describe('the hours of a plan', () => {
  const target = (key: string, over: object = {}) => inside(() => db().rankTarget.create({ data: { key, name: key, placement: T, biasPct: null, ...over } as never }))
  const plan = (windows: object[] = [], key = 'normal') => inside(() => db().adSchedule.create({ data: { id: 's', campaignId: 'c', name: 's', enabled: true, timezone: 'UTC', windows: windows as never, defaultTargetKey: key } as never }))
  const hour = async (key: string) => { await inside(() => db().adSchedule.updateMany({ where: { campaignId: 'c' }, data: { defaultTargetKey: key } })); await inside(() => runRankDefendCron()); await drain() }
  beforeEach(async () => { await target('normal'); await target('min', { pause: true, floorBidCents: 2 }); await target('min900', { pause: true, floorBidCents: 2, biasPct: 900 }); await target('base2', { bidMode: 'suppress', biasPct: 900 }); await target('top80', { biasPct: 80 }) })
  it('🔴 a person chose the low bid with the percent beside it: a Min-bid hour, with and without its own percent, and a base bid as low as possible stay as they are', async () => {
    await plan(); await hour('min'); expect([atAmazon(), amazon()]).toEqual([LOW, HAD]); await watch(); expect(amazon()).toEqual(HAD); await hour('normal'); await hour('min900'); await watch(); expect([atAmazon(), amazon()]).toEqual([LOW, HAD]); await hour('normal'); await have({ [T]: 10 }); await later(30); await inside(() => db().advertisingActionLog.deleteMany({})); await hour('base2'); await watch(); expect(amazon()).toEqual({ [T]: 900 }); expect(await memory()).toBeNull()
  })
  it('🔴 the budget stops it in its Min-bid hour: 0 %; the stop ends and the hour goes on: the percents of the hour are back, at 2 cents', async () => {
    await plan(); await hour('min'); await stop(); expect([atAmazon(), amazon()]).toEqual([LOW, {}]); await hour('min'); await watch(); expect(amazon()).toEqual({}); await end(); expect([(await nexus()).by, atAmazon(), amazon()]).toEqual([PLAN, LOW, HAD])
  })
  it('🔴 the hour changed during the stop: the percent of the hour that is now comes back, not the one from before', async () => { await plan(); await hour('normal'); await stop(); await inside(async () => { const m = (await memory()) as object[]; await db().campaign.update({ where: { id: 'c' }, data: { suppressedFromPlacements: m.map((l) => ({ ...l, since: '2026-12-29T09:30:00.000Z' })) as never } }) }); await inside(() => db().adSchedule.updateMany({ data: { windows: [{ startHour: 9, endHour: 10, targetKey: 'normal', days: [2] }] as never, defaultTargetKey: 'top80' } })); await end(); expect(amazon()).toEqual({ [T]: 80, [P]: 40 }) })
  it('🔴 the hour that is now has a bid of its own (Min bid with +900 %): the normal bids come back first, so no percent is raised; the hour sets its own after its low bid', async () => {
    await target('plus20', { biasPct: 20 }); await have({ [T]: 20 }); await plan(); await stop(); await inside(async () => { const m = (await memory()) as object[]; await db().campaign.update({ where: { id: 'c' }, data: { suppressedFromPlacements: m.map((l) => ({ ...l, since: '2026-12-29T09:30:00.000Z' })) as never } }) }); await inside(() => db().adSchedule.updateMany({ data: { windows: [{ startHour: 9, endHour: 10, targetKey: 'plus20', days: [2] }] as never, defaultTargetKey: 'min900' } }))
    await end(); expect([atAmazon(), amazon()]).toEqual([NORMAL, { [T]: 20 }]); await inside(() => runRankDefendCron()); await drain(); expect([atAmazon(), amazon()]).toEqual([LOW, { [T]: 900 }])
  })
  /** The stop began at 09:30 of the day before, in the hour `first`; every hour since is `then`. */
  const beganIn = async (first: string, then: string) => { await inside(async () => { const m = (await memory()) as object[]; await db().campaign.update({ where: { id: 'c' }, data: { suppressedFromPlacements: m.map((l) => ({ ...l, since: '2026-12-29T09:30:00.000Z' })) as never } }) }); await inside(() => db().adSchedule.updateMany({ data: { windows: [{ startHour: 9, endHour: 10, targetKey: first, days: [2] }] as never, defaultTargetKey: then } })) }
  it('🔴 Amazon showed the percent from before once more during the stop: that is nobody\'s wish, the hour of now counts', async () => { await target('plus20', { biasPct: 20 }); await plan(); await stop(); await beganIn('normal', 'plus20'); world.lanes.set('X-c', list(HAD)); await read(); await watch(); expect(amazon()).toEqual({}); await end(); expect(amazon()).toEqual({ [T]: 20, [P]: 40 }) })
  it('🔴 the highest click price of the plan holds on the way back too', async () => { await target('dear', { biasPct: 900, maxCpcCents: 90 }); await plan(); await stop(); await beganIn('normal', 'dear'); await end(); expect(amazon()).toEqual({ [T]: 50, [P]: 40 }) })
  it('🔴 it began in a low hour with +900 % and ends in one: the normal bids never stand beside the 900', async () => { await plan(); await stop(); await beganIn('min900', 'min900'); await end(); expect(atAmazon()).toEqual(NORMAL); expect(amazon()).toEqual({ [P]: 40 }); await inside(() => runRankDefendCron()); await drain(); expect([atAmazon(), amazon()]).toEqual([LOW, HAD]) })
  it('🔴 it began in a low hour with a percent and ends in a low hour without one: nobody would set it again, so it comes back', async () => { await plan(); await stop(); await beganIn('min900', 'min'); await end(); expect(amazon()).toEqual(HAD) })
  it('🔴 a closed window of a classic schedule is a stop: 0 %, and back when it opens', async () => {
    const win = async (open: boolean) => { await inside(() => db().adSchedule.updateMany({ data: { windows: (open ? [{ startHour: 0, endHour: 24 }] : [{ startHour: 0, endHour: 24, days: [] }]) as never } })); await inside(() => runDaypartingCron()); await drain() }
    await inside(() => db().adSchedule.create({ data: { id: 's', campaignId: 'c', name: 's', enabled: true, timezone: 'UTC', windows: [{ startHour: 0, endHour: 24 }] as never } as never })); await win(false); const low = atAmazon(); if (low.t1 === 2) { expect(amazon()).toEqual({}); await win(true); expect([atAmazon(), amazon()]).toEqual([NORMAL, HAD]) } else throw new Error('the window did not close')
  })
})
describe('at the same moment', () => {
  /** All of these at once, each a little later or earlier, and Amazon takes its time; then two quiet looks of the watch. */
  const together = async (...acts: Array<() => Promise<unknown>>) => { world.slowMs = 12; const out = await Promise.all(acts.map(async (act) => { await new Promise((go) => setTimeout(go, Math.random() * 25)); return act() })); world.slowMs = 0; await drain(); for (let i = 0; i < 2; i++) { await read(); await watch() } return out }
  const bare = { stop: (a: string) => () => inside(() => suppressCampaignBids('c', { actor: a as never, reason: 'test' })), end: (a: string) => () => inside(() => restoreCampaignBids('c', { actor: a as never, reason: 'test' })), look: () => inside(() => runLowBidWatchOnce()) }
  /** The stop that is left is lifted, and the percents are these. */
  const inTheEnd = async (l: Lanes) => { if ((await nexus()).stop === 'on') { expect(amazon()).toEqual({}); await end(KIM, { manual: true }) } for (let i = 0; i < 2; i++) await watch(); expect([atAmazon(), amazon(), await memory()]).toEqual([NORMAL, l, null]) }
  it.each([1, 2, 3, 4, 5, 6])('🔴 one stop ends and another begins (%i)', async () => { await stop(); await together(bare.end(BUDGET), bare.stop('automation:retail-guard')); await inTheEnd(HAD) })
  it.each([1, 2, 3, 4, 5, 6])('🔴 the stop ends, and a person sets a percent (%i)', async () => { await stop(); await together(bare.end(BUDGET), () => person({ [T]: 200 })); await inTheEnd({ [T]: 200, [P]: 40 }) })
  it.each([1, 2, 3, 4, 5, 6])('🔴 a stop begins, and a person sets a percent (%i)', async () => { await together(bare.stop(BUDGET), () => person({ [T]: 200 }), bare.look); await inTheEnd({ [T]: 200, [P]: 40 }) })
  it.each([1, 2, 3, 4])('🔴 a stop begins, and a rule raises (%i)', async () => { await have({ [T]: 100, [P]: 40 }); const [, r] = await together(bare.stop(BUDGET), () => door({ [T]: 300, [P]: 40 })); await inTheEnd({ [T]: (r as { ok: boolean }).ok ? 300 : 100, [P]: 40 }) })
  it.each([1, 2, 3, 4])('🔴 the end, and two looks of the watch (%i)', async () => { await stop(); await together(bare.end(BUDGET), bare.look, bare.look); await inTheEnd(HAD) })
})
it('hours pass, and the watch leaves a campaign without a stop alone', async () => { await hoursPass(5); await watch(); expect([world.sentLanes, amazon()]).toEqual([[], HAD]) })
