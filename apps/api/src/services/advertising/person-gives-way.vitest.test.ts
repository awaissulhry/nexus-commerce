/**
 * An engine gave way to a person's change that waits, and then the person stops it: everything is as if neither had been there.
 * What an engine keeps to find its way back (a normal bid, the places before a stop, one half of a pair) is never the number of
 * a change that was stopped. The real routes, engines, queue rows and worker on PGlite; Amazon is a map
 * (test-support/low-bid-world.ts). Only the clock is moved. Every name is made up.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { amazonMock, atAmazon, closeWorld, db, dbMock, denied, gateMock, inside, meanwhile, OPEN, openWorld, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'

vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('./ads-write-gate.js', (original) => gateMock(original as never))
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async () => 0) }))
vi.mock('./ads-profile-resolver.js', async (original) => ({ ...(await original<object>()), adsClientContextFor: async () => ({ profileId: 'P', region: 'EU' }) }))
vi.mock('./ads-automation-state.service.js', async (original) => ({ ...(await original<object>()), isAutomationHalted: async () => false, getAutomationState: async () => ({ autonomy: 'AUTO', halted: false, degraded: false, haltReason: null }) }))
vi.mock('./ads-engine-lock.js', async (original) => ({ ...(await original<object>()), guardLiveRun: async (_engine: string, run: () => Promise<unknown>) => ({ ran: true, value: await run() }) }))
vi.stubEnv('NEXUS_ENABLE_RANK_DEFEND', '1')

const { updatePlacementBidding } = await import('./ads-create.service.js')
const { drainAdsSyncOnce, reclaimCrashedAdWrites } = await import('../../workers/ads-sync.worker.js')
await import('./automation-action-handlers.js')
const { ACTION_HANDLERS } = (await import('../automation-rule.service.js')) as unknown as { ACTION_HANDLERS: Record<string, (...a: unknown[]) => Promise<{ ok: boolean; output?: unknown }>> }
const { runRankDefendOnce } = await import('../../jobs/ad-rank-defend.job.js')
const { applyRebalance, BUDGET_POOL_CRON_ACTOR, rebalanceAndAudit } = await import('./budget-pool-rebalancer.service.js')
const { runDaypartingOnce } = await import('../../jobs/ad-dayparting.job.js')
const { runBudgetScheduleOnce } = await import('../../jobs/ad-budget-schedule.job.js')
const { restoreBudgetScheduleBase } = await import('./ads-budget-schedule.service.js')
const { finishGiveBacks } = await import('./ads-low-bid-watch.service.js')
const { giveBackStopMemory } = await import('./bid-brain/stop-memory.js')
const { writeOwnedPlacements, writeOwnedStrategies } = await import('./bid-brain/live-writer.js')
const { makeEngineGuard } = await import('./ads-engine-guard.js')

type Json = Record<string, any>
type Lanes = Array<{ placement: string; percentage: number }>
const RULE = 'c0123456789abcdefghijklmn', WINDOW = { stopWindow: 'person' } as const
const TOP = 'PLACEMENT_TOP', REST = 'PLACEMENT_REST_OF_SEARCH'
const start = Date.now()
const at = (seconds: number) => vi.setSystemTime(start + seconds * 1000)
const drain = () => inside(() => drainAdsSyncOnce(500))
let app: FastifyInstance
const send = async (method: 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) => { const r = await app.inject({ method, url: `/api/advertising${url}`, ...(payload ? { payload } : {}) }); return { status: r.statusCode, body: r.json() as Json } }
const stop = async (what: { pressId: string } | { ids: string[] }) => expect((await send('POST', '/mutations/stop', what)).body).toMatchObject({ ok: true })
const bid = (id: string) => inside(() => db().adTarget.findUniqueOrThrow({ where: { id }, select: { bidCents: true, suppressedFromBidCents: true, baseBidFromCents: true } }))
const campaign = (id = 'c') => inside(() => db().campaign.findUniqueOrThrow({ where: { id } })) as Promise<Json>
const budget = async (id: string) => Number((await campaign(id)).dailyBudget)

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })
beforeAll(async () => {
  await openWorld()
  const { default: routes } = await import('../../routes/advertising.routes.js')
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { Object.assign(request, { authUser: { id: 'u-1' } }); done() })
  app.addHook('preHandler', (_request, _reply, done) => { void inside(async () => done()) })
  await app.register(routes, { prefix: '/api' }); await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await closeWorld() })
beforeEach(async () => {
  await resetWorld(); world.gate = () => OPEN
  await inside(async () => {
    await db().campaign.create({ data: { id: 'c2', name: 'Second campaign', type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'IT', status: 'ENABLED', externalCampaignId: 'X-c2', dailyBudget: '20.00', startDate: new Date('2026-01-01T00:00:00Z'), liveBidWritesEnabled: true } as never })
  })
  vi.useFakeTimers({ toFake: ['Date'] }); at(0)
})
afterEach(() => { vi.useRealTimers() })

describe('the hour with +20 % begins while a person\'s bid waits', () => {
  const plans = () => inside(async () => {
    for (const [key, more] of [['hold', { biasPct: 0 }], ['plus', { biasPct: 0, bidMode: 'deltaPct', bidDeltaPct: 20 }]] as const) await db().rankTarget.create({ data: { key, name: key, placement: TOP, ...more } as never })
    await db().adSchedule.create({ data: { id: 's', campaignId: 'c', name: 's', enabled: true, timezone: 'UTC', windows: [], defaultTargetKey: 'hold' } as never })
  })
  const hour = async (key: 'plus' | 'hold') => { await inside(() => db().adSchedule.update({ where: { id: 's' }, data: { defaultTargetKey: key } })); await inside(() => runRankDefendOnce()) }
  /** The next look of the plan inside the hour, and the two after it. */
  const restOfTheHour = async () => { at(900); await hour('plus'); await drain(); const inTheHour = atAmazon(); at(4500); await hour('hold'); await drain(); at(5400); await hour('hold'); await drain(); return { inTheHour, after: atAmazon() } }
  beforeEach(plans)

  it('and they stop it: the hour is 20 % on the bid from before, and that bid comes back', async () => {
    const { body } = await send('PATCH', '/ad-targets/t1', { bidCents: 90, ...WINDOW })
    at(5); await hour('plus')
    expect(await bid('t1')).toEqual({ bidCents: 90, suppressedFromBidCents: null, baseBidFromCents: null })
    at(8); await stop({ ids: [body.outboundQueueId] })
    expect(await bid('t1')).toEqual({ bidCents: 35, suppressedFromBidCents: null, baseBidFromCents: null })
    const { inTheHour, after } = await restOfTheHour()
    expect(inTheHour).toMatchObject({ t1: 42, t2: 72 }); expect(after).toMatchObject({ t1: 35, t2: 60 })
    expect((await bid('t1')).baseBidFromCents).toBeNull()
  })
  it('and it arrives: the hour is 20 % on their bid, and their bid comes back', async () => {
    await send('PATCH', '/ad-targets/t1', { bidCents: 90, ...WINDOW })
    at(5); await hour('plus'); at(21); await drain()
    expect(atAmazon().t1).toBe(90)
    const { inTheHour, after } = await restOfTheHour()
    expect(inTheHour.t1).toBe(108); expect(after.t1).toBe(90)
  })
  it('a press of several bids, stopped as one', async () => {
    const { body } = await send('POST', '/ad-targets/bulk-bid', { ...WINDOW, entries: [{ adTargetId: 't1', bidCents: 90 }, { adTargetId: 't2', bidCents: 150 }] })
    at(5); await hour('plus'); at(8); await stop({ pressId: body.pressId })
    const { inTheHour, after } = await restOfTheHour()
    expect(inTheHour).toMatchObject({ t1: 42, t2: 72 }); expect(after).toMatchObject({ t1: 35, t2: 60 })
  })
  it('the default bid of an ad group', async () => {
    const { body } = await send('PATCH', '/ad-groups/g', { defaultBidCents: 95, ...WINDOW })
    at(5); await hour('plus'); at(8); await stop({ ids: [body.outboundQueueId] })
    const { inTheHour, after } = await restOfTheHour()
    expect(inTheHour.g).toBe(48); expect(after.g).toBe(40)
  })
  it('the old way: five minutes, and the cancel', async () => {
    const { body } = await send('PATCH', '/ad-targets/t1', { bidCents: 90 })
    at(5); await hour('plus'); at(8)
    expect((await send('DELETE', `/mutations/${body.outboundQueueId}`)).body.ok).toBe(true)
    const { inTheHour, after } = await restOfTheHour()
    expect(inTheHour.t1).toBe(42); expect(after.t1).toBe(35)
  })
  it('a limit refuses their bid when its time comes', async () => {
    await send('PATCH', '/ad-targets/t1', { bidCents: 90, ...WINDOW })
    at(5); await hour('plus'); world.gate = (ask) => (ask.manual ? denied('campaign_allowlist') : OPEN); at(21); await drain()
    expect(await bid('t1')).toEqual({ bidCents: 35, suppressedFromBidCents: null, baseBidFromCents: null })
    const { inTheHour, after } = await restOfTheHour()
    expect(inTheHour.t1).toBe(42); expect(after.t1).toBe(35)
  })
  it('their bid set inside the hour is refused: after the hour the bid from before the hour comes back, not theirs', async () => {
    await hour('plus'); at(400); await drain()
    expect(atAmazon().t1).toBe(42)
    at(500); await send('PATCH', '/ad-targets/t1', { bidCents: 90, ...WINDOW })
    expect(await bid('t1')).toMatchObject({ bidCents: 90, baseBidFromCents: 90 })
    at(505); await hour('plus'); world.gate = (ask) => (ask.manual ? denied('campaign_allowlist') : OPEN); at(530); await drain()
    expect(await bid('t1')).toEqual({ bidCents: 42, suppressedFromBidCents: null, baseBidFromCents: 35 })
    const { inTheHour, after } = await restOfTheHour()
    expect(inTheHour.t1).toBe(42); expect(after.t1).toBe(35)
  })
  it('a normal bid saved meanwhile by an older Nexus that equals the stopped bid goes back with it; one that was there before stays', async () => {
    const first = (await send('PATCH', '/ad-targets/t1', { bidCents: 90, ...WINDOW })).body
    await inside(() => db().adTarget.update({ where: { id: 't1' }, data: { baseBidFromCents: 90 } }))
    at(8); await stop({ ids: [first.outboundQueueId] })
    expect(await bid('t1')).toEqual({ bidCents: 35, suppressedFromBidCents: null, baseBidFromCents: null })
    // In the hour, a person asks for the normal bid itself: stopped, the hour's bid is back and the normal bid stays known.
    await inside(() => db().adTarget.update({ where: { id: 't2' }, data: { bidCents: 72, baseBidFromCents: 60 } }))
    at(10); const second = (await send('PATCH', '/ad-targets/t2', { bidCents: 60, ...WINDOW })).body
    at(12); await stop({ ids: [second.outboundQueueId] })
    expect(await bid('t2')).toEqual({ bidCents: 72, suppressedFromBidCents: null, baseBidFromCents: 60 })
  })
})

