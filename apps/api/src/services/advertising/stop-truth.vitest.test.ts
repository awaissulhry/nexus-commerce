/**
 * A stop is very low bids. A campaign whose bids Nexus cannot take that low (Sponsored Brands, Display that pays for views, Display for everybody who does
 * not write there) gets no mark of a stop: it read "very low bids" for ever, while its ads ran at full bids. The writer of the stop hears that nothing was
 * stopped, and why; the budget guard counts it apart; and old marks of that kind go away by themselves, but never one that holds something.
 * The real stops, hourly jobs, queue and worker on PGlite; Amazon is a map (test-support/low-bid-world.ts). Made-up names and amounts.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { OPEN, amazonMock, atAmazon, closeWorld, db, dbMock, gateMock, inside, later, meanwhile, nexus, openWorld, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'

vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('./ads-write-gate.js', (original) => gateMock(original as never))
/** What went to the endpoints of Brands and Display. */
const shop = vi.hoisted(() => ({ asked: [] as string[], refuses: null as string | null, soldOut: false }))
vi.mock('./ads-api-client.js', async (original) => ({
  ...(await amazonMock(original as never)),
  sendSbSdUpdate: async (_ctx: unknown, request: unknown) => {
    const said = JSON.stringify(request), id = /"(?:adGroupId|targetId|keywordId)":"?(\d+)/.exec(said)?.[1], bid = /"(?:bid|defaultBid)":([\d.]+)/.exec(said)?.[1]
    shop.asked.push(said); if (id && id === shop.refuses) return { ok: false, mode: 'live', rawResponse: null, error: 'HTTP 400 INVALID_ARGUMENT bid' }
    if (id && bid) world.amazon.set(id, Math.round(Number(bid) * 100))
    return { ok: true, mode: 'live', rawResponse: {}, error: null }
  },
  createKeyword: async (_ctx: unknown, input: unknown) => { shop.asked.push(`new ${JSON.stringify(input)}`); return { ok: true, mode: 'live', externalId: '998', rawResponse: {}, error: null } },
  createSbKeyword: async (_ctx: unknown, input: unknown) => { shop.asked.push(`new ${JSON.stringify(input)}`); return { ok: true, mode: 'live', externalId: '999', rawResponse: {}, error: null } },
}))
vi.mock('./ads-profile-resolver.js', async (original) => ({ ...(await original<object>()), adsClientContextFor: async () => ({ profileId: 'P-TEST', region: 'EU' }) }))
vi.mock('./ads-retail-readiness.service.js', async (original) => ({ ...(await original<object>()), analyzeRetailReadiness: async (q: { campaignId?: string }) => ({ campaigns: q.campaignId ? [{ campaignId: q.campaignId, verdict: shop.soldOut ? 'pause' : 'ok' }] : [] }) }))
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async () => 0) }))
vi.mock('./ads-engine-lock.js', async (original) => ({ ...(await original<object>()), engineLockHeld: async () => ({ held: false }), guardLiveRun: async (_e: string, fn: () => Promise<unknown>) => ({ ran: true, value: await fn() }) }))
vi.mock('./ads-automation-state.service.js', async (original) => ({ ...(await original<object>()), getAutomationState: async () => ({ autonomy: 'AUTO', halted: false, degraded: false, haltReason: null }) }))

