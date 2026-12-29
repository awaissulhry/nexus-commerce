/**
 * The low hours of an hourly plan by the calendar: over midnight, over the change of the summer hour (both ways), over New
 * Year, in three clocks at once — with the real write gate, engine lock, hourly job, queue, worker and watch
 * (test-support/low-bid-calendar.ts). Whatever happens in between, each bid that comes back is the one its person wants.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { amazonMock, closeWorld, db, dbMock, inside, meanwhile, openWorld, queueMock, world } from '../test-support/low-bid-world.js'
import { HOUR, MINUTE, campaign, clockAt, emptyAccount, liveServer, nothingLeft, standsAtAmazon, wanted, wish } from '../test-support/low-bid-calendar.js'

/** The process ends after this many more questions to the database: from then on it asks nothing, and sends nothing. */
const life = vi.hoisted(() => ({ endsIn: -1, over: false }))
vi.mock('../db.js', async () => {
  const { default: real } = await dbMock() as { default: Record<PropertyKey, unknown> }
  const alive = (ask: (...a: unknown[]) => unknown) => (...a: unknown[]) => {
    if (life.over || (life.endsIn >= 0 && life.endsIn-- === 0)) { life.over = true; return Promise.reject(new Error('process ended')) }
    if (vi.isFakeTimers()) vi.setSystemTime(Date.now() + 1) // time goes on with every question
    return ask(...a)
  }
  return { default: new Proxy({}, { get: (_t, model) => {
    const table = real[model]
    if (typeof table === 'function') return alive(table as never)
    return !table || typeof table !== 'object' ? table : new Proxy({}, { get: (_m, p) => { const ask = Reflect.get(table, p); return typeof ask === 'function' ? alive(ask.bind(table)) : ask } })
  } }) }
})
vi.mock('../lib/queue.js', () => queueMock())
/** What people are told about a plan that Nexus switched off. */
const notices = vi.hoisted((): string[] => [])
vi.mock('../services/advertising/ads-automation-notify.service.js', async (original) => {
  const real = await original<typeof import('../services/advertising/ads-automation-notify.service.js')>()
  return { ...real, notifyAutomation: (n: Parameters<typeof real.notifyAutomation>[0]) => { if (n.type === 'rank_plan_mistarget') notices.push(n.body ?? ''); return real.notifyAutomation(n) } }
})
vi.mock('../services/advertising/ads-api-client.js', (original) => amazonMock(original as never))
vi.setConfig({ testTimeout: 120_000 })

const { runRankDefendCron } = await import('./ad-rank-defend.job.js')
const { runBudgetEnforceOnce } = await import('./ad-budget-enforce.job.js')
const { setEngineSwitch } = await import('../services/automation/engine-switch.service.js')
const { runDaypartingOnce } = await import('./ad-dayparting.job.js')
const { runLowBidWatchOnce } = await import('./ads-low-bid-watch.job.js')
const { drainAdsSyncOnce } = await import('../workers/ads-sync.worker.js')
const { deleteRankScheduleGroup, saveRankScheduleGroup } = await import('../services/advertising/ads-create.service.js')
const { claimEntityWrite, updateAdGroupWithSync, updateAdTargetWithSync } = await import('../services/advertising/ads-mutation.service.js')
const { patchRankScheduleGroup } = await import('../services/advertising/rank-schedule-group.service.js')
const { listEnabledOrphans, releaseEnabledOrphan, releasePlanCampaigns } = await import('../services/advertising/rank-release.service.js')
const { applyBaseBidDelta, restoreAdGroupBids, restoreCampaignBids, revertBaseBidDelta, suppressAdGroupBids, suppressCampaignBids } = await import('../services/advertising/ads-bid-suppression.service.js')

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6], PERSON = 'user:u-1' as const, BUDGET = 'automation:budget-manager-cron' as const
const level = (key: string, over: object = {}) => inside(() => db().rankTarget.create({ data: { key, name: key, placement: 'PLACEMENT_TOP', biasPct: 0, ...over } as never }))
const low = (startHour: number, endHour: number, targetKey = 'min') => ({ days: EVERY_DAY, startHour, endHour, targetKey })
const plan = (name: string, campaignIds: string[], windows: object[], timezone = 'Europe/Rome', defaultTargetKey = 'hold') =>
  inside(() => saveRankScheduleGroup({ name, campaignIds, windows, defaultTargetKey, timezone, enabled: true, userId: PERSON } as never))

let now = 0
const at = (when: string | number) => { now = typeof when === 'number' ? when : Date.parse(when); clockAt(now) }
const drain = () => inside(() => drainAdsSyncOnce(300))
/** A quarter of an hour as the server lives it: the hourly job on the quarter, the queue each minute, the watch at its own. */
async function quarter(): Promise<void> {
  await inside(() => runRankDefendCron()); await drain()
  at(now + 7 * MINUTE); await inside(() => runLowBidWatchOnce()); await drain()
  at(now + 8 * MINUTE)
}
/** The full hours (UTC) in which every bid of a campaign was low at Amazon; between them every bid is the one its person wants. */
async function lowHours(until: string, ...ids: string[]): Promise<Record<string, string[]>> {
  const seen: Record<string, string[]> = Object.fromEntries(ids.map((id) => [id, []])), end = Date.parse(until)
  for (let hour = now; hour < end; hour += HOUR) {
    at(hour); await quarter()
    for (const id of ids) {
      const stands = standsAtAmazon(id), low = JSON.stringify(stands) === JSON.stringify(LOW(id))
      if (low) seen[id]!.push(new Date(hour).toISOString().slice(5, 13))
      else expect({ hour: new Date(hour).toISOString(), ...stands }).toEqual({ hour: new Date(hour).toISOString(), ...wanted(id) })
    }
  }
  return seen
}
/** `03-28T00`, `03-28T01`, …: so many full hours from this one on. */
const hoursFrom = (first: string, n: number) => Array.from({ length: n }, (_, i) => new Date(Date.parse(`${first}:00:00Z`) + i * HOUR).toISOString().slice(5, 13))
const entries = (id: string) => inside(() => db().advertisingActionLog.count({ where: { entityId: id, actionType: 'custom_event' } }))
const LOW = (...ids: string[]) => Object.fromEntries(Object.entries(wanted(...ids)).map(([id, b]) => [id, Math.min(b!, 2)]))

