/**
 * A stop is one decision and many writes. At the month limit a market with some hundred bids halted ALL ads automation, by the limit of 200 changes an hour of
 * its own engine: the rest was never stopped, and on the 1st nothing came back. Now the first lowering of a bid and its first exact way back do not count; what
 * goes back and forth, a bid above the remembered one and every other write still halt everything. The real guard, watch, brake, write gate, queue and worker on
 * PGlite; Amazon is a map (test-support/limit-pause-world.ts). `BIG=200x5,200x20` lives the month with larger accounts. Made-up names and amounts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeWorld, db, dbMock, inside, openWorld, queueMock } from '../../test-support/low-bid-world.js'
import { DAY, MINUTE, amazonMock, at, bidsOf, clock, cost, limitOf, openAccount, shop, states } from '../../test-support/limit-pause-world.js'

vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
/** The percents of the places at Amazon, where a test looks at them; else nobody can read them there, and nothing is sent. */
const places = vi.hoisted(() => ({ on: false, now: new Map<string, Array<{ placement: string; percentage: number }>>() }))
vi.mock('./ads-api-client.js', async (original) => {
  const amazon = await amazonMock(original as never)
  return {
    ...amazon,
    listCampaignsV3: async (_ctx: unknown, q: { campaignIds?: string[] }) => (places.on ? (q.campaignIds ?? []).map((id) => ({ campaignId: id, dynamicBidding: { strategy: 'LEGACY_FOR_SALES', placementBidding: places.now.get(id) ?? [] } })) : []),
    updateCampaign: async (_ctx: unknown, id: string, patch: { placementBidding?: Array<{ placement: string; percentage: number }> }) => { if (patch.placementBidding) places.now.set(id, patch.placementBidding); return { ok: true, mode: 'live', rawResponse: {}, error: null } },
  }
})
vi.mock('./ads-cache.js', async (original) => ({ ...(await original<object>()), cached: (_key: string, _ttl: number, read: () => Promise<unknown>) => read() }))
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: async () => 1 }))
vi.mock('./ads-sync-integrity.service.js', () => ({ runSyncIntegrityCheck: async () => undefined }))
vi.mock('./ads-engine-lock.js', async (original) => ({ ...(await original<object>()), engineLockHeld: async () => ({ held: false }), withEngineLock: async (_w: string, _e: string, fn: () => Promise<unknown>) => ({ ran: true, value: await fn() }) }))