const stops = await import('./ads-bid-suppression.service.js'), { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js'), { runDaypartingCron } = await import('../../jobs/ad-dayparting.job.js'), { runLowBidWatchOnce } = await import('../../jobs/ads-low-bid-watch.job.js')
const { applyBudgetEnforcement, computeBudgetEnforcement } = await import('./ads-budget-enforce.service.js'), { applyRetailGuard } = await import('./ads-retail-readiness.service.js'), { ACTION_HANDLERS } = await import('../automation-rule.service.js'), { noLowBidsWhy, clearFalseStops } = await import('./stop-truth.js')
const { listChanges } = await import('./ads-changes.service.js'), { applyBidOptimization } = await import('./ads-bid-optimizer.service.js'), { runRankDefendOnce } = await import('../../jobs/ad-rank-defend.job.js'), { writeHarvest } = await import('./harvest/write.js')
await import('./automation-action-handlers.js')

const KINDS = {
  'Sponsored Brands': { type: 'SB', adProduct: 'SPONSORED_BRANDS', costType: 'cpc' }, 'Display that pays for clicks': { type: 'SD', adProduct: 'SPONSORED_DISPLAY', costType: 'cpc' }, 'Display that pays for views': { type: 'SD', adProduct: 'SPONSORED_DISPLAY', costType: 'vcpm' },
} as const
type Kind = keyof typeof KINDS
const BUDGET = 'automation:budget-manager-cron' as const, STOCK = 'automation:retail-guard' as const, HOUR = new Date().getUTCHours()
const drain = async () => { await later(); await inside(() => drainAdsSyncOnce(200)) }
/** The campaign "b" of this kind beside the Sponsored Products one: ad group 80 cents, two keywords or targets 70 and 90. */
const brand = async (kind: Kind) => {
  await inside(async () => {
    await db().campaign.create({ data: { id: 'b', name: 'Test brand', ...KINDS[kind], marketplace: 'IT', status: 'ENABLED', externalCampaignId: '901', dailyBudget: '20.00', startDate: new Date('2026-01-01T00:00:00Z'), liveBidWritesEnabled: true } as never })
    await db().adGroup.create({ data: { id: 'bg', campaignId: 'b', name: 'Test brand group', externalAdGroupId: '902', defaultBidCents: 80 } as never })
    for (const [id, ext, bidCents] of [['b1', '903', 70], ['b2', '904', 90]] as const) await db().adTarget.create({ data: { id, adGroupId: 'bg', kind: kind === 'Sponsored Brands' ? 'KEYWORD' : 'PRODUCT', expressionType: 'EXACT', expressionValue: `brand ${id}`, externalTargetId: ext, bidCents } as never })
  })
  for (const [ext, cents] of [['902', 80], ['903', 70], ['904', 90]] as const) world.amazon.set(ext, cents)
}
const bidsThere = () => ['902', '903', '904'].map((id) => world.amazon.get(id))
const markOf = (id = 'b') => inside(async () => { const c = await db().campaign.findUniqueOrThrow({ where: { id }, select: { bidsSuppressedBy: true, bidsSuppressedAt: true, adGroups: { select: { bidsSuppressedBy: true } } } }); return [c.bidsSuppressedAt && c.bidsSuppressedBy, ...c.adGroups.map((g) => g.bidsSuppressedBy)] })
const FREE = [null, null], FULL = [80, 70, 90], WHY = expect.stringMatching(/Brands|Display/)

vi.setConfig({ testTimeout: 90_000 })
beforeAll(openWorld, 180_000)
afterAll(closeWorld, 30_000)
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers() })
beforeEach(async () => { await inside(async () => { for (const t of [db().bidHold, db().adSchedule, db().adBudgetPlan, db().amazonAdsDailyPerformance, db().cronRun, db().automationRule]) await (t as { deleteMany: (a: object) => Promise<unknown> }).deleteMany({}) }); await resetWorld(); Object.assign(shop, { asked: [], refuses: null, soldOut: false }); world.gate = () => OPEN })

describe.each(Object.keys(KINDS) as Kind[])('%s', (kind) => {
  beforeEach(() => brand(kind))
  it.each([['the budget', BUDGET], ['the stock', STOCK], ['a page', 'user:budget-manager'], ['a rule', 'automation:rule-1']] as const)('🔴 a stop by %s sets no mark, sends nothing, and says why', async (_who, actor) => {
    const said: { notStopped?: string } = {}; expect(await inside(() => stops.suppressCampaignBids('b', { actor, reason: 'test', said }))).toBe(0); await drain(); expect(said.notStopped).toEqual(WHY)
    expect(await markOf()).toEqual(FREE); expect([bidsThere(), shop.asked]).toEqual([FULL, []]); expect(await inside(() => db().adTarget.count({ where: { suppressedFromBidCents: { not: null } } }))).toBe(0)
  })
  it('🔴 a stop of its ad group alone: the same', async () => {
    const said: { notStopped?: string } = {}; await inside(() => stops.suppressAdGroupBids('bg', { actor: BUDGET, reason: 'test', said })); expect(said.notStopped).toEqual(WHY); expect(await inside(() => stops.lowerAdGroupBids('bg', { actor: STOCK, reason: 'test', floorCents: 2 }))).toMatchObject({ moved: 0, notStopped: WHY })
    await drain(); expect(await markOf()).toEqual(FREE); expect(bidsThere()).toEqual(FULL)
  })
  it('🔴 the closed window of a classic schedule, a rule for the hours of a week and the stock check leave it, and say so', async () => {
    await inside(() => db().adSchedule.create({ data: { id: 's', campaignId: 'b', name: 's', enabled: true, timezone: 'UTC', windows: [{ startHour: (HOUR + 3) % 24, endHour: (HOUR + 3) % 24 + 1 }] } as never })); await inside(() => runDaypartingCron()); await drain(); expect(await markOf()).toEqual(FREE)
    const week = { type: 'dayparting_apply', timezone: 'UTC', campaignIds: ['b', 'c'], windows: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '00:00', end: '24:00', adj: 'pause' })) }
    const did = await inside(() => ACTION_HANDLERS.dayparting_apply!(week as never, { marketplace: 'IT' }, { dryRun: false, ruleId: 'r1' } as never)); await drain(); expect(did).toMatchObject({ ok: true, output: { notStopped: 1 } }); expect([await markOf(), (await nexus()).stop]).toEqual([FREE, 'on'])
    expect(await inside(() => applyRetailGuard({ campaignIds: ['b'], sellable: [], actor: 'retail-guard' }))).toMatchObject({ paused: [], notStopped: ['b'] }); expect(await markOf()).toEqual(FREE); expect([bidsThere(), shop.asked]).toEqual([FULL, []])
  })
})

