/**
 * "Take back" of a bid that a person set in an hour with bids of its own (+20 %, a fixed bid, a classic multiplier). Such a change moves two bids: the one in
 * force, and the normal bid that comes back after the hour. Both go back, whenever it is pressed; and a normal bid that somebody set since stays.
 * The same for a bid that such an hour or a stop holds by then.
 * The real hourly jobs, mutation layer, stops, queue and worker on PGlite; Amazon is a map (test-support/low-bid-world.ts). Made-up names and amounts.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { OPEN, amazonMock, atAmazon, closeWorld, db, dbMock, denied, gateMock, hoursPass, inside, later, meanwhile, nexus, openWorld, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'

const ads = vi.hoisted(() => ({ halted: false }))
vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('./ads-write-gate.js', (original) => gateMock(original as never))
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async () => 0) }))
vi.mock('./ads-engine-lock.js', async (original) => ({ ...(await original<object>()), guardLiveRun: async (_e: string, fn: () => Promise<unknown>) => ({ ran: true, value: await fn() }) }))
vi.mock('./ads-automation-state.service.js', async (original) => ({ ...(await original<object>()), getAutomationState: async () => ({ autonomy: 'AUTO', halted: ads.halted, degraded: false, haltReason: null }) }))

const { runRankDefendCron } = await import('../../jobs/ad-rank-defend.job.js'), { runDaypartingCron } = await import('../../jobs/ad-dayparting.job.js'), { runLowBidWatchOnce } = await import('../../jobs/ads-low-bid-watch.job.js'), { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js')
const stops = await import('./ads-bid-suppression.service.js'), { updateAdGroupWithSync, updateAdTargetWithSync } = await import('./ads-mutation.service.js'), { rollbackByActionLogId } = await import('./rollback.service.js')
const { deleteRankScheduleGroup, saveRankScheduleGroup } = await import('./ads-create.service.js'), { patchRankScheduleGroup } = await import('./rank-schedule-group.service.js'), { setEngineSwitch } = await import('../automation/engine-switch.service.js')

type Id = 't1' | 'g'
const NORMAL = { t1: 35, g: 40 }, PLUS = { t1: 42, g: 48 }, BOTH: Id[] = ['t1', 'g']
const drain = () => inside(() => drainAdsSyncOnce(200))
const target = (key: string, over: object = {}) => inside(() => db().rankTarget.create({ data: { key, name: key, placement: 'PLACEMENT_TOP', biasPct: 0, ...over } as never }))
const schedule = (over: object) => inside(() => db().adSchedule.create({ data: { id: 's', campaignId: 'c', name: 's', enabled: true, timezone: 'UTC', windows: [], ...over } as never }))
/** The plan's hour is this one now; one quarter-hour run, and Amazon takes what it sent. The same one again: the next run in the same hour. */
const hour = async (key: string) => { await inside(() => db().adSchedule.updateMany({ where: { campaignId: 'c' }, data: { defaultTargetKey: key } })); await inside(() => runRankDefendCron()); await drain() }
const windows = (pct: number | null) => [{ startHour: 0, endHour: 24, ...(pct == null ? {} : { bidMultiplierPct: pct }) }]
const classic = async (pct: number | null) => { await inside(() => db().adSchedule.update({ where: { id: 's' }, data: { windows: windows(pct) as never } })); await inside(() => runDaypartingCron()); await drain() }
const row = (id: Id) => inside(async () => { const r = id === 'g' ? await db().adGroup.findUniqueOrThrow({ where: { id } }) : await db().adTarget.findUniqueOrThrow({ where: { id } }); return { bid: 'defaultBidCents' in r ? r.defaultBidCents : r.bidCents, low: r.suppressedFromBidCents, base: r.baseBidFromCents } })
/** A person sets a bid, and it arrives. Its line in the log. */
const set = async (id: Id, cents: number, by = 'kim', press?: string) => {
  const how = { actor: `user:${by}` as const, manual: true, applyImmediately: true, ...(press ? { changeSetId: press } : {}) }
  const r = await inside(() => (id === 'g' ? updateAdGroupWithSync({ adGroupId: 'g', patch: { defaultBidCents: cents }, ...how }) : updateAdTargetWithSync({ adTargetId: id, patch: { bidCents: cents }, ...how }))); expect(r.error).toBeNull(); await drain(); return r.actionLogId!
}
/** Kim's bid, on its way: the worker has not taken it yet. */
const waits = async (id: Id, cents: number, press?: string) => {
  const how = { actor: 'user:kim', manual: true, applyImmediately: true, ...(press ? { changeSetId: press } : {}) } as const
  const r = await inside(() => (id === 'g' ? updateAdGroupWithSync({ adGroupId: 'g', patch: { defaultBidCents: cents }, ...how }) : updateAdTargetWithSync({ adTargetId: id, patch: { bidCents: cents }, ...how }))); expect(r.error).toBeNull(); return r.actionLogId!
}
/** Kim presses "Take back" of this line. `sent`: what went to Amazon for its bid. */
const back = async (line: string) => {
  const { entityId } = await inside(() => db().advertisingActionLog.findUniqueOrThrow({ where: { id: line } })); world.sent = []
  const r = await inside(() => rollbackByActionLogId({ actionLogId: line, actor: 'user:kim', reason: 'test', manual: true, onlyIfStillStands: true, ownLimits: 'yes' })); await drain()
  return { ok: r.ok, reversed: r.reversed, reason: r.reason, normalBack: r.normalBack, sent: world.sent.filter((s) => s.id === `X-${entityId}`).map((s) => s.cents) }
}
/** The hours with bids of their own are over. What is the bid for good? */
const inTheEnd = async (id: Id) => { for (let i = 0; i < 3; i++) { await hour('hold'); await later(1); await drain() } expect((await nexus()).stop).toBe('none'); expect((await row(id)).base).toBeNull(); return (atAmazon() as Record<Id, number>)[id] }

vi.setConfig({ testTimeout: 90_000 })
beforeAll(openWorld, 180_000)
afterAll(closeWorld, 30_000)
beforeEach(async () => { await resetWorld(); world.gate = () => OPEN; ads.halted = false; await inside(async () => { await db().cronRun.deleteMany({}); await db().adSchedule.deleteMany({}); await db().rankScheduleGroup.deleteMany({}) }) })

