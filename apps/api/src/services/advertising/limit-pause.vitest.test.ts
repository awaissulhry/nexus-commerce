/**
 * At its month limit a market is stopped by very low bids. What they cannot stop (Sponsored Brands, Display that pays for views) is paused by the budget guard,
 * and by nothing else; Display that pays for clicks goes to 2 cents. On the 1st, or when the limit is gone, Nexus switches on again what it paused itself, and
 * only that. The real guard, watch, write gate, queue, worker and import on PGlite; Amazon is a map (test-support/limit-pause-world.ts).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeWorld, db, dbMock, inside, openWorld, queueMock, world } from '../../test-support/low-bid-world.js'
import { DAY, EXT, HOUR, MINUTE, amazonMock, askedOf, at, bidsOf, clock, cost, limitOf, listAsOf, openAccount, pass, set, shop, states, type Key } from '../../test-support/limit-pause-world.js'

vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
vi.mock('./ads-cache.js', async (original) => ({ ...(await original<object>()), cached: (_key: string, _ttl: number, read: () => Promise<unknown>) => read() }))
const told = vi.hoisted(() => [] as string[])
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: async (n: { type: string; body?: string }) => { told.push(`${n.type}: ${n.body ?? ''}`); return 1 } }))
vi.mock('./ads-engine-lock.js', async (original) => ({ ...(await original<object>()), engineLockHeld: async () => ({ held: false }), withEngineLock: async (_w: string, _e: string, fn: () => Promise<unknown>) => ({ ran: true, value: await fn() }) }))

const { recordCronRun } = await import('../../utils/cron-observability.js')
const { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js'), { runBudgetEnforceOnce } = await import('../../jobs/ad-budget-enforce.job.js'), { runLowBidWatchOnce } = await import('../../jobs/ads-low-bid-watch.job.js')
const { ingestCampaigns } = await import('./ads-v1-sync.service.js'), { bringBack, keepOff, limitPausesNow, lookAtLimitPauses, setLimitPause } = await import('./limit-pause.service.js'), { LIMIT_PAUSE_ACTOR, isLimitPause, limitPausePatchRefusal, limitStopOf, surelyNotTaken } = await import('./limit-pause.js')
const { listChanges } = await import('./ads-changes.service.js'), { rollbackByActionLogId } = await import('./rollback.service.js'), { monthBoard, nextLook } = await import('./money-pages/month.js'), { managerLines } = await import('./manager/lines.service.js'), { listControlChanges } = await import('./ads-control-changes.service.js')
const { updateCampaignWithSync } = await import('./ads-mutation.service.js'), { haltAutomation, resumeAutomation, setAutonomy } = await import('./ads-automation-state.service.js'), { setEngineSwitch } = await import('../automation/engine-switch.service.js')

const send = async () => { await inside(() => drainAdsSyncOnce(200)) }
/** The guard's run, and what it asked for goes out. */
const guard = async () => { const line = await inside(() => recordCronRun('ad-budget-enforce', runBudgetEnforceOnce)); await send(); return line }
/** The watch between two runs of the guard. */
const watch = async () => { const line = await inside(() => runLowBidWatchOnce()); await send(); return line }
const read = (old = 0) => inside(() => ingestCampaigns('P-IT', listAsOf(old) as never))
const status = (id: Key) => inside(async () => (await db().campaign.findUniqueOrThrow({ where: { id } })).status)
const notes = (campaignId?: Key) => inside(() => db().adsLimitPause.findMany({ where: campaignId ? { campaignId } : {}, orderBy: { pausedAt: 'asc' } }))
const goOn = (markets: string[]) => inside(() => db().adsAutomationState.updateMany({ data: { goOnAtLimitMarkets: markets } }))
const KIM = 'user:kim' as const, PAUSED2 = ['PAUSED', 'PAUSED'], ON2 = ['ENABLED', 'ENABLED']
/** The 20th of March, and the market is over its limit since the report of this morning. */
const overLimit = async (now = '2027-03-20T09:00:00Z') => { await openAccount(db(), now); await limitOf(db(), now.slice(0, 7), 10); await cost(db(), new Date(at(now).getTime() - DAY), 12) }

vi.setConfig({ testTimeout: 60_000 })
beforeAll(async () => { vi.useFakeTimers({ toFake: ['Date'] }); await openWorld() }, 180_000)
afterAll(async () => { vi.useRealTimers(); vi.unstubAllEnvs(); await closeWorld() }, 30_000)
beforeEach(async () => { for (const [k, v] of Object.entries({ NEXUS_AMAZON_ADS_MODE: 'live', NEXUS_ENABLE_AMAZON_ADS_CRON: '1', NEXUS_BUDGET_ENFORCE_APPLY: '1' })) vi.stubEnv(k, v); await overLimit() })

describe('at the limit', () => {
  it('🔴 each kind of ad: what goes to 2 cents, what is paused, and what goes on', async () => {
    const line = await guard()
    expect([states('sb', 'sv', 'sc', 'sp'), bidsOf('sp'), bidsOf('sc')]).toEqual([[...PAUSED2, ...ON2], [2, 2], [2, 2]])
    expect(line).toMatch(/suppress=2 .*paused=2 not-stopped=2/) // `su` and `off` go on; `old` costs nothing any more
    expect(shop.sent.map((s) => s.key).sort()).toEqual(['sb', 'sv']); expect(states('su', 'off', 'man', 'old', 'de')).toEqual(['ENABLED', 'ENABLED', 'PAUSED', 'ENABLED', 'ENABLED'])
    expect((await notes()).map((n) => [n.campaignId, n.month, n.capCents, n.by, n.endedAt])).toEqual(expect.arrayContaining([['sb', '2027-03', 1_000, LIMIT_PAUSE_ACTOR, null], ['sv', '2027-03', 1_000, LIMIT_PAUSE_ACTOR, null]]))
    // The next looks find nothing to do.
    for (let i = 0; i < 4; i++) { pass(15 * MINUTE); await guard(); await watch() }
    expect(shop.sent).toHaveLength(2); expect((await notes()).every((n) => n.arrivedAt && !n.backAt)).toBe(true)
  })
  it('under the limit nothing is paused', async () => { await limitOf(db(), '2027-03', 100); await guard(); expect([shop.sent, bidsOf('sc')]).toEqual([[], [80, 70]]) })
  it.each([
    ['the guard only watches', () => vi.stubEnv('NEXUS_BUDGET_ENFORCE_APPLY', '0')], ['the guard is Off in the Control room', () => inside(() => setEngineSwitch('budget-enforce', 'OFF', KIM))], ['automation only suggests', () => inside(() => setAutonomy('SUGGEST', KIM))],
    ['"Stop at the limit" is off', () => inside(() => db().adBudgetPlan.updateMany({ data: { stopOverSpend: false } }))], ['the switch is off for the market', () => goOn(['IT'])],
  ] as const)('🔴 %s: nothing is paused', async (_what, set_) => { await set_(); await guard(); await watch(); expect([shop.sent, await notes(), bidsOf('sc')]).toEqual([[], [], [80, 70]]) })
  it('🔴 what may be paused cannot be read now: very low bids land all the same, and nothing is paused before it can', async () => {
    world.endsAt = 'adsLimitPause.findMany'; const line = await inside(() => runBudgetEnforceOnce()); await send(); expect(line).toMatch(/suppress=1 .*not-stopped=/); expect([bidsOf('sp'), bidsOf('sc'), shop.sent]).toEqual([[2, 2], [80, 70], []]); pass(30 * MINUTE); await guard(); expect([bidsOf('sc'), states('sb', 'sv')]).toEqual([[2, 2], PAUSED2])
  })
  it('the switch is off for another market only: this one is paused', async () => { await goOn(['DE']); await guard(); expect(states('sb', 'sv')).toEqual(PAUSED2) })
  it('🔴 while all automation is stopped the stop still lands, as the very low bids do', async () => { await inside(() => haltAutomation('test', KIM)); await guard(); expect([states('sb', 'sv'), bidsOf('sp')]).toEqual([PAUSED2, [2, 2]]) })
  it('🔴 only this writer, only on or off, only what very low bids cannot stop: everything else is refused', async () => {
    const write = (campaignId: Key, patch: object, actor: string) => inside(() => updateCampaignWithSync({ campaignId, patch, actor: actor as never, reason: 'test', applyImmediately: true, askGate: true, allowSbSd: true, letsGo: true }))
    for (const [id, patch, actor] of [['sb', { status: 'PAUSED' }, 'automation:rule-1'], ['sb', { status: 'PAUSED' }, 'automation:budget-manager-cron'], ['sb', { status: 'ARCHIVED' }, LIMIT_PAUSE_ACTOR], ['sb', { status: 'PAUSED', dailyBudget: 5 }, LIMIT_PAUSE_ACTOR], ['sp', { status: 'PAUSED' }, LIMIT_PAUSE_ACTOR], ['sc', { status: 'PAUSED' }, LIMIT_PAUSE_ACTOR],
      // Without a note of its own nothing leaves: not off, and not on.
      ['sb', { status: 'PAUSED' }, LIMIT_PAUSE_ACTOR], ['man', { status: 'ENABLED' }, LIMIT_PAUSE_ACTOR]] as const) expect([id, actor, (await write(id, patch, actor)).ok]).toEqual([id, actor, false])
    await send(); expect(shop.sent).toEqual([]); expect([await status('sb'), await status('sp'), await status('man')]).toEqual(['ENABLED', 'ENABLED', 'PAUSED'])
    expect([limitStopOf({ type: 'SP' }), limitStopOf({ type: 'SD' }), limitStopOf({ type: 'SB' }), limitStopOf(null)]).toEqual(['low', null, 'pause', 'low']); expect(isLimitPause({ actor: LIMIT_PAUSE_ACTOR, patch: { status: 'PAUSED' } }, { type: 'SB' })).toBe(false); expect(limitPausePatchRefusal(LIMIT_PAUSE_ACTOR, { status: 'ARCHIVED' })).not.toBeNull()
  })
})