beforeAll(async () => { liveServer(); await openWorld() }, 180_000)
afterAll(async () => { vi.useRealTimers(); vi.unstubAllEnvs(); await closeWorld() }, 30_000)
beforeEach(() => { life.endsIn = -1; life.over = false })

async function account(start: string, markets: string[] = ['IT']): Promise<void> {
  at(start)
  await emptyAccount(['IT', 'DE', 'ES'])
  for (const [i, m] of markets.entries()) await campaign(`c${i + 1}`, m, 40 + i, [35, 60, 141])
  await level('hold', { biasPct: 20 }); await level('min', { pause: true, floorBidCents: 2 })
}

describe('a server that ends in the middle', () => {
  it('between the claim of a write and the taking of its line: sent after five minutes, not a day later', async () => {
    await account('2026-12-31T21:45:00Z')
    await plan('Night', ['c1'], [low(23, 24), low(0, 7)])
    await quarter()
    for (const minute of ['2026-12-31T22:00:00Z', '2027-01-01T06:00:00Z']) {
      at(minute)
      await inside(() => runRankDefendCron())
      // The worker claims the first line, and ends before it takes it.
      const claimed = async () => inside(() => db().adMutation.count({ where: { state: 'IN_FLIGHT' } }))
      for (let n = 1; (await claimed()) === 0; n++) { life.endsIn = n; await drain().catch(() => undefined); life.endsIn = -1; life.over = false }
      expect(await inside(() => db().outboundSyncQueue.count({ where: { syncStatus: 'IN_PROGRESS' } }))).toBe(0)
      at(now + MINUTE); await drain() // the claim may still be a worker's that is sending
      expect(standsAtAmazon()).not.toEqual(minute.startsWith('2026') ? LOW() : wanted())
      at(now + 5 * MINUTE); await drain()
      expect({ minute, ...standsAtAmazon() }).toEqual({ minute, ...(minute.startsWith('2026') ? LOW() : wanted()) })
    }
    await nothingLeft('the morning')
  })
})

describe('one write, two workers', () => {
  it('a claim is not taken over while its worker may still be sending, nor when its line is taken; only when it was left behind', async () => {
    await account('2026-12-28T10:00:00Z')
    await inside(() => updateAdTargetWithSync({ adTargetId: 'c1-k1', patch: { bidCents: 44 }, actor: PERSON, manual: true, applyImmediately: true }))
    const line = await inside(() => db().outboundSyncQueue.findFirstOrThrow({ where: { syncStatus: 'PENDING' } }))
    const claim = () => inside(() => claimEntityWrite('AD_TARGET', 'c1-k1', line.id))
    expect(await claim()).toBe(true)
    expect(await claim()).toBe(false)
    at('2026-12-28T10:04:00Z'); expect(await claim()).toBe(false)
    at('2026-12-28T10:06:00Z'); expect(await claim()).toBe(true)
    await inside(() => db().outboundSyncQueue.update({ where: { id: line.id }, data: { syncStatus: 'IN_PROGRESS' } }))
    at('2026-12-28T10:12:00Z'); expect(await claim()).toBe(false)
  })
})

describe('two low levels one after the other', () => {
  it('a Min-bid hour at 5 cents, then an hour with "bids as low as possible": the bids go down to 2 cents, and come back', async () => {
    await account('2026-12-28T10:00:00Z')
    await level('min5', { pause: true, floorBidCents: 5 }); await level('lowest', { bidMode: 'suppress', biasPct: 30 })
    await plan('Two lows', ['c1'], [low(11, 12, 'min5'), low(12, 13, 'lowest')])
    await quarter()
    expect(standsAtAmazon()).toEqual({ 'c1-g': 5, 'c1-k1': 5, 'c1-k2': 5, 'c1-k3': 5 })
    at('2026-12-28T11:00:00Z'); await quarter()
    expect(standsAtAmazon()).toEqual(LOW())
    at('2026-12-28T12:00:00Z'); await quarter()
    expect(standsAtAmazon()).toEqual(wanted())
    await nothingLeft('after both')
  })
})