describe('a window with its own multiplier opens while a person\'s bid waits', () => {
  const window = (pct: number | null) => [{ startHour: 0, endHour: 24, ...(pct == null ? {} : { bidMultiplierPct: pct }) }]
  const look = async (pct: number | null) => { await inside(() => db().adSchedule.upsert({ where: { id: 's' }, create: { id: 's', campaignId: 'c', name: 's', enabled: true, timezone: 'UTC', windows: window(pct) } as never, update: { windows: window(pct) as never } })); await inside(() => runDaypartingOnce()) }

  it.each([['they stop it', true, 53, 35], ['it arrives', false, 135, 90]] as const)('%s: the window is counted from the bid that stands, and that bid comes back', async (_what, stops, inTheWindow, after) => {
    const { body } = await send('PATCH', '/ad-targets/t1', { bidCents: 90, ...WINDOW })
    at(5); await look(50)
    expect((await bid('t1')).bidCents).toBe(90)
    at(8); if (stops) await stop({ ids: [body.outboundQueueId] }); at(30); await drain()
    at(900); await look(50); at(1300); await drain()
    expect(atAmazon()).toMatchObject({ t1: inTheWindow, t2: 90 })
    at(1800); await look(null); at(2200); await drain(); at(2700); await look(null); at(3100); await drain()
    expect(atAmazon()).toMatchObject({ t1: after, t2: 60 }); expect((await bid('t1')).baseBidFromCents).toBeNull()
  })
})