describe('an hourly plan', () => {
  beforeEach(async () => {
    await target('hold'); await target('fixed', { bidMode: 'absolute', bidValueCents: 90 }); await target('plus', { bidMode: 'deltaPct', bidDeltaPct: 20 }); await target('half', { bidMode: 'deltaPct', bidDeltaPct: -50 }); await target('triple', { bidMode: 'deltaPct', bidDeltaPct: 200 })
    await target('min', { pause: true, floorBidCents: 2 }); await schedule({ defaultTargetKey: 'hold' })
  })

  it.each(BOTH)('🔴 %s: in the same hour the bid of the hour goes back at once, and the normal bid is the old one', async (id) => {
    await hour('plus'); const line = await set(id, 45); expect(await back(line)).toMatchObject({ ok: true, reversed: 1, sent: [PLUS[id]] })
    expect(await row(id)).toMatchObject({ bid: PLUS[id], base: NORMAL[id] }); world.sent = []; await hour('plus'); expect(world.sent).toEqual([]); expect(await inTheEnd(id)).toBe(NORMAL[id])
  })
  it('🔴 an ad group with a fixed bid for the hour', async () => {
    await hour('fixed'); expect(atAmazon().g).toBe(90); const line = await set('g', 45); expect(await back(line)).toMatchObject({ ok: true, reversed: 1, sent: [90] }); expect(await inTheEnd('g')).toBe(40)
  })
  it.each(BOTH)('🔴 %s: the plan has looked again and worked from the new bid: the normal bid goes back, and its next run sets the hour', async (id) => {
    await hour('plus'); const line = await set(id, 45); await hour('plus'); expect((await row(id)).bid).toBe(54)
    expect(await back(line)).toMatchObject({ ok: true, reversed: 1, sent: [] }); expect(await row(id)).toMatchObject({ bid: 54, base: NORMAL[id] }); await hour('plus'); expect((atAmazon() as Record<Id, number>)[id]).toBe(PLUS[id]); expect(await inTheEnd(id)).toBe(NORMAL[id])
  })
  it.each(BOTH)('🔴 %s: the hour is over: the old normal bid goes out, not the bid of that hour', async (id) => {
    await hour('plus'); const line = await set(id, 45); await hour('hold'); expect(await row(id)).toMatchObject({ bid: 45, base: null }); expect(await back(line)).toMatchObject({ ok: true, reversed: 1, sent: [NORMAL[id]] }); expect(await inTheEnd(id)).toBe(NORMAL[id])
  })
  it.each(BOTH)('🔴 %s: in the next hour with another bid', async (id) => {
    await hour('plus'); const line = await set(id, 45); await hour('half'); expect(await back(line)).toMatchObject({ ok: true, reversed: 1, sent: [] }); await hour('half'); expect((atAmazon() as Record<Id, number>)[id]).toBe(Math.round(NORMAL[id] / 2)); expect(await inTheEnd(id)).toBe(NORMAL[id])
  })
  it.each(BOTH)('🔴 %s: while a person\'s stop holds it, nothing is sent, and the old bid comes back after the stop', async (id) => {
    await hour('plus'); const line = await set(id, 45); await inside(() => stops.suppressCampaignBids('c', { actor: 'user:kim', manual: true, reason: 'stop' })); await drain()
    expect(await back(line)).toMatchObject({ ok: true, reversed: 1, sent: [] }); expect(await row(id)).toEqual({ bid: 2, low: PLUS[id], base: NORMAL[id] })
    await inside(() => stops.restoreCampaignBids('c', { actor: 'user:kim', manual: true, reason: 'start' })); await drain(); expect((atAmazon() as Record<Id, number>)[id]).toBe(PLUS[id]); expect(await inTheEnd(id)).toBe(NORMAL[id])
  })
  it.each(BOTH)('🔴 %s: in a low hour of the plan', async (id) => {
    await hour('plus'); const line = await set(id, 45); await hour('min'); expect((await row(id)).bid).toBe(2); expect(await back(line)).toMatchObject({ ok: true, reversed: 1, sent: [] }); expect((await row(id)).bid).toBe(2); expect(await inTheEnd(id)).toBe(NORMAL[id])
  })
  it.each(BOTH)('🔴 %s: the stop is over, but Amazon refused what it gave back: the old normal bid is asked for, and nothing else after it', async (id) => {
    await hour('plus'); const line = await set(id, 45); await inside(() => stops.suppressCampaignBids('c', { actor: 'user:kim', manual: true, reason: 'stop' })); await drain()
    world.refuses.set(`X-${id}`, (n) => (n === 45 ? 'HTTP 400 INVALID_ARGUMENT bid' : null)); await inside(() => stops.restoreCampaignBids('c', { actor: 'user:kim', manual: true, reason: 'start' })); await drain(); expect((await row(id)).bid).toBe(2)
    expect(await back(line)).toMatchObject({ ok: true, reversed: 1, sent: [NORMAL[id]] }); world.refuses.clear(); await hour('plus'); expect((atAmazon() as Record<Id, number>)[id]).toBe(PLUS[id]); expect(await inTheEnd(id)).toBe(NORMAL[id])
  })
  it.each(BOTH)('🔴 %s: two bids in one hour, each alone: the older one stays while the newer one stands, then both go back', async (id) => {
    await hour('plus'); const one = await set(id, 45), two = await set(id, 55)
    expect(await back(one)).toMatchObject({ ok: false, reversed: 0, sent: [], reason: expect.stringMatching(/^Changed since: now normal bid €0\.55/) })
    expect(await back(two)).toMatchObject({ ok: true, reversed: 1, sent: [45] }); expect(await row(id)).toMatchObject({ bid: 45, base: 45 })
    expect(await back(one)).toMatchObject({ ok: true, reversed: 1, sent: [PLUS[id]] }); expect(await inTheEnd(id)).toBe(NORMAL[id])
  })
  it.each([['in the hour', 'plus', false], ['after the next look of the plan', 'plus', true], ['after the hour', 'hold', true]] as const)('🔴 two bids of one press, taken back together %s', async (_name, next, look) => {
    for (const id of BOTH) { await hour('plus'); await set(id, 45, 'kim', `press-${id}`); const two = await set(id, 55, 'kim', `press-${id}`); if (look) await hour(next); expect(await back(two)).toMatchObject({ ok: true, reversed: 2 }); expect(await inTheEnd(id)).toBe(NORMAL[id]) }
  })
  it.each(BOTH)('🔴 %s: several bids of one press go back with one write, on both sides of an hour and from the 2 cents of a stop', async (id) => {
    await hour('plus'); await set(id, 45, 'kim', 'in'); await set(id, 55, 'kim', 'in'); const two = await set(id, 65, 'kim', 'in'); expect(await back(two)).toMatchObject({ ok: true, reversed: 3, sent: [PLUS[id]] }); expect(await row(id)).toMatchObject({ base: NORMAL[id] }); expect(await inTheEnd(id)).toBe(NORMAL[id])
    await set(id, 45, 'kim', 'both'); await hour('plus'); const later = await set(id, 55, 'kim', 'both'); expect(await back(later)).toMatchObject({ ok: true, reversed: 2 }); expect(await inTheEnd(id)).toBe(NORMAL[id])
    await inside(() => stops.suppressCampaignBids('c', { actor: 'user:kim', manual: true, reason: 'stop' })); await drain(); world.refuses.set(`X-${id}`, (n) => (n === NORMAL[id] ? 'HTTP 400 INVALID_ARGUMENT bid' : null)); await inside(() => stops.restoreCampaignBids('c', { actor: 'user:kim', manual: true, reason: 'start' })); await drain(); world.refuses.clear(); expect((await row(id)).bid).toBe(2)
    await set(id, 45, 'kim', 'low'); const last = await set(id, 55, 'kim', 'low'); expect(await back(last)).toMatchObject({ ok: true, reversed: 2, sent: [NORMAL[id]] }); expect(await inTheEnd(id)).toBe(NORMAL[id])
  })
  it('🔴 one bid of a press in the hour, the other while a stop holds it: both go back during the stop', async () => {
    for (const id of BOTH) {
      await hour('plus'); await set(id, 45, 'kim', `stop-${id}`); await inside(() => stops.suppressCampaignBids('c', { actor: 'user:kim', manual: true, reason: 'stop' })); await drain(); const two = await set(id, 55, 'kim', `stop-${id}`)
      expect(await back(two)).toMatchObject({ ok: true, reversed: 2, sent: [] }); await inside(() => stops.restoreCampaignBids('c', { actor: 'user:kim', manual: true, reason: 'start' })); await drain(); expect(await inTheEnd(id)).toBe(NORMAL[id])
    }
  })
  it.each(BOTH)('🔴 %s: somebody set a newer normal bid: it stays, in the same hour and after the plan worked from it, and the answer says so', async (id) => {
    await hour('plus'); const line = await set(id, 45); await set(id, 50, 'lee')
    for (const look of [false, true]) { if (look) await hour('plus'); expect(await back(line)).toMatchObject({ ok: false, reversed: 0, sent: [], reason: expect.stringMatching(/^Changed since: now normal bid €0\.50/) }) }
    expect(await inTheEnd(id)).toBe(50); expect(await back(line)).toMatchObject({ ok: false, reversed: 0, reason: expect.stringMatching(/^Changed since: now (default )?bid €0\.50/) })
  })
  it.each(BOTH)('🔴 %s: the normal bid itself, set in the hour: after the hour there is nothing to send, never the bid of the hour', async (id) => {
    await hour('plus'); const line = await set(id, NORMAL[id]); await hour('hold'); expect(await back(line)).toMatchObject({ ok: true, sent: [] }); expect(await inTheEnd(id)).toBe(NORMAL[id])
  })
  it.each(BOTH)('%s: taking back the taking back brings both bids again', async (id) => {
    await hour('plus'); await back(await set(id, 45)); const undo = await inside(() => db().advertisingActionLog.findFirstOrThrow({ where: { entityId: id, actionType: 'AD_BID_UPDATE', userId: 'user:kim' }, orderBy: { createdAt: 'desc' } }))
    expect(await back(undo.id)).toMatchObject({ ok: true, reversed: 1, sent: [45] }); expect(await inTheEnd(id)).toBe(45)
  })
  it('the way back is refused as it leaves: the bid and the normal bid are the new ones again, and the change is not marked', async () => {
    await hour('plus'); const line = await set('t1', 45); await inside(() => rollbackByActionLogId({ actionLogId: line, actor: 'user:kim', reason: 'test', manual: true, onlyIfStillStands: true, ownLimits: 'yes' })); world.gate = () => denied('entity_bounds'); await drain(); world.gate = () => OPEN
    expect(await row('t1')).toMatchObject({ bid: 45, base: 45 }); expect((await inside(() => db().advertisingActionLog.findUniqueOrThrow({ where: { id: line } }))).rolledBackAt).toBeNull(); expect(await back(line)).toMatchObject({ ok: true, reversed: 1, sent: [42] })
  })
  const stop = async () => { await inside(() => stops.suppressCampaignBids('c', { actor: 'user:kim', manual: true, reason: 'stop' })); await drain() }, start = async () => { await inside(() => stops.restoreCampaignBids('c', { actor: 'user:kim', manual: true, reason: 'start' })); await drain() }
  it.each(BOTH)('%s: a bid set outside such an hour goes back as before', async (id) => {
    const line = await set(id, 45); expect(await back(line)).toMatchObject({ ok: true, reversed: 1, sent: [NORMAL[id]] }); expect(await inTheEnd(id)).toBe(NORMAL[id])
    const again = await set(id, 45); await set(id, 50, 'lee'); expect(await back(again)).toMatchObject({ ok: false, reversed: 0, sent: [], reason: expect.stringMatching(/^Changed since: now (default )?bid €0\.50/) }); expect(await inTheEnd(id)).toBe(50)
  })
  describe('a bid set outside such an hour, taken back while something holds it: nothing is sent for it, and the old normal bid comes back', () => {
    it.each(BOTH.flatMap((id) => [[id, 'plus', 54], [id, 'half', 23]] as const))('🔴 %s: a later hour, %s', async (id, later, holds) => {
      const line = await set(id, 45); await hour(later); expect((await row(id)).bid).toBe(holds); expect(await back(line)).toMatchObject({ ok: true, reversed: 1, sent: [] }); expect(await row(id)).toMatchObject({ bid: holds, base: NORMAL[id] })
      await hour(later); expect((atAmazon() as Record<Id, number>)[id]).toBe(later === 'plus' ? PLUS[id] : Math.round(NORMAL[id] / 2)); expect(await inTheEnd(id)).toBe(NORMAL[id])
    })
    it('🔴 a later hour with a fixed bid', async () => { const line = await set('g', 45); await hour('fixed'); expect(await back(line)).toMatchObject({ ok: true, reversed: 1, sent: [] }); expect(await row('g')).toMatchObject({ bid: 90, base: 40 }); expect(await inTheEnd('g')).toBe(40) })
    it.each(BOTH)('🔴 %s: a stop', async (id) => {
      const line = await set(id, 45); await stop(); expect(await back(line)).toMatchObject({ ok: true, reversed: 1, sent: [] }); expect(await row(id)).toEqual({ bid: 2, low: NORMAL[id], base: null }); world.sent = []; await start()
      expect(world.sent.filter((x) => x.id === `X-${id}`).map((x) => x.cents)).toEqual([NORMAL[id]]); expect(await inTheEnd(id)).toBe(NORMAL[id])
    })
    it.each(BOTH)('🔴 %s: a low hour of the plan', async (id) => { const line = await set(id, 45); await hour('min'); expect(await back(line)).toMatchObject({ ok: true, reversed: 1, sent: [] }); expect((await row(id)).bid).toBe(2); expect(await inTheEnd(id)).toBe(NORMAL[id]) })
    it.each(BOTH)('🔴 %s: somebody set a newer normal bid: it stays, and the answer names it', async (id) => {
      const line = await set(id, 45); await set(id, 50, 'lee'); await hour('plus'); expect((await row(id)).bid).toBe(60); const no = { ok: false, reversed: 0, sent: [], reason: expect.stringMatching(/^Changed since: now normal bid €0\.50/) }
      expect(await back(line)).toMatchObject(no); await hour('hold'); await stop(); expect(await back(line)).toMatchObject(no); await start(); expect(await inTheEnd(id)).toBe(50)
    })
    it.each(BOTH)('🔴 %s: a newer one that was set while the stop holds it stays too', async (id) => { const line = await set(id, 45); await stop(); await set(id, 50, 'lee'); expect(await back(line)).toMatchObject({ ok: false, reversed: 0, sent: [], reason: expect.stringMatching(/^Changed since: now normal bid €0\.50/) }); await start(); expect(await inTheEnd(id)).toBe(50) })
    it.each(BOTH)('🔴 %s: two bids of one press, before and after it began: both go back', async (id) => {
      await set(id, 45, 'kim', `a-${id}`); await stop(); const one = await set(id, 55, 'kim', `a-${id}`); expect(await back(one)).toMatchObject({ ok: true, reversed: 2, sent: [] }); await start(); expect(await inTheEnd(id)).toBe(NORMAL[id])
      await set(id, 45, 'kim', `b-${id}`); await hour('plus'); const two = await set(id, 55, 'kim', `b-${id}`); expect(await back(two)).toMatchObject({ ok: true, reversed: 2 }); expect(await inTheEnd(id)).toBe(NORMAL[id])
    })
  })

  describe('a bid that stood at the 2 cents of a stop that is over (Amazon had refused what the stop gave back) when the person set theirs', () => {
    const stuck = async (id: Id, cents = 55, press?: string) => { await stop(); world.refuses.set(`X-${id}`, (n) => (n === NORMAL[id] || n === PLUS[id] ? 'HTTP 400 INVALID_ARGUMENT bid' : null)); await start(); expect((await row(id)).bid).toBe(2); world.refuses.clear(); return set(id, cents, 'kim', press) }
    it.each(BOTH)('🔴 %s: taken back at once: the bid from before the stop is sent', async (id) => { const line = await stuck(id); expect(await back(line)).toMatchObject({ ok: true, reversed: 1, sent: [NORMAL[id]] }); expect(await inTheEnd(id)).toBe(NORMAL[id]) })
    it.each(BOTH)('🔴 %s: after a later hour, and while a new stop holds it', async (id) => {
      const one = await stuck(id); await hour('plus'); await hour('hold'); expect(await back(one)).toMatchObject({ ok: true, reversed: 1, sent: [NORMAL[id]] }); const two = await stuck(id); await stop(); expect(await back(two)).toMatchObject({ ok: true, reversed: 1, sent: [] })
      expect(await row(id)).toEqual({ bid: 2, low: NORMAL[id], base: null }); await start(); expect(await inTheEnd(id)).toBe(NORMAL[id])
    })
    it.each(BOTH)('🔴 %s: taken back in an hour that began since: the normal bid is the one from before the stop, never 2 cents', async (id) => {
      const line = await stuck(id); await hour('plus'); expect(await back(line)).toMatchObject({ ok: true, reversed: 1, sent: [] }); expect(await row(id)).toMatchObject({ base: NORMAL[id] }); await hour('plus'); expect((atAmazon() as Record<Id, number>)[id]).toBe(PLUS[id]); expect(await inTheEnd(id)).toBe(NORMAL[id])
    })
    it.each(BOTH)('🔴 %s: set inside such an hour: what the stop remembered goes back, not 2 cents, and the plan does the rest', async (id) => {
      await hour('plus'); const line = await stuck(id); expect((await row(id)).base).toBe(55); const r = await back(line); expect(r).toMatchObject({ ok: true, reversed: 1 }); expect([[NORMAL[id]], [PLUS[id]]]).toContainEqual(r.sent)
      await hour('plus'); expect((atAmazon() as Record<Id, number>)[id]).toBe(PLUS[id]); expect(await inTheEnd(id)).toBe(NORMAL[id])
    })
    it.each(BOTH)('🔴 %s: a press that begins with the same number as before the stop, and goes on: all of it goes back to that number', async (id) => {
      for (const later of [null, 'plus']) {
        await stuck(id, NORMAL[id], 'same'); await set(id, 50, 'kim', 'same'); if (later) await hour(later); const last = await set(id, 67, 'kim', 'same')
        expect(await back(last)).toMatchObject({ ok: true, reversed: 3 }); expect(await inTheEnd(id)).toBe(NORMAL[id]); await inside(() => db().advertisingActionLog.updateMany({ where: { executionId: 'same' }, data: { executionId: null } }))
      }
    })
    it.each(BOTH)('🔴 %s: the same number as before the stop: there is nothing to put back', async (id) => { const line = await stuck(id, NORMAL[id]); expect(await back(line)).toMatchObject({ ok: true, sent: [] }); expect(await inTheEnd(id)).toBe(NORMAL[id]) })
  })
  describe('a bid that still waited when an hour or a stop took its place: it was never sent, but it is the normal bid', () => {
    const status = async (line: string) => (await inside(() => db().advertisingActionLog.findUniqueOrThrow({ where: { id: line } }))).amazonResponseStatus
    it.each(BOTH)('🔴 %s: a stop, in an hour with bids of its own and outside', async (id) => {
      for (const at of ['plus', 'hold']) {
        await hour(at); const line = await waits(id, 55); await stop(); await drain(); expect(await status(line)).toBe('SUPERSEDED'); expect(await back(line)).toMatchObject({ ok: true, reversed: 1, sent: [], normalBack: { stop: 1 } }); await start(); expect(await inTheEnd(id)).toBe(NORMAL[id])
      }
    })
    it.each(BOTH)('🔴 %s: the stop that took its place is over: the bid stands by then, and the old one is sent', async (id) => {
      const line = await waits(id, 55); await stop(); await drain(); expect(await status(line)).toBe('SUPERSEDED'); await start(); expect((atAmazon() as Record<Id, number>)[id]).toBe(55); expect(await back(line)).toMatchObject({ ok: true, reversed: 1, sent: [NORMAL[id]] }); expect(await inTheEnd(id)).toBe(NORMAL[id])
    })
    it.each(BOTH)('%s: a newer bid of somebody took its place: that one stays, and there is nothing to put back', async (id) => {
      const line = await waits(id, 55); await set(id, 50, 'lee'); expect(await status(line)).toBe('SUPERSEDED'); expect(await back(line)).toMatchObject({ reversed: 0, sent: [] }); expect(await inTheEnd(id)).toBe(50)
    })
  })
  describe('two bids for one keyword in one press, and the first one never went out by itself: all of the press goes back, and never to the bid in its middle', () => {
    /** The first bid is 55, the second one 50: what goes back is the bid from before the press, not 55. */
    const FIRST = {
      'it still waited': (id: Id) => waits(id, 55, 'two'),
      'a stop kept it, and the stop is over': async (id: Id) => { await stop(); await set(id, 55, 'kim', 'two'); await start(); expect((atAmazon() as Record<Id, number>)[id]).toBe(55) },
    } as const
    const THEN = { 'nothing else happened': null, 'an hour of +20 % began': 'plus', 'a low hour began': 'min', 'a person stopped the ads': 'stop' } as const, two = (key: string) => inside(() => db().advertisingActionLog.findMany({ where: { executionId: 'two' }, orderBy: { createdAt: 'desc' } }).then((l: Array<Record<string, unknown>>) => l.map((x) => x[key])))
    for (const how of Object.keys(FIRST) as Array<keyof typeof FIRST>) describe(how, () => {
      it.each(BOTH.flatMap((id) => (Object.keys(THEN) as Array<keyof typeof THEN>).map((then) => [id, then] as const)))('🔴 %s: %s', async (id, then) => {
        await FIRST[how](id); const last = await set(id, 50, 'kim', 'two'), next = THEN[then]; if (next === 'stop') await stop(); else if (next) await hour(next)
        expect(await back(last)).toMatchObject({ ok: true, reversed: 2 }); if (next === 'stop') await start(); expect(await inTheEnd(id)).toBe(NORMAL[id]); expect((await two('rolledBackAt')).every(Boolean)).toBe(true)
      })
      it.each(BOTH)('🔴 %s: in an hour with bids of its own', async (id) => { await hour('plus'); await FIRST[how](id); const last = await set(id, 50, 'kim', 'two'); expect(await back(last)).toMatchObject({ ok: true, reversed: 2 }); expect((await row(id)).base).toBe(NORMAL[id]); expect(await inTheEnd(id)).toBe(NORMAL[id]) })
      it.each(BOTH)('🔴 %s: the second one is the old bid again: there is nothing to put back, and nothing is sent', async (id) => {
        for (const at of ['hold', 'plus']) { await hour(at); await FIRST[how](id); const last = await set(id, NORMAL[id], 'kim', 'two'); expect(await back(last)).toMatchObject({ reversed: 0, sent: [] }); expect(await inTheEnd(id)).toBe(NORMAL[id]); await inside(() => db().advertisingActionLog.updateMany({ where: { executionId: 'two' }, data: { executionId: null } })) }
      })
    })
    it.each(BOTH)('%s: Amazon refused the first one, so the second one began at the old bid: that one goes back', async (id) => {
      world.refuses.set(`X-${id}`, (n) => (n === 55 ? 'HTTP 400 INVALID_ARGUMENT bid' : null)); await set(id, 55, 'kim', 'two'); world.refuses.clear(); const last = await set(id, 50, 'kim', 'two'); expect(await back(last)).toMatchObject({ ok: true, reversed: 1, sent: [NORMAL[id]] }); expect(await inTheEnd(id)).toBe(NORMAL[id])
    })
    it.each(BOTH)('🔴 %s: the bid and more in one line after it, so they go back line by line: all of it, or an honest no that names the bid in the middle', async (id) => {
      const both = async () => { const how = { actor: 'user:kim', manual: true, applyImmediately: true, changeSetId: 'two' } as const, r = await inside(() => (id === 'g' ? updateAdGroupWithSync({ adGroupId: 'g', patch: { defaultBidCents: 50, status: 'PAUSED' }, ...how }) : updateAdTargetWithSync({ adTargetId: id, patch: { bidCents: 50, status: 'PAUSED' }, ...how }))); expect(r.error).toBeNull(); await drain(); return r.actionLogId! }
      await FIRST['it still waited'](id); expect(await back(await both())).toMatchObject({ ok: true, reversed: 2 }); expect(await inTheEnd(id)).toBe(NORMAL[id]); await inside(() => db().advertisingActionLog.updateMany({ where: { executionId: 'two' }, data: { executionId: null } }))
      await FIRST['a stop kept it, and the stop is over'](id); expect(await back(await both())).toMatchObject({ ok: false, reversed: 0, sent: [], reason: expect.stringMatching(new RegExp(`^Not put back: this press changed it more than once.* to (default )?bid €0\\.55, not to (default )?bid €0\\.${NORMAL[id]} from before it`)) }); expect(await inTheEnd(id)).toBe(50)
    })
    it.each(BOTH.flatMap((id) => (Object.keys(THEN) as Array<keyof typeof THEN>).map((then) => [id, then] as const)))('🔴 %s: Amazon refused one between them, which left nothing behind; %s', async (id, then) => {
      await FIRST['a stop kept it, and the stop is over'](id); world.refuses.set(`X-${id}`, (n) => (n === 60 ? 'HTTP 400 INVALID_ARGUMENT bid' : null)); await set(id, 60, 'kim', 'two'); world.refuses.clear(); const last = await set(id, 50, 'kim', 'two'), next = THEN[then]
      if (next === 'stop') await stop(); else if (next) await hour(next); expect(await back(last)).toMatchObject({ ok: true, reversed: 2 }); if (next === 'stop') await start(); expect(await inTheEnd(id)).toBe(NORMAL[id])
    })
    it.each(BOTH)('🔴 %s: one kept, one refused, one waited, and the last one is the old bid: nothing is sent, and no bid of the middle comes', async (id) => {
      await FIRST['a stop kept it, and the stop is over'](id); await hour('plus'); world.refuses.set(`X-${id}`, (n) => (n === 45 ? 'HTTP 400 INVALID_ARGUMENT bid' : null)); await set(id, 45, 'kim', 'two'); world.refuses.clear(); await waits(id, 45, 'two'); const last = await set(id, NORMAL[id], 'kim', 'two')
      for (const later of ['half', 'plus']) { await hour(later); expect(await back(last)).toMatchObject({ reversed: 0, sent: [] }); expect((await row(id)).base).toBe(NORMAL[id]) } expect(await inTheEnd(id)).toBe(NORMAL[id])
    })
    it.each(BOTH)('🔴 %s: three that two stops kept, taken back during the second one', async (id) => {
      await hour('min'); await set(id, 45, 'kim', 'two'); await set(id, 60, 'kim', 'two'); await hour('hold'); await hour('plus'); expect((atAmazon() as Record<Id, number>)[id]).toBe(72); await stop(); const last = await set(id, 45, 'kim', 'two'); expect(await row(id)).toEqual({ bid: 2, low: 45, base: 45 })
      expect(await back(last)).toMatchObject({ ok: true, reversed: 3, sent: [] }); expect(await row(id)).toMatchObject({ bid: 2, low: NORMAL[id], base: NORMAL[id] }); await start(); await hour('plus'); expect((atAmazon() as Record<Id, number>)[id]).toBe(PLUS[id]); expect(await inTheEnd(id)).toBe(NORMAL[id])
    })
    it.each(BOTH)('🔴 %s: both kept by one stop: during it and after it, in an hour and outside', async (id) => {
      for (const at of ['hold', 'plus']) for (const over of [false, true]) {
        await hour(at); await stop(); await set(id, 45, 'kim', 'two'); const last = await set(id, 55, 'kim', 'two'); if (over) await start(); expect(await back(last)).toMatchObject({ ok: true, reversed: 2 }); if (!over) await start(); expect(await inTheEnd(id)).toBe(NORMAL[id]); await inside(() => db().advertisingActionLog.updateMany({ where: { executionId: 'two' }, data: { executionId: null } }))
      }
    })
    it('two that a rule set under a stop, taken back by a person', async () => {
      await stop(); let last = ''; for (const bidCents of [45, 55]) last = (await inside(() => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents }, actor: 'automation:rule-r1', asNormalBid: true, applyImmediately: true, changeSetId: 'two' }))).actionLogId!
      expect(await row('t1')).toMatchObject({ bid: 2, low: 55 }); expect(await back(last)).toMatchObject({ ok: true, reversed: 2, sent: [] }); expect(await row('t1')).toMatchObject({ bid: 2, low: 35 }); await start(); expect(await inTheEnd('t1')).toBe(35)
    })
    it.each(BOTH)('🔴 %s: two bids in two different hours: the bid of the first hour is not sent into the second one', async (id) => {
      await hour('triple'); expect((atAmazon() as Record<Id, number>)[id]).toBe(3 * NORMAL[id]); await set(id, 45, 'kim', 'two'); await hour('half'); const last = await set(id, 55, 'kim', 'two')
      expect(await back(last)).toMatchObject({ ok: true, reversed: 2, sent: [], normalBack: { plan: 1 } }); expect(await row(id)).toMatchObject({ bid: 55, base: NORMAL[id] }); await hour('half'); expect((atAmazon() as Record<Id, number>)[id]).toBe(Math.round(NORMAL[id] / 2)); expect(await inTheEnd(id)).toBe(NORMAL[id])
    })
    it.each(BOTH)('🔴 %s: the same, and the hours are over', async (id) => { await hour('triple'); await set(id, 45, 'kim', 'two'); await hour('half'); const last = await set(id, 55, 'kim', 'two'); await hour('hold'); expect(await back(last)).toMatchObject({ ok: true, reversed: 2, sent: [NORMAL[id]] }); expect(await inTheEnd(id)).toBe(NORMAL[id]) })
  })
  describe('a person sets the very number that is in force already: it is their normal bid from now on, and nothing is sent', () => {
    /** As `set`, with what the save answers. `sent`: what went to Amazon for it. */
    const same = async (id: Id, cents: number, more: object = {}) => {
      world.sent = []; const how = { actor: 'user:kim', manual: true, applyImmediately: true, ...more } as const
      const r = await inside(() => (id === 'g' ? updateAdGroupWithSync({ adGroupId: 'g', patch: { defaultBidCents: cents }, ...how }) : updateAdTargetWithSync({ adTargetId: id, patch: { bidCents: cents }, ...how }))); await drain(); return { r, sent: world.sent.map((s) => s.cents), line: r.actionLogId! }
    }
    const lines = () => inside(() => db().advertisingActionLog.count({ where: { userId: { startsWith: 'user:' } } }))
    it.each(BOTH)('🔴 %s: +20 percent had made it: after the hour that number stands', async (id) => {
      await hour('plus'); const s = await same(id, PLUS[id]); expect(s.r).toMatchObject({ ok: true, error: null, outboundQueueId: null, becameNormal: { bidCents: PLUS[id], wasCents: NORMAL[id] } }); expect(s.sent).toEqual([]); expect(await row(id)).toMatchObject({ bid: PLUS[id], base: PLUS[id] })
      // Once more the same: now there is nothing to change.
      expect((await same(id, PLUS[id])).r).toMatchObject({ error: 'no_changes', actionLogId: null, alreadyNormal: { bidCents: PLUS[id], by: 'you' } }); expect(await inTheEnd(id)).toBe(PLUS[id])
    })
    it.each(BOTH.flatMap((id) => (['at once', 'after the next look', 'after the hour', 'under a stop'] as const).map((when) => [id, when] as const)))('🔴 %s: "Take back" %s: the old normal bid is back', async (id, when) => {
      await hour('plus'); const { line } = await same(id, PLUS[id]); if (when === 'after the next look') await hour('plus'); if (when === 'after the hour') await hour('hold'); if (when === 'under a stop') await stop()
      expect(await back(line)).toMatchObject({ ok: true, reversed: 1, sent: when === 'after the hour' ? [NORMAL[id]] : [] }); if (when === 'under a stop') await start(); expect(await inTheEnd(id)).toBe(NORMAL[id]); expect(await back(line)).toMatchObject({ reversed: 0, sent: [] })
    })
    it('🔴 a fixed bid of the hour', async () => { await hour('fixed'); const s = await same('g', 90); expect([s.r.becameNormal, s.sent]).toEqual([{ bidCents: 90, wasCents: 40 }, []]); expect(await inTheEnd('g')).toBe(90); expect(await back(s.line)).toMatchObject({ ok: true, reversed: 1, sent: [40] }); expect(await inTheEnd('g')).toBe(40) })
    it.each(BOTH)('🔴 %s: the 2 cents of a low hour, set by hand', async (id) => {
      await hour('min'); const s = await same(id, 2); expect([s.r.error, s.r.becameNormal, s.r.keptForAfterStop, s.sent]).toEqual([null, { bidCents: 2, wasCents: NORMAL[id] }, undefined, []]); expect(await back(s.line)).toMatchObject({ ok: true, reversed: 1, sent: [] }); await same(id, 2); expect(await inTheEnd(id)).toBe(2)
    })
    it.each(BOTH)('🔴 %s: the 2 cents that a stop left there (Amazon had refused its way back)', async (id) => {
      await stop(); world.refuses.set(`X-${id}`, (n) => (n === NORMAL[id] ? 'HTTP 400 INVALID_ARGUMENT bid' : null)); await start(); world.refuses.clear(); expect((await row(id)).bid).toBe(2)
      const s = await same(id, 2); expect([s.r.becameNormal, s.sent]).toEqual([{ bidCents: 2, wasCents: NORMAL[id] }, []]); expect(await back(s.line)).toMatchObject({ ok: true, reversed: 1, sent: [NORMAL[id]] }); expect(await inTheEnd(id)).toBe(NORMAL[id])
    })
    it.each(BOTH)('%s: without such an hour "no changes" stays, and there is no line; an engine that comes to that number by chance changes nothing either', async (id) => {
      const before = await lines(); expect((await same(id, NORMAL[id])).r).toMatchObject({ ok: true, error: 'no_changes', actionLogId: null }); expect(await lines()).toBe(before)
      await hour('plus'); expect((await same(id, PLUS[id], { actor: 'automation:rule-r1', manual: false })).r).toMatchObject({ ok: true, error: 'no_changes' }); expect((await row(id)).base).toBe(NORMAL[id]); expect(await inTheEnd(id)).toBe(NORMAL[id])
    })
    it.each(BOTH)('🔴 %s: one of two bids of a press: both go back, whichever came first', async (id) => {
      await hour('plus'); await same(id, PLUS[id], { changeSetId: 'one' }); const two = await set(id, 70, 'kim', 'one'); expect(await back(two)).toMatchObject({ ok: true, reversed: 2 }); expect((await row(id)).base).toBe(NORMAL[id]); expect(await inTheEnd(id)).toBe(NORMAL[id])
      await set(id, 45, 'kim', 'two'); await hour('plus'); const last = await same(id, 54, { changeSetId: 'two' }); expect(last.r.becameNormal).toEqual({ bidCents: 54, wasCents: 45 }); expect(await back(last.line)).toMatchObject({ ok: true, reversed: 2 }); expect(await inTheEnd(id)).toBe(NORMAL[id])
    })
    it.each(BOTH)('🔴 %s: somebody set a newer one: it stays, and the answer names it; and one that stands on this one says "you"', async (id) => {
      await hour('plus'); const older = await set(id, 45); await hour('plus'); const { line } = await same(id, 54); expect((await back(older)).reason).toMatch(/^Changed since: now normal bid €0\.54, set by you\./); await set(id, 70, 'lee'); expect(await back(line)).toMatchObject({ ok: false, reversed: 0, sent: [], reason: expect.stringMatching(/^Changed since: now normal bid €0\.70/) }); expect(await inTheEnd(id)).toBe(70)
    })
    it('🔴 the bid and more in one press: the pause goes out, the number is the normal bid, and both go back', async () => {
      await hour('plus'); const r = await inside(() => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents: 42, status: 'PAUSED' }, actor: 'user:kim', manual: true, applyImmediately: true })); await drain(); expect(await row('t1')).toMatchObject({ bid: 42, base: 42 })
      expect(await back(r.actionLogId!)).toMatchObject({ ok: true, reversed: 1 }); expect(await row('t1')).toMatchObject({ base: 35 }); expect((await inside(() => db().adTarget.findUniqueOrThrow({ where: { id: 't1' } }))).status).toBe('ENABLED'); expect(await inTheEnd('t1')).toBe(35)
    })
    it('🔴 many at once, and a file: this one is saved, the other one goes; a yes of the Keyword Tracker the same', async () => {
      const { bulkUpdateAdTargetBids } = await import('./ads-mutation.service.js'), { applyPlan } = await import('./bulksheet/apply.js'), { linesOf, NORMAL_NOW } = await import('./bulksheet/look.js'), kim = { actor: 'user:kim', manual: true } as const
      await hour('plus'); const many = await inside(() => bulkUpdateAdTargetBids({ entries: [{ adTargetId: 't1', bidCents: 42 }, { adTargetId: 't2', bidCents: 65 }], ...kim, applyImmediately: true, changeSetId: 'many' })); await drain()
      expect([many.applied, many.skipped, many.outcomes.map((o) => [!!o.outboundQueueId, o.becameNormal?.bidCents ?? null])]).toEqual([2, 0, [[false, 42], [true, null]]]); expect(await back(many.outcomes[0]!.actionLogId!)).toMatchObject({ ok: true, reversed: 2 }); expect(await row('t1')).toMatchObject({ base: 35 })
      const file = { rowIndex: 0, entity: 'Keyword', operation: 'Update', targetId: 't1', label: 'one', status: 'UPDATE', diffs: [{ field: 'Bid', current: '0.35', next: '0.42' }] }
      expect(await inside(() => applyPlan(db() as never, 'job-same', [file] as never, { ...kim, applyImmediately: true, strict: false, conflicts: 'skip' } as never))).toMatchObject({ applied: 1, results: [{ outcome: 'APPLIED', message: NORMAL_NOW }] }); expect((await inside(() => linesOf('job-same'))).lines.get('t1')).toEqual({ state: 'made', why: NORMAL_NOW })
      const one = await inside(() => db().advertisingActionLog.findFirstOrThrow({ where: { executionId: 'import:job-same' } })); expect(await back(one.id)).toMatchObject({ ok: true, reversed: 1 }); expect((await inside(() => linesOf('job-same'))).lines.get('t1')).toEqual({ state: 'back' })
      expect((await same('t1', 42, { manual: false, asNormalBid: true })).r.becameNormal).toEqual({ bidCents: 42, wasCents: 35 })
    })
    it.each(BOTH)('🔴 %s: two people set it in one moment: one of them does, the other one hears that it is so already, and never "Changed since"', async (id) => {
      await inside(() => db().userProfile.createMany({ data: [{ id: 'lee', displayName: 'Lee', email: 'lee@example.test' }, { id: 'kim', displayName: 'Kim', email: 'kim@example.test' }], skipDuplicates: true } as never)); await hour('plus')
      const two = await Promise.all((['kim', 'lee'] as const).map((by) => inside(() => (id === 'g' ? updateAdGroupWithSync({ adGroupId: 'g', patch: { defaultBidCents: PLUS.g }, actor: `user:${by}`, manual: true, applyImmediately: true }) : updateAdTargetWithSync({ adTargetId: id, patch: { bidCents: PLUS.t1 }, actor: `user:${by}`, manual: true, applyImmediately: true })))))
      const first = two.findIndex((r) => r.becameNormal), second = two[1 - first]!; expect(two[first]).toMatchObject({ ok: true, error: null }); expect(second).toMatchObject({ ok: true, error: 'no_changes', alreadyNormal: { bidCents: PLUS[id], by: ['Kim', 'Lee'][first] } }); expect(second.changedSince).toBeUndefined(); expect(await row(id)).toMatchObject({ base: PLUS[id] })
    })
    describe('"Stop" means that nothing of the press stands', () => {
      const WHO = { id: 'kim', may: () => true }
      /** One press of Kim that can be stopped: its id, while it is open. */
      const press = async <T>(work: (id: string) => Promise<T>) => { const { inPress, personsWindow } = await import('./person-window.js'); let id = ''; const answer = await inside(() => inPress({ stopWindow: 'person' }, 'user:kim', () => work(id = personsWindow()!.press.id))); return { id, answer } }
      const many = async (entries: Array<{ adTargetId: string; bidCents: number }>) => (await import('./ads-mutation.service.js')).bulkUpdateAdTargetBids({ entries, actor: 'user:kim', manual: true, stopWindow: 'person' })
      it('🔴 one bid goes out, one was in force already: both are the old ones again, and the answer names the second', async () => {
        const { stopPress } = await import('./stop-writes.js'); await hour('plus'); const t2 = () => inside(() => db().adTarget.findUniqueOrThrow({ where: { id: 't2' } })), was = await t2()
        const { id, answer } = await press(() => many([{ adTargetId: 't1', bidCents: 42 }, { adTargetId: 't2', bidCents: 65 }])); expect(await row('t1')).toMatchObject({ base: 42 }); world.sent = []
        expect(await inside(() => stopPress(id, WHO))).toMatchObject({ ok: true, count: 1, tookBack: [answer.outcomes[0]!.actionLogId] }); await drain(); expect(world.sent).toEqual([]); expect(await row('t1')).toMatchObject({ bid: 42, base: 35 })
        // Nobody has set a bid here: auto-bid and the Brain are free for both keywords, and auto-undo finds nothing newer than an engine's change from before it.
        const { personBidTargetIds } = await import('./bid-grid.service.js'), { judgedWriteStands } = await import('./rollback.service.js'); expect([...await inside(() => personBidTargetIds({ targetIds: ['t1', 't2'] }))]).toEqual([])
        for (const [entityId, bidCents] of [['t1', 42], ['t2', was.bidCents]] as const) expect(await inside(async () => { await db().advertisingActionLog.updateMany({ where: { entityId, userId: { startsWith: 'automation:' } }, data: { createdAt: new Date(Date.now() - 120_000) } }); return judgedWriteStands({ id: 'x', entityType: 'AD_TARGET', actionType: 'AD_BID_UPDATE', createdAt: new Date(Date.now() - 60_000), entityId, payloadAfter: { bidCents } }) })).toBeNull()
        expect(await t2()).toMatchObject({ bidCents: was.bidCents, baseBidFromCents: was.baseBidFromCents })
      })
      it('🔴 stopped while it is being sent: a bid that a stop keeps goes back too, and the next one is not saved', async () => {
        const { stopPress } = await import('./stop-writes.js'); await stop(); let after: Awaited<ReturnType<typeof many>> | null = null
        await press(async (id) => { await many([{ adTargetId: 't1', bidCents: 45 }]); expect(await row('t1')).toMatchObject({ low: 45 }); expect(await stopPress(id, WHO)).toMatchObject({ ok: true, count: 0, tookBack: [expect.any(String)] }); after = await many([{ adTargetId: 't2', bidCents: 65 }]) })
        expect(after!).toMatchObject({ applied: 0, failed: 1 }); expect(await row('t1')).toMatchObject({ low: 35 }); await start(); expect(await inTheEnd('t1')).toBe(35)
      })
      it('🔴 the process ended in the middle of the press: Nexus stops what is there, and this one goes back too', async () => {
        const { stopLeftPresses } = await import('./left-presses.js'); await hour('plus')
        await press(async (id) => { await many([{ adTargetId: 't1', bidCents: 42 }, { adTargetId: 't2', bidCents: 65 }]); await db().adPress.updateMany({ where: { id }, data: { aliveAt: new Date(Date.now() - 3_600_000) } }); expect(await stopLeftPresses()).toEqual({ stopped: 1 }) })
        expect(await row('t1')).toMatchObject({ bid: 42, base: 35 }); world.sent = []; await later(1); await drain(); expect(world.sent).toEqual([]); expect(await inTheEnd('t1')).toBe(35)
      })
      it('too late to stop: nothing is stopped, and this one stays too', async () => {
        const { stopPress } = await import('./stop-writes.js'); await hour('plus'); const { id } = await press(() => many([{ adTargetId: 't1', bidCents: 42 }, { adTargetId: 't2', bidCents: 65 }])); await later(1); await drain()
        const out = await inside(() => stopPress(id, WHO)); expect(out.ok).toBe(false); expect(out.tookBack).toBeUndefined(); expect(await row('t1')).toMatchObject({ base: 42 })
      })
      it('🔴 a file: the line is a stopped one, so the same file can send it again', async () => {
        const { applyPlan } = await import('./bulksheet/apply.js'), { linesOf, waitingOf, waysOf } = await import('./bulksheet/look.js'), { stopFile } = await import('./stop-writes.js'); await hour('plus')
        const line = (rowIndex: number, targetId: string, current: string, next: string) => ({ rowIndex, entity: 'Keyword', operation: 'Update', targetId, label: targetId, status: 'UPDATE', diffs: [{ field: 'Bid', current, next }] })
        await press(() => applyPlan(db() as never, 'job-stop', [line(0, 't1', '0.35', '0.42'), line(1, 't2', '0.60', '0.65')] as never, { actor: 'user:kim', manual: true, applyImmediately: false, stopWindow: 'person', strict: false, conflicts: 'skip' } as never))
        const waiting = await inside(() => waitingOf('job-stop')); expect(waiting).toHaveLength(1); expect(await inside(() => stopFile(waiting, WHO))).toMatchObject({ ok: true, tookBack: [expect.any(String)] })
        expect([...(await inside(() => linesOf('job-stop'))).lines.values()].map((l) => l.state)).toEqual(['stopped', 'stopped']); expect((await inside(() => waysOf(['job-stop']))).get('job-stop')).toMatchObject({ stopped: 2, back: 0, made: 0 }); expect(await row('t1')).toMatchObject({ base: 35 })
      })
    })
    it('🔴 the Change log has a line of it, from the old normal bid to the new one, with its "Take back"; a bid page counts it as the person\'s own', async () => {
      const { listChanges } = await import('./ads-changes.service.js'), { personBidTargetIds } = await import('./bid-grid.service.js'), { load } = await import('./today/log.js'), day = { from: new Date(Date.now() - 86_400_000), to: new Date(Date.now() + 60_000), limit: 50 }
      await hour('plus'); const { line } = await same('t1', 42), of = async (field?: string) => (await inside(() => listChanges({ ...day, entityId: 't1', ...(field ? { field } : {}) } as never))).items.filter((r) => r.actor === 'user:kim')
      for (const f of ['bid', undefined]) expect(await of(f)).toEqual([expect.objectContaining({ field: 'bid', oldValue: '35', newValue: '42', nexusOnly: true, delivery: null, undoable: true, undoActionLogId: line })]); expect(await of('defaultBid')).toEqual([])
      expect([...await inside(() => personBidTargetIds({ targetIds: ['t1'] }))]).toEqual(['t1']); expect((await inside(() => load(day.from, day.to, false, false, true))).lines.find((l) => l.id === `amazon:a:${line}:bid`)).toMatchObject({ what: 'bid', before: '35', after: '42', went: 'nexus', why: 'In force already: it is the normal bid now', back: { can: 'back', id: line } })
      // Who may not see money reads the same reason: it holds no amount.
      expect((await inside(() => load(day.from, day.to, false, true, true))).lines.find((l) => l.id === `amazon:a:${line}:bid`)).toMatchObject({ before: null, after: null, why: 'In force already: it is the normal bid now' }); await back(line); expect(await of()).toEqual([expect.objectContaining({ undoable: false, undoActionLogId: null, undoBlockedReason: 'Already undone.' })])
    })
  })
  /**
   * The rule behind all of the cases above: whatever became of the bids of one press, it goes back to the bid from before it, or it stays whole and the answer
   * says what stands. Every one alone, each 3rd mix of two, each 17th of three and each 97th of four, a keyword and an ad group in turn, with and without a later hour.
   * `EVERY_MIX=2/9` runs the third of nine parts of all 780, for a change of stepsOf (rollback.service.ts).
   */
  describe('🔴 every mix of what can become of the bids of one press', () => {
    const only = (id: Id, cents: number) => world.refuses.set(`X-${id}`, (n) => (n === cents ? 'HTTP 400 INVALID_ARGUMENT bid' : null))
    const BECAME = {
      arrived: (id: Id, cents: number) => set(id, cents, 'kim', 'mix'), waits: (id: Id, cents: number) => waits(id, cents, 'mix'), refused: async (id: Id, cents: number) => { only(id, cents); await set(id, cents, 'kim', 'mix'); world.refuses.clear() },
      kept: async (id: Id, cents: number) => { await stop(); await set(id, cents, 'kim', 'mix'); await start() }, replaced: async (id: Id, cents: number) => { await waits(id, cents, 'mix'); await stop(); await start() },
    } as const, KINDS = Object.keys(BECAME) as Array<keyof typeof BECAME>, CENTS = [55, 45, 60, 50]
    const mixes = (n: number): Array<Array<keyof typeof BECAME>> => (n ? mixes(n - 1).flatMap((m) => KINDS.map((k) => [...m, k])) : [[]])
    const [part = 0, parts = 0] = (process.env.EVERY_MIX ?? '').split('/').map(Number)
    it.each([[1, 1], [2, 3], [3, 17], [4, 97]])('of %s', async (n, step) => {
      const wrong: string[] = []
      for (const [i, mix] of mixes(n).entries()) {
        if (parts ? i % parts !== part : i % step) continue
        const turn = parts ? i + Math.floor(i / 5) : Math.floor(i / step), id = BOTH[turn % 2]!, later = turn % 4 > 1; await inside(async () => { await db().advertisingActionLog.updateMany({ where: { executionId: 'mix' }, data: { executionId: null } }) })
        await hour('hold'); for (const [at, kind] of mix.entries()) await BECAME[kind](id, CENTS[at]!)
        await drain(); const now = await row(id), stands = Math.max(now.bid, now.low ?? 0); if (later) await hour('plus')
        const last = await inside(() => db().advertisingActionLog.findFirstOrThrow({ where: { executionId: 'mix' }, orderBy: { createdAt: 'desc' } })), r = await back(last.id), end = await inTheEnd(id)
        const whole = end === NORMAL[id] && (r.reversed > 0 || stands === NORMAL[id]), no = r.reversed === 0 && end === stands && !!r.reason
        if (!whole && !no) wrong.push(`${id} ${mix.join(', ')}${later ? ', then +20 percent' : ''}: it stood at ${stands}, ended at ${end}; ${r.ok ? 'ok' : 'no'}, ${r.reversed} back, ${r.reason ?? 'no reason'}`)
        if (end !== NORMAL[id]) await set(id, NORMAL[id])
      }
      expect(wrong).toEqual([])
    }, 1_500_000)
    it('in an hour of +20 percent, and one of them is the number that the hour had made', async () => {
      const wrong: string[] = [], same = async (id: Id) => { await hour('plus'); const now = await row(id); if (now.bid !== now.base) await set(id, now.bid, 'kim', 'mix') }, HERE = { ...BECAME, same }, kinds = Object.keys(HERE) as Array<keyof typeof HERE>
      const list = [2, 3].flatMap((n) => Array.from({ length: n }).reduce<Array<Array<keyof typeof HERE>>>((all) => all.flatMap((m) => kinds.map((k) => [...m, k])), [[]])).filter((m) => m.includes('same')).filter((_, i) => parts ? i % parts === part : i % 11 === 0)
      for (const [i, mix] of list.entries()) {
        const id = BOTH[i % 2]!; await inside(async () => { await db().advertisingActionLog.updateMany({ where: { executionId: 'mix' }, data: { executionId: null } }) }); await hour('plus')
        for (const [at, kind] of mix.entries()) await HERE[kind](id, CENTS[at]!)
        await drain(); const now = await row(id), stands = now.base ?? Math.max(now.bid, now.low ?? 0); if (i % 3 === 1) await hour('hold'); if (i % 3 === 2) await hour('half')
        const last = await inside(() => db().advertisingActionLog.findFirstOrThrow({ where: { executionId: 'mix' }, orderBy: { createdAt: 'desc' } })), r = await back(last.id), end = await inTheEnd(id)
        if (!(end === NORMAL[id] && (r.reversed > 0 || stands === NORMAL[id])) && !(r.reversed === 0 && end === stands && r.reason)) wrong.push(`${id} ${mix.join(', ')}: it stood at ${stands}, ended at ${end}; ${r.ok ? 'ok' : 'no'}, ${r.reversed} back, ${r.reason ?? 'no reason'}`)
        if (end !== NORMAL[id]) await set(id, NORMAL[id])
      }
      expect(list.length).toBeGreaterThan(5); expect(wrong).toEqual([])
    }, 1_500_000)
  })
  it('🔴 a newer bid is of the person who presses: "you", and another one is not', async () => {
    for (const id of BOTH) { const line = await set(id, 45); await set(id, 50); expect((await back(line)).reason).toMatch(/^Changed since: now (default )?bid €0\.50, set by you\. Undo/); await hour('plus'); expect((await back(line)).reason).toMatch(/^Changed since: now normal bid €0\.50, set by you\. Undo/); await set(id, 65, 'lee'); expect((await back(line)).reason).not.toContain('you'); await hour('hold') }
  })
  it('🔴 an hour with a fixed bid: the answer does not promise the next look of the plan', async () => {
    const line = await set('g', 45); await hour('fixed'); expect((await back(line)).normalBack).toEqual({ plan: 0, fixed: 1, schedule: 0, stop: 0, normalBidCents: 40, currency: 'EUR' }); await hour('fixed'); expect((await row('g')).bid).toBe(90); expect(await inTheEnd('g')).toBe(40)
    // The plan of a product does the same, and signs as `rank-plan-…`.
    const other = await set('g', 45); await hour('fixed'); await inside(() => db().adMutation.updateMany({ where: { entityId: 'g', actor: { startsWith: 'automation:rank-' } }, data: { actor: 'automation:rank-plan-p1' } })); expect((await back(other)).normalBack).toMatchObject({ fixed: 1, plan: 0 }); expect(await inTheEnd('g')).toBe(40)
    await hour('plus'); const next = await set('g', 45); await hour('plus'); expect((await back(next)).normalBack).toMatchObject({ plan: 1 })
  })
  it('🔴 the answer says where only the normal bid went back, and who does the rest', async () => {
    const says = (what: 'plan' | 'stop', id: Id) => ({ plan: 0, schedule: 0, stop: 0, [what]: 1, normalBidCents: NORMAL[id], currency: 'EUR' })
    for (const id of BOTH) {
      await hour('plus'); const one = await set(id, 45); await hour('plus'); expect((await back(one)).normalBack).toEqual(says('plan', id)); await hour('hold')
      const two = await set(id, 45); expect((await back(two)).normalBack).toBeUndefined(); const three = await set(id, 45); await stop(); expect((await back(three)).normalBack).toEqual(says('stop', id)); await start()
    }
    // Whoever may change the ads and not see their money reads the same without the number (saves-for-reader.ts).
    const { savedFor } = await import('./saves-for-reader.js'), blind = savedFor({ ok: true, reversed: 1, normalBack: { ...says('plan', 't1'), fixed: 2 } }, { spend: false, left: false }); expect(blind).toMatchObject({ reversed: 1, normalBack: { plan: 1, fixed: 2, schedule: 0, stop: 0 } }); expect(JSON.stringify(blind)).not.toContain('35')
    // One press on both, and two lines of one bid: each bid counts once, and no number stands for several.
    await hour('plus'); await set('t1', 45, 'kim', 'both'); await set('t1', 55, 'kim', 'both'); const last = await set('g', 45, 'kim', 'both'); await hour('plus'); expect(await back(last)).toMatchObject({ reversed: 3, normalBack: { plan: 2, schedule: 0, stop: 0, normalBidCents: null, currency: null } })
  })

  describe('a line from before the note of the normal bid', () => {
    /** As the release before wrote it; `queue`: also its queue row says nothing of it. */
    const old = (line: string, queue: boolean) => inside(async () => {
      const l = await db().advertisingActionLog.findUniqueOrThrow({ where: { id: line } }), without = (p: unknown) => { const { normalBidCents: _, ...rest } = p as Record<string, unknown>; return rest as never }
      await db().advertisingActionLog.update({ where: { id: line }, data: { payloadBefore: without(l.payloadBefore), payloadAfter: without(l.payloadAfter) } })
      if (queue) { const q = await db().outboundSyncQueue.findUniqueOrThrow({ where: { id: l.outboundQueueId! } }), { remembered: _, ...payload } = q.payload as Record<string, unknown>; await db().outboundSyncQueue.update({ where: { id: q.id }, data: { payload: payload as never } }) }
    })
    it.each(BOTH)('🔴 %s: its queue row knows it', async (id) => { await hour('plus'); const line = await set(id, 45); await old(line, false); expect(await back(line)).toMatchObject({ ok: true, reversed: 1, sent: [PLUS[id]] }); expect(await inTheEnd(id)).toBe(NORMAL[id]) })
    it.each(BOTH)('🔴 %s: nobody knows it: nothing goes back, and the answer says what to do', async (id) => {
      await hour('plus'); const line = await set(id, 45); await old(line, true)
      expect(await back(line)).toMatchObject({ ok: false, reversed: 0, sent: [], reason: expect.stringMatching(/^Not put back: .*normal bid.*€0\.45.*Set the bid you want/) }); expect(await inTheEnd(id)).toBe(45)
    })
  })
})