describe('the way back', () => {
  it('🔴 on the 1st at midnight: everything that Nexus paused is on again, and nothing else', async () => {
    await guard(); clock('2027-03-31T23:59:00Z'); await guard(); expect(states('sb', 'sv')).toEqual(PAUSED2)
    clock('2027-04-01T00:00:00Z'); await guard(); expect([states('sb', 'sv', 'man'), bidsOf('sp'), bidsOf('sc')]).toEqual([[...ON2, 'PAUSED'], [40, 60], [80, 70]])
    pass(7 * MINUTE); await watch(); expect((await notes()).map((n) => [n.backWhy, n.endedWhy])).toEqual([['month_over', 'back'], ['month_over', 'back']]); expect([askedOf('sb'), askedOf('sv')]).toEqual([['PAUSED', 'ENABLED'], ['PAUSED', 'ENABLED']])
    expect([await status('sb'), await inside(() => limitPausesNow())]).toEqual(['ENABLED', []])
  })
  it.each([
    ['the limit is raised', () => limitOf(db(), '2027-03', 100), 'limit_raised'], ['the limit is taken away', () => limitOf(db(), '2027-03', null), 'no_limit'], ['"Stop at the limit" is off', () => inside(() => db().adBudgetPlan.updateMany({ data: { stopOverSpend: false } })), 'no_limit'],
    // The setting of the server: it counts when the job itself has only watched for a whole run.
    ['the guard only watches', async () => { vi.stubEnv('NEXUS_BUDGET_ENFORCE_APPLY', '0'); pass(5 * MINUTE); await guard(); expect(states('sb', 'sv')).toEqual(PAUSED2) }, 'guard_off'], ['the guard is Off in the Control room', () => inside(() => setEngineSwitch('budget-enforce', 'OFF', KIM)), 'guard_off'], ['the switch goes off', () => goOn(['IT']), 'switched_off'],
  ] as const)('🔴 %s: on again at the next look, whoever looks', async (_what, change, why) => {
    for (const look of [guard, watch]) {
      await overLimit(); vi.stubEnv('NEXUS_BUDGET_ENFORCE_APPLY', '1'); await guard(); expect(states('sb', 'sv')).toEqual(PAUSED2); await change(); pass(10 * MINUTE); await look(); expect(states('sb', 'sv')).toEqual(ON2); pass(10 * MINUTE); await look()
      expect((await notes()).map((n) => [n.backWhy, n.endedWhy])).toEqual([[why, 'back'], [why, 'back']])
      if (why === 'guard_off' || why === 'switched_off') expect(bidsOf('sc')).toEqual([80, 70])
    }
  })
  it('🔴 "Run now" in a process that may only watch, while the job works in another one: nothing changes, in no direction', async () => {
    const press = async () => { for (const [name, run] of [['ad-budget-enforce', runBudgetEnforceOnce], ['ads-low-bid-watch', runLowBidWatchOnce]] as const) { pass(MINUTE); expect(await inside(() => recordCronRun(name, run, { triggeredBy: 'manual' }))).toMatch(/nothing changed: the budget guard does not act in this process/); await send() } }
    await guard(); pass(10 * MINUTE); await watch(); const before = await notes(); vi.stubEnv('NEXUS_BUDGET_ENFORCE_APPLY', '0'); await press(); await press(); expect([states('sb', 'sv'), bidsOf('sc'), await notes()]).toEqual([PAUSED2, [2, 2], before])
    // Nor does it ask for a way back that has begun: the job does.
    vi.stubEnv('NEXUS_BUDGET_ENFORCE_APPLY', '1'); await limitOf(db(), '2027-03', 100); shop.mode = 'no'; pass(MINUTE); await guard(); shop.mode = 'ok'; const asked = shop.sent.length; vi.stubEnv('NEXUS_BUDGET_ENFORCE_APPLY', '0'); pass(HOUR); await press(); expect(shop.sent).toHaveLength(asked)
    // A person who switches the guard off in Nexus says it for every process.
    await inside(() => setEngineSwitch('budget-enforce', 'OFF', KIM)); pass(HOUR); await watch(); expect(states('sb', 'sv')).toEqual(ON2)
  })
  it('🔴 "Stop all" holds the way back, and before Start the limit holds them again: they stay off, without half an hour of ads in between', async () => {
    await guard(); pass(10 * MINUTE); await watch(); await inside(() => haltAutomation('test', KIM)); await inside(() => setEngineSwitch('budget-enforce', 'OFF', KIM)); await watch(); expect((await notes('sb'))[0]!.backWhy).toBe('guard_off'); await inside(() => setEngineSwitch('budget-enforce', 'AUTO', KIM)); pass(15 * MINUTE); await watch(); expect((await notes('sb'))[0]!.backAt).toBeNull()
    await inside(() => resumeAutomation(KIM)); pass(15 * MINUTE); await watch(); await guard(); expect([states('sb', 'sv'), askedOf('sb')]).toEqual([PAUSED2, ['PAUSED']]); clock('2027-04-01T00:00:00Z'); await guard(); expect(states('sb', 'sv')).toEqual(ON2)
  })
  it('a limit that is raised, and not enough, holds them; and a little less money in the report of Amazon does not switch them on and off', async () => {
    await guard(); await limitOf(db(), '2027-03', 11); pass(HOUR); await guard(); expect(states('sb')).toEqual(['PAUSED']); await limitOf(db(), '2027-03', 10); await cost(db(), '2027-03-19', 9); pass(HOUR); await guard(); await watch(); expect(states('sb', 'sv')).toEqual(PAUSED2)
  })
  it('🔴 the server sleeps over midnight, for days: the first look brings them back', async () => { await guard(); clock('2027-04-03T10:07:00Z'); await watch(); expect(states('sb', 'sv')).toEqual(ON2) })
  it('the server sleeps, and the new month is at its limit too: they stay off, for the new month', async () => {
    await guard(); await limitOf(db(), '2027-04', 5); await cost(db(), '2027-04-02', 7); clock('2027-04-03T10:07:00Z'); await watch(); expect(states('sb', 'sv')).toEqual(PAUSED2); expect((await notes()).map((n) => [n.month, n.capCents, n.backAt])).toEqual([['2027-04', 500, null], ['2027-04', 500, null]])
    clock('2027-05-01T00:00:00Z'); await guard(); expect(states('sb', 'sv')).toEqual(ON2)
  })
  it('🔴 "Stop all" on the 1st: they wait, and come back when it is lifted', async () => {
    await guard(); clock('2027-03-31T20:00:00Z'); await inside(() => haltAutomation('test', KIM)); clock('2027-04-01T00:00:00Z'); await guard(); await watch(); expect(states('sb', 'sv')).toEqual(PAUSED2); expect(askedOf('sb')).toEqual(['PAUSED'])
    expect(told.filter((t) => t.startsWith('ads_still_paused'))).toEqual([]); clock('2027-04-02T05:00:00Z'); await watch(); expect((await inside(() => limitPausesNow())).map((n) => n.late)).toEqual([true, true]); expect(told.at(-1)).toMatch(/^ads_still_paused: Test s[bv], Test s[bv]\. /); await inside(() => resumeAutomation(KIM)); pass(15 * MINUTE); await watch(); expect(states('sb', 'sv')).toEqual(ON2)
  })
  it('🔴 only suggestions on the 1st: what Nexus paused itself still comes back', async () => { await guard(); await inside(() => setAutonomy('SUGGEST', KIM)); clock('2027-04-01T00:00:00Z'); await guard(); expect(states('sb', 'sv')).toEqual(ON2) })
  it.each(['busy', 'lost', 'no', 'deaf'] as const)('🔴 Amazon is "%s" on the 1st: asked again until they are back', async (mode) => {
    await guard(); clock('2027-04-01T00:00:00Z'); shop.mode = mode; await guard(); for (let i = 0; i < 30; i++) { pass(15 * MINUTE); await (i % 2 ? guard : watch)() }
    // Lost: it is on, and the next look sees it.
    expect(states('sb', 'sv')).toEqual(mode === 'lost' ? ON2 : PAUSED2); const asked = askedOf('sb').length
    if (mode === 'lost') expect(asked).toBe(2); else { expect(asked).toBeGreaterThan(3); expect(asked).toBeLessThan(60) }
    shop.mode = 'ok'; for (let i = 0; i < 6; i++) { pass(15 * MINUTE); await (i % 2 ? guard : watch)() } expect(states('sb', 'sv')).toEqual(ON2); expect((await notes()).every((n) => n.endedWhy === 'back')).toBe(true); expect(await status('sb')).toBe('ENABLED')
  })
  it.each(['busy', 'gone', 'no', 'deaf'] as const)('🔴 Amazon is "%s" at the limit: the pause is asked again until it is there', async (mode) => {
    shop.mode = mode; for (let i = 0; i < 12; i++) { await (i % 2 ? watch : guard)(); pass(15 * MINUTE) } shop.mode = 'ok'; for (let i = 0; i < 6; i++) { await (i % 2 ? watch : guard)(); pass(15 * MINUTE) } expect(states('sb', 'sv')).toEqual(PAUSED2); expect((await notes('sb'))[0]!.arrivedAt).not.toBeNull()
    clock('2027-04-01T00:00:00Z'); await guard(); expect(states('sb', 'sv')).toEqual(ON2)
  })
  it('🔴 a pause that waited in the queue over the 1st never goes out', async () => {
    clock('2027-03-31T23:58:00Z'); await inside(() => runBudgetEnforceOnce()); clock('2027-04-01T00:07:00Z'); await inside(() => runLowBidWatchOnce()); await send(); pass(15 * MINUTE); await watch(); expect(shop.sent).toEqual([]); expect(states('sb', 'sv')).toEqual(ON2); expect([await status('sb'), (await notes()).map((n) => n.endedWhy)]).toEqual(['ENABLED', ['never_paused', 'never_paused']])
  })
})