describe('the window of a budget schedule ends while a person\'s budget waits over the window\'s', () => {
  const set = { c: { budget: 15, at: '2026-01-01T00:00:00Z', state: 'applied', windowKey: 'w1', baseCents: 1000, ownCents: 1500 } }
  const theirs = async () => (await send('PATCH', '/campaigns/c', { dailyBudget: 21, ...WINDOW })).body.outboundQueueId as string
  beforeEach(() => inside(async () => {
    await db().budgetSchedule.deleteMany({}); await db().campaign.update({ where: { id: 'c' }, data: { dailyBudget: '15.00' } })
    await db().budgetSchedule.create({ data: { id: 'bs', name: 'Test schedule', type: 'day-parting', kind: 'BUDGET', timezone: 'UTC', enabled: true, windows: [], campaigns: [{ id: 'c' }], lastApplied: set } as never })
  }))
  const look = () => inside(() => runBudgetScheduleOnce(new Date()))

  it.each([['they stop it: the budget from before the window comes back', true, 10], ['it arrives: theirs stays', false, 21]] as const)('%s', async (_what, stops, after) => {
    const id = await theirs(); at(5); await look()
    expect(await budget('c')).toBe(21)
    at(8); if (stops) await stop({ ids: [id] }); at(400); await drain(); await look(); at(1300); await drain(); await look()
    expect(await budget('c')).toBe(after)
  })
  it.each([['they stop it: the budget from before the window comes back', true, 10], ['it arrives: theirs stays', false, 21]] as const)('the schedule is removed meanwhile, and %s', async (_what, stops, after) => {
    const id = await theirs(); at(5)
    expect(await inside(() => restoreBudgetScheduleBase({ id: 'bs', campaigns: [{ id: 'c' }], lastApplied: set }))).toMatchObject({ restored: 0, kept: 1 })
    at(8); if (stops) await stop({ ids: [id] }); at(400); await drain(); at(800); await drain()
    expect(await budget('c')).toBe(after)
  })
})

