/**
 * The give-backs somebody ordered, finished every quarter of an hour: quick also after a mass refusal, without touching any
 * engine's breaker limit, and told once when a lift is still open after an hour. The real job, watch, notices, queue and
 * worker on PGlite; Amazon is a map (test-support/low-bid-world.ts).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { OPEN, amazonMock, closeWorld, db, dbMock, denied, gateMock, inside, member, nexus, openWorld, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'

vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('./ads-write-gate.js', (original) => gateMock(original as never))
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
vi.mock('./ads-engine-lock.js', async (original) => ({ ...(await original<object>()), guardLiveRun: async (_e: string, fn: () => Promise<unknown>) => ({ ran: true, value: await fn() }) }))
const dial = vi.hoisted(() => ({ halted: false, autonomy: 'AUTO' }))
vi.mock('./ads-automation-state.service.js', async (original) => ({ ...(await original<object>()), getAutomationState: async () => ({ ...dial, effectivelyStopped: dial.halted, degraded: false, haltReason: dial.halted ? 'test' : null }), haltAutomation: vi.fn(async () => { dial.halted = true }), markGuardChecked: vi.fn(async () => undefined) }))

const stops = await import('./ads-bid-suppression.service.js')
const { finishActorOf } = await import('./ads-low-bid-watch.service.js')
const { runLowBidWatchOnce } = await import('../../jobs/ads-low-bid-watch.job.js')
const { engineForActor } = await import('./ads-engine-actors.js')
const { runAnomalyGuardOnce } = await import('./ads-anomaly-guard.service.js')
const { brainYieldsTo } = await vi.importActual<typeof import('./ads-write-gate.js')>('./ads-write-gate.js')
const { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js')

const BUDGET = 'automation:budget-manager-cron'
const drain = () => inside(() => drainAdsSyncOnce(2_000))
const refuseRaises = () => { world.gate = (ask) => (ask.isSuppression ? OPEN : denied('connection_writes')) }
const notices = () => inside(() => db().notification.findMany({ orderBy: { createdAt: 'asc' }, select: { type: true, title: true, body: true, readAt: true } }))
/** A quarter of an hour goes by, for everything. */
const quarter = () => inside(async () => {
  for (const [table, column] of [['AdMutation', 'createdAt'], ['AdvertisingActionLog', 'createdAt'], ['Notification', 'createdAt'], ['Campaign', 'bidsGiveBackAt'], ['Campaign', 'bidsSuppressedAt'], ['AdGroup', 'bidsGiveBackAt']]) await db().$executeRawUnsafe(`UPDATE "${table}" SET "${column}" = "${column}" - interval '15 minutes'`)
  // The lift's own name in the notices goes back with it.
  await db().$executeRawUnsafe(`UPDATE "Notification" SET "meta" = jsonb_set("meta", '{lifts}', (SELECT jsonb_agg(split_part(x, '@', 1) || '@' || to_char((split_part(x, '@', 2)::timestamptz AT TIME ZONE 'UTC') - interval '15 minutes', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) FROM jsonb_array_elements_text("meta"->'lifts') x)) WHERE "type" = 'ads_low_bids_open'`)
})
/** The job of one quarter of an hour, and what Amazon got of it. */
const run = async () => { await quarter(); world.sent = []; const line = await inside(() => runLowBidWatchOnce()); await drain(); return { line, back: world.sent.length } }
const more = (n: number) => inside(async () => {
  await db().adTarget.createMany({ data: Array.from({ length: n }, (_, k) => ({ id: `m${k}`, adGroupId: 'g', kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: `more ${k}`, externalTargetId: `X-m${k}`, bidCents: 50 })) as never })
  for (let k = 0; k < n; k++) world.amazon.set(`X-m${k}`, 50)
})
const openLift = async (actor: string = BUDGET) => { await inside(() => stops.suppressCampaignBids('c', { actor: actor as never })); await drain(); refuseRaises(); await inside(() => stops.restoreCampaignBids('c', { actor: actor as never, manual: actor.startsWith('user:') })); await drain() }

vi.setConfig({ testTimeout: 240_000 })
beforeAll(async () => { await openWorld(); await member('u-1') }, 180_000)
afterAll(closeWorld, 30_000)
beforeEach(async () => { vi.stubEnv('NEXUS_ADS_LOW_BID_WATCH', 'tell'); dial.halted = false; dial.autonomy = 'AUTO'; await resetWorld(); await inside(() => db().notification.deleteMany({})) })