it('🔴 what cannot be stopped by low bids, and what can', () => {
  expect([null, {}, { type: 'SP' }, { adProduct: 'SPONSORED_PRODUCTS' }].map((c) => noLowBidsWhy(c))).toEqual([null, null, null, null]); for (const k of Object.values(KINDS)) expect(noLowBidsWhy(k)).toEqual(WHY)
  expect(Object.values(KINDS).map((k) => noLowBidsWhy(k, true) == null)).toEqual([false, true, false]); expect(noLowBidsWhy({ adProduct: 'SPONSORED_DISPLAY' }, true)).toEqual(WHY); expect(noLowBidsWhy({ adProduct: 'SPONSORED_TELEVISION' }, true)).toEqual(expect.any(String))
})
it('Display that pays for clicks, by a request that writes there: really stopped, and given back, as before', async () => {
  await brand('Display that pays for clicks'); const KIM = { actor: 'user:kim', manual: true, reason: 'test', allowSbSd: true } as const
  await inside(() => stops.suppressCampaignBids('b', KIM)); await drain(); expect([bidsThere(), (await markOf())[0]]).toEqual([[2, 2, 2], 'user:kim']); expect(await inside(() => runLowBidWatchOnce())).not.toMatch(/false stops/); expect(bidsThere()).toEqual([2, 2, 2]); await inside(() => stops.restoreCampaignBids('b', KIM)); await drain(); expect([bidsThere(), await markOf()]).toEqual([FULL, FREE])
})