describe('the places of one campaign belong together', () => {
  const L = (lanes: Lanes | null | undefined) => Object.fromEntries((lanes ?? []).map((l) => [l.placement, l.percentage]))
  const setLanes = async (lanes: Lanes, more: object = {}) => { world.lanes.set('X-c', lanes); await inside(() => db().campaign.update({ where: { id: 'c' }, data: { biddingStrategy: 'LEGACY_FOR_SALES', dynamicBidding: { placementBidding: lanes }, ...more } as never })) }
  const person = async (percentage: number, placement = TOP) => (await send('PATCH', '/campaigns/c/placements', { ...WINDOW, partial: true, adjustments: [{ placement, percentage }] })).body
  const saved = async () => (await campaign()).suppressedFromPlacements as Lanes | null
  const live = () => L(world.lanes.get('X-c'))

  it('a plan that goes from Top to Rest of search waits as a whole: never both', async () => {
    await setLanes([{ placement: TOP, percentage: 50 }])
    const { outboundQueueId } = await person(80); at(5)
    const swap = () => inside(() => updatePlacementBidding({ campaignId: 'c', adjustments: [{ placement: TOP, percentage: 0 }, { placement: REST, percentage: 50 }], actor: 'automation:rank-defend-s' }))
    expect(await swap()).toMatchObject({ ok: false, mode: 'blocked', deniedAt: 'persons_change' })
    expect(live()).toEqual({ [TOP]: 50 })
    at(8); await stop({ ids: [outboundQueueId] }); at(900)
    expect(await swap()).toMatchObject({ ok: true })
    expect(live()).toEqual({ [TOP]: 0, [REST]: 50 })
    // One that does not touch the place that waits goes.
    await person(80); at(905)
    expect(await inside(() => updatePlacementBidding({ campaignId: 'c', adjustments: [{ placement: TOP, percentage: 0 }, { placement: REST, percentage: 40 }], actor: 'automation:rank-defend-s' }))).toMatchObject({ ok: true })
  })

  it('the logs of the hourly plan and the autopilot say that it waits, and count nothing', async () => {
    const { applyPlanActions } = await import('./autopilot/apply.js')
    await setLanes([{ placement: TOP, percentage: 50 }]); await person(80); at(5)
    await inside(async () => { await db().rankTarget.create({ data: { key: 'top120', name: 'top120', placement: TOP, biasPct: 120 } as never }); await db().adSchedule.create({ data: { id: 's', campaignId: 'c', name: 's', enabled: true, timezone: 'UTC', windows: [], defaultTargetKey: 'top120' } as never }) })
    const hour = await inside(() => runRankDefendOnce())
    expect(hour.applied).toBe(0); expect(hour.decisions[0]).toMatchObject({ applied: false, nextPct: 50, reason: expect.stringContaining('waits: a person has just changed a place') })
    const plan = await inside(() => applyPlanActions({ planId: 'p', goal: 'PROFIT', marketplace: 'IT', guardrails: {} as never, signals: [], actions: [{ module: 'placement', campaignId: 'c', action: 'PLACEMENT', reason: 'test', after: { raiseTosPct: 10 } }] as never }))
    expect(plan).toMatchObject({ applied: 0, denied: 1, decisions: [{ status: 'DENIED', reason: expect.stringContaining('waits: a person has just changed a place') }] })
    at(30); await drain(); at(900); const next = await inside(() => runRankDefendOnce())
    expect(next.decisions[0]).toMatchObject({ applied: true, nextPct: 120 }); expect(live()).toEqual({ [TOP]: 120 })
  })

  describe('a stop had set them to 0 %, and its way back finds a person\'s place that waits', () => {
    const back = () => inside(() => giveBackStopMemory('c', { actor: 'automation:low-bid-finish', reason: 'the stop is over' }))
    const stopped = () => setLanes([{ placement: TOP, percentage: 0 }, { placement: REST, percentage: 0 }], { suppressedFromPlacements: [{ placement: TOP, percentage: 50 }, { placement: REST, percentage: 30 }] })

    it('they stop it: every place comes back, by the finishing that looks every quarter of an hour', async () => {
      await stopped(); const { outboundQueueId } = await person(5); at(3)
      expect(await back()).toMatchObject({ sent: 0, owed: true })
      expect(live()).toEqual({ [TOP]: 0, [REST]: 0 })
      at(5); await stop({ ids: [outboundQueueId] }); at(900); await inside(() => finishGiveBacks())
      expect(live()).toEqual({ [TOP]: 50, [REST]: 30 }); expect(await saved()).toBeNull()
    })
    it('it arrives: their place stays theirs, the others come back', async () => {
      await stopped(); await person(5); at(3); await back(); at(30); await drain()
      expect(live()).toMatchObject({ [TOP]: 5 })
      at(900); await inside(() => finishGiveBacks())
      expect(live()).toEqual({ [TOP]: 5, [REST]: 30 }); expect(await saved()).toBeNull()
    })
    it('a new stop comes before that: what comes back after it is theirs too', async () => {
      const { rememberLanes } = await import('./bid-brain/stop-memory.js')
      await stopped(); await person(5); at(3); await back(); at(30); await drain()
      await inside(() => rememberLanes('c', world.lanes.get('X-c')!)); await setLanes([{ placement: TOP, percentage: 0 }, { placement: REST, percentage: 0 }])
      at(900); await back()
      expect(live()).toMatchObject({ [TOP]: 5, [REST]: 30 })
    })
    it.each([false, true])('a way back that a limit refused is not asked by the finishing: as before, the next restore does (it had waited before: %s)', async (waited) => {
      await stopped(); if (waited) { const { outboundQueueId } = await person(5); at(3); await back(); at(5); await stop({ ids: [outboundQueueId] }); at(600) }
      world.gate = () => denied('campaign_allowlist'); await back(); world.gate = () => OPEN; at(900); await inside(() => finishGiveBacks())
      expect(live()).toEqual({ [TOP]: 0, [REST]: 0 }); expect(L(await saved())).toMatchObject({ [TOP]: 50, [REST]: 30 })
      at(1800); await back(); expect(live()).toMatchObject({ [TOP]: 50, [REST]: 30 })
    })
  })

  describe('the bid brain\'s stop begins, and ends, while a person\'s change waits', () => {
    const auto = () => makeEngineGuard({ engine: 'bid-brain', posture: 'auto', why: 'test', caps: { perTick: null, perDay: null }, todayBefore: 0 })
    const zero = { lanes: [{ lane: 'top', pct: 0 }, { lane: 'rest', pct: 0 }, { lane: 'product', pct: 0 }], recipe: 'stop' }
    const brain = async (more: object) => inside(async () => writeOwnedPlacements([{ campaignId: 'c', market: 'IT', current: ((await db().campaign.findUniqueOrThrow({ where: { id: 'c' } })).dynamicBidding as { placementBidding: Lanes }).placementBidding, maxBidCents: 35, key: 'k', note: 'n', dataDay: '2026-01-01', ...more } as never], { runId: 'r', guard: auto() }))
    const type = (step: object) => inside(async () => writeOwnedStrategies([{ campaignId: 'c', market: 'IT', from: String((await db().campaign.findUniqueOrThrow({ where: { id: 'c' } })).biddingStrategy), layer: 'stop', dataDay: '2026-01-01', step } as never], { runId: 'r', guard: auto() }))
    const setType = async (biddingStrategy: string) => (await send('PATCH', '/campaigns/c', { biddingStrategy, ...WINDOW })).body

    it('places: nothing is zeroed and nothing is saved until their place arrived; then theirs is what comes back', async () => {
      await setLanes([{ placement: TOP, percentage: 50 }, { placement: REST, percentage: 30 }])
      await person(80); at(5)
      expect((await brain(zero)).refused).toBe(1)
      expect(await saved()).toBeNull(); expect(live()).toEqual({ [TOP]: 50, [REST]: 30 })
      at(30); await drain(); at(900)
      expect((await brain(zero)).written).toBe(1)
      expect(L(await saved())).toEqual({ [TOP]: 80, [REST]: 30 }); expect(live()).toEqual({ [TOP]: 0, [REST]: 0 })
    })
    it('a place at 0 % that they raised seconds before the stop, or while it holds: their wish is what comes back, the others as they were', async () => {
      const back = () => inside(() => giveBackStopMemory('c', { actor: 'automation:low-bid-finish', reason: 'the stop is over' }))
      await setLanes([{ placement: TOP, percentage: 0 }, { placement: REST, percentage: 30 }])
      await person(50); at(5); await brain(zero); expect(live()).toMatchObject({ [REST]: 0 })
      at(30); await drain(); expect(live()).toMatchObject({ [TOP]: 50 }); at(900); await brain(zero); expect(live()).toMatchObject({ [TOP]: 0, [REST]: 0 })
      at(4_000); await back(); expect(live()).toMatchObject({ [TOP]: 50, [REST]: 30 })
      // While it holds, with the whole list as the screen shows it: only what they moved is their wish.
      at(5_000); await brain(zero); at(5_100); await send('PATCH', '/campaigns/c/placements', { adjustments: [{ placement: TOP, percentage: 70 }, { placement: REST, percentage: 0 }] })
      at(5_900); await brain(zero); expect(live()).toMatchObject({ [TOP]: 0 }); at(9_000); await back()
      expect(live()).toMatchObject({ [TOP]: 70, [REST]: 30 })
    })
    it('the bidding type: the one they stopped never comes back after the stop', async () => {
      await setLanes([], { biddingStrategy: 'AUTO_FOR_SALES' })
      const { outboundQueueId } = await setType('MANUAL'); at(5)
      const down = (remember: string) => type({ do: 'switch', to: 'LEGACY_FOR_SALES', kind: 'floor', remember, why: 'a stop' })
      expect((await down('MANUAL')).refused).toBe(1)
      expect((await campaign()).suppressedFromBiddingStrategy).toBeNull()
      at(8); await stop({ ids: [outboundQueueId] }); at(900)
      expect((await down('AUTO_FOR_SALES')).switched).toBe(1)
      expect((await campaign())).toMatchObject({ biddingStrategy: 'LEGACY_FOR_SALES', suppressedFromBiddingStrategy: 'AUTO_FOR_SALES' })
    })
    it('the bidding type: what a stop saved is not forgotten because of a change they then stop', async () => {
      await setLanes([], { suppressedFromBiddingStrategy: 'AUTO_FOR_SALES' })
      const { outboundQueueId } = await setType('MANUAL'); at(5)
      expect((await type({ do: 'forget', why: 'changed meanwhile' })).held).toBe(1)
      expect(await inside(() => giveBackStopMemory('c', { actor: 'automation:low-bid-finish', reason: 'the stop is over' }))).toMatchObject({ sent: 0, owed: true })
      at(8); await stop({ ids: [outboundQueueId] }); at(900); await inside(() => finishGiveBacks())
      expect(await campaign()).toMatchObject({ biddingStrategy: 'AUTO_FOR_SALES', suppressedFromBiddingStrategy: null })
    })
  })
})

