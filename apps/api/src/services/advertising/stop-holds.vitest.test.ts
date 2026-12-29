/**
 * While a stop holds a campaign or an ad group, nothing automatic sends a higher bid: no plan, no schedule, no rule, no auto-bid, not the bid brain. It hears
 * "not sent: a stop is on" and asks again when the stop is over; what gives an old bid back for good is remembered and goes out then.
 * Most of them look first and skip a bid that a stop holds low. A bid that the stop had left as it was (it was as low as the stop's own) has nothing to see.
 * The real stops, hourly jobs, mutation layer, queue and worker on PGlite; Amazon is a map (test-support/low-bid-world.ts). Made-up names and amounts.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { OPEN, amazonMock, closeWorld, db, dbMock, gateMock, inside, later, meanwhile, nexus, openWorld, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'

vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('./ads-write-gate.js', (original) => gateMock(original as never))
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async () => 0) }))
vi.mock('./ads-engine-lock.js', async (original) => ({ ...(await original<object>()), guardLiveRun: async (_e: string, fn: () => Promise<unknown>) => ({ ran: true, value: await fn() }) }))
vi.mock('./ads-automation-state.service.js', async (original) => ({ ...(await original<object>()), getAutomationState: async () => ({ autonomy: 'AUTO', halted: false, degraded: false, haltReason: null }) }))

const { runRankDefendCron } = await import('../../jobs/ad-rank-defend.job.js'), { runDaypartingCron } = await import('../../jobs/ad-dayparting.job.js'), { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js')
const stops = await import('./ads-bid-suppression.service.js'), { updateAdGroupWithSync, updateAdTargetWithSync } = await import('./ads-mutation.service.js'), { applyBidOptimization } = await import('./ads-bid-optimizer.service.js')
const { ACTION_HANDLERS } = await import('../automation-rule.service.js'), { reverseJudgedWrite, rollbackByActionLogId } = await import('./rollback.service.js'), { enableLanding, switchOnBid } = await import('./harvest-landing-guard.js')
const { writeOwnedDecisions } = await import('./bid-brain/live-writer.js'), { giveBackPlan, setEnrollment, takeSnapshot } = await import('./bid-brain/enrollment.js'), { putBack } = await import('../agents/tools/ads-bid-brain-enrollment.tools.js')
await import('./automation-action-handlers.js')

type Id = 't1' | 'g'
const BOTH: Id[] = ['t1', 'g'], KIM = { actor: 'user:kim', manual: true, applyImmediately: true } as const, byHand = { actor: 'user:kim', manual: true } as const, BUDGET = { actor: 'automation:budget-manager' } as const, STOCK = { actor: 'automation:retail-guard' } as const
const drain = () => inside(() => drainAdsSyncOnce(200)), arrive = async () => { await later(); await drain() }, atAmazon = (id: string) => world.amazon.get(`X-${id}`), row = async (id: string) => (await nexus())[id]
/** The highest bid that Amazon was asked for since this was taken. */
const since = () => { const from = world.sent.length; return (id: string) => Math.max(0, ...world.sent.slice(from).filter((s) => s.id === `X-${id}`).map((s) => s.cents)) }
const normal = async (id: string, cents: number) => { world.amazon.set(`X-${id}`, cents); await inside(() => (id === 'g' ? db().adGroup.update({ where: { id }, data: { defaultBidCents: cents } }) : db().adTarget.update({ where: { id }, data: { bidCents: cents } }))) }
const set = (id: string, cents: number, how: object) => inside(() => (id === 'g' ? updateAdGroupWithSync({ adGroupId: 'g', patch: { defaultBidCents: cents }, applyImmediately: true, ...how } as never) : updateAdTargetWithSync({ adTargetId: id, patch: { bidCents: cents }, applyImmediately: true, ...how } as never)))
const campaignStop = (how: object, floorCents?: number) => ({
  begin: async () => { await inside(() => stops.suppressCampaignBids('c', { ...how, reason: 'test', floorCents } as never)); await drain() }, end: async () => { await inside(() => stops.restoreCampaignBids('c', { ...how, reason: 'test' } as never)); await drain() },
})
const groupStop = (floorCents?: number) => ({
  begin: async () => { await inside(() => stops.suppressAdGroupBids('g', { ...BUDGET, reason: 'test', floorCents } as never)); await drain() }, end: async () => { await inside(() => stops.restoreAdGroupBids('g', { ...BUDGET, reason: 'test' } as never)); await drain() },
})
const STOPS = { 'by hand': campaignStop(byHand), 'by the budget': campaignStop(BUDGET), 'by the stock': campaignStop(STOCK), 'of the ad group alone': groupStop() }
const TARGETS = [['hold', {}], ['min', { pause: true, floorBidCents: 2 }], ['fixed', { bidMode: 'absolute', bidValueCents: 90 }], ['plus', { bidMode: 'deltaPct', bidDeltaPct: 20 }], ['minus', { bidMode: 'deltaPct', bidDeltaPct: -90 }]] as const
const look = async () => { await inside(() => runRankDefendCron()); await drain() }
const hour = async (key: string) => { await inside(() => db().adSchedule.updateMany({ where: { campaignId: 'c' }, data: { defaultTargetKey: key } })); await look() }
const plan = async (key: string) => {
  for (const [k, over] of TARGETS) await inside(() => db().rankTarget.create({ data: { key: k, name: k, placement: 'PLACEMENT_TOP', biasPct: 0, ...over } as never }))
  await inside(() => db().adSchedule.create({ data: { id: 's', campaignId: 'c', name: 's', enabled: true, timezone: 'UTC', windows: [], defaultTargetKey: 'hold' } as never })); await hour(key)
}
const ENGINE = { actor: 'automation:some-engine', reason: 'test' } as const, WAITS = expect.stringMatching(/^not sent: a stop is on/)