describe('the budget guard at the limit of the month', () => {
  const month = new Date().toISOString().slice(0, 7), cost = (id: string, ext: string, day: number, euros: number) => inside(() => db().amazonAdsDailyPerformance.create({ data: { profileId: 'P', marketplace: 'IT', entityType: 'CAMPAIGN', entityId: ext, localEntityId: id, date: new Date(`${month}-${String(day).padStart(2, '0')}T00:00:00Z`), costMicros: BigInt(euros * 1_000_000), currencyCode: 'EUR', reportedAt: new Date(), reportRunId: 'run-1', adProduct: id === 'c' ? 'SPONSORED_PRODUCTS' : 'SPONSORED_BRANDS' } as never }))
  const enforce = async () => { const r = await inside(() => applyBudgetEnforcement({ dryRun: false, actor: BUDGET })); await drain(); return r }
  // "Pause Brands at the limit" is off for this market: with it on they are paused (limit-pause.vitest.test.ts).
  const pauses = (on: boolean) => inside(() => db().adsAutomationState.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', goOnAtLimitMarkets: on ? [] : ['IT'] }, update: { goOnAtLimitMarkets: on ? [] : ['IT'] } }))
  afterEach(() => pauses(true))
  beforeEach(async () => { await pauses(false); await brand('Sponsored Brands'); await inside(() => db().adBudgetPlan.create({ data: { marketplace: 'IT', month, monthlyBudgetCents: 1_000, stopOverSpend: true, autoPacing: false } as never })); await cost('c', 'X-c', 1, 9); await cost('b', '901', 1, 6) })
  it('🔴 it counts what it stopped and what it could not stop apart, at every run', async () => {
    const seen = await inside(() => computeBudgetEnforcement()); expect(seen.totals).toMatchObject({ suppressing: 1, notStoppable: 1 }); expect(seen.plans[0]!.campaigns.map((c) => [c.id, c.suppress, c.cannotStop ?? null])).toEqual(expect.arrayContaining([['c', true, null], ['b', false, WHY]]))
    for (const suppressed of [1, 0, 0]) expect(await enforce()).toMatchObject({ suppressed, notStopped: 1, restored: 0, failed: 0 })
    expect([atAmazon(), bidsThere(), await markOf()]).toEqual([{ g: 2, t1: 2, t2: 2 }, FULL, FREE])
  })
  it('🔴 the limit is raised: what was stopped comes back, and nothing is counted any more', async () => {
    await enforce(); await inside(() => db().adBudgetPlan.updateMany({ data: { monthlyBudgetCents: 100_000 } })); expect(await enforce()).toMatchObject({ suppressed: 0, notStopped: 0, restored: 1 }); expect([atAmazon(), bidsThere()]).toEqual([{ g: 40, t1: 35, t2: 60 }, FULL])
  })
})

describe('old marks that never held anything', () => {
  /** As the stops of before left it: the mark, and on every bid a memory of that very bid. */
  const oldMark = async (by: string, more: { bids?: Record<string, object>; group?: boolean; floorCents?: number } = {}) => inside(async () => {
    const mark = { bidsSuppressedAt: new Date(Date.now() - 86_400_000), bidsSuppressedBy: by, bidsSuppressedFloorCents: more.floorCents ?? 2 }; if (more.group) await db().adGroup.update({ where: { id: 'bg' }, data: mark }); else await db().campaign.update({ where: { id: 'b' }, data: mark })
    await db().adGroup.update({ where: { id: 'bg' }, data: { suppressedFromBidCents: 80 } }); for (const [id, cents] of [['b1', 70], ['b2', 90]] as const) await db().adTarget.update({ where: { id }, data: { suppressedFromBidCents: cents, ...more.bids?.[id] } })
  })
  const memories = () => inside(async () => [(await db().adGroup.findUniqueOrThrow({ where: { id: 'bg' } })).suppressedFromBidCents, ...(await db().adTarget.findMany({ where: { adGroupId: 'bg' }, orderBy: { id: 'asc' } })).map((t) => t.suppressedFromBidCents)])
  it.each((Object.keys(KINDS) as Kind[]).flatMap((k) => [[k, false], [k, true]] as const))('🔴 %s, an engine\'s mark (of the ad group alone: %s): gone at the next look, said in the log and in the changes; nothing is sent', async (kind, group) => {
    await brand(kind); await oldMark(BUDGET, { group }); const line = await inside(() => runLowBidWatchOnce()); expect(line).toMatch(/false stops cleared: 1/); await drain(); expect([await markOf(), bidsThere(), shop.asked, world.calls]).toEqual([FREE, FULL, [], []]); expect(await memories()).toEqual([null, null, null])
    const now = new Date(), { items } = await inside(() => listChanges({ from: new Date(now.getTime() - 3_600_000), to: now })); expect(items.filter((r) => r.field === 'custom_event').map((r) => [r.entity.id, r.newValue])).toEqual([['b', expect.stringMatching(/never stopped/)]])
    expect(await inside(() => runLowBidWatchOnce())).not.toMatch(/false stops/)
  })
  it.each([
    ['a mark of a person', 'user:kim', {}], ['a bid that stands at the low bid of the stop', BUDGET, { bids: { b1: { bidCents: 2 } } }], ['a remembered bid that is another one', BUDGET, { bids: { b1: { suppressedFromBidCents: 75 } } }], ['a mark without an owner', null, {}],
  ] as const)('%s: it stays, and is counted', async (_what, by, more) => {
    await brand('Sponsored Brands'); await oldMark(by as string, more as never); const before = await memories(), line = await inside(() => runLowBidWatchOnce()); expect(line).toMatch(/false stops left: 1/); expect((await markOf())[0]).toBe(by); expect(await memories()).toEqual(before); expect((await inside(() => db().campaign.findUniqueOrThrow({ where: { id: 'b' } }))).bidsSuppressedAt).not.toBeNull()
  })
  it('a stop that is kept beside it goes with it when it is an engine\'s; a person\'s keeps both', async () => {
    for (const [by, left] of [[STOCK, 0], ['user:kim', 1]] as const) {
      await resetWorld(); await inside(() => db().bidHold.deleteMany({})); await brand('Sponsored Brands'); await oldMark(BUDGET); await inside(() => db().bidHold.create({ data: { campaignId: 'b', kind: 'STOP', by, reason: 'test', floorCents: 2 } as never })); await inside(() => runLowBidWatchOnce())
      expect([await inside(() => db().bidHold.count({ where: { endedAt: null } })), (await markOf())[0]]).toEqual([left, left ? BUDGET : null])
    }
  })
  it('🔴 a stop that has just begun keeps its mark: its first bid is not low yet', async () => {
    await brand('Display that pays for clicks'); await oldMark('automation:claude-rule'); const began = (minutes: number) => inside(() => db().campaign.update({ where: { id: 'b' }, data: { bidsSuppressedAt: new Date(Date.now() - minutes * 60_000) } }))
    for (const minutes of [0, 9]) { await began(minutes); expect(await inside(() => runLowBidWatchOnce())).not.toMatch(/false stops/); expect((await markOf())[0]).toBe('automation:claude-rule') } await began(11); expect(await inside(() => runLowBidWatchOnce())).toMatch(/false stops cleared: 1/)
    // The same for an ad group that is stopped alone.
    await resetWorld(); await brand('Display that pays for clicks'); await oldMark(BUDGET, { group: true }); await inside(() => db().adGroup.update({ where: { id: 'bg' }, data: { bidsSuppressedAt: new Date() } })); await inside(() => runLowBidWatchOnce()); expect((await markOf())[1]).toBe(BUDGET)
  })
  it('🔴 a stop of Display by a rule of Claude: the look comes at every moment of it, and it stops all the same', async () => {
    const RULE = { actor: 'automation:claude-rule', reason: 'test', allowSbSd: true } as const
    for (const read of [1, 2, 3, 4, 5]) { await resetWorld(); await brand('Display that pays for clicks'); meanwhile('adTarget.findMany', read, () => inside(() => runLowBidWatchOnce())); await inside(() => stops.suppressCampaignBids('b', RULE)); world.slowRead = null; await drain(); expect([read, bidsThere(), (await markOf())[0]]).toEqual([read, [2, 2, 2], RULE.actor]) }
  })
  it('🔴 a low bid that was tried and never answered is no wrong mark: Amazon may have it, and its owner gives it back', async () => {
    await brand('Display that pays for clicks'); await inside(() => stops.suppressCampaignBids('b', { actor: BUDGET, reason: 'test', allowSbSd: true })); await drain(); expect(bidsThere()).toEqual([2, 2, 2])
    // The answers were lost: Nexus shows the old bids, and the tries stand as failed.
    await inside(async () => { await db().adMutation.updateMany({ data: { state: 'FAILED', lastError: 'fetch failed: timeout', createdAt: new Date(Date.now() - 3_600_000) } }); await db().adGroup.update({ where: { id: 'bg' }, data: { defaultBidCents: 80 } }); for (const [id, bidCents] of [['b1', 70], ['b2', 90]] as const) await db().adTarget.update({ where: { id }, data: { bidCents } }); await db().campaign.update({ where: { id: 'b' }, data: { bidsSuppressedAt: new Date(Date.now() - 3_600_000) } }) })
    expect(await inside(() => clearFalseStops())).toEqual({ cleared: [], left: [] }); expect((await markOf())[0]).toBe(BUDGET); await inside(() => stops.restoreCampaignBids('b', { actor: BUDGET, allowSbSd: true })); await drain(); expect(bidsThere()).toEqual(FULL)
  })
  it('a bid that Amazon refuses to take low: the others are low, so the mark stays', async () => {
    await brand('Display that pays for clicks'); shop.refuses = '903'; await inside(() => stops.suppressCampaignBids('b', { actor: 'automation:claude-rule', reason: 'test', allowSbSd: true })); await drain(); expect(bidsThere()).toEqual([2, 70, 2])
    await inside(() => db().campaign.update({ where: { id: 'b' }, data: { bidsSuppressedAt: new Date(Date.now() - 3_600_000) } })); await inside(() => runLowBidWatchOnce()); expect((await markOf())[0]).toBe('automation:claude-rule')
  })
  it('a real stop of Sponsored Products is never looked at', async () => {
    await inside(() => stops.suppressCampaignBids('c', { actor: BUDGET, reason: 'test' })); await drain(); expect(await inside(() => runLowBidWatchOnce())).not.toMatch(/false stops/); expect((await nexus()).stop).toBe('on'); expect(atAmazon()).toEqual({ g: 2, t1: 2, t2: 2 })
  })
})

describe('a mark that is gone wakes nothing up', () => {
  const rule = (type: string, action: object) => inside(() => ACTION_HANDLERS[type]!({ type, ...action } as never, {}, { dryRun: false, ruleId: 'r1' } as never))
  const schedule = (over: object) => inside(() => db().adSchedule.create({ data: { id: 's', campaignId: 'b', name: 's', enabled: true, timezone: 'UTC', windows: [], ...over } as never }))
  /** Whatever could raise a bid or a budget there, once more than it takes. */
  const ENGINES: Record<string, () => Promise<unknown>> = {
    'auto-bid': () => inside(() => applyBidOptimization({ changes: [{ targetId: 'b1', proposedBidCents: 95 }], actor: 'auto-bid' })),
    'rules for bids': async () => { for (const [type, action] of [['bid_apply', { op: 'set', value: 0.95, adTargetId: 'b1' }], ['bid_up', { target: 'ad_target', percent: 50, adTargetId: 'b1' }], ['bid_up', { target: 'ad_group', percent: 50, adGroupId: 'bg' }], ['raise_bids_for_rank_defense', { campaignId: 'b', percent: 50 }], ['scale_bids_for_price_change', { campaignId: 'b', oldPriceEur: 10, newPriceEur: 15 }]] as const) await rule(type, action) },
    'a rule for a budget': () => rule('set_daily_budget', { campaignId: 'b', budgetEur: 90 }),
    'a classic window with +50 %': async () => { await schedule({ windows: [{ startHour: 0, endHour: 24, bidMultiplierPct: 50 }] }); for (let i = 0; i < 3; i++) { await inside(() => runDaypartingCron()); await drain() } },
    'an hourly plan with a fixed bid': async () => { await inside(() => db().rankTarget.create({ data: { key: 'fixed', name: 'f', placement: 'PLACEMENT_TOP', biasPct: 50, bidMode: 'absolute', bidValueCents: 95 } as never })); await schedule({ defaultTargetKey: 'fixed' }); await inside(() => runRankDefendOnce()) },
    'the budget guard and the watch': async () => { await inside(() => applyBudgetEnforcement({ dryRun: false, actor: BUDGET })); await inside(() => runLowBidWatchOnce()) },
  }
  it.each((['Sponsored Brands', 'Display that pays for clicks'] as Kind[]).flatMap((k) => Object.keys(ENGINES).map((e) => [k, e] as const)))('%s: %s sends nothing there', async (kind, engine) => {
    await brand(kind); await ENGINES[engine]!(); await drain(); expect([bidsThere(), shop.asked, world.calls.filter((id) => /^90/.test(id))]).toEqual([FULL, [], []])
    expect((await inside(() => db().adTarget.findMany({ where: { adGroupId: 'bg' }, orderBy: { id: 'asc' }, select: { bidCents: true, baseBidFromCents: true, suppressedFromBidCents: true } })))).toEqual([70, 90].map((bidCents) => ({ bidCents, baseBidFromCents: null, suppressedFromBidCents: null })))
  })
  const harvest = () => inside(() => writeHarvest({ term: 'new one', isAsin: false, match: 'EXACT', destAdGroupId: 'bg', bidCents: 45, keywordTargetId: null, sources: [] } as never, { actor: 'automation:harvest', manual: false, reason: 'test' } as never))
  const lowNow = (more: object) => ({ type: 'dayparting_apply', timezone: 'UTC', campaignIds: ['b'], windows: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '00:00', end: '24:00', adj: 'pause' })), ...more })
  const weekRule = (more: object, action: object = {}) => inside(() => db().automationRule.create({ data: { name: 'r', domain: 'advertising', trigger: 'SCHEDULE', enabled: true, dryRun: false, autonomyLevel: 'AUTO', actions: [lowNow(action)], ...more } as never }))
  /** Every product is sold out, and a rule may stop for it. */
  const soldOut = (rule: object | null, action: object = {}) => { shop.soldOut = true; return rule ? weekRule(rule, { type: 'retail_guard', campaignIds: undefined, windows: undefined, ...action }) : Promise.resolve() }
  const CLOSED = { windows: [{ startHour: (HOUR + 3) % 24, endHour: (HOUR + 3) % 24 + 1 }] }
  /** What would have stopped the campaign now, and left its mark. */
  const WANTED: Record<string, [() => Promise<unknown>, RegExp]> = {
    'its products are sold out and a rule stops for it': [() => soldOut({}), /cannot be sold now/], 'the window of its schedule is closed': [() => schedule(CLOSED), /window .* is closed/], 'a rule has its low hours now': [() => weekRule({}), /rule .* low hours/],
  }
  it.each((Object.keys(KINDS) as Kind[]).flatMap((k) => Object.keys(WANTED).map((w) => [k, w] as const)))('🔴 %s: a harvest adds nothing while %s; without that it adds its keyword, as always', async (kind, wanted) => {
    await brand(kind); const [begin, why] = WANTED[wanted]!; await begin(); expect(await harvest()).toMatchObject({ status: 'HELD', why: expect.stringMatching(why) }); expect(shop.asked).toEqual([])
    shop.soldOut = false; await inside(async () => { await db().adSchedule.deleteMany({}); await db().automationRule.deleteMany({}) }); expect(await harvest()).toMatchObject({ status: 'DONE' })
  })
  it.each([
    ['a schedule that is off', () => schedule({ ...CLOSED, enabled: false })], ['a schedule in its open window', () => schedule({ windows: [{ startHour: 0, endHour: 24 }] })], ['an hourly plan, which leaves these campaigns alone', () => schedule({ defaultTargetKey: 'hold' })],
    ['a rule that only asks', () => weekRule({ autonomyLevel: 'PROPOSE', dryRun: true })], ['a rule that is off', () => weekRule({ enabled: false })], ['a rule of another campaign', () => weekRule({}, { campaignIds: ['c'] })],
    // The sign came from a rule with the stock guard: without one nothing ever stopped for the stock.
    ['a product that cannot be sold, and nothing that stops for it,', () => soldOut(null)], ['a rule for the stock that only asks', () => soldOut({ autonomyLevel: 'PROPOSE', dryRun: true })], ['a rule for the stock of another market', () => soldOut({}, { marketplace: 'FR' })],
  ] as const)('%s holds no harvest back', async (_what, begin) => { await brand('Sponsored Brands'); await begin(); expect(await harvest()).toMatchObject({ status: 'DONE' }) })
  it('🔴 a harvest into a Brands campaign: the mark held it back at the month limit, and it still waits there; under the limit it adds its keyword, as always', async () => {
    vi.stubEnv('NEXUS_ENABLE_AMAZON_ADS_CRON', '1'); vi.stubEnv('NEXUS_BUDGET_ENFORCE_APPLY', '1'); await brand('Sponsored Brands'); const month = new Date().toISOString().slice(0, 7)
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${month}-15T09:00:00Z`) }) // a day of the month has to be over
    await inside(async () => {
      await db().marketplace.upsert({ where: { channel_code: { channel: 'AMAZON', code: 'IT' } }, create: { channel: 'AMAZON', code: 'IT', name: 'Amazon', region: 'EU', currency: 'EUR', language: 'en' }, update: {} } as never); await db().amazonAdsConnection.deleteMany({}); await db().amazonAdsConnection.create({ data: { profileId: 'P-TEST', marketplace: 'IT', isActive: true, mode: 'production', writesEnabledAt: new Date() } as never })
      await db().adBudgetPlan.create({ data: { marketplace: 'IT', month, monthlyBudgetCents: 1_000, stopOverSpend: true, autoPacing: false } as never }); await db().amazonAdsDailyPerformance.create({ data: { profileId: 'P-TEST', marketplace: 'IT', entityType: 'CAMPAIGN', entityId: '901', localEntityId: 'b', date: new Date(`${month}-01T00:00:00Z`), costMicros: 15_000_000n, currencyCode: 'EUR', reportedAt: new Date(), reportRunId: 'run-1', adProduct: 'SPONSORED_BRANDS' } as never })
    })
    expect(await harvest()).toMatchObject({ status: 'HELD', why: expect.stringMatching(/month limit/) }); expect(shop.asked).toEqual([]); await inside(() => db().adBudgetPlan.updateMany({ data: { monthlyBudgetCents: 100_000 } })); expect(await harvest()).toMatchObject({ status: 'DONE' }); expect(shop.asked).toEqual([expect.stringMatching(/^new .*"bid":0.45/)])
  })
})