describe('a pool moves money between campaigns while a person\'s budget of one of them waits', () => {
  const move = { proposed: [{ allocationId: 'a1', campaignId: 'c', shiftCents: 500, proposedBudgetCents: 2500 }, { allocationId: 'a2', campaignId: 'c2', shiftCents: -500, proposedBudgetCents: 1500 }] as never, actor: BUDGET_POOL_CRON_ACTOR, reason: 'test' }
  const both = async () => [await budget('c'), await budget('c2')]

  it('nothing moves, whichever half waits; when they stopped it the whole move goes', async () => {
    expect(await both()).toEqual([20, 20])
    for (const [i, id] of ['c', 'c2'].entries()) {
      at(100 * i); const { body } = await send('PATCH', `/campaigns/${id}`, { dailyBudget: 21, ...WINDOW }); at(100 * i + 5)
      expect(await inside(() => applyRebalance(move))).toMatchObject({ applied: 0, failed: 0, waits: true })
      expect(await both()).toEqual(id === 'c' ? [21, 20] : [20, 21])
      at(100 * i + 8); await stop({ ids: [body.outboundQueueId] })
    }
    at(900); expect(await inside(() => applyRebalance(move))).toMatchObject({ applied: 2, perAllocation: [{ allocationId: 'a1' }, { allocationId: 'a2' }] })
    expect(await both()).toEqual([25, 15])
  })
  it('it is no run: no line in the history and no cool-down, and the next look moves it', async () => {
    await inside(async () => {
      await db().budgetPool.create({ data: { id: 'p1', name: 'Test pool', totalDailyBudgetCents: 4000, enabled: true, dryRun: false } as never })
      for (const [campaignId, targetSharePct] of [['c', 75], ['c2', 25]] as const) await db().budgetPoolAllocation.create({ data: { budgetPoolId: 'p1', campaignId, marketplace: 'IT', targetSharePct } as never })
    })
    const run = () => inside(() => rebalanceAndAudit({ poolId: 'p1', triggeredBy: 'cron', actor: BUDGET_POOL_CRON_ACTOR }))
    const history = () => inside(async () => [await db().budgetPoolRebalance.count(), (await db().budgetPool.findUniqueOrThrow({ where: { id: 'p1' } })).lastRebalancedAt])
    await send('PATCH', '/campaigns/c2', { dailyBudget: 21, ...WINDOW }); at(5)
    expect(await run()).toMatchObject({ skipped: 'persons_change', auditId: null }); expect(await history()).toEqual([0, null])
    at(30); await drain(); at(900); const next = await run()
    expect(next.skipped).toBeUndefined(); expect((await history())[0]).toBe(1)
    expect((await both()).reduce((a, b) => a + b)).toBeLessThanOrEqual(41)
  })
})