describe('a plan that goes while somebody else holds its campaign low', () => {
  it.each(['deleted', 'switched off', 'saved without the campaign'])('%s in an hour with its own bids, under a stop of a person: Restore brings the normal bids, not those of the hour', async (how) => {
    await account('2026-12-28T10:00:00Z', ['IT', 'IT'])
    await level('own', { bidMode: 'absolute', bidValueCents: 90 }); await level('plus', { bidMode: 'deltaPct', bidDeltaPct: 40 })
    const p = await plan('Own bids', ['c1', 'c2'], [low(11, 12, 'own'), low(12, 13, 'plus')])
    await quarter()
    expect(standsAtAmazon('c1')).toEqual({ ...wanted('c1'), 'c1-g': 90 })
    at('2026-12-28T11:00:00Z'); await quarter()
    expect(standsAtAmazon('c1')).toEqual({ 'c1-g': 56, 'c1-k1': 49, 'c1-k2': 84, 'c1-k3': 197 })
    await inside(() => suppressCampaignBids('c1', { actor: PERSON, manual: true })); await drain()
    expect(standsAtAmazon('c1')).toEqual(LOW('c1'))
    if (how === 'deleted') await inside(() => deleteRankScheduleGroup(p.id, { actor: PERSON }))
    else if (how === 'switched off') await inside(() => patchRankScheduleGroup(p.id, { enabled: false }, PERSON))
    else await inside(() => saveRankScheduleGroup({ id: p.id, name: 'Own bids', campaignIds: ['c2'], windows: [], defaultTargetKey: 'hold', timezone: 'Europe/Rome', enabled: true, userId: PERSON } as never))
    await drain()
    expect(standsAtAmazon('c1')).toEqual(LOW('c1')) // the stop is the person's: nothing goes up yet
    at('2026-12-28T11:20:00Z')
    await inside(() => restoreCampaignBids('c1', { actor: PERSON, manual: true })); await drain()
    at('2026-12-28T11:30:00Z'); await quarter()
    expect(standsAtAmazon()).toEqual(wanted())
    await nothingLeft('after Restore')
  })

  it('a product plan is switched off in an hour with its own bids, under a stop of a person: the same', async () => {
    await account('2026-12-28T10:00:00Z')
    await inside(async () => {
      for (const at of ['c1', 'x']) await db().adProductAd.deleteMany({ where: { adGroupId: `${at}-g` } })
      await db().product.deleteMany({ where: { sku: 'TEST-CAL-1' } })
      const product = await db().product.create({ data: { sku: 'TEST-CAL-1', name: 'Test product', basePrice: '20.00', isParent: true, amazonAsin: 'B0TESTCAL1' } as never })
      await db().adProductAd.create({ data: { adGroupId: 'c1-g', productId: product.id, asin: 'B0TESTCAL1', sku: 'TEST-CAL-1', externalAdId: 'X-c1-ad' } as never })
      const p = { id: 'p1', productId: product.id, marketplace: 'IT' }, actor = `automation:rank-plan-${p.id}` as const
      await applyBaseBidDelta('c1', 40, { actor }); await drainAdsSyncOnce(300)
      expect(standsAtAmazon()).toEqual({ 'c1-g': 56, 'c1-k1': 49, 'c1-k2': 84, 'c1-k3': 197 })
      await suppressCampaignBids('c1', { actor: PERSON, manual: true }); await drainAdsSyncOnce(300)
      await releasePlanCampaigns(p, 'a person switched the product rank plan off'); await drainAdsSyncOnce(300)
      expect(standsAtAmazon()).toEqual(LOW())
      at('2026-12-28T10:20:00Z')
      await restoreCampaignBids('c1', { actor: PERSON, manual: true }); await drainAdsSyncOnce(300)
    })
    expect(standsAtAmazon()).toEqual(wanted())
    await nothingLeft('after Restore')
  })

  it.each([
    ['the plan is deleted while Restore reads the bids', 'adTarget.findMany', 'restore'],
    ['Restore runs while the deleted plan hands over its normal bids', 'campaign.findUnique', 'delete'],
    ['a person sets a bid while Restore reads the bids', 'adTarget.findMany', 'wish'],
  ] as const)('at the same moment: %s', async (_what, read, first) => {
    await account('2026-12-28T10:00:00Z')
    await level('own', { bidMode: 'deltaPct', bidDeltaPct: 40 })
    const p = await plan('Own bids', ['c1'], [low(11, 13, first === 'wish' ? 'hold' : 'own')])
    await quarter()
    await inside(() => suppressCampaignBids('c1', { actor: PERSON, manual: true })); await drain()
    const restore = () => inside(() => restoreCampaignBids('c1', { actor: PERSON, manual: true }))
    const goes = () => inside(() => deleteRankScheduleGroup(p.id, { actor: PERSON }))
    const sets = async () => { wish.set('c1-k2', 77); await inside(() => updateAdTargetWithSync({ adTargetId: 'c1-k2', patch: { bidCents: 77 }, actor: PERSON, manual: true, applyImmediately: true })) }
    // The first one has its answer only after the other is through.
    meanwhile(read, 1, first === 'delete' ? restore : first === 'restore' ? goes : sets)
    await (first === 'delete' ? goes() : restore())
    await drain()
    for (let i = 0; i < 3; i++) await quarter() // what was read too early is asked for again
    expect(standsAtAmazon()).toEqual(wanted())
    await nothingLeft('after both')
  })

  it('one ad group is stopped on its own (stock, a cap of its product), and the plan is deleted: its normal bids come back', async () => {
    await account('2026-12-28T10:00:00Z')
    await level('own', { bidMode: 'deltaPct', bidDeltaPct: 40 })
    const p = await plan('Own bids', ['c1'], [low(11, 13, 'own')])
    await quarter()
    await inside(() => suppressAdGroupBids('c1-g', { actor: BUDGET })); await drain()
    expect(standsAtAmazon()).toEqual(LOW())
    await inside(() => deleteRankScheduleGroup(p.id, { actor: PERSON })); await drain()
    expect(standsAtAmazon()).toEqual(LOW()) // the ad group is the budget's: nothing goes up yet
    at('2026-12-28T10:30:00Z')
    await inside(() => restoreAdGroupBids('c1-g', { actor: BUDGET })); await drain(); await quarter()
    expect(standsAtAmazon()).toEqual(wanted())
    await nothingLeft('after the ad group\'s stop')
  })

  it('a budget stop came beside its low hour, and it is deleted: when the budget lets go, the normal bids come back', async () => {
    await account('2026-12-28T10:00:00Z')
    await level('own', { bidMode: 'absolute', bidValueCents: 90 })
    const p = await plan('Own bids', ['c1'], [low(11, 12, 'own'), low(12, 13)])
    await quarter(); at('2026-12-28T11:00:00Z'); await quarter()
    await inside(() => suppressCampaignBids('c1', { actor: BUDGET })); await drain()
    await inside(() => deleteRankScheduleGroup(p.id, { actor: PERSON })); await drain()
    expect(standsAtAmazon()).toEqual(LOW()) // the budget holds it now
    at('2026-12-28T11:30:00Z')
    await inside(() => restoreCampaignBids('c1', { actor: BUDGET })); await drain(); await quarter()
    expect(standsAtAmazon()).toEqual(wanted())
    await nothingLeft('after the budget')
  })
})