const { recordCronRun } = await import('../../utils/cron-observability.js'), { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js'), { runBudgetEnforceOnce } = await import('../../jobs/ad-budget-enforce.job.js'), { runLowBidWatchOnce } = await import('../../jobs/ads-low-bid-watch.job.js')
const { runAnomalyGuardOnce } = await import('./ads-anomaly-guard.service.js'), { haltAutomation, resumeAutomation } = await import('./ads-automation-state.service.js'), { restoreCampaignBids, suppressCampaignBids } = await import('./ads-bid-suppression.service.js'), { openEngineGuard } = await import('./ads-engine-guard.js')

const KIM = 'user:kim' as const, BUDGET = 'automation:budget-manager-cron' as const, LOW = 2
/** So many campaigns more, each with an ad group and keywords: `bids` bids together. What each bid is for good. */
let normal = new Map<string, number>()
const many = (campaigns: number, bids: number) => inside(async () => {
  normal = new Map(); const rows = Array.from({ length: campaigns }, (_, i) => i), d = db(), ext = (i: number, k: number) => String(1_000_000 + i * 100 + k)
  await d.campaign.createMany({ data: rows.map((i) => ({ id: `b${i}`, name: `Big ${i}`, type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'IT', status: 'ENABLED', externalCampaignId: ext(i, 99), dailyBudget: '20.00', startDate: at('2026-01-01T00:00:00Z'), liveBidWritesEnabled: true, ...(i % 3 ? {} : { dynamicBidding: { placementBidding: [{ placement: 'PLACEMENT_TOP', percentage: 300 }] } }) })) as never })
  await d.adGroup.createMany({ data: rows.map((i) => ({ id: `b${i}-g`, campaignId: `b${i}`, name: 'Big group', externalAdGroupId: ext(i, 0), defaultBidCents: 30 + (i % 40) })) as never })
  await d.adTarget.createMany({ data: rows.flatMap((i) => Array.from({ length: bids - 1 }, (_, k) => ({ id: `b${i}-${k}`, adGroupId: `b${i}-g`, kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: `word ${i} ${k}`, externalTargetId: ext(i, k + 1), bidCents: 20 + ((i + k) % 60) }))) as never })
  for (const i of rows) { normal.set(ext(i, 0), 30 + (i % 40)); for (let k = 0; k < bids - 1; k++) normal.set(ext(i, k + 1), 20 + ((i + k) % 60)) }
  for (const [id, cents] of normal) shop.bids.set(id, cents)
  places.now = new Map(rows.map((i) => [ext(i, 99), i % 3 ? [] : [{ placement: 'PLACEMENT_TOP', percentage: 300 }]]))
})
/** How many campaigns have a percent at Amazon now. */
const raised = () => [...places.now.values()].filter((l) => l.some((p) => p.percentage > 0)).length
const ids = (n: number) => Array.from({ length: n }, (_, i) => `b${i}`)
const lowNow = () => [...normal.keys()].filter((id) => shop.bids.get(id) === LOW).length, rightNow = () => [...normal].filter(([id, cents]) => shop.bids.get(id) === cents).length
const send = async () => { for (let i = 0; i < 60; i++) { const before = await inside(() => db().outboundSyncQueue.count({ where: { syncStatus: 'PENDING' } })); if (!before) return; await inside(() => drainAdsSyncOnce(1_000)); if (await inside(() => db().outboundSyncQueue.count({ where: { syncStatus: 'PENDING' } })) === before) return } }
const brake = () => inside(() => runAnomalyGuardOnce()), halted = async () => (await inside(() => db().adsAutomationState.findFirstOrThrow())).haltReason
/** The server from one moment to another: the budget guard at :00 and :30, the watch at :07, :22, :37 and :52, the brake every five minutes; what they ask for goes out in between. */
const live = async (from: string, to: string) => {
  for (let t = at(from).getTime(); t < at(to).getTime(); t += MINUTE) {
    const m = new Date(t).getUTCMinutes(), guard = m % 30 === 0, watch = m % 15 === 7
    if (!guard && !watch && m % 5) continue
    clock(new Date(t))
    if (guard) await inside(() => recordCronRun('ad-budget-enforce', runBudgetEnforceOnce)); if (watch) await inside(() => recordCronRun('ads-low-bid-watch', runLowBidWatchOnce)); if (guard || watch) await send()
    if (m % 5 === 0) { clock(new Date(t + 30_000)); await brake() }
  }
}
const nothingKept = () => inside(async () => [await db().campaign.count({ where: { OR: [{ bidsSuppressedAt: { not: null } }, { bidsGiveBackAt: { not: null } }] } }), await db().adTarget.count({ where: { suppressedFromBidCents: { not: null } } }), await db().adGroup.count({ where: { suppressedFromBidCents: { not: null } } })])
/** The 28th of March: the market is over its limit since the report of this morning. */
const overLimit = async () => { await openAccount(db(), '2027-03-28T08:50:00Z'); await limitOf(db(), '2027-03', 10); await limitOf(db(), '2027-04', 500); await cost(db(), new Date(at('2027-03-28T08:50:00Z').getTime() - DAY), 12) }

vi.setConfig({ testTimeout: 1_500_000 })
beforeAll(async () => { vi.useFakeTimers({ toFake: ['Date'] }); await openWorld() }, 180_000)
afterAll(async () => { vi.useRealTimers(); vi.unstubAllEnvs(); await closeWorld() }, 30_000)
beforeEach(async () => { for (const [k, v] of Object.entries({ NEXUS_AMAZON_ADS_MODE: 'live', NEXUS_ENABLE_AMAZON_ADS_CRON: '1', NEXUS_BUDGET_ENFORCE_APPLY: '1' })) vi.stubEnv(k, v); places.on = false; await overLimit() })

describe('the month limit, from the 28th to the 1st', () => {
  const BIG = process.env.BIG ? process.env.BIG.split(',').map((x) => x.split('x').map(Number) as [number, number]) : [[60, 5], [110, 2]] as Array<[number, number]>
  it.each(BIG)('🔴 %i campaigns with %i bids: all are stopped, all are back within the hour, and nothing halts; the percents of their places too', async (n, k) => {
    places.on = true; await many(n, k); const withPercent = raised(); expect(withPercent).toBe(Math.ceil(n / 3)); await live('2027-03-28T09:00:00Z', '2027-03-28T11:00:00Z')
    expect({ low: lowNow(), halt: await halted(), raised: raised() }).toEqual({ low: n * k, halt: null, raised: 0 }); expect([states('sb', 'sv'), bidsOf('sp'), bidsOf('sc')]).toEqual([['PAUSED', 'PAUSED'], [2, 2], [2, 2]])
    await live('2027-03-31T23:30:00Z', '2027-04-01T01:00:00Z')
    expect({ back: rightNow(), halt: await halted(), kept: await nothingKept(), raised: raised() }).toEqual({ back: n * k, halt: null, kept: [0, 0, 0], raised: withPercent }); expect([states('sb', 'sv', 'man'), bidsOf('sp'), bidsOf('sc')]).toEqual([['ENABLED', 'ENABLED', 'PAUSED'], [40, 60], [80, 70]])
  })
  it('🔴 everything is halted over the 1st: nothing is lost, and after Resume all is back within the hour', async () => {
    await many(60, 5); await live('2027-03-28T09:00:00Z', '2027-03-28T10:30:00Z'); expect(lowNow()).toBe(300); await inside(() => haltAutomation('test', KIM)); await live('2027-03-31T23:30:00Z', '2027-04-01T01:00:00Z'); expect([lowNow(), states('sb', 'sv')]).toEqual([300, ['PAUSED', 'PAUSED']])
    clock('2027-04-02T07:50:00Z'); await inside(() => resumeAutomation(KIM)); await live('2027-04-02T08:00:00Z', '2027-04-02T09:00:00Z'); expect({ back: rightNow(), halt: await halted(), kept: await nothingKept(), brands: states('sb', 'sv') }).toEqual({ back: 300, halt: null, kept: [0, 0, 0], brands: ['ENABLED', 'ENABLED'] })
  })
  it('🔴 the halt comes in the middle of the way back, before Amazon has the bids: after Resume all is back within the hour', async () => {
    await many(60, 5); await live('2027-03-28T09:00:00Z', '2027-03-28T10:30:00Z'); clock('2027-04-01T00:00:00Z'); await inside(() => recordCronRun('ad-budget-enforce', runBudgetEnforceOnce)); await inside(() => drainAdsSyncOnce(90)); await inside(() => haltAutomation('test', KIM)); await send(); const then = rightNow(); expect(then).toBeLessThan(300)
    await live('2027-04-01T00:07:00Z', '2027-04-01T02:00:00Z'); expect(rightNow()).toBe(then); clock('2027-04-01T06:55:00Z'); await inside(() => resumeAutomation(KIM)); await live('2027-04-01T07:00:00Z', '2027-04-01T08:00:00Z'); expect({ back: rightNow(), halt: await halted(), kept: await nothingKept() }).toEqual({ back: 300, halt: null, kept: [0, 0, 0] })
  })
})

it('🔴 the note is only given where it is true', async () => {
  const { stopBidNote } = await import('./stop-writes-count.js'), none = {}
  expect(stopBidNote({ lowBid: 'stop', from: 40, to: 2, remembered: 40 })).toEqual({ stopBid: 'low' }); expect(stopBidNote({ asStop: true, from: 40, to: 2, remembered: null })).toEqual({ stopBid: 'low' }); expect(stopBidNote({ lowBid: 'back', from: 2, to: 40, remembered: 40 })).toEqual({ stopBid: 'back' }); expect(stopBidNote({ lowBid: 'brain-back', from: 2, to: 35, remembered: 40 })).toEqual({ stopBid: 'back' })
  // Not lower, above the remembered bid, nothing remembered, the bid of an hour, and a write that is no part of a stop.
  for (const w of [{ lowBid: 'stop', from: 2, to: 2, remembered: 40 }, { lowBid: 'stop', from: 2, to: 5, remembered: 40 }, { lowBid: 'back', from: 2, to: 41, remembered: 40 }, { lowBid: 'back', from: 2, to: 40, remembered: null }, { lowBid: 'base-back', from: 2, to: 40, remembered: 40 }, { from: 40, to: 2, remembered: 40 }, { lowBid: 'back', from: 2, to: null, remembered: 40 }] as const) expect([w, stopBidNote(w)]).toEqual([w, none])
})

describe('what still halts everything', () => {
  const stop = async (n: number, actor: string = BUDGET) => { for (const id of ids(n)) await inside(() => suppressCampaignBids(id, { actor: actor as never })); await send() }, back = async (n: number, actor: string = BUDGET) => { for (const id of ids(n)) await inside(() => restoreCampaignBids(id, { actor: actor as never })); await send() }
  const count = async (engine: string) => (await brake()).engineWritesLastHour.find((e) => e.engine === engine)!.writes, minutes = (m: number) => clock(new Date(Date.now() + m * MINUTE))
  it('🔴 the same campaigns, stopped and given back again and again: the first time is free, then every write counts', async () => {
    await many(20, 4); const seen: number[] = []; for (let i = 0; i < 3; i++) { minutes(3); await stop(20); minutes(3); await back(20); seen.push(await count('budget-enforce')) }
    expect(seen).toEqual([0, 160, 320]); expect(await halted()).toMatch(/Budget enforcement made 320 ad changes/)
  })
  it('🔴 slowly too: every 80 minutes', async () => { await many(60, 4); await stop(60); minutes(40); await back(60); minutes(40); expect(await count('budget-enforce')).toBe(0); await stop(60); minutes(1); expect(await count('budget-enforce')).toBe(240); expect(await halted()).toMatch(/Budget enforcement made 240/) })
  it('after three quiet hours it is a first time again', async () => { await many(60, 4); await stop(60); minutes(30); await back(60); minutes(4 * 60); await stop(60); expect(await count('budget-enforce')).toBe(0) })
  const rows = (n: number, userId: string, payloadAfter: object = { bidCents: 50 }) => inside(() => db().advertisingActionLog.createMany({ data: Array.from({ length: n }, (_, i) => ({ userId, actionType: 'AD_BID_UPDATE', entityType: 'AD_TARGET', entityId: `x${i}`, payloadBefore: { bidCents: 40 }, payloadAfter, amazonResponseStatus: 'SUCCESS' })) as never }))
  it.each([[BUDGET, 200], ['automation:rank-defend-s', 1_200], ['automation:dayparting-s', 600], ['automation:bid-brain', 600]] as const)('🔴 every other write of %s counts as before: %i are in order, one more halts', async (by, limit) => { await rows(limit, by); expect((await brake()).tripped).toBe(false); await rows(1, by); expect((await brake()).tripped).toBe(true) })
  it('🔴 a stop does not make room for other writes, and they do not hide in it', async () => { await many(60, 4); await stop(60); await rows(200, BUDGET); expect([await count('budget-enforce'), await halted()]).toEqual([200, null]); await rows(1, BUDGET); await brake(); expect(await halted()).toMatch(/201/) })
  it('🔴 the percents of the places go with the bids: the first 0 % and the first way back of a campaign do not count, the second does, and another change of a place always does', async () => {
    const written = () => inside(() => db().advertisingActionLog.count({ where: { actionType: 'update_placement_bidding' } }))
    places.on = true; await many(30, 2); await stop(30); expect([await written(), raised()]).toEqual([10, 0]); minutes(20); await back(30)
    expect([await written(), raised(), await count('budget-enforce')]).toEqual([20, 10, 0]) // ten of the thirty have a percent: once to 0, once back
    minutes(20); await stop(30); expect(await count('budget-enforce')).toBe(70)
    await inside(() => db().advertisingActionLog.createMany({ data: Array.from({ length: 5 }, (_, i) => ({ userId: BUDGET, actionType: 'update_placement_bidding', entityType: 'CAMPAIGN', entityId: `y${i}`, payloadBefore: {}, payloadAfter: { adjustments: [] }, amazonResponseStatus: 'SUCCESS' })) as never })); expect(await count('budget-enforce')).toBe(75)
  })
  it('the day of the engine: a stop leaves its room alone', async () => { await many(60, 4); await stop(60); await rows(7, BUDGET); const guard = await inside(() => openEngineGuard('budget-enforce')); expect(guard.report().todayBefore).toBe(7) })
  it.each(['automation:retail-guard', 'automation:dayparting-s', 'automation:playbook-1', 'automation:rule-9'])('🔴 the stop of %s does not count either', async (by) => { await many(80, 4); await stop(80, by); minutes(20); await back(80, by); expect((await brake()).engineWritesLastHour.filter((e) => e.writes > 0)).toEqual([]) })
})