describe('nobody runs the hours any more: the take back itself sends the old normal bid', () => {
  const PLAN = { name: 'Test hours', windows: [], timezone: 'UTC', enabled: true, userId: 'user:kim' }, save = (over: object) => inside(() => saveRankScheduleGroup({ ...PLAN, ...over } as never))
  let plan = ''
  beforeEach(async () => {
    for (const [key, over] of [['hold', {}], ['plus', { bidMode: 'deltaPct', bidDeltaPct: 20 }]] as const) await target(key, over)
    plan = (await save({ campaignIds: ['c'], defaultTargetKey: 'plus' })).id
  })
  const GONE = {
    'the plan is deleted': () => inside(() => deleteRankScheduleGroup(plan, { actor: 'user:kim' })),
    'the plan is switched off': () => inside(() => patchRankScheduleGroup(plan, { enabled: false }, 'user:kim')),
    'the plan is saved without this campaign': async () => { await inside(() => db().campaign.create({ data: { id: 'c2', name: 'Test two', type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'IT', status: 'ENABLED', externalCampaignId: 'X-c2', dailyBudget: '20.00', startDate: new Date('2026-01-01T00:00:00Z'), liveBidWritesEnabled: true } as never })); await save({ id: plan, campaignIds: ['c2'], defaultTargetKey: 'plus' }) },
    'the hourly bids are off for the whole shop': () => inside(() => setEngineSwitch('rank-defend', 'OFF', 'user:kim')),
    'its job has not looked for more than an hour': () => inside(() => db().cronRun.updateMany({ data: { startedAt: new Date(Date.now() - 61 * 60_000) } })),
    'the ads are halted': async () => { ads.halted = true },
    'the Brain holds its bids since': async () => { vi.stubEnv('NEXUS_BID_BRAIN_MODE', 'live'); await inside(() => db().bidBrainEnrollment.create({ data: { campaignId: 'c', marketplace: 'IT', mode: 'HELD', enrolledBy: 'user:kim' } as never })) },
  } as const
  const refuse = (id: Id, cents: number) => world.refuses.set(`X-${id}`, (n) => (n === cents ? 'HTTP 400 INVALID_ARGUMENT bid' : null))
  /** Half a day later: the worker, the watch and the hourly job as they run then. What stands at Amazon? */
  const halfADay = async (id: Id) => { for (let i = 0; i < 4; i++) { await hoursPass(3); await drain(); await inside(() => runLowBidWatchOnce()); await drain(); await inside(() => runRankDefendCron()); await drain() } return (atAmazon() as Record<Id, number>)[id] }
  afterAll(() => inside(() => setEngineSwitch('rank-defend', 'AUTO', 'user:kim')))
  afterEach(async () => { vi.stubEnv('NEXUS_BID_BRAIN_MODE', ''); await inside(async () => { await db().automationSwitch.deleteMany({}); await db().bidBrainEnrollment.deleteMany({}) }) })

  describe.each(Object.keys(GONE) as Array<keyof typeof GONE>)('%s', (how) => {
    /** The job that looks again half a day later still has its hour of +20 %, and makes it from the old normal bid. */
    const ENDS = how === 'its job has not looked for more than an hour' ? PLUS : NORMAL
    it.each(BOTH)('🔴 %s: its way back has not arrived yet', async (id) => {
      await hour('plus'); const line = await set(id, 45); await hour('plus'); await GONE[how](); expect(await back(line)).toMatchObject({ ok: true, reversed: 1, sent: [NORMAL[id]] }); expect(await row(id)).toMatchObject({ bid: NORMAL[id], base: null }); expect(await halfADay(id)).toBe(ENDS[id])
    })
    it.each(BOTH)('🔴 %s: Amazon refused its way back', async (id) => {
      await hour('plus'); const line = await set(id, 45); await hour('plus'); refuse(id, 45); await GONE[how](); await drain(); expect(await back(line)).toMatchObject({ ok: true, reversed: 1, sent: [NORMAL[id]] }); expect(await halfADay(id)).toBe(ENDS[id])
    })
    it.each(BOTH)('🔴 %s: a stop holds the bid', async (id) => {
      await hour('plus'); const line = await set(id, 45); await hour('plus'); await inside(() => stops.suppressCampaignBids('c', { actor: 'user:kim', manual: true, reason: 'stop' })); await drain(); await GONE[how](); await drain()
      if (how === 'the Brain holds its bids since') { expect(await back(line)).toMatchObject({ ok: false, reversed: 0, sent: [], reason: expect.stringMatching(/^Not put back: a stop is on, and the Brain/) }); return }
      expect(await back(line)).toMatchObject({ ok: true, reversed: 1, sent: [] }); expect(await row(id)).toEqual({ bid: 2, low: NORMAL[id], base: null }); ads.halted = false; await inside(() => stops.restoreCampaignBids('c', { actor: 'user:kim', manual: true, reason: 'start' })); await drain(); expect((atAmazon() as Record<Id, number>)[id]).toBe(NORMAL[id])
    })
  })
  it.each(BOTH.flatMap((id) => [[id, false], [id, true]] as const))('🔴 %s: a bid set under a stop, in an hour with bids of its own; the plan is switched off since: %s', async (id, off) => {
    await hour('plus'); await inside(() => stops.suppressCampaignBids('c', { actor: 'user:kim', manual: true, reason: 'stop' })); await drain(); const line = await set(id, 45); expect(await row(id)).toEqual({ bid: 2, low: 45, base: 45 }); if (off) { await GONE['the plan is switched off'](); await drain() }
    // While the plan runs, the stop gives the hour's bid back and the plan the normal one. Nobody would do the second part for a plan that is off.
    expect(await back(line)).toMatchObject({ ok: true, reversed: 1, sent: [] }); expect(await row(id)).toEqual(off ? { bid: 2, low: NORMAL[id], base: null } : { bid: 2, low: PLUS[id], base: NORMAL[id] })
    await inside(() => stops.restoreCampaignBids('c', { actor: 'user:kim', manual: true, reason: 'start' })); await drain(); expect(await halfADay(id)).toBe(off ? NORMAL[id] : PLUS[id])
  })
  it.each(BOTH)('🔴 %s: a bid set before the hour of a plan that was deleted since', async (id) => {
    await hour('hold'); const line = await set(id, 45); await hour('plus'); refuse(id, 45); await GONE['the plan is deleted'](); await drain(); expect((await row(id)).bid).toBe(54); expect(await back(line)).toMatchObject({ ok: true, reversed: 1, sent: [NORMAL[id]] }); expect(await halfADay(id)).toBe(NORMAL[id])
  })
  it.each(BOTH)('%s: a bid set before a stop, on a campaign that the Brain holds: the answer says what to do', async (id) => {
    await hour('hold'); const line = await set(id, 45); await inside(() => stops.suppressCampaignBids('c', { actor: 'user:kim', manual: true, reason: 'stop' })); await drain(); await GONE['the Brain holds its bids since']()
    expect(await back(line)).toMatchObject({ ok: false, reversed: 0, sent: [], reason: expect.stringMatching(/^Not put back: a stop is on, and the Brain/) }); expect(await row(id)).toMatchObject({ bid: 2, low: 45 })
  })
  it.each(BOTH)('🔴 %s: a bid set before a stop whose way back Amazon refused', async (id) => {
    await hour('hold'); const line = await set(id, 45); await inside(() => stops.suppressCampaignBids('c', { actor: 'user:kim', manual: true, reason: 'stop' })); await drain(); refuse(id, 45); await inside(() => stops.restoreCampaignBids('c', { actor: 'user:kim', manual: true, reason: 'start' })); await drain()
    expect((await row(id)).bid).toBe(2); expect(await back(line)).toMatchObject({ ok: true, reversed: 1, sent: [NORMAL[id]] }); expect(await halfADay(id)).toBe(NORMAL[id])
  })
  it.each(BOTH)('🔴 %s: Amazon refuses the old normal bid too: it is asked for again until it stands, and the change stays taken back', async (id) => {
    await hour('plus'); const line = await set(id, 45); await hour('plus'); await GONE['the plan is deleted'](); refuse(id, NORMAL[id]); expect(await back(line)).toMatchObject({ ok: true, reversed: 1, sent: [] }); world.refuses.clear(); expect(await halfADay(id)).toBe(NORMAL[id])
    expect(await row(id)).toMatchObject({ base: null }); expect((await inside(() => db().advertisingActionLog.findUniqueOrThrow({ where: { id: line } }))).rolledBackAt).not.toBeNull()
  })
  it.each([1, 2, 3, 4])('the plan looks while the press is on its way (read %s): the change still stands, so it goes back all the same', async (nth) => {
    await hour('plus'); const line = await set('t1', 45); meanwhile('adTarget.findUnique', nth, async () => { await inside(() => runRankDefendCron()); await drain() }); expect(await back(line)).toMatchObject({ ok: true, reversed: 1 }); expect((await row('t1')).base).toBe(35)
    await hour('plus'); expect(atAmazon().t1).toBe(42); expect(await inTheEnd('t1')).toBe(35)
  })
  it('🔴 taking back the taking back, after the plan was deleted', async () => {
    await hour('plus'); const line = await set('t1', 45); await hour('plus'); await GONE['the plan is deleted'](); await back(line); const undo = await inside(() => db().advertisingActionLog.findFirstOrThrow({ where: { entityId: 't1', actionType: 'AD_BID_UPDATE', userId: 'user:kim' }, orderBy: { createdAt: 'desc' } }))
    expect(await back(undo.id)).toMatchObject({ ok: true, reversed: 1, sent: [45] }); expect(await halfADay('t1')).toBe(45)
  })
})