vi.setConfig({ testTimeout: 90_000 })
beforeAll(openWorld, 180_000)
afterAll(closeWorld, 30_000)
beforeEach(async () => { await resetWorld(); world.gate = () => OPEN; await inside(async () => { await db().cronRun.deleteMany({}); await db().adSchedule.deleteMany({}); await db().bidBrainEnrollment.deleteMany({}); await db().bidBrainDecision.deleteMany({}) }) })
afterEach(() => vi.unstubAllEnvs())

describe('the hourly plan', () => {
  it('🔴 its low hour is over while the budget stop stands beside it: the €0.90 of the next hour waits for the budget stop, and comes', async () => {
    await normal('g', 2); await plan('min'); await STOPS['by the budget'].begin(); const high = since(); await hour('fixed'); await look(); expect((await nexus()).by).toBe(BUDGET.actor); expect([atAmazon('g'), high('g')]).toEqual([2, 0])
    await STOPS['by the budget'].end(); await later(); await look(); expect(atAmazon('g')).toBe(90); await hour('hold'); expect(atAmazon('g')).toBe(2)
  })
  it.each(['by hand', 'by the stock'] as const)('🔴 the same with a stop %s', async (kind) => {
    await normal('g', 2); await plan('min'); await STOPS[kind].begin(); const high = since(); await hour('fixed'); expect(high('g')).toBe(0); await STOPS[kind].end(); await later(); await look(); expect(atAmazon('g')).toBe(90)
  })
  it('an hour that took 90 % off is over while a stop at 9 cents is on: the old bid waits for the end of the stop', async () => {
    await plan('minus'); expect(atAmazon('t2')).toBe(6); await groupStop(9).begin(); const high = since(); await hour('hold'); expect(high('t2')).toBeLessThan(10); await groupStop().end(); await later(); await look(); expect(await row('t2')).toEqual([60, null]); expect(atAmazon('t2')).toBe(60)
  })
})

describe('a classic schedule', () => {
  const window = async (startHour: number, endHour: number) => { await inside(() => db().adSchedule.update({ where: { id: 's' }, data: { windows: [{ startHour, endHour, bidMultiplierPct: 100 }] as never } })); await inside(() => runDaypartingCron()); await drain() }
  it('🔴 a window with +100 % opens in the stop of an ad group: a keyword that the stop had left at 5 cents waits, and has it when the stop ends', async () => {
    await normal('t1', 5); await inside(() => db().adSchedule.create({ data: { id: 's', campaignId: 'c', name: 's', enabled: true, timezone: 'UTC', windows: [] } as never })); await groupStop(9).begin(); const high = since()
    await window(0, 24); await window(0, 24); expect(high('t1')).toBeLessThan(6); await groupStop().end(); await later(); await window(0, 24); expect([atAmazon('t1'), atAmazon('t2')]).toEqual([10, 120])
  })
})