describe('somebody else decides', () => {
  it('🔴 somebody switches it on at Amazon: it stays on for the rest of the month, and the 1st changes nothing there', async () => {
    await guard(); clock('2027-03-22T08:00:00Z'); await read(); await watch(); set('sb', 'ENABLED', 'person'); pass(2 * HOUR); await read(); await watch(); expect(shop.lists).toBeGreaterThan(0)
    for (let i = 0; i < 20; i++) { pass(6 * HOUR); await read(); await guard() } expect(states('sb', 'sv')).toEqual(['ENABLED', 'PAUSED']); expect(askedOf('sb')).toEqual(['PAUSED']); expect((await notes('sb')).map((n) => [n.endedWhy, n.endedBy])).toEqual([['somebody_on', 'amazon']])
    // The next month has its own limit.
    clock('2027-04-10T10:00:00Z'); await limitOf(db(), '2027-04', 5); await cost(db(), '2027-04-09', 7); await guard(); expect(states('sb')).toEqual(['PAUSED'])
  })
  it('🔴 an old list of Amazon says "on": Nexus asks Amazon, believes it, and pauses nothing twice', async () => { await guard(); pass(20 * MINUTE); await watch(); await read(HOUR); expect(await status('sb')).toBe('ENABLED'); await watch(); await guard(); expect([await status('sb'), askedOf('sb'), (await notes('sb')).length]).toEqual(['PAUSED', ['PAUSED'], 1]) })
  it('an old list, and Amazon does not answer: nothing is decided until it does', async () => { await guard(); pass(20 * MINUTE); await watch(); await read(HOUR); shop.mode = 'deaf'; await watch(); expect((await notes('sb'))[0]!.endedAt).toBeNull(); shop.mode = 'ok'; pass(15 * MINUTE); await watch(); expect([states('sb'), await status('sb')]).toEqual([['PAUSED'], 'PAUSED']); clock('2027-04-01T00:00:00Z'); await guard(); expect(states('sb')).toEqual(['ENABLED']) })
  it('🔴 archived in between, by a person: never touched again', async () => { await guard(); pass(HOUR); set('sb', 'ARCHIVED', 'person'); await read(); await guard(); clock('2027-04-01T00:00:00Z'); await guard(); await watch(); expect([states('sb', 'sv'), askedOf('sb')]).toEqual([['ARCHIVED', 'ENABLED'], ['PAUSED']]) })
  it('🔴 archived at Amazon, and Nexus has not read it yet when the 1st comes', async () => { await guard(); pass(HOUR); set('sb', 'ARCHIVED', 'person'); shop.mode = 'ok'; clock('2027-04-01T00:00:00Z'); await read(5 * DAY); await guard(); expect(states('sv')).toEqual(['ENABLED']) })
  it('the campaign is gone from Nexus: its note ends', async () => { await guard(); await inside(() => db().campaign.delete({ where: { id: 'sb' } })); await watch(); expect((await notes('sb'))[0]!.endedWhy).toBe('gone') })
  it('🔴 a person paused it at Amazon a minute ago, and Nexus has not read it yet: Nexus asks Amazon first, and leaves it', async () => { set('sb', 'PAUSED', 'person'); set('sv', 'ARCHIVED', 'person'); pass(MINUTE); await guard(); expect([shop.sent, await notes(), await status('sb'), await status('sv')]).toEqual([[], [], 'PAUSED', 'ARCHIVED']); clock('2027-04-01T00:00:00Z'); await read(); await guard(); await watch(); expect([shop.sent, states('sb')]).toEqual([[], ['PAUSED']]) })
  it('Amazon does not say whether they are on: nothing is paused before it does', async () => { shop.mode = 'deaf'; const line = await guard(); expect([shop.sent, await notes()]).toEqual([[], []]); expect(line).toMatch(/failed=2/); shop.mode = 'ok'; pass(30 * MINUTE); await guard(); expect(states('sb', 'sv')).toEqual(PAUSED2) })
  it('🔴 a person paused it before Nexus came to it: it is theirs, and stays off on the 1st', async () => { set('sb', 'PAUSED', 'person'); await read(); await guard(); clock('2027-04-01T00:00:00Z'); await guard(); expect([askedOf('sb'), states('sb'), await notes('sb')]).toEqual([[], ['PAUSED'], []]) })
  it('🔴 Amazon refuses the pause, and then a person pauses it there: it is theirs, now and on the 1st', async () => {
    shop.mode = 'no'; await guard(); shop.mode = 'ok'; set('sb', 'PAUSED', 'person'); pass(HOUR); await watch(); expect((await notes('sb')).map((n) => [n.endedWhy, n.arrivedAt])).toEqual([['stays_paused', null]]); await guard(); clock('2027-04-01T00:00:00Z'); await read(); await guard(); await watch(); expect([states('sb', 'sv'), askedOf('sb'), await status('sb')]).toEqual([['PAUSED', 'ENABLED'], ['PAUSED'], 'PAUSED'])
  })
  it('🔴 a person switches it off again after it came back: Nexus leaves it', async () => { await guard(); clock('2027-04-01T00:00:00Z'); await guard(); pass(15 * MINUTE); await watch(); set('sb', 'PAUSED', 'person'); pass(2 * HOUR); await read(); for (let i = 0; i < 5; i++) { pass(HOUR); await guard(); await watch() } expect([states('sb'), askedOf('sb')]).toEqual([['PAUSED'], ['PAUSED', 'ENABLED']]) })
})