describe('a price moves once, while a person\'s bid waits', () => {
  const price = (from: number, to: number) => inside(() => ACTION_HANDLERS.scale_bids_for_price_change!({ type: 'scale_bids_for_price_change', campaignId: 'c', oldPriceEur: from, newPriceEur: to }, {}, { ruleId: RULE, dryRun: false }))
  const person = async (bidCents: number) => (await send('PATCH', '/ad-targets/t1', { bidCents, ...WINDOW })).body.outboundQueueId as string
  const later = () => inside(() => db().outboundSyncQueue.findMany({ where: { syncType: 'AD_PRICE_SCALE' }, orderBy: { createdAt: 'asc' }, select: { syncStatus: true, errorMessage: true } }))

  it('they stop it: the bid from before follows the price, by the sweep that looks every minute', async () => {
    const id = await person(90); at(4)
    expect((await price(10, 12)).output).toMatchObject({ scaled: 1, afterAPersonsChange: 1 })
    expect((await bid('t1')).bidCents).toBe(90)
    at(8); await stop({ ids: [id] }); at(400); await drain(); at(800); await drain()
    expect(atAmazon()).toMatchObject({ t1: 42, t2: 72 }); expect(await later()).toEqual([{ syncStatus: 'SUCCESS', errorMessage: null }])
  })
  it('it arrives: the price moves their bid, as it does when nothing waits; both moves of the price count', async () => {
    await person(90); at(4); await price(10, 12); await price(12, 15)
    at(400); await drain(); at(800); await drain(); at(1200); await drain()
    expect(atAmazon().t1).toBe(135)
  })
  it('it still waits when the price\'s turn comes: looked at again; a bid they set after the price moved stays theirs', async () => {
    const id = await person(90); at(4); await price(10, 12); at(8); await stop({ ids: [id] })
    at(290); await person(50); at(306); await drain()
    expect(await later()).toEqual([{ syncStatus: 'PENDING', errorMessage: expect.stringContaining('still on its way') }])
    at(330); await drain(); at(400); await drain(); at(800); await drain()
    expect(atAmazon().t1).toBe(50); expect(await later()).toEqual([{ syncStatus: 'CANCELLED', errorMessage: 'a person set this bid after the price had moved' }])
  })
  it('the process ends in the middle of it: the price is followed once', async () => {
    const id = await person(90); at(4); await price(10, 12); at(8); await stop({ ids: [id] })
    at(400); await drain()
    expect((await bid('t1')).bidCents).toBe(42)
    await inside(async () => {
      await db().$executeRawUnsafe(`UPDATE "OutboundSyncQueue" SET "syncStatus" = 'IN_PROGRESS', "updatedAt" = "updatedAt" - interval '2 hours' WHERE "syncType" = 'AD_PRICE_SCALE'`)
      await db().$executeRawUnsafe(`UPDATE "AdMutation" SET state = 'IN_FLIGHT' WHERE field LIKE 'price:%'`)
    })
    await inside(() => reclaimCrashedAdWrites(new Date())); at(800); await drain(); at(1200); await drain()
    expect((await bid('t1')).bidCents).toBe(42); expect(atAmazon().t1).toBe(42); expect(await later()).toEqual([expect.objectContaining({ syncStatus: 'SUCCESS' })])
  })
})