/** An engine that raises t1 from its own 2 (or 5) cents to 45, each by its own way in. */
const ENGINES: Record<string, (id: string) => Promise<unknown>> = {
  'auto-bid': (id) => inside(() => applyBidOptimization({ changes: [{ targetId: id, proposedBidCents: 45 }], actor: 'auto-bid' })),
  'a rule on Auto that sets a bid': (id) => inside(() => ACTION_HANDLERS.bid_apply!({ type: 'bid_apply', op: 'set', value: 0.45, adTargetId: id } as never, {}, { dryRun: false, ruleId: 'r1' } as never)),
  'a rule on Auto that defends a rank': () => inside(() => ACTION_HANDLERS.raise_bids_for_rank_defense!({ type: 'raise_bids_for_rank_defense', percent: 50, campaignId: 'c' } as never, {}, { dryRun: false, ruleId: 'r1' } as never)),
  'any other': (id) => set(id, 45, ENGINE),
}
describe.each(Object.entries(ENGINES))('%s', (name, run) => {
  const wants = name.includes('rank') ? 8 : 45
  it.each([['of the campaign', campaignStop(BUDGET, 9)], ['of the ad group alone', groupStop(9)]] as const)('🔴 a stop %s: nothing higher goes out; when it is over, the next run brings the right bid', async (_kind, stop) => {
    await normal('t1', 5); await stop.begin(); expect(await row('t1')).toEqual([5, null]); const high = since(); await run('t1'); await arrive(); expect(high('t1')).toBe(0); expect(await row('t1')).toEqual([5, null])
    await stop.end(); await later(); await run('t1'); await arrive(); expect(atAmazon('t1')).toBe(wants); expect(await row('t1')).toEqual([wants, null])
  })
})
it('a rule that a stop holds back says so, and is no failed rule', async () => {
  await normal('t1', 5); await groupStop(9).begin(); expect(await ENGINES['a rule on Auto that sets a bid']!('t1')).toMatchObject({ ok: true, output: { skipped: 'held-low', why: expect.stringContaining('stop') } })
  expect(await ENGINES['a rule on Auto that defends a rank']!('t1')).toMatchObject({ ok: true, output: { skipped: 'held-low' } })
})