/** Amazon does not say who switched a campaign off. In doubt it stays off, and a person is asked at once. */
describe('whose pause is it', () => {
  const next = async (n = 6) => { for (let i = 0; i < n; i++) { pass(15 * MINUTE); await read(); await (i % 2 ? watch : guard)() } }
  const asks = async () => (await inside(() => limitPausesNow())).filter((n) => n.asks).map((n) => n.campaignId).sort(), notices = () => told.filter((t) => t.startsWith('ads_pause_not_sure'))
  beforeEach(() => { told.length = 0 })
  it('🔴 Amazon says no to each pause, others never leave the queue, and then a person switches it off at Amazon: it is theirs, and stays off', async () => {
    shop.mode = 'no'; await guard(); pass(8 * HOUR); await guard(); await inside(() => runBudgetEnforceOnce()); pass(5 * HOUR); await inside(() => runLowBidWatchOnce()); pass(5 * HOUR); await inside(() => runLowBidWatchOnce()); pass(4 * HOUR); await send(); expect(askedOf('sv')).toEqual(['PAUSED', 'PAUSED'])
    await inside(() => haltAutomation('test', KIM)); clock('2027-04-01T13:35:00Z'); set('sv', 'PAUSED', 'person'); shop.mode = 'ok'; pass(HOUR); await inside(() => runBudgetEnforceOnce()); pass(HOUR); await inside(() => resumeAutomation(KIM)); await next()
    expect([states('sb', 'sv'), askedOf('sv').includes('ENABLED'), (await notes('sv')).map((n) => n.endedWhy), notices()]).toEqual([['ENABLED', 'PAUSED'], false, ['stays_paused'], []])
  })
  it('🔴 Amazon is too busy for the pause, the limit goes, and then a person switches it off at Amazon before Nexus can look: it is theirs, and stays off', async () => {
    await inside(() => runBudgetEnforceOnce()); pass(5 * MINUTE); shop.mode = 'busy'; await send(); expect(askedOf('sv')).toEqual(['PAUSED']); await goOn(['IT']); pass(40 * MINUTE); await guard(); pass(11 * HOUR); set('sv', 'PAUSED', 'person'); pass(3 * HOUR); await guard(); await inside(() => setAutonomy('SUGGEST', KIM))
    clock('2027-04-02T02:48:00Z'); shop.mode = 'ok'; await inside(() => bringBack({ campaignIds: ['sb'], actor: KIM })); await next(); expect([states('sb', 'sv'), askedOf('sv'), notices()]).toEqual([['ENABLED', 'PAUSED'], ['PAUSED'], []])
  })
  it('🔴 the answer to the pause is lost, and it is off: nobody knows by whom. It stays off, also on the 1st, and one notice names all of them at once', async () => {
    shop.mode = 'lost'; await guard(); shop.mode = 'ok'; pass(15 * MINUTE); await watch(); expect([await asks(), notices()]).toEqual([['sb', 'sv'], [expect.stringMatching(/^ads_pause_not_sure: Test sb, Test sv\. Amazon gave no answer.*They stay off until you choose$/)]])
    clock('2027-04-01T00:00:00Z'); await next(); expect([states('sb', 'sv'), askedOf('sb'), await asks(), notices()]).toEqual([PAUSED2, ['PAUSED'], ['sb', 'sv'], [expect.anything()]])
    // One press for each: on, or off for good.
    expect(await inside(() => bringBack({ campaignIds: ['sb'], actor: KIM }))).toMatchObject([{ ok: true }]); expect(await inside(() => keepOff({ campaignIds: ['sv'], actor: KIM }))).toMatchObject([{ ok: true }]); await send(); await next(); expect([states('sb', 'sv'), await asks(), (await notes()).map((n) => n.endedWhy).sort()]).toEqual([['ENABLED', 'PAUSED'], [], ['back', 'stays_paused']])
  })
  it('🔴 the answer to "on" is lost, and it is off at the next look: Nexus does not send "on" a second time by itself', async () => {
    await guard(); pass(15 * MINUTE); await watch(); clock('2027-04-01T00:00:00Z'); shop.mode = 'lost'; await guard(); expect(states('sb', 'sv')).toEqual(ON2); set('sb', 'PAUSED', 'person'); pass(4 * MINUTE); shop.mode = 'ok'; await send(); await next()
    expect([states('sb', 'sv'), askedOf('sb'), await asks(), (await notes('sv')).map((n) => n.endedWhy)]).toEqual([['PAUSED', 'ENABLED'], ['PAUSED', 'ENABLED'], ['sb'], ['back']]); expect(notices()).toHaveLength(1)
  })
  it('🔴 "on" never arrived, and no answer came: it waits for a person too, and somebody who switches it on at Amazon ends that', async () => {
    await guard(); pass(15 * MINUTE); await watch(); clock('2027-04-01T00:00:00Z'); shop.mode = 'gone'; await guard(); shop.mode = 'ok'; await next(2); expect([states('sb', 'sv'), await asks()]).toEqual([PAUSED2, ['sb', 'sv']]); expect(notices()).toHaveLength(1)
    set('sb', 'ENABLED', 'person'); await next(2); expect([await asks(), (await notes('sb'))[0]!.endedWhy, await status('sb')]).toEqual([['sv'], 'somebody_on', 'ENABLED'])
  })
  it('🔴 the same for a press of a person: the answer to their "bring back" is lost, somebody switches it off, and Nexus asks them instead of asking Amazon again', async () => {
    await guard(); pass(15 * MINUTE); await watch(); shop.mode = 'lost'; await inside(() => bringBack({ campaignIds: ['sb'], actor: KIM })); await send(); set('sb', 'PAUSED', 'person'); shop.mode = 'ok'; pass(4 * MINUTE); await send(); await next(); expect([states('sb', 'sv'), askedOf('sb'), await asks()]).toEqual([PAUSED2, ['PAUSED', 'ENABLED'], ['sb']])
  })
  it('🔴 "too busy" and "no" are answers: nobody is asked, and Nexus asks again after a look, once for each look', async () => {
    await guard(); pass(15 * MINUTE); await watch(); clock('2027-04-01T00:00:00Z'); await inside(() => runBudgetEnforceOnce()); shop.mode = 'busy'; await send(); shop.mode = 'ok'; for (let i = 0; i < 5; i++) { pass(MINUTE); await send() } expect(askedOf('sb')).toEqual(['PAUSED', 'ENABLED'])
    await next(2); expect([states('sb', 'sv'), askedOf('sb'), notices()]).toEqual([ON2, ['PAUSED', 'ENABLED', 'ENABLED'], []])
  })
  it.each(['off', 'on', 'on, by a press'] as const)('🔴 "%s" waited in the queue for more than ten minutes: it does not leave. A person who acted at Amazon meanwhile keeps the word', async (what) => {
    if (what !== 'off') { await guard(); pass(15 * MINUTE); await watch() } if (what === 'on') clock('2027-04-01T00:00:00Z')
    await inside(() => (what === 'on, by a press' ? bringBack({ campaignIds: ['sb'], actor: KIM }) : runBudgetEnforceOnce())); if (what !== 'off') set('sb', 'ENABLED', 'person'); set('sb', 'PAUSED', 'person'); const before = shop.sent.length; pass(11 * MINUTE); await send(); expect(shop.sent.length).toBe(before)
    if (what === 'off') { await next(); clock('2027-04-01T00:00:00Z'); await next(); expect([states('sb', 'sv'), askedOf('sb')]).toEqual([['PAUSED', 'ENABLED'], []]) }
  })
  it('🔴 switched on at Amazon by a person, seen by a look, and off again: Nexus leaves it, although the list of campaigns never said "on"', async () => {
    await guard(); pass(15 * MINUTE); await watch(); set('sb', 'ENABLED', 'person'); pass(15 * MINUTE); await watch(); set('sb', 'PAUSED', 'person'); clock('2027-04-01T00:00:00Z'); await guard(); await watch(); expect([states('sb', 'sv'), askedOf('sb')]).toEqual([['PAUSED', 'ENABLED'], ['PAUSED']])
  })
  it('🔴 "leave it off" after somebody switched it on at Amazon: no, it is on', async () => {
    await guard(); pass(15 * MINUTE); await watch(); set('sb', 'ENABLED', 'person'); expect(await inside(() => keepOff({ campaignIds: ['sb'], actor: KIM }))).toMatchObject([{ ok: false, why: expect.stringMatching(/^Somebody switched it on at Amazon/) }]); await next(); expect([states('sb'), (await notes('sb')).map((n) => n.endedWhy)]).toEqual([['ENABLED'], ['somebody_on']])
  })
  it('🔴 "bring back" pressed in March, refused by Amazon, and pressed again in April: on for the rest of April', async () => {
    await guard(); pass(15 * MINUTE); await watch(); shop.mode = 'no'; await inside(() => bringBack({ campaignIds: ['sb'], actor: KIM })); await send(); clock('2027-04-02T09:00:00Z'); await limitOf(db(), '2027-04', 5); await cost(db(), '2027-04-01', 7)
    shop.mode = 'ok'; await inside(() => bringBack({ campaignIds: ['sb'], actor: KIM })); await send(); await next(); expect([states('sb', 'sv'), (await notes('sb')).map((n) => [n.month, n.endedWhy])]).toEqual([['ENABLED', 'PAUSED'], [['2027-04', 'back']]])
  })
  it.each(['at Amazon', 'at Amazon, after a lost answer', 'in Nexus', 'left off first'] as const)('🔴 switched on in April, %s, while a pause of March still holds it: on for the rest of April', async (how) => {
    if (how.endsWith('lost answer')) shop.mode = 'lost'; await guard(); shop.mode = 'ok'; pass(15 * MINUTE); await watch(); await inside(() => haltAutomation('test', KIM)); clock('2027-04-01T00:00:00Z'); await watch(); pass(15 * MINUTE); await watch(); clock('2027-04-02T09:00:00Z')
    if (how === 'left off first') { await inside(() => keepOff({ campaignIds: ['sb'], actor: KIM })); pass(HOUR) }
    if (how === 'in Nexus') { await inside(() => updateCampaignWithSync({ campaignId: 'sb', patch: { status: 'ENABLED' }, actor: KIM, reason: 'test', manual: true, applyImmediately: true, askGate: true, allowSbSd: true })); await send() } else set('sb', 'ENABLED', 'person')
    pass(15 * MINUTE); await read(); await watch(); expect((await notes('sb')).map((n) => n.month)).toEqual(['2027-04']); await inside(() => resumeAutomation(KIM)); if (how.endsWith('lost answer')) await inside(() => bringBack({ campaignIds: ['sv'], actor: KIM })); await next(2)
    clock('2027-04-10T09:00:00Z'); await limitOf(db(), '2027-04', 5); await cost(db(), '2027-04-09', 7); await guard(); expect(states('sb')).toEqual(['ENABLED'])
  })
  it('🔴 switched on in the last minutes of March, and Amazon cannot be read at midnight: for March too, although a look of April was there before', async () => {
    await guard(); clock('2027-03-31T23:50:00Z'); await watch(); pass(3 * MINUTE); set('sb', 'ENABLED', 'person'); clock('2027-04-01T00:00:00Z'); shop.mode = 'deaf'; await guard(); shop.mode = 'ok'; pass(15 * MINUTE); await watch(); expect((await notes('sb')).map((n) => [n.month, n.endedWhy])).toEqual([['2027-03', 'somebody_on']])
  })
  it('🔴 all is stopped on the 1st, somebody switches it on right after midnight, a look sees it, and they switch it off again: Nexus never touches it any more', async () => {
    await guard(); pass(15 * MINUTE); await watch(); clock('2027-03-31T12:00:00Z'); await inside(() => haltAutomation('test', KIM)); clock('2027-04-01T00:00:00Z'); await watch(); pass(5 * MINUTE); set('sb', 'ENABLED', 'person'); pass(3 * MINUTE); await watch(); expect((await notes('sb')).map((n) => [n.month, n.endedWhy])).toEqual([['2027-04', 'somebody_on']])
    pass(4 * MINUTE); set('sb', 'PAUSED', 'person'); pass(8 * MINUTE); await watch(); clock('2027-04-01T09:00:00Z'); await inside(() => resumeAutomation(KIM)); await next(); expect([states('sb', 'sv'), askedOf('sb')]).toEqual([['PAUSED', 'ENABLED'], ['PAUSED']])
  })
  it('🔴 the "on" of Nexus waits in the queue, a look reads that somebody was faster at Amazon, and they switch it off again: the one that waits does not leave', async () => {
    await guard(); pass(15 * MINUTE); await watch(); clock('2027-03-31T18:00:00Z'); set('sb', 'ENABLED', 'person'); clock('2027-04-01T00:00:00Z'); shop.mode = 'deaf'; await inside(() => runBudgetEnforceOnce()); shop.mode = 'ok'; pass(7 * MINUTE); await inside(() => runLowBidWatchOnce()); expect((await notes('sb')).map((n) => n.endedWhy)).toEqual(['somebody_on'])
    pass(MINUTE); set('sb', 'PAUSED', 'person'); pass(MINUTE); await send(); await next(); expect([states('sb', 'sv'), askedOf('sb')]).toEqual([['PAUSED', 'ENABLED'], ['PAUSED']])
  })
  it('🔴 the same for a "bring back" that waits in the queue: whoever switched it at Amazon after that press has the last word', async () => {
    await guard(); pass(15 * MINUTE); await watch(); await inside(() => bringBack({ campaignIds: ['sb'], actor: KIM })); pass(2 * MINUTE); set('sb', 'ENABLED', 'person'); pass(MINUTE); await inside(() => runLowBidWatchOnce()); pass(2 * MINUTE); set('sb', 'PAUSED', 'person'); pass(MINUTE); await send(); await next()
    expect([states('sb', 'sv'), askedOf('sb'), (await notes('sb')).map((n) => n.endedWhy)]).toEqual([PAUSED2, ['PAUSED'], ['somebody_on']]); clock('2027-04-01T00:00:00Z'); await next(); expect(states('sb', 'sv')).toEqual(['PAUSED', 'ENABLED'])
  })
  it.each(['a look reads it', 'they say "leave it off"'] as const)('🔴 the pause of Nexus waits in the queue, somebody is faster at Amazon, and %s: it is theirs, the one that waits does not leave, and the 1st changes nothing', async (what) => {
    await inside(() => runBudgetEnforceOnce()); pass(3 * MINUTE); set('sb', 'PAUSED', 'person'); pass(MINUTE); if (what === 'a look reads it') await inside(() => runLowBidWatchOnce()); else expect(await inside(() => keepOff({ campaignIds: ['sb'], actor: KIM }))).toMatchObject([{ ok: true }])
    await send(); expect(shop.sent.map((x) => x.key)).toEqual(['sv']); await next(); clock('2027-04-01T00:00:00Z'); await next(); expect([states('sb', 'sv'), askedOf('sb'), (await notes('sb')).map((n) => n.endedWhy)]).toEqual([['PAUSED', 'ENABLED'], [], ['stays_paused']])
  })
  it('the "on" of Nexus is under way at this moment, and Amazon says "on": it is back, by Nexus', async () => {
    await guard(); pass(15 * MINUTE); await watch(); clock('2027-04-01T00:00:00Z'); await inside(() => runBudgetEnforceOnce()); await inside(() => db().adMutation.updateMany({ where: { entityId: 'sb', field: 'status', state: 'PENDING' }, data: { state: 'IN_FLIGHT', attempts: 1 } })); set('sb', 'ENABLED', 'nexus'); pass(MINUTE); await inside(() => runLowBidWatchOnce()); expect((await notes('sb')).map((n) => n.endedWhy)).toEqual(['back'])
  })
  it('an "on" that Amazon tells three minutes after its yes to the pause is the state of before: not believed, by a look or by "leave it off"', async () => {
    await guard(); pass(3 * MINUTE); set('sb', 'ENABLED', 'nexus'); await watch(); expect(await inside(() => keepOff({ campaignIds: ['sb'], actor: KIM }))).toMatchObject([{ ok: false }]); expect((await notes('sb')).map((n) => n.endedWhy)).toEqual([null]); set('sb', 'PAUSED', 'nexus'); pass(12 * MINUTE); await watch(); expect((await notes('sb')).map((n) => n.endedWhy)).toEqual([null])
    clock('2027-04-01T00:00:00Z'); await guard(); expect(states('sb', 'sv')).toEqual(ON2)
  })
  it.each(['the limit was raised while all was stopped', 'a person pressed "bring back", and Amazon said no for days'] as const)('🔴 the way back began in March (%s) and is not there: who switches it on in April does it for April', async (what) => {
    await guard(); pass(15 * MINUTE); await watch(); clock('2027-03-30T09:00:00Z')
    if (what.startsWith('the limit')) { await inside(() => haltAutomation('test', KIM)); await limitOf(db(), '2027-03', 100) } else { shop.mode = 'no'; await inside(() => bringBack({ campaignIds: ['sb'], actor: KIM })) }
    await watch(); for (const day of ['2027-03-31T12:00:00Z', '2027-04-01T00:00:00Z', '2027-04-01T12:00:00Z']) { clock(day); await watch() } expect(states('sb')).toEqual(['PAUSED']); clock('2027-04-02T09:00:00Z'); set('sb', 'ENABLED', 'person'); pass(15 * MINUTE); await watch(); expect((await notes('sb')).map((n) => [n.month, n.endedWhy])).toEqual([['2027-04', 'somebody_on']])
  })
  it('switched on in the last minutes of March, and first seen in April: it was for March, so the limit of April counts', async () => {
    await guard(); clock('2027-03-31T23:50:00Z'); await watch(); pass(5 * MINUTE); set('sb', 'ENABLED', 'person'); clock('2027-04-01T00:00:00Z'); await guard(); expect((await notes('sb')).map((n) => [n.month, n.endedWhy])).toEqual([['2027-03', 'somebody_on']]); await next(2)
    clock('2027-04-10T09:00:00Z'); await limitOf(db(), '2027-04', 5); await cost(db(), '2027-04-09', 7); await guard(); expect(states('sb', 'sv')).toEqual(PAUSED2)
  })
  it('🔴 only the pause and its way back are sent once: bids, and every other write, keep their tries in the queue', async () => {
    await guard(); await inside(() => updateCampaignWithSync({ campaignId: 'de', patch: { status: 'PAUSED' }, actor: KIM, reason: 'test', manual: true, applyImmediately: true, askGate: true, allowSbSd: true })); clock('2027-04-01T00:00:00Z'); await inside(() => runBudgetEnforceOnce())
    const rows = await inside(() => db().outboundSyncQueue.findMany({ select: { maxRetries: true, payload: true } })) as Array<{ maxRetries: number; payload: { actor: string; fieldChanges: Array<{ field: string }>; oneTry?: true } }>, by = (one: boolean) => rows.filter((r) => (r.payload.oneTry === true) === one)
    expect(by(true).map((r) => [r.maxRetries, r.payload.actor, r.payload.fieldChanges.map((c) => c.field)])).toEqual(Array(4).fill([1, LIMIT_PAUSE_ACTOR, ['status']])); expect(new Set(by(false).map((r) => r.maxRetries))).toEqual(new Set([3])); expect([...new Set(by(false).flatMap((r) => r.payload.fieldChanges.map((c) => c.field)))].sort()).toEqual(['bid', 'defaultBid', 'status'])
    // The 2 cents of Display come back by the queue itself, after "too busy" and after more than ten minutes.
    shop.mode = 'busy'; await send(); expect(bidsOf('sc')).toEqual([2, 2]); shop.mode = 'ok'; pass(20 * MINUTE); await send(); expect(bidsOf('sc')).toEqual([80, 70])
  })
  it('🔴 what counts as an answer', () => {
    const say = (e: string | null) => surelyNotTaken(e)
    for (const e of ['[ADS-LIVE] PUT /sb/v4/campaigns → 400: {"message":"no"}', '[ADS-LIVE] PUT /sd/campaigns → 429: Too Many Requests', '[ADS-LIVE] PUT /sd/campaigns → 423: locked', 'amazon_rejected: entityNotFoundError', 'Amazon ads regional quota exhausted — retry in 30s', 'Nothing was sent to Amazon Ads: the account is paused.', 'no_active_ads_connection_for_marketplace', 'Token refresh failed with 500', 'Connection abc is expired; writes are paused until the operator reconnects.', 'ads-drain: queued more than a day ago and never sent — the intent is stale, not applied']) expect([e, say(e)]).toEqual([e, true])
    for (const e of [null, '', '[ADS-LIVE] PUT /sd/campaigns → 502: <html>400</html>', '[ADS-LIVE] PUT /sd/campaigns → 408: Request Timeout', 'Amazon Ads did not answer (campaigns.update): timed out', 'amazon_rejected: internalServerError', 'fetch failed', 'ads-drain: crashed mid-dispatch and the intent is now stale — not re-applied', 'something new']) expect([e, say(e)]).toEqual([e, false])
  })
})