describe('a price that moves once, and the process ends', () => {
  it('the bid and the word that it is done are saved together: found again after a crash, nobody does it twice', async () => {
    const id = (await send('PATCH', '/ad-targets/t1', { bidCents: 90, ...WINDOW })).body.outboundQueueId as string
    at(4); await inside(() => ACTION_HANDLERS.scale_bids_for_price_change!({ type: 'scale_bids_for_price_change', campaignId: 'c', oldPriceEur: 10, newPriceEur: 12 }, {}, { ruleId: RULE, dryRun: false })); at(8); await stop({ ids: [id] }); at(400); await inside(() => db().adTarget.delete({ where: { id: 't2' } }))
    let there: unknown = null
    meanwhile('advertisingActionLog.create', 1, () => inside(async () => {
      there = [(await bid('t1')).bidCents, (await db().outboundSyncQueue.findFirstOrThrow({ where: { syncType: 'AD_PRICE_SCALE' } })).syncStatus]
      // Here the process ends; two hours later the sweep looks for what was left in the middle.
      await db().$executeRawUnsafe(`UPDATE "OutboundSyncQueue" SET "updatedAt" = "updatedAt" - interval '2 hours' WHERE "syncType" = 'AD_PRICE_SCALE'`); await reclaimCrashedAdWrites(new Date())
    }))
    await drain(); expect(there).toEqual([42, 'SUCCESS'])
    at(800); await drain(); at(1200); await drain(); expect((await bid('t1')).bidCents).toBe(42); expect(atAmazon().t1).toBe(42)
  })
})