describe.each(BOTH)('%s: what a stop holds back, and what it lets through', (id) => {
  it.each(Object.entries(STOPS))('🔴 a stop %s: a higher bid of an engine is not sent and nothing is remembered', async (_kind, stop) => {
    await normal(id, 2); await stop.begin(); const high = since(), said = await set(id, 45, ENGINE); await drain(); expect(said).toMatchObject({ ok: false, error: WAITS, outboundQueueId: null }); expect([high(id), await row(id)]).toEqual([0, [2, null]])
    await stop.end(); await later(); expect(await set(id, 45, ENGINE)).toMatchObject({ ok: true }); await drain(); expect(atAmazon(id)).toBe(45)
  })
  it('🔴 a bid that the stop holds low: refused too, and the old bid comes back, not the one of the engine', async () => {
    await normal(id, 30); await STOPS['by hand'].begin(); expect(await set(id, 45, ENGINE)).toMatchObject({ ok: false, error: WAITS }); await drain(); expect(atAmazon(id)).toBe(2); await STOPS['by hand'].end(); expect([atAmazon(id), await row(id)]).toEqual([30, [30, null]])
  })
  it('a lower bid goes at once; so does a higher one without a stop', async () => {
    await normal(id, 8); await campaignStop(byHand, 9).begin(); expect(await set(id, 5, ENGINE)).toMatchObject({ ok: true }); await drain(); expect(atAmazon(id)).toBe(5); await STOPS['by hand'].end(); await later()
    expect(await set(id, 45, ENGINE)).toMatchObject({ ok: true }); await drain(); expect(atAmazon(id)).toBe(45)
  })
  it('a change that must not be lost (a price that moved) is remembered, as a bid of a person', async () => {
    await normal(id, 2); await STOPS['by hand'].begin(); expect(await set(id, 45, { ...ENGINE, asNormalBid: true })).toMatchObject({ ok: true, keptForAfterStop: { bidCents: 45 } }); await drain(); expect(atAmazon(id)).toBe(2); await STOPS['by hand'].end(); expect(atAmazon(id)).toBe(45)
  })
  it('🔴 two stops at once, and one ends: still nothing; the second ends: it goes', async () => {
    await normal(id, 2); await STOPS['by hand'].begin(); await STOPS['by the budget'].begin(); await STOPS['of the ad group alone'].begin(); const high = since()
    await STOPS['by the budget'].end(); expect(await set(id, 45, ENGINE)).toMatchObject({ ok: false, error: WAITS }); await STOPS['by hand'].end(); expect(await set(id, 45, ENGINE)).toMatchObject({ ok: false, error: WAITS }); await drain(); expect(high(id)).toBe(0)
    await STOPS['of the ad group alone'].end(); await later(); expect(await set(id, 45, ENGINE)).toMatchObject({ ok: true }); await drain(); expect(atAmazon(id)).toBe(45)
  })
  it.each(['by hand', 'of the ad group alone'] as const)('🔴 a stop %s begins while the bid is on its way', async (kind) => {
    await normal(id, 2); meanwhile(id === 'g' ? 'adGroup.findUnique' : 'adTarget.findUnique', 1, STOPS[kind].begin); const high = since(), said = await set(id, 45, ENGINE); await drain()
    expect(said).toMatchObject({ ok: false, error: WAITS }); expect([high(id), (await row(id) as number[])[0]]).toEqual([0, 2]); await STOPS[kind].end(); await later(); await set(id, 45, ENGINE); await drain(); expect([atAmazon(id), await row(id)]).toEqual([45, [45, null]])
  })
  it('🔴 a stop begins while an ended one gives this bid back: it stays low, and comes back when the new one ends', async () => {
    await normal(id, 40); await STOPS['by hand'].begin(); const high = since(); meanwhile(id === 'g' ? 'adGroup.findUnique' : 'adTarget.findUnique', 1, STOPS['by the budget'].begin); await STOPS['by hand'].end(); await drain(); await later(); await drain()
    expect((await nexus()).by).toBe(BUDGET.actor); expect([atAmazon(id), high(id)]).toEqual([2, 0]); await STOPS['by the budget'].end(); await later(); await drain(); expect([atAmazon(id), await row(id)]).toEqual([40, [40, null]])
  })
  it('Sponsored Brands and Display: as before (a stop does not lower their bids, so there is nothing to hold)', async () => {
    await inside(() => db().campaign.update({ where: { id: 'c' }, data: { adProduct: 'SPONSORED_DISPLAY', bidsSuppressedAt: new Date(), bidsSuppressedBy: BUDGET.actor, bidsSuppressedFloorCents: 2 } })); const said = await set(id, 45, { ...ENGINE, allowSbSd: true }); expect(said.error ?? '').not.toMatch(/a stop is on/)
  })
})