describe('the classic multiplier of a schedule', () => {
  beforeEach(async () => { await schedule({ windows: windows(null) }) })
  const over = async () => { for (let i = 0; i < 3; i++) { await classic(null); await later(1); await drain() } expect((await row('t1')).base).toBeNull(); return atAmazon().t1 }
  it('🔴 in the same window', async () => { await classic(30); expect(atAmazon().t1).toBe(46); const line = await set('t1', 50); expect(await back(line)).toMatchObject({ ok: true, reversed: 1, sent: [46] }); expect(await row('t1')).toMatchObject({ bid: 46, base: 35 }); expect(await over()).toBe(35) })
  it('🔴 the very number that the multiplier had made, set by hand: it stands after the window, and "Take back" brings the old one', async () => {
    await classic(30); world.sent = []; const line = await set('t1', 46); expect(world.sent).toEqual([]); expect(await row('t1')).toMatchObject({ bid: 46, base: 46 }); expect(await over()).toBe(46); expect(await back(line)).toMatchObject({ ok: true, reversed: 1, sent: [35] }); expect(await over()).toBe(35)
  })
  it('🔴 after the window', async () => { await classic(30); const line = await set('t1', 50); await classic(null); expect(await back(line)).toMatchObject({ ok: true, reversed: 1, sent: [35] }); expect(await over()).toBe(35) })
  it('🔴 a bid set before the window', async () => { const line = await set('t1', 50); await classic(30); expect(atAmazon().t1).toBe(65); expect(await back(line)).toMatchObject({ ok: true, reversed: 1, sent: [] }); expect(await over()).toBe(35) })
  it('🔴 in the next window with another multiplier', async () => { await classic(30); const line = await set('t1', 50); await classic(null); await classic(-20); expect(atAmazon().t1).toBe(40); expect(await back(line)).toMatchObject({ ok: true, reversed: 1, sent: [], normalBack: { schedule: 1, plan: 0, stop: 0, normalBidCents: 35 } }); expect(await over()).toBe(35) })
})