describe('a bid that is refused, after it had taken the place of one that never left', () => {
  it.each([['a limit', () => { world.gate = (ask) => (ask.manual ? denied('campaign_allowlist') : OPEN) }], ['Amazon', () => { world.refuses.set('X-t1', 'HTTP 400 INVALID_ARGUMENT bid') }]] as const)('%s refuses it: Nexus shows what Amazon has, not the one in between', async (_who, refuse) => {
    await send('PATCH', '/ad-targets/t1', { bidCents: 92, ...WINDOW }); at(1); await send('PATCH', '/ad-targets/t1', { bidCents: 21, ...WINDOW }); refuse()
    at(25); await drain(); at(400); await drain(); at(900); await drain()
    expect([(await bid('t1')).bidCents, atAmazon().t1]).toEqual([35, 35])
  })
  it('in a +20 % hour: the bid of the hour is back, and the normal bid from before both', async () => {
    await inside(() => db().adTarget.update({ where: { id: 't1' }, data: { bidCents: 42, baseBidFromCents: 35 } })); world.amazon.set('X-t1', 42)
    await send('PATCH', '/ad-targets/t1', { bidCents: 92, ...WINDOW }); at(1); await send('PATCH', '/ad-targets/t1', { bidCents: 21, ...WINDOW }); world.gate = () => denied('campaign_allowlist'); at(25); await drain()
    expect(await bid('t1')).toEqual({ bidCents: 42, suppressedFromBidCents: null, baseBidFromCents: 35 })
  })
  it.each(['refused', 'stopped'])('in an hour that is raised they went back to the bid the screen showed, and that is %s: the bid stays, and the normal bid is the one from before both', async (how) => {
    await inside(() => db().adTarget.update({ where: { id: 't1' }, data: { bidCents: 42, baseBidFromCents: 35 } })); world.amazon.set('X-t1', 42)
    await send('PATCH', '/ad-targets/t1', { bidCents: 30, ...WINDOW }); at(5); const { body } = await send('PATCH', '/ad-targets/t1', { bidCents: 42, ...WINDOW })
    expect((await bid('t1')).baseBidFromCents).toBe(42)
    if (how === 'refused') { world.gate = () => denied('campaign_allowlist'); at(30); await drain() } else { at(21); await drain(); at(22); await stop({ ids: [body.outboundQueueId] }) }
    expect(await bid('t1')).toEqual({ bidCents: 42, suppressedFromBidCents: null, baseBidFromCents: 35 })
  })
  it.each(['refused', 'stopped'])('long after that Amazon has another bid, and a new wish is %s: Nexus shows what Amazon has, not the bid of long ago', async (how) => {
    await send('PATCH', '/ad-targets/t1', { bidCents: 92, ...WINDOW }); at(1); await send('PATCH', '/ad-targets/t1', { bidCents: 21, ...WINDOW }); world.gate = () => denied('campaign_allowlist'); at(25); await drain()
    expect((await bid('t1')).bidCents).toBe(35)
    at(5_000); world.gate = () => OPEN; world.amazon.set('X-t1', 45); await inside(() => db().adTarget.update({ where: { id: 't1' }, data: { bidCents: 45 } }))
    const { body } = await send('PATCH', '/ad-targets/t1', { bidCents: 60, ...WINDOW })
    if (how === 'refused') { world.gate = () => denied('campaign_allowlist'); at(5_030); await drain() } else { at(5_005); await stop({ ids: [body.outboundQueueId] }) }
    expect([(await bid('t1')).bidCents, atAmazon().t1]).toEqual([45, 45])
  })
  it('a budget: the same', async () => {
    await send('PATCH', '/campaigns/c', { dailyBudget: 40, ...WINDOW }); at(1); await send('PATCH', '/campaigns/c', { dailyBudget: 12, ...WINDOW }); world.gate = () => denied('campaign_allowlist'); at(25); await drain()
    expect(await budget('c')).toBe(20)
  })
})

describe('an older wish of places that a newer one took over at once', () => {
  const wish = async (percentage: number, more: object = WINDOW) => (await send('PATCH', '/campaigns/c/placements', { ...more, partial: true, adjustments: [{ placement: TOP, percentage }] })).body
  const row = (id: string) => inside(() => db().outboundSyncQueue.findUniqueOrThrow({ where: { id }, select: { syncStatus: true, errorCode: true, isDead: true } }))
  beforeEach(async () => { world.lanes.set('X-c', [{ placement: TOP, percentage: 50 }]); await inside(() => db().campaign.update({ where: { id: 'c' }, data: { dynamicBidding: { placementBidding: [{ placement: TOP, percentage: 50 }] } } as never })) })

  it('its row of the queue ends with it, and nobody is told a day later that it was never sent', async () => {
    const { outboundQueueId } = await wish(80); at(5); await wish(60, {})
    expect(await row(outboundQueueId)).toEqual({ syncStatus: 'CANCELLED', errorCode: 'ADS_SUPERSEDED', isDead: false })
    expect((await send('POST', '/mutations/stop', { ids: [outboundQueueId] })).body.tooLate[0].reason).toContain('a newer change replaced it')
    at(60); expect((await drain()).results).toEqual([]); expect(world.lanes.get('X-c')).toEqual([{ placement: TOP, percentage: 60 }])
  })
  it('a row left behind by an older Nexus ends at the next look', async () => {
    const { outboundQueueId } = await wish(80)
    await inside(() => db().adMutation.updateMany({ where: { outboundQueueId }, data: { state: 'SUPERSEDED' } }))
    at(60); await drain()
    expect(await row(outboundQueueId)).toEqual({ syncStatus: 'CANCELLED', errorCode: 'ADS_SUPERSEDED', isDead: false })
  })
})