describe('what puts an old bid back', () => {
  /** An engine took this bid down to 8 cents; its line in the log. */
  const cut = async (from: number, to: number) => { await normal('t1', from); const r = await set('t1', to, { ...ENGINE, force: true }); await drain(); return r.actionLogId! }
  it.each([['a person, on "Did it help?"', { ...KIM }], ['auto-undo', { actor: 'automation:auto-undo' }]])('🔴 %s puts a cut back in the middle of a stop: nothing goes out in the stop, and the old bid is there after it', async (_who, who) => {
    const actionLogId = await cut(40, 8); await campaignStop(BUDGET, 9).begin(); const high = since(), said = await inside(() => reverseJudgedWrite({ actionLogId, reason: 'test', ...who } as never)); await arrive(); expect(high('t1')).toBe(0)
    await STOPS['by the budget'].end(); await later(); if (!said.ok) { expect(said.reason).toMatch(/a stop is on/); expect(await inside(() => reverseJudgedWrite({ actionLogId, reason: 'test', ...who } as never))).toMatchObject({ ok: true }) } await arrive(); expect(atAmazon('t1')).toBe(40)
  })
  it('🔴 "Take back" of an engine\'s cut in the middle of a stop: the person hears that a stop is on, the line can be taken back later, and then the old bid is there', async () => {
    const actionLogId = await cut(40, 8); await campaignStop(BUDGET, 9).begin(); const high = since(), back = () => inside(() => rollbackByActionLogId({ actionLogId, actor: 'user:kim', reason: 'test', manual: true } as never))
    expect(JSON.stringify(await back())).toMatch(/not sent: a stop is on/); await arrive(); expect(high('t1')).toBe(0); await STOPS['by the budget'].end(); await later(); expect(await back()).toMatchObject({ ok: true }); await arrive(); expect(atAmazon('t1')).toBe(40)
  })
  it('🔴 a stop begins while a "Take back" is on its way: nothing goes out in the stop', async () => {
    const seen: unknown[] = []
    for (const read of [1, 2, 3, 4]) {
      await resetWorld(); const actionLogId = await cut(40, 8); meanwhile('adTarget.findUnique', read, campaignStop(BUDGET, 9).begin); const high = since(); await inside(() => rollbackByActionLogId({ actionLogId, actor: 'user:kim', reason: 'test', manual: true } as never)); world.slowRead = null
      await arrive(); if ((await nexus()).stop === 'on') seen.push(high('t1'))
    }
    expect(seen.length).toBeGreaterThan(0); expect(seen.every((cents) => (cents as number) < 10)).toBe(true)
  })
  it('🔴 a harvest switches a paused keyword on again in an ad group that is stopped alone: it starts low, and its bid comes when the stop ends', async () => {
    for (const own of [30, 2]) {
      await resetWorld(); await normal('t1', own); await inside(() => db().adTarget.update({ where: { id: 't1' }, data: { status: 'PAUSED' } })); await STOPS['of the ad group alone'].begin(); const high = since(), who = { actor: 'user:kim', manual: true, reason: 'test' }
      const start = await inside(() => switchOnBid({ targetId: 't1', wantCents: 45, who })); expect(start.cents).toBe(45); expect(await inside(() => enableLanding('t1', start.cents, { ...who, actor: 'automation:harvest', manual: false }))).toMatchObject({ ok: true }); await drain()
      expect([high('t1') < 3, (await inside(() => db().adTarget.findUniqueOrThrow({ where: { id: 't1' } }))).status]).toEqual([true, 'ENABLED']); await STOPS['of the ad group alone'].end(); expect(atAmazon('t1')).toBe(45)
    }
  })
})