describe('a budget stop that ends', () => {
  const december = async () => {
    await account('2026-12-31T20:00:00Z', ['IT', 'IT'])
    vi.stubEnv('NEXUS_BUDGET_ENFORCE_APPLY', '1')
    await inside(async () => {
      await db().amazonAdsDailyPerformance.deleteMany({}); await db().adBudgetPlan.deleteMany({})
      await db().amazonAdsDailyPerformance.create({ data: { profileId: 'P-IT', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', date: new Date('2026-12-30T00:00:00Z'), entityType: 'CAMPAIGN', entityId: 'X-c1', localEntityId: 'c1', costMicros: BigInt(30_000_000), currencyCode: 'EUR', reportRunId: 'test-run', reportedAt: new Date('2026-12-31T05:00:00Z') } as never })
      for (const month of ['2026-12', '2027-01']) await db().adBudgetPlan.create({ data: { marketplace: 'IT', month, monthlyBudgetCents: 2900, stopOverSpend: true } as never })
    })
    await plan('Night and noon', ['c1'], [low(23, 24), low(0, 7), low(12, 13)])
    await budgets()
    expect(standsAtAmazon()).toEqual(LOW()) // December is spent: both campaigns are stopped
  }
  const budgets = async () => { await inside(() => runBudgetEnforceOnce()); await drain() }
  afterEach(() => { vi.stubEnv('NEXUS_BUDGET_ENFORCE_APPLY', '') })

  it('on 1 January in a low hour of the plan: the bids stay low until that hour ends, and the low hours of the next evening work', async () => {
    await december()
    for (const [when, c1] of [['2026-12-31T22:00:00Z', 'low'], ['2027-01-01T00:00:00Z', 'low'], ['2027-01-01T05:30:00Z', 'low'], ['2027-01-01T06:00:00Z', 'normal'], ['2027-01-01T11:00:00Z', 'low'], ['2027-01-01T12:00:00Z', 'normal'], ['2027-01-01T22:00:00Z', 'low'], ['2027-01-02T06:00:00Z', 'normal']] as const) {
      at(Date.parse(when) - 15 * MINUTE); await quarter() // the hourly job runs every quarter of an hour
      at(when); await budgets()
      if (when === '2027-01-01T00:00:00Z') expect({ when, ...standsAtAmazon() }).toEqual({ when, ...LOW('c1'), ...wanted('c2') }) // before the hourly job had its turn
      await quarter()
      expect({ when, ...standsAtAmazon('c1') }).toEqual({ when, ...(c1 === 'low' ? LOW('c1') : wanted('c1')) })
    }
    expect(standsAtAmazon()).toEqual(wanted())
    await nothingLeft('after New Year')
  })

  it('a bid a person sets while the stop waits for the end of the low hour is what comes back', async () => {
    await december()
    at('2026-12-31T23:45:00Z'); await quarter()
    at('2027-01-01T00:00:00Z'); await budgets()
    wish.set('c1-k2', 77); await inside(() => updateAdTargetWithSync({ adTargetId: 'c1-k2', patch: { bidCents: 77 }, actor: PERSON, manual: true, applyImmediately: true }))
    await quarter(); await budgets()
    expect(standsAtAmazon()).toEqual({ ...LOW('c1'), ...wanted('c2') })
    at('2027-01-01T05:45:00Z'); await quarter(); at('2027-01-01T06:00:00Z'); await budgets(); await quarter()
    expect(standsAtAmazon()).toEqual(wanted())
    await nothingLeft('after the low hour')
  })

  it.each(['hourly bids are switched off for this business', 'ads automation only suggests', 'the hourly job stands still'])('%s: the plan lowers nothing, so it keeps nothing low', async (why) => {
    await december()
    if (why.startsWith('the hourly job')) { at('2026-12-31T22:00:00Z'); await quarter() } // it ran two hours ago for the last time
    at('2026-12-31T23:45:00Z'); if (!why.startsWith('the hourly job')) await quarter()
    if (why.startsWith('hourly bids')) await inside(() => setEngineSwitch('rank-defend', 'OFF', PERSON))
    if (why.startsWith('ads automation')) await inside(() => db().adsAutomationState.updateMany({ data: { autonomy: 'SUGGEST' } }))
    at('2027-01-01T00:00:00Z'); await budgets()
    expect(standsAtAmazon()).toEqual(wanted())
    if (why.startsWith('hourly bids')) await inside(() => setEngineSwitch('rank-defend', 'AUTO', PERSON))
  })
})

describe('bids that a person switched off by their price (2 to 4 cents)', () => {
  const off = async () => { // the first two bids of c1
    await inside(async () => { await db().adGroup.update({ where: { id: 'c1-g' }, data: { defaultBidCents: 3 } }); await db().adTarget.update({ where: { id: 'c1-k1' }, data: { bidCents: 2 } }) })
    for (const [id, bid] of [['c1-g', 3], ['c1-k1', 2]] as const) { world.amazon.set(`X-${id}`, bid); wish.set(id, bid) }
  }
  it('a price that moves does not switch them on, neither at once nor after a low hour', async () => {
    const { ACTION_HANDLERS } = (await import('../services/automation-rule.service.js')) as unknown as { ACTION_HANDLERS: Record<string, (...a: unknown[]) => Promise<unknown>> }
    await import('../services/advertising/automation-action-handlers.js')
    const price = (oldPriceEur: number, newPriceEur: number) => inside(() => ACTION_HANDLERS.scale_bids_for_price_change!({ type: 'scale_bids_for_price_change', campaignId: 'c1', oldPriceEur, newPriceEur }, {}, { ruleId: 'c0123456789abcdefghijklmn', dryRun: false }))
    await account('2026-12-28T10:00:00Z'); await off()
    await price(100, 60); at(now + 6 * MINUTE); await drain() // a rule's change waits some minutes
    expect(standsAtAmazon()).toEqual({ 'c1-g': 3, 'c1-k1': 2, 'c1-k2': 36, 'c1-k3': 85 })
    await plan('Low', ['c1'], [low(11, 12)]); await quarter()
    await price(60, 120); at(now + 6 * MINUTE); await drain()
    expect(standsAtAmazon()).toEqual({ 'c1-g': 2, 'c1-k1': 2, 'c1-k2': 2, 'c1-k3': 2 })
    at('2026-12-28T11:00:00Z'); await quarter()
    expect(standsAtAmazon()).toEqual({ 'c1-g': 3, 'c1-k1': 2, 'c1-k2': 72, 'c1-k3': 170 })
  })

  it('an hour of the classic multiplier does not switch them on', async () => {
    const { runDaypartingOnce } = await import('./ad-dayparting.job.js')
    await account('2026-12-28T10:00:00Z'); await off()
    await inside(() => db().adSchedule.create({ data: { campaignId: 'c1', name: 'classic', enabled: true, timezone: 'Europe/Rome', windows: [{ startHour: 0, endHour: 12, bidMultiplierPct: -50 }, { startHour: 12, endHour: 24 }] as never } as never }))
    await inside(() => runDaypartingOnce()); await drain()
    expect(standsAtAmazon()).toEqual({ 'c1-g': 3, 'c1-k1': 2, 'c1-k2': 30, 'c1-k3': 71 })
    at('2026-12-28T11:00:00Z'); await inside(() => runDaypartingOnce()); await drain()
    expect(standsAtAmazon()).toEqual(wanted())
    await nothingLeft('after the hour')
  })
})

describe('at most two low times a day', () => {
  it('three low windows: the third start of the day that begins at midnight UTC does not work (the page says these hours: week.ts lostLowHours)', async () => {
    await account('2026-12-29T00:00:00Z')
    await plan('Three', ['c1'], [low(0, 7), low(10, 11), low(14, 15)])
    // Rome is an hour ahead: 14:00 to 15:00 is lost, and every night from 00:00 to 01:00.
    expect(await lowHours('2026-12-30T12:00:00Z', 'c1')).toEqual({ c1: [...hoursFrom('2026-12-29T00', 6), ...hoursFrom('2026-12-29T09', 1), ...hoursFrom('2026-12-30T00', 6), ...hoursFrom('2026-12-30T09', 1)] })
  })
})

describe('what the change log says of a night', () => {
  it('each bid once down and once back, with who and why, taken by Amazon, and nothing else', async () => {
    const { listChanges } = await import('../services/advertising/ads-changes.service.js')
    await account('2026-12-31T21:45:00Z')
    await plan('Night', ['c1'], [low(23, 24), low(0, 7)])
    await quarter(); await lowHours('2027-01-01T08:00:00Z', 'c1')
    const { items } = await inside(() => listChanges({ campaignId: 'c1', from: new Date('2026-12-31T21:50:00Z'), to: new Date('2027-01-01T09:00:00Z'), limit: 100 } as never))
    const bids = items.filter((x) => x.field === 'bid' || x.field === 'defaultBid').map((x) => `${x.at.toISOString().slice(5, 16)} ${x.entity.id} ${x.oldValue}->${x.newValue} ${x.delivery?.state} ${x.origin.kind}`).sort()
    const want = wanted('c1')
    expect(bids).toEqual(Object.entries(want).flatMap(([id, bid]) => [`12-31T22:00 ${id} ${bid}->2 APPLIED schedule`, `01-01T06:00 ${id} 2->${bid} APPLIED schedule`]).sort())
    expect(new Set(items.filter((x) => x.newValue === '2').map((x) => x.reason))).toEqual(new Set(['rank — Min bid → bids floored to €0.02 (no-pause)']))
    expect(new Set(items.filter((x) => x.oldValue === '2').map((x) => x.reason))).toEqual(new Set(['rank — serve target → restore prior bids']))
  })
})

describe('a person sets a bid while an engine goes through the bids of the campaign', () => {
  const read = 'adTarget.findMany', ACTOR = 'automation:rank-defend-x' as const
  const sets = (id: string, bid: number) => async () => {
    wish.set(id, bid)
    const r = await inside(() => (id === 'c1-g' ? updateAdGroupWithSync({ adGroupId: id, patch: { defaultBidCents: bid }, actor: PERSON, manual: true, applyImmediately: true }) : updateAdTargetWithSync({ adTargetId: id, patch: { bidCents: bid }, actor: PERSON, manual: true, applyImmediately: true })))
    expect(r.ok).toBe(true)
  }
  const times = (x: number) => Object.fromEntries(Object.entries(wanted('c1')).map(([id, bid]) => [id, Math.round(bid * x)]))
  const STOPS = {
    'the campaign': [() => suppressCampaignBids('c1', { actor: ACTOR }), () => restoreCampaignBids('c1', { actor: ACTOR })],
    'its ad group': [() => suppressAdGroupBids('c1-g', { actor: ACTOR }), () => restoreAdGroupBids('c1-g', { actor: ACTOR })],
  } as const

  it.each((['the campaign', 'its ad group'] as const).flatMap((what) => (['c1-k2', 'c1-g'] as const).map((id) => ({ what, id }))))('a stop of $what begins, $id: it goes low, and the new bid comes back', async ({ what, id }) => {
    await account('2026-12-28T10:00:00Z')
    const [stop, start] = STOPS[what]
    meanwhile(read, 1, sets(id, 77)); await inside(stop); await drain()
    expect(standsAtAmazon()).toEqual(LOW())
    at(now + HOUR); await inside(start); await drain()
    expect(standsAtAmazon()).toEqual(wanted())
    await nothingLeft('after the stop')
  })

  it.each([{ id: 'c1-k2' }, { id: 'c1-g' }])('an hour with bids 20 % higher begins, $id: the new bid is the normal one', async ({ id }) => {
    await account('2026-12-28T10:00:00Z')
    const begins = () => inside(() => applyBaseBidDelta('c1', 20, { actor: ACTOR }))
    meanwhile(read, 1, sets(id, 77)); await begins(); await drain()
    at(now + 15 * MINUTE); await begins(); await drain() // the next look
    expect(standsAtAmazon()).toEqual(times(1.2))
    at(now + HOUR); await inside(() => revertBaseBidDelta('c1', { actor: ACTOR })); await drain()
    expect(standsAtAmazon()).toEqual(wanted())
    await nothingLeft('after the hour')
  })

  it.each([{ id: 'c1-k2' }, { id: 'c1-g' }])('an hour with bids 20 % higher ends, $id: the new bid stays', async ({ id }) => {
    await account('2026-12-28T10:00:00Z')
    await inside(() => applyBaseBidDelta('c1', 20, { actor: ACTOR })); await drain()
    at(now + HOUR); meanwhile(read, 1, sets(id, 77))
    for (let i = 0; i < 3; i++) { await inside(() => revertBaseBidDelta('c1', { actor: ACTOR })); await drain(); at(now + 15 * MINUTE) }
    expect(standsAtAmazon()).toEqual(wanted())
    await nothingLeft('after the hour')
  })

  // The bid is set and at Amazon before the read number `nth` of the ad groups is answered: one of them is what the hour starts from.
  it.each([2, 3, 4])('an hour with a fixed bid for the ad group begins: the new bid is the normal one (%i)', async (nth) => {
    await account('2026-12-28T10:00:00Z')
    await level('fixed', { bidMode: 'absolute', bidValueCents: 90 })
    await plan('Fixed', ['c1'], [low(11, 12, 'fixed')])
    meanwhile('adGroup.findMany', nth, async () => { await sets('c1-g', 77)(); await drain() }); await quarter(); await quarter()
    expect(wish.get('c1-g')).toBe(77)
    expect(standsAtAmazon('c1')).toEqual({ ...wanted('c1'), 'c1-g': 90 })
    at('2026-12-28T11:00:00Z'); await quarter(); await quarter()
    expect(standsAtAmazon()).toEqual(wanted())
    await nothingLeft('after the hour')
  })

  // The bid is set and at Amazon before the read number `nth` of the keywords is answered.
  it.each((['begins', 'changes', 'ends'] as const).flatMap((when) => [1, 2, 3, 4].map((nth) => ({ when, nth }))))('an hour of the classic multiplier $when: the new bid is the normal one ($nth)', async ({ when, nth }) => {
    await account('2026-12-28T09:50:00Z')
    await inside(() => db().adSchedule.create({ data: { campaignId: 'c1', name: 'classic', enabled: true, timezone: 'Europe/Rome', windows: [{ startHour: 0, endHour: 11 }, { startHour: 11, endHour: 12, bidMultiplierPct: 20 }, { startHour: 12, endHour: 13, bidMultiplierPct: 50 }, { startHour: 13, endHour: 24 }] as never } as never }))
    const run = async (clock: string) => { at(clock); for (let i = 0; i < 3; i++) { await inside(() => runDaypartingOnce()); await drain(); at(now + 15 * MINUTE) } }
    const HOURS = [['2026-12-28T10:00:00Z', 'begins'], ['2026-12-28T11:00:00Z', 'changes'], ['2026-12-28T12:00:00Z', 'ends']] as const
    for (const [clock, what] of HOURS) {
      if (what === when) { at(clock); meanwhile(read, nth, async () => { await sets('c1-k2', 77)(); await drain() }) }
      await run(clock)
    }
    expect(wish.get('c1-k2')).toBe(77)
    expect(standsAtAmazon()).toEqual(wanted())
    for (const id of ['c1-k1', 'c1-k3']) expect(world.sent.filter((x) => x.id === `X-${id}`).map((x) => x.cents)).toEqual([1.2, 1.5, 1].map((x) => Math.round(wanted('c1')[id]! * x))) // a keyword nobody touched: once for each level
    await nothingLeft('after the hours')
  })

  it('an hour of 20 % more comes while the bids of a low hour are landing: every bid gets it at once', async () => {
    await account('2026-12-28T10:00:00Z')
    await inside(() => suppressCampaignBids('c1', { actor: ACTOR })); await drain()
    at(now + HOUR); await inside(() => restoreCampaignBids('c1', { actor: ACTOR })) // on their way, not at Amazon yet
    meanwhile(read, 1, drain); await inside(() => applyBaseBidDelta('c1', 20, { actor: ACTOR })); await drain()
    expect(standsAtAmazon()).toEqual(times(1.2))
    at(now + HOUR); await inside(() => revertBaseBidDelta('c1', { actor: ACTOR })); await drain()
    expect(standsAtAmazon()).toEqual(wanted())
    await nothingLeft('after both hours')
  })

  const classic = async () => {
    await account('2026-12-28T10:00:00Z')
    await inside(() => db().adSchedule.create({ data: { campaignId: 'c1', name: 'classic', enabled: true, timezone: 'Europe/Rome', windows: [{ startHour: 11, endHour: 12, bidMultiplierPct: 20 }, { startHour: 12, endHour: 13, bidMultiplierPct: 50 }, { startHour: 13, endHour: 24 }] as never } as never }))
  }
  const runs = async (n: number) => { for (let i = 0; i < n; i++) { await inside(() => runDaypartingOnce()); await drain(); at(now + 15 * MINUTE) } }

  it.each([1, 2, 3])('Amazon had refused the bid of a classic multiplier, and it is asked again: the new bid is the normal one (%i)', async (nth) => {
    await classic()
    world.refuses.set('X-c1-k2', 'HTTP 400 INVALID_ARGUMENT bid'); await runs(1); world.refuses.clear()
    await inside(() => db().$executeRawUnsafe(`UPDATE "AdMutation" SET "createdAt" = "createdAt" - interval '7 hours'`)) // long enough ago to be asked again
    meanwhile('adMutation.findMany', nth, async () => { await sets('c1-k2', 77)(); await drain() }); await runs(1)
    expect(wish.get('c1-k2')).toBe(77)
    for (const clock of ['2026-12-28T11:00:00Z', '2026-12-28T12:00:00Z']) { at(clock); await runs(3) }
    expect(standsAtAmazon()).toEqual(wanted())
    await nothingLeft('after the hours')
  })

  it.each(['in the same hour', 'and the next multiplier comes'] as const)('a rule sets a bid inside an hour of the classic multiplier, %s: it stays, also when a person moves another keyword as the hour begins', async (then) => {
    await classic()
    meanwhile(read, 1, async () => { await sets('c1-k2', 77)(); await drain() }); await runs(1)
    at(now - 14 * MINUTE); await inside(() => updateAdTargetWithSync({ adTargetId: 'c1-k1', patch: { bidCents: 44 }, actor: 'automation:rule-x', applyImmediately: true })); wish.set('c1-k1', 44)
    at(now + 8 * MINUTE); await drain(); expect(standsAtAmazon('c1')['c1-k1']).toBe(44); at(now + 6 * MINUTE)
    await runs(2); expect(standsAtAmazon('c1')['c1-k1']).toBe(44)
    if (then === 'and the next multiplier comes') { at('2026-12-28T11:00:00Z'); await runs(3); expect(standsAtAmazon('c1')['c1-k1']).toBe(44) }
    at('2026-12-28T12:00:00Z'); await runs(3)
    expect(standsAtAmazon()).toEqual(wanted())
    await nothingLeft('after the hours')
  })
})

/** One made-up product, advertised in these campaigns. */
const advertised = (campaigns: readonly string[], totalStock = 5) => inside(async () => {
  await db().adProductAd.deleteMany({}); await db().product.deleteMany({ where: { sku: 'TEST-CAL-2' } })
  const product = await db().product.create({ data: { sku: 'TEST-CAL-2', name: 'Test product', basePrice: '20.00', isParent: true, amazonAsin: 'B0TESTCAL2', totalStock } as never })
  const also = (c: string) => db().adProductAd.create({ data: { adGroupId: `${c}-g`, productId: product.id, asin: 'B0TESTCAL2', sku: 'TEST-CAL-2', externalAdId: `X-${c}-ad` } as never })
  for (const c of campaigns) await also(c)
  return { id: product.id as string, also }
})

describe('the stock check lets go of a campaign', () => {
  it('in a low hour of its hourly plan: the bids stay low until that hour ends', async () => {
    vi.stubEnv('NEXUS_ADS_LOW_BID_WATCH', 'act')
    await account('2026-12-28T16:00:00Z', ['IT', 'IT'])
    const product = await advertised(['c1', 'c2'], 0)
    for (const c of ['c1', 'c2']) await inside(() => suppressCampaignBids(c, { actor: 'automation:retail-guard', reason: 'Retail-readiness guard: products unsellable → bids floored (no-pause)' }))
    await drain(); await plan('Night', ['c1'], [low(23, 24), low(0, 7)])
    for (const clock of ['2026-12-28T20:00:00Z', '2026-12-28T22:00:00Z']) { at(clock); await quarter(); expect(standsAtAmazon()).toEqual(LOW()) }
    await inside(() => db().product.update({ where: { id: product.id }, data: { totalStock: 5 } })) // it sells again
    await inside(() => runLowBidWatchOnce()); await drain() // before the hourly job has its turn
    expect(standsAtAmazon()).toEqual({ ...LOW('c1'), ...wanted('c2') })
    at('2026-12-29T05:45:00Z'); await quarter(); expect(standsAtAmazon('c1')).toEqual(LOW('c1'))
    at('2026-12-29T06:00:00Z'); await quarter(); await quarter()
    expect(standsAtAmazon()).toEqual(wanted())
    await nothingLeft('after the low hour')
    vi.stubEnv('NEXUS_ADS_LOW_BID_WATCH', '')
  })
})

describe('Nexus switches a product plan off by itself, because it reaches too many campaigns', () => {
  it.each(['min', 'own'])('in an hour of the level %s: the normal bids come back, as when a person switches it off', async (key) => {
    await account('2026-12-28T10:00:00Z', ['IT', 'IT'])
    await level('own', { bidMode: 'deltaPct', bidDeltaPct: 40 })
    const product = await advertised(['c1'])
    await inside(() => db().productRankPlan.deleteMany({}))
    await inside(() => db().productRankPlan.create({ data: { id: 'p-many', productId: product.id, marketplace: 'IT', enabled: true, timezone: 'Europe/Rome', defaultTargetKey: 'hold', windows: [{ startHour: 10, endHour: 20, targetKey: key }], maxCampaigns: 1 } as never }))
    await quarter()
    expect(standsAtAmazon()).toEqual({ ...(key === 'min' ? LOW('c1') : Object.fromEntries(Object.entries(wanted('c1')).map(([id, bid]) => [id, Math.round(bid * 1.4)]))), ...wanted('c2') })
    await inside(() => product.also('c2')); await quarter(); await quarter()
    expect(await inside(() => db().productRankPlan.findUnique({ where: { id: 'p-many' }, select: { enabled: true } }))).toEqual({ enabled: false })
    expect(standsAtAmazon()).toEqual(wanted())
    await nothingLeft('after the plan')
  })

  it.each([
    ['ads automation runs', false, /its normal bids back|their normal bids back/],
    ['ads automation is stopped', true, /did not get .*normal bids back: ads automation is stopped.*Hourly bids.*Bids still held low/],
  ] as const)('the notice says what happened to the bids: %s', async (_when, stopped, says) => {
    notices.length = 0
    await account('2026-12-28T10:00:00Z', ['IT', 'IT'])
    const product = await advertised(['c1'])
    await inside(() => db().productRankPlan.deleteMany({}))
    await inside(() => db().productRankPlan.create({ data: { id: 'p-many', productId: product.id, marketplace: 'IT', enabled: true, timezone: 'Europe/Rome', defaultTargetKey: 'min', windows: [], maxCampaigns: 1 } as never }))
    await quarter(); await inside(() => product.also('c2'))
    if (stopped) await inside(() => db().adsAutomationState.updateMany({ data: { halted: true, haltedAt: new Date(), haltReason: 'test' } as never }))
    await inside(() => runRankDefendCron()); await drain()
    expect(standsAtAmazon('c1')).toEqual(stopped ? LOW('c1') : wanted('c1'))
    expect(notices).toHaveLength(1); expect(notices[0]).toMatch(says)
    if (!stopped) return
    expect(notices[0]).not.toMatch(/get their normal bids back/)
    // It is where the notice says, and a press there gives the bids back.
    const list = await inside(() => listEnabledOrphans())
    expect(JSON.stringify(list)).toContain('"c1"')
    await inside(() => db().adsAutomationState.updateMany({ data: { halted: false, haltedAt: null, haltReason: null } as never }))
    await inside(() => releaseEnabledOrphan('c1', PERSON)); await drain()
    expect(standsAtAmazon()).toEqual(wanted())
  })

  it('a bid that something else left raised on the campaign that was one too many is not touched: a person decides that', async () => {
    await account('2026-12-28T10:00:00Z', ['IT', 'IT'])
    const product = await advertised(['c1'])
    await inside(() => db().productRankPlan.deleteMany({}))
    await inside(() => db().productRankPlan.create({ data: { id: 'p-many', productId: product.id, marketplace: 'IT', enabled: true, timezone: 'Europe/Rome', defaultTargetKey: 'min', windows: [], maxCampaigns: 1 } as never }))
    await inside(() => applyBaseBidDelta('c2', 40, { actor: 'automation:rank-defend-gone' })); await quarter() // its plan is gone since long
    const raised = standsAtAmazon('c2'); expect(raised).not.toEqual(wanted('c2'))
    await inside(() => product.also('c2')); await quarter(); await quarter()
    expect(standsAtAmazon()).toEqual({ ...wanted('c1'), ...raised })
  })
})

describe('the calendar', () => {
  it('over New Year\'s night, on its weekdays only, in three clocks: low from 23:00 to 07:00 by each plan\'s own clock', async () => {
    await account('2026-12-31T18:00:00Z', ['IT', 'DE', 'ES'])
    // 31 December 2026 is a Thursday, 1 January 2027 a Friday.
    const night = [{ ...low(23, 24), days: [4] }, { ...low(0, 7), days: [5] }]
    await plan('Rome', ['c1'], night); await plan('London', ['c2'], night, 'Europe/London'); await plan('New York', ['c3'], night, 'America/New_York')
    expect(await lowHours('2027-01-01T18:00:00Z', 'c1', 'c2', 'c3')).toEqual({
      c1: hoursFrom('2026-12-31T22', 8), c2: hoursFrom('2026-12-31T23', 8), c3: hoursFrom('2027-01-01T04', 8),
    })
    expect(standsAtAmazon()).toEqual(wanted())
    expect(await entries('c1')).toBe(1)
    await nothingLeft('New Year\'s evening')
  })

  it('the summer hour begins: an hour that does not exist is not low, the rest of the night is, and no bid stays low', async () => {
    await account('2027-03-27T22:00:00Z', ['IT', 'IT'])
    await plan('One to four', ['c1'], [low(1, 4)]); await plan('Only two', ['c2'], [low(2, 3)])
    expect(await lowHours('2027-03-29T04:00:00Z', 'c1', 'c2')).toEqual({ c1: [...hoursFrom('2027-03-28T00', 2), ...hoursFrom('2027-03-28T23', 3)], c2: hoursFrom('2027-03-29T00', 1) })
    await nothingLeft('after the change')
  })

  it('the winter hour begins: the hour that comes twice is low twice, as one stop', async () => {
    await account('2027-10-30T21:00:00Z', ['IT', 'IT'])
    await plan('One to four', ['c1'], [low(1, 4)]); await plan('Only two', ['c2'], [low(2, 3)])
    expect(await lowHours('2027-10-31T06:00:00Z', 'c1', 'c2')).toEqual({ c1: hoursFrom('2027-10-30T23', 4), c2: hoursFrom('2027-10-31T00', 2) })
    expect([await entries('c1'), await entries('c2')]).toEqual([1, 1])
    await nothingLeft('after the change')
  })
})