describe('a press of a person', () => {
  it('🔴 "bring back": on at once, for the rest of the month; the others stay off', async () => {
    await guard(); pass(HOUR); expect(await inside(() => bringBack({ campaignIds: ['sb'], actor: KIM }))).toEqual([{ campaignId: 'sb', name: 'Test sb', ok: true, why: null }]); await send(); expect(states('sb', 'sv')).toEqual(['ENABLED', 'PAUSED'])
    for (let i = 0; i < 6; i++) { pass(5 * HOUR); await read(); await guard(); await watch() } expect([askedOf('sb'), (await notes('sb')).map((n) => [n.backWhy, n.backBy, n.endedWhy])]).toEqual([['PAUSED', 'ENABLED'], [['person', KIM, 'back']]])
  })
  it('🔴 "bring all back" in a market, also while all automation is stopped', async () => { await guard(); await inside(() => haltAutomation('test', KIM)); await inside(() => bringBack({ market: 'IT', actor: KIM })); await send(); expect(states('sb', 'sv')).toEqual(ON2); expect(await inside(() => bringBack({ market: 'IT', actor: KIM }))).toHaveLength(2) })
  it('🔴 Amazon is busy at that moment, and automation is stopped: it is asked again in their name until it is there', async () => { await guard(); await inside(() => haltAutomation('test', KIM)); shop.mode = 'busy'; await inside(() => bringBack({ campaignIds: ['sb'], actor: KIM })); for (let i = 0; i < 4; i++) { await watch(); pass(15 * MINUTE) } shop.mode = 'ok'; for (let i = 0; i < 4; i++) { await watch(); pass(15 * MINUTE) } expect(states('sb', 'sv')).toEqual(['ENABLED', 'PAUSED']) })
  it('pressed before Amazon had it off: the pause never goes out', async () => { await inside(() => runBudgetEnforceOnce()); await inside(() => bringBack({ campaignIds: ['sb'], actor: KIM })); await send(); pass(15 * MINUTE); await watch(); expect(states('sb', 'sv')).toEqual(['ENABLED', 'PAUSED']); expect(askedOf('sb')).not.toContain('PAUSED'); await guard(); expect(askedOf('sb')).not.toContain('PAUSED') })
  it('🔴 "leave it off": Nexus lets go of it, and the 1st does not switch it on', async () => { await inside(() => runBudgetEnforceOnce()); expect(await inside(() => keepOff({ campaignIds: ['sb'], actor: KIM }))).toMatchObject([{ ok: false, why: 'Amazon has not switched it off yet: try again in a minute' }]); await send(); pass(MINUTE); expect(await inside(() => keepOff({ campaignIds: ['sb'], actor: KIM }))).toMatchObject([{ ok: true }]); clock('2027-04-01T00:00:00Z'); await guard(); expect(states('sb', 'sv')).toEqual(['PAUSED', 'ENABLED']) })
  it('🔴 what somebody keeps off is told to the pages with its name, also in the next month, as long as it is off; what Nexus holds itself is not in it', async () => {
    const it_ = async () => { const b = (await inside(() => monthBoard({}))).rows.find((r) => r.id === 'amazon-IT')!.brands!; return [b.paused?.campaigns.map((c) => c.id).sort() ?? [], b.keptOff?.map((c) => c.id) ?? null] }
    await guard(); pass(15 * MINUTE); await watch(); expect(await it_()).toEqual([['sb', 'sv'], null])
    const [note] = await notes('sb'), name = await inside(async () => (await db().campaign.findUniqueOrThrow({ where: { id: 'sb' } })).name); await inside(() => keepOff({ campaignIds: ['sb'], actor: KIM })); expect(await it_()).toEqual([['sv'], ['sb']])
    expect((await inside(() => monthBoard({}))).rows.find((r) => r.id === 'amazon-IT')!.brands!.keptOff).toEqual([{ id: 'sb', name, since: note!.pausedAt.toISOString() }]); expect((await inside(() => monthBoard({}))).rows.filter((r) => r.id !== 'amazon-IT').every((r) => !r.brands?.keptOff)).toBe(true)
    clock('2027-04-01T00:00:00Z'); await guard(); pass(15 * MINUTE); await watch(); expect([states('sb', 'sv'), await it_()]).toEqual([['PAUSED', 'ENABLED'], [[], ['sb']]])
    // Switched on at Amazon: it is not off any more. At the next limit Nexus holds it, and that is no choice of a person.
    set('sb', 'ENABLED', 'person'); pass(2 * HOUR); await read(); expect(await it_()).toEqual([[], null])
    await overLimit('2027-04-20T09:00:00Z'); await guard(); pass(15 * MINUTE); await watch(); expect([states('sb'), await it_()]).toEqual([['PAUSED'], [['sb', 'sv'], null]])
  })
  it('🔴 the pause is there, no look has seen it, and Amazon refuses "bring back": Nexus still knows that it paused it, and asks again', async () => {
    await guard(); pass(MINUTE); shop.mode = 'no'; await inside(() => bringBack({ campaignIds: ['sb'], actor: KIM })); await send(); expect(states('sb')).toEqual(['PAUSED']); shop.mode = 'ok'
    for (let i = 0; i < 4; i++) { pass(15 * MINUTE); await (i % 2 ? guard : watch)() } expect([states('sb', 'sv'), (await notes('sb')).map((n) => n.endedWhy)]).toEqual([['ENABLED', 'PAUSED'], ['back']])
  })
  it('🔴 left off, and then switched on at Amazon by a person: it stays on for the rest of the month', async () => {
    await guard(); pass(15 * MINUTE); await watch(); await inside(() => keepOff({ campaignIds: ['sb'], actor: KIM })); set('sb', 'ENABLED', 'person'); for (let i = 0; i < 6; i++) { pass(2 * HOUR); await read(); await guard(); await watch() } expect([states('sb', 'sv'), askedOf('sb')]).toEqual([['ENABLED', 'PAUSED'], ['PAUSED']]); expect((await inside(() => monthBoard({}))).rows.find((r) => r.id === 'amazon-IT')!.goesOn).toMatchObject({ kept: 1 })
  })
  it('🔴 "bring back" pressed in the new month, on a pause of the old one: on for the rest of the month of the press', async () => {
    await guard(); pass(15 * MINUTE); await watch(); await inside(() => haltAutomation('test', KIM)); clock('2027-04-02T09:00:00Z'); await watch(); expect(states('sb')).toEqual(['PAUSED']); await inside(() => bringBack({ campaignIds: ['sb'], actor: KIM })); await send(); await inside(() => resumeAutomation(KIM)); for (let i = 0; i < 2; i++) { pass(15 * MINUTE); await watch() } expect(states('sb', 'sv')).toEqual(ON2)
    clock('2027-04-10T09:00:00Z'); await limitOf(db(), '2027-04', 5); await cost(db(), '2027-04-09', 7); await guard(); expect(states('sb', 'sv')).toEqual(['ENABLED', 'PAUSED'])
  })
  it('🔴 "leave it off" on an old page, when it is on again already or on its way: no, and it says why; what is surely off can stay off', async () => {
    await guard(); pass(15 * MINUTE); await watch(); clock('2027-04-01T00:00:00Z'); await inside(() => runBudgetEnforceOnce()); expect(await inside(() => keepOff({ campaignIds: ['sb'], actor: KIM }))).toMatchObject([{ ok: false, why: expect.stringMatching(/on its way back/) }])
    await send(); pass(3 * MINUTE); expect(await inside(() => keepOff({ campaignIds: ['sb'], actor: KIM }))).toMatchObject([{ ok: false }]); await watch(); expect([states('sb'), (await notes('sb')).map((n) => n.endedWhy)]).toEqual([['ENABLED'], ['back']])
    await overLimit(); await guard(); pass(15 * MINUTE); await watch(); clock('2027-04-01T00:00:00Z'); shop.mode = 'no'; await guard(); shop.mode = 'ok'; expect(await inside(() => keepOff({ campaignIds: ['sb'], actor: KIM }))).toMatchObject([{ ok: true }]); for (let i = 0; i < 4; i++) { pass(15 * MINUTE); await watch() } expect([states('sb', 'sv'), await status('sb')]).toEqual([['PAUSED', 'ENABLED'], 'PAUSED'])
  })
  it('the last write of a person in Nexus wins too', async () => {
    await guard(); pass(HOUR); await watch(); await inside(() => updateCampaignWithSync({ campaignId: 'sb', patch: { status: 'ENABLED' }, actor: KIM, reason: 'test', manual: true, applyImmediately: true, askGate: true, allowSbSd: true })); await send(); pass(15 * MINUTE); await guard(); await guard(); expect([states('sb'), (await notes('sb')).map((n) => [n.endedWhy, n.endedBy])]).toEqual([['ENABLED'], [['somebody_on', KIM]]])
  })
})