describe('the bid brain', () => {
  const live = async () => { vi.stubEnv('NEXUS_BID_BRAIN_MODE', 'live'); await inside(() => setEnrollment({ campaignId: 'c', marketplace: 'IT', op: 'live', by: 'user:kim' })) }
  const guard = { posture: 'auto', permit: () => ({ forward: true, restore: true, floor: true }), settle() {}, report: () => ({}) } as never
  const decides = (over: object) => inside(() => writeOwnedDecisions([{ campaignId: 'c', market: 'IT', decision: { targetId: 't1', action: 'write', layer: 'goal', currentCents: 2, bidCents: 45, goalBidCents: 45, placements: [], dataDay: '2026-10-01', why: 'test', step: null, clash: null, goal: null, confidence: null, expectedAcos: null, ...over } as never }], { runId: 'run-1', guard }))
  it.each([['a bid of its goal', {}], ['a bid it gives back', { layer: 'restore' }]])('🔴 a stop begins while %s is on its way: not sent, and asked again after the stop', async (_what, over) => {
    await normal('t1', 2); await live(); meanwhile('adTarget.findUnique', 1, STOPS['by the budget'].begin); const high = since(), said = await decides(over); await arrive(); expect(high('t1')).toBe(0); expect(said).toMatchObject({ queued: 0, refused: 1, refusedReasons: [WAITS] })
    await STOPS['by the budget'].end(); await later(); expect(await decides(over)).toMatchObject({ queued: 1 }); await arrive(); expect(atAmazon('t1')).toBe(45)
  })
  it('the low hour of its own plan is no stop to it: it gives those bids back itself, before the mark goes', async () => {
    await normal('t1', 2); await live(); await inside(() => db().campaign.update({ where: { id: 'c' }, data: { bidsSuppressedAt: new Date(), bidsSuppressedBy: 'automation:rank-defend-s', bidsSuppressedFloorCents: 2 } }))
    for (const [over, cents] of [[{ layer: 'restore' }, 45], [{ currentCents: 45, bidCents: 50 }, 50]] as const) { expect(await decides(over)).toMatchObject({ queued: 1 }); await arrive(); expect(atAmazon('t1')).toBe(cents) }
  })
  const leave = async (snapshot: Awaited<ReturnType<typeof takeSnapshot>>) => {
    await inside(() => setEnrollment({ campaignId: 'c', marketplace: 'IT', op: 'give-back', by: 'user:kim' })); const out = await inside(async () => putBack('c', await giveBackPlan('c', snapshot), { actor: 'user:kim', reason: 'test', changeSetId: 'leave-1', manual: true, confirmOwnLimits: true })); await drain(); return out
  }
  /** What the brain does in a stop: its keywords down to the stop's bid, the bid before kept on each row (shadow.ts rememberFloors). */
  const floors = async () => { for (const id of ['t1', 't2']) { const cents = ((await row(id)) as number[])[0]!; await set(id, 2, { actor: 'automation:bid-brain', force: true }); await inside(() => db().adTarget.update({ where: { id }, data: { suppressedFromBidCents: cents } })) } await drain() }
  it('🔴 a campaign leaves the brain in the middle of a stop: its old bids are remembered, and come when the stop ends', async () => {
    const snapshot = await inside(() => takeSnapshot('c')); await live(); await normal('t1', 50); await normal('t2', 20); await STOPS['by the budget'].begin(); await floors(); const high = since(), out = await leave(snapshot)
    expect(out).toMatchObject({ sent: 0, afterTheStop: 2, refused: [] }); expect([high('t1'), high('t2'), atAmazon('t1'), atAmazon('t2')]).toEqual([0, 0, 2, 2]); await STOPS['by the budget'].end(); await later(); await drain(); expect([atAmazon('t1'), atAmazon('t2'), await row('t1'), await row('t2')]).toEqual([35, 60, [35, null], [60, null]])
  })
  it('🔴 the same with two stops: the first ends and nothing comes, the second ends and all is back', async () => {
    const snapshot = await inside(() => takeSnapshot('c')); await live(); await normal('t1', 50); await STOPS['by the budget'].begin(); await STOPS['by the stock'].begin(); await floors(); const high = since(); await leave(snapshot)
    await STOPS['by the budget'].end(); await later(); await drain(); expect([(await nexus()).by, high('t1'), high('t2')]).toEqual([STOCK.actor, 0, 0]); await STOPS['by the stock'].end(); await later(); await drain(); expect([atAmazon('t1'), atAmazon('t2')]).toEqual([35, 60])
  })
  it('🔴 a keyword whose own bid was as low as the stop\'s when the brain took the campaign: it has that bid again after the stop', async () => {
    await normal('t1', 2); const snapshot = await inside(() => takeSnapshot('c')); await live(); await normal('t1', 50); await STOPS['by the budget'].begin(); await floors(); await leave(snapshot); await STOPS['by the budget'].end(); await later(); await drain(); expect(atAmazon('t1')).toBe(2)
  })
  it('🔴 it leaves while its own floor for an empty stock holds the bids (no stop is on): the old bid at once, and a later stop gives back that one', async () => {
    const snapshot = await inside(() => takeSnapshot('c')); await live(); await normal('t1', 50); await floors(); await leave(snapshot); expect(atAmazon('t1')).toBe(35); await later(); await STOPS['by hand'].begin(); expect(atAmazon('t1')).toBe(2); await STOPS['by hand'].end(); expect([atAmazon('t1'), atAmazon('t2')]).toEqual([35, 60])
  })
  it('it leaves without a stop: the old bids go out at once, as before', async () => {
    const snapshot = await inside(() => takeSnapshot('c')); await live(); await normal('t1', 50); expect(await leave(snapshot)).toMatchObject({ sent: 1, refused: [] }); expect([atAmazon('t1'), await row('t1')]).toEqual([35, [35, null]])
  })
})