describe('after a mass refusal', () => {
  it('a budget stop of 150 bids is back in the first run after it, and no engine\'s breaker is nearer than before', async () => {
    await more(147); await openLift(); world.gate = () => OPEN
    expect((await run()).back).toBe(150)
    expect((await nexus()).stop).toBe('none')
    const guard = await inside(() => runAnomalyGuardOnce())
    const wrote = Object.fromEntries(guard.engineWritesLastHour.map((e) => [e.engine, e.writes]))
    // Under the engine's own name the stop and its first lift; what was finished, under the finishing's name.
    const rows = await inside(() => db().advertisingActionLog.groupBy({ by: ['userId'], _count: { _all: true } }))
    expect(Object.fromEntries(rows.map((r) => [r.userId, r._count._all]))).toEqual({ [BUDGET]: 300, [`${BUDGET}-finish`]: 150 })
    // For the brake a stop and its first way back are no runaway (stop-writes-count.ts).
    expect(wrote).toMatchObject({ 'low-bid-finish': 0, 'budget-enforce': 0, 'low-bid-watch': 0, unknown: 0 }); expect(guard.tripped).toBe(false)
  })

  it('more than one run may write: the rest goes on in the next, and the breaker stays far away', async () => {
    vi.stubEnv('NEXUS_ADS_ENGINE_CAPS', JSON.stringify({ 'low-bid-finish': { breakerPerHour: 200 }, 'budget-enforce': { breakerPerHour: 1_000 } }))
    await more(47); await openLift(); world.gate = () => OPEN
    const backs: number[] = []
    while ((await nexus()).stop !== 'none' && backs.length < 9) backs.push((await run()).back)
    expect(backs).toEqual([20, 20, 10])
    expect((await inside(() => runAnomalyGuardOnce())).tripped).toBe(false)
  })

  it('each owner\'s give-back is finished under a name of its own that the write gate still knows', () => {
    for (const by of [BUDGET, 'automation:budget-manager', 'automation:retail-guard', 'automation:auto-undo']) {
      expect({ by, as: finishActorOf(by), engine: engineForActor(finishActorOf(by)), passes: brainYieldsTo({ actor: finishActorOf(by), manual: false, isSuppression: false }) }).toEqual({ by, as: `${by}-finish`, engine: 'low-bid-finish', passes: true })
      expect(finishActorOf(finishActorOf(by))).toBe('automation:low-bid-finish')
    }
    for (const by of [null, 'user:u-1', 'automation:rank-defend-s', 'automation:bid-brain', 'automation:c0123456789abcdefghijklmn']) {
      expect({ by, as: finishActorOf(by), passes: brainYieldsTo({ actor: finishActorOf(by), manual: false, isSuppression: false }) }).toEqual({ by, as: 'automation:low-bid-finish', passes: false })
    }
  })
})

describe('what a person is told', () => {
  it('a lift open for more than an hour: once, with how many are back and how many are not — also when that run wrote something', async () => {
    await more(9); await openLift('user:u-1')
    world.gate = (ask) => (ask.isSuppression || (ask.intendedValueCents ?? 0) !== 60 ? OPEN : denied('owner_locked')) // one stays locked
    for (let i = 0; i < 3; i++) await run()
    expect((await notices()).filter((n) => n.type === 'ads_low_bids_open')).toEqual([])
    for (let i = 0; i < 9; i++) await run()
    const told = (await notices()).filter((n) => n.type === 'ads_low_bids_open')
    expect(told).toMatchObject([{ title: 'Old bids are not all back yet on 1 campaign', body: expect.stringMatching(/^Test campaign: 11 bids are back, 1 are not yet; its stop was lifted .* by a person \(owner_locked/) }])

    // Another lift is told again; and one whose bids are on their way when the hour is over.
    await inside(async () => { await db().notification.deleteMany({}) }); await resetWorld(); vi.stubEnv('NEXUS_ADS_ENGINE_CAPS', JSON.stringify({ 'low-bid-finish': { breakerPerHour: 10 } }))
    await more(9); await openLift(); world.gate = () => OPEN
    for (let i = 0; i < 5; i++) await run()
    expect((await notices()).map((n) => [n.type, n.body?.split('\n')[0]])).toEqual([['ads_low_bids_open', expect.stringMatching(/^Test campaign: 3 bids are back, 9 are not yet; its stop was lifted .* by Budget enforcement/)]])
  })

  it('with business profiles on, only who works in this business is told: nobody of another one', async () => {
    await member('u-2', 'other_business')
    try {
      vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
      await openLift(); world.gate = () => OPEN; dial.halted = true
      for (let i = 0; i < 8; i++) await run()
      const told = await inside(() => db().notification.findMany({ select: { userId: true, type: true, workspaceId: true } }))
      expect(told.map((n) => n.type)).toContain('ads_low_bids_open'); expect(new Set(told.map((n) => n.userId))).toEqual(new Set(['u-1'])); expect(new Set(told.map((n) => n.workspaceId)).size).toBe(1)
    } finally { await world.database!.client.workspaceMembership.deleteMany({ where: { userId: 'u-2' } }); await world.database!.client.userProfile.deleteMany({ where: { id: 'u-2' } }) }
  })

  it('while ads automation is stopped the reason is that, and it is told once, not a second time as "the watch only tells"', async () => {
    await openLift(); world.gate = () => OPEN; dial.halted = true
    for (let i = 0; i < 8; i++) await run()
    const all = await notices()
    expect(all.filter((n) => n.type === 'ads_low_bids_open')).toMatchObject([{ body: expect.stringContaining('ads automation is stopped (halted: test)') }])
    expect(all.filter((n) => n.body?.includes('only tells'))).toEqual([])
    expect((await run()).line).toMatch(/^asked-again=0 not-all-back=1 stops=0 .* \(tells only, nothing written\)$/)
  })
})