describe('what a person reads, and the way back from the changes', () => {
  const changes = async (id: Key) => (await inside(() => listChanges({ from: new Date(Date.now() - DAY), to: new Date(Date.now() + MINUTE) }))).items.filter((r) => r.entity.id === id)
  it('🔴 the change says who, why, when it comes back, and what to do by hand; "Take back" brings it back, once', async () => {
    await guard(); pass(5 * MINUTE); await watch(); const [r] = (await changes('sb')).filter((x) => x.field === 'status')
    expect(r).toMatchObject({ oldValue: 'ENABLED', newValue: 'PAUSED', actor: LIMIT_PAUSE_ACTOR, undoable: true, reason: 'Italy is at its month limit, and very low bids do not stop Sponsored Brands: paused by Nexus. Nexus switches it on again on 1 April, or when the limit goes up. Is it still off after that, switch it on by hand' })
    expect(await inside(() => rollbackByActionLogId({ actionLogId: r!.undoActionLogId!, actor: KIM, reason: 'test', manual: true }))).toMatchObject({ ok: true }); await send(); expect(states('sb', 'sv')).toEqual(['ENABLED', 'PAUSED'])
    pass(30 * MINUTE); await guard(); expect(askedOf('sb')).toEqual(['PAUSED', 'ENABLED']); const again = (await changes('sb')).find((x) => x.newValue === 'PAUSED')!; expect([again.undoable, again.undoBlockedReason]).toEqual([false, 'Already undone.'])
    // Not by an automation, and not when Nexus does not hold it off any more.
    const sv = (await changes('sv')).find((x) => x.newValue === 'PAUSED')!; expect(await inside(() => rollbackByActionLogId({ actionLogId: sv.undoActionLogId!, actor: 'automation:auto-undo', reason: 'test' }))).toMatchObject({ reversed: 0 }); expect(states('sv')).toEqual(['PAUSED']); await limitOf(db(), '2027-03', 100); await guard(); expect((await changes('sv')).find((x) => x.newValue === 'PAUSED')).toMatchObject({ undoable: false, undoBlockedReason: 'Nexus does not hold it off any more.' })
  })
  it('somebody switched it on at Amazon: a line in the changes says that it stays on', async () => { await guard(); pass(HOUR); await watch(); set('sb', 'ENABLED', 'person'); pass(HOUR); await read(); await watch(); expect((await changes('sb')).filter((x) => x.field === 'custom_event').map((x) => x.newValue)).toEqual([expect.stringMatching(/Somebody switched it on again.*stays on until the month is over/)]) })
  it('🔴 the month of the page: what would be paused, what is paused and until when, what goes on; the next look; the Ad Manager', async () => {
    const row = async () => (await inside(() => monthBoard({}))).rows.find((r) => r.id === 'amazon-IT')!, before = await row(); expect([before.brands, before.goesOn]).toMatchObject([{ on: true, campaigns: 2, paused: null }, { campaigns: 2, closed: 1 }])
    expect((await inside(() => nextLook())).markets.find((m) => m.place === 'amazon-IT')).toMatchObject({ stops: 2, pauses: 2 })
    await guard(); pass(5 * MINUTE); await watch(); const at = await row(); expect(at.brands).toMatchObject({ on: true, campaigns: 0, paused: { backOn: '2027-04-01' } }); expect(at.brands!.paused!.campaigns.map((c) => [c.id, c.arrived, c.coming, c.late]).sort()).toEqual([['sb', true, false, false], ['sv', true, false, false]]); expect(at.stopped!.campaigns).toBe(2)
    const lines = await inside(() => managerLines({ from: '2027-03-10', to: '2027-03-19', level: 'campaigns', page: 1, size: 50, sets: [], filters: { ranges: {}, status: ['on', 'sleeping', 'paused'] } } as never, { adSpend: true, revenue: true, margins: true })); expect((lines.lines as Array<{ id: string; status: string; limitPause?: object }>).filter((l) => l.limitPause).map((l) => [l.id, l.status, l.limitPause]).sort()).toEqual([['sb', 'paused', { since: '2027-03-20T09:00:00.000Z', backOn: '2027-04-01' }], ['sv', 'paused', { since: '2027-03-20T09:00:00.000Z', backOn: '2027-04-01' }]])
    await inside(() => bringBack({ campaignIds: ['sb'], actor: KIM })); await send(); pass(15 * MINUTE); await watch(); expect((await row()).goesOn).toMatchObject({ campaigns: 3, kept: 1, closed: 1 })
  })
  it('🔴 "Pause Brands at the limit", switched by a person: in the list of the controls, and once', async () => {
    expect(await inside(() => setLimitPause('IT', false, KIM))).toEqual({ market: 'IT', on: false, changed: true }); expect(await inside(() => setLimitPause('IT', false, KIM))).toMatchObject({ on: false, changed: false }); pass(MINUTE); expect(await inside(() => setLimitPause('IT', true, KIM))).toMatchObject({ on: true, changed: true })
    expect((await inside(() => listControlChanges())).rows.map((r) => [r.what, r.from, r.to])).toEqual([['Automation: Pause Brands at the limit, Italy', 'Off', 'Auto'], ['Automation: Pause Brands at the limit, Italy', 'Auto', 'Off']])
  })
})

it('two looks at the same moment pause and bring back once', async () => {
  await Promise.all([inside(() => runBudgetEnforceOnce()), inside(() => runBudgetEnforceOnce())]); await send(); expect([askedOf('sb'), (await notes('sb')).length]).toEqual([['PAUSED'], 1]); clock('2027-04-01T00:00:00Z')
  await Promise.all([inside(() => lookAtLimitPauses()), inside(() => lookAtLimitPauses())]); await send(); expect(askedOf('sb')).toEqual(['PAUSED', 'ENABLED'])
})
it('the ids of the test account are its own', () => { expect(new Set(Object.values(EXT)).size).toBe(Object.keys(EXT).length) })
