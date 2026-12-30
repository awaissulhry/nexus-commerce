/**
 * A stop that was lifted, while its bids are still on their way back: it holds nobody up, a new stop comes at once, and no old
 * bid is lost on the way — not to a second give-back, a refusal, an engine's own low bid, or a row an older release queued.
 * The real suppression service, engines, queue and worker on PGlite; Amazon is a map (test-support/low-bid-world.ts).
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { HALTED, OPEN, amazonMock, atAmazon, closeWorld, db, dbMock, denied, gateMock, hoursPass, inside, later, moreKeywords, nexus, openWorld, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'

vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('./ads-write-gate.js', (original) => gateMock(original as never))
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
vi.mock('./ads-engine-lock.js', async (original) => ({ ...(await original<object>()), guardLiveRun: async (_e: string, fn: () => Promise<unknown>) => ({ ran: true, value: await fn() }) }))
const notices = vi.hoisted(() => [] as Array<{ type: string; title: string; body?: string }>)
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async (n: { type: string; title: string; body?: string }) => { notices.push(n); return 1 }) }))
vi.mock('./ads-automation-state.service.js', async (original) => ({ ...(await original<object>()), getAutomationState: async () => ({ halted: false, autonomy: 'AUTO', degraded: false, haltReason: null }) }))

const stops = await import('./ads-bid-suppression.service.js')
const { finishGiveBacks } = await import('./ads-low-bid-watch.service.js')
const { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js')
const { updateAdTargetWithSync } = await import('./ads-mutation.service.js')
const { runRankDefendOnce } = await import('../../jobs/ad-rank-defend.job.js')
const { computeBudgetEnforcement } = await import('./ads-budget-enforce.service.js')
await import('./automation-action-handlers.js')
const { ACTION_HANDLERS } = (await import('../automation-rule.service.js')) as unknown as { ACTION_HANDLERS: Record<string, (...a: unknown[]) => Promise<{ ok: boolean; output?: unknown }>> }

const RANK = 'automation:rank-defend-s' as const, BUDGET = 'automation:budget-manager-cron' as const, PERSON = 'user:u-1' as const
/** Amazon's answer for a keyword it will never change again. */
const ARCHIVED = 'amazon_rejected: [{"errorType":"entityStateError","errorValue":{"entityStateError":{"reason":"ENTITY_ARCHIVED","message":"Archived entity cannot be modified"}}}]'
const FULL = { g: 40, t1: 35, t2: 60 }, FLOORED = { g: 2, t1: 2, t2: 2 }
const LOW = { g: [2, 40], t1: [2, 35], t2: [2, 60] }, FREE = { stop: 'none', by: null, g: [40, null], t1: [35, null], t2: [60, null] }

const drain = () => inside(() => drainAdsSyncOnce(200))
const stop = async (actor: string, over: object = {}) => { await inside(() => stops.suppressCampaignBids('c', { actor: actor as never, reason: 'test', ...over })) }
const lift = async (actor: string, over: object = {}) => { await inside(() => stops.restoreCampaignBids('c', { actor: actor as never, ...over })) }
const finish = async () => { const r = await inside(() => finishGiveBacks()); await drain(); return r }
const hour = async (key: 'min' | 'hold') => { await inside(() => db().adSchedule.update({ where: { id: 's' }, data: { defaultTargetKey: key } })); await inside(() => runRankDefendOnce()); await drain() }
const plan = () => inside(async () => {
  await db().rankTarget.create({ data: { key: 'min', name: 'min', placement: 'PLACEMENT_TOP', pause: true, floorBidCents: 2 } as never })
  await db().rankTarget.create({ data: { key: 'hold', name: 'hold', placement: 'PLACEMENT_TOP', biasPct: 0 } as never })
  await db().adSchedule.create({ data: { id: 's', campaignId: 'c', name: 's', enabled: true, timezone: 'UTC', windows: [], defaultTargetKey: 'hold' } as never })
})
/** Every bid that reads 2¢ and remembers nothing: lost. */
const lost = async () => Object.entries(await nexus()).filter(([k, v]) => /^(g|t\d+)$/.test(k) && (v as [number, number | null])[0] === 2 && (v as [number, number | null])[1] == null).map(([k]) => k)

vi.setConfig({ testTimeout: 90_000 })
beforeAll(openWorld, 180_000)
afterAll(closeWorld, 30_000)
beforeEach(async () => { vi.stubEnv('NEXUS_ENABLE_RANK_DEFEND', '1'); await resetWorld(); notices.length = 0 })

describe('a bid Amazon never takes', () => {
  /** t2's old bid is refused for good; everything else is back. */
  const oneRefused = async () => { await stop(BUDGET); await drain(); world.refuses.set('X-t2', ARCHIVED); await lift(BUDGET); await drain() }

  it('holds nobody up: the low hours come, and go, as on any other campaign', async () => {
    await plan(); await oneRefused()
    expect(await nexus()).toEqual({ stop: 'lifting', by: BUDGET, g: [40, null], t1: [35, null], t2: [2, 60] })
    for (let night = 0; night < 2; night++) { // a plan lowers a campaign at most twice a day
      await hoursPass(8); await hour('min')
      expect(atAmazon()).toEqual(FLOORED)
      expect(await nexus()).toEqual({ ...LOW, stop: 'on', by: RANK })
      await hoursPass(8); await hour('hold')
      expect(atAmazon()).toEqual({ ...FULL, t2: 2 })
    }
  })

  it('does not hold a rule off the other keywords, and keeps it off the one still low', async () => {
    await oneRefused()
    const down = (id: string) => inside(() => ACTION_HANDLERS.bid_down!({ type: 'bid_down', target: 'ad_target', percent: 20 }, { adTarget: { id } }, { ruleId: 'c0123456789abcdefghijklmn', dryRun: false }))
    await down('t1'); await down('t2')
    expect(await nexus()).toMatchObject({ t1: [28, null], t2: [2, 60] })
  })

  it('does not switch a budget stop off: over the cap again, the campaign is to be stopped again', async () => {
    const month = new Date().toISOString().slice(0, 7)
    await inside(async () => {
      await db().adBudgetPlan.create({ data: { marketplace: 'IT', month, monthlyBudgetCents: 100, stopOverSpend: true } as never })
      await db().amazonAdsDailyPerformance.create({ data: { profileId: 'P', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', entityType: 'CAMPAIGN', entityId: 'X-c', localEntityId: 'c', date: new Date(`${month}-01T00:00:00Z`), costMicros: 5_000_000n, currencyCode: 'EUR', reportRunId: 'r1', reportedAt: new Date() } as never })
    })
    await oneRefused()
    const due = async () => (await inside(() => computeBudgetEnforcement({ month }))).plans.flatMap((p) => p.campaigns)
    expect(await due()).toMatchObject([{ id: 'c', suppress: true, restore: false, currentlySuppressed: false }])
    await stop(BUDGET); await drain()
    expect(await nexus()).toEqual({ ...LOW, stop: 'on', by: BUDGET })
    expect(await due()).toMatchObject([{ id: 'c', suppress: false, restore: false, currentlySuppressed: true }])
  })

  it('asked twice, hours apart: told by name with Amazon\'s reason, once, and the lift is closed; the bid keeps what it remembers', async () => {
    await oneRefused()
    await hoursPass(7)
    expect((await finish()).refused).toEqual([]) // asked again now (six hours are over), and refused again
    expect((await finish()).refused).toMatchObject([{ campaign: 'Test campaign', name: 'kw t2', bidCents: 2, wantCents: 60 }])
    expect(notices.filter((n) => n.type === 'ads_low_bids_refused')).toMatchObject([{ body: 'Test campaign · kw t2: €0.02 now, €0.60 before. Amazon says: Archived entity cannot be modified\nIt is archived at Amazon: there is nothing to do.' }])
    expect(await nexus()).toEqual({ ...FREE, t2: [2, 60] })
    expect((await finish()).refused).toEqual([])
  })

  it('is not asked every quarter of an hour: one call, then hours later one more', async () => {
    await oneRefused()
    world.calls = []
    for (let i = 0; i < 12; i++) { await inside(() => db().outboundSyncQueue.updateMany({ where: { syncStatus: 'PENDING' }, data: { nextRetryAt: null } })); await inside(() => db().campaign.updateMany({ where: { bidsGiveBackAt: { not: null } }, data: { bidsGiveBackAt: new Date(Date.now() - 3_600_000) } })); await finish(); await lift(BUDGET); await drain() }
    expect(world.calls).toEqual([])
    await later(7); await finish()
    expect(world.calls).toEqual(['X-t2'])
  })
})

describe('a stop set while the last one is on its way back', () => {
  it('an older release set the mark and left the old lift beside it: the stop is in force, and nobody lifts it', async () => {
    await stop(PERSON, { manual: true }); await drain()
    await inside(() => db().campaign.update({ where: { id: 'c' }, data: { bidsGiveBackAt: new Date(Date.now() - 9 * 3_600_000), bidsGiveBackBy: RANK } }))
    await plan()
    await finish(); await hour('hold')
    expect(atAmazon()).toEqual(FLOORED)
    expect(await nexus()).toMatchObject({ ...LOW, stop: 'on', by: PERSON })
  })

  it('a stop of the campaign takes in an ad group whose own stop is being lifted', async () => {
    await inside(() => stops.suppressAdGroupBids('g', { actor: BUDGET })); await drain()
    await inside(() => stops.restoreAdGroupBids('g', { actor: BUDGET }))
    await stop(PERSON, { manual: true }); await drain()
    expect(atAmazon()).toEqual(FLOORED)
    expect(await nexus()).toEqual({ ...LOW, stop: 'on', by: PERSON })
    await lift(PERSON, { manual: true }); await drain()
    expect(atAmazon()).toEqual(FULL)
    expect(await nexus()).toEqual(FREE)
  })

  it('overtakes the give-back in the middle of its bids: every bid is low, and every old bid comes back later', async () => {
    await moreKeywords()
    for (const delay of [0, 15, 40, 80]) {
      await stop(RANK); await drain()
      await Promise.all([lift(RANK), new Promise((r) => setTimeout(r, delay)).then(() => stop(PERSON, { manual: true }))])
      await drain()
      const s = await nexus()
      // Whoever came last: the stop, unless it came before the lift had begun (then it was kept beside, and holds it now).
      expect({ delay, stop: s.stop, by: s.by, high: [...world.amazon].filter(([, b]) => b !== 2) }).toEqual({ delay, stop: 'on', by: PERSON, high: [] })
      expect(await lost()).toEqual([])
      await lift(PERSON, { manual: true }); await drain()
      expect([...world.amazon.values()].sort((a, b) => a - b)).toEqual([35, 40, ...Array(9).fill(50), 60])
    }
  })
})

describe('a stop that is lifted while its owner still lowers bids', () => {
  /** Two keywords stand above the stop; its owner has read them, and goes on only after `meanwhile`. */
  const overtaken = async (finishes: () => Promise<number>, meanwhile: () => Promise<unknown>) => {
    await inside(() => db().adTarget.updateMany({ where: { id: { in: ['t1', 't2'] } }, data: { bidCents: 50, suppressedFromBidCents: null } }))
    world.amazon.set('X-t1', 50); world.amazon.set('X-t2', 50)
    let go = (): void => undefined
    const reached = new Promise<void>((r) => { world.slowRead = { of: 'adMutation.findMany', nth: 1, reached: r, go: new Promise<void>((done) => { go = done }) } })
    const wrote = inside(finishes)
    await reached; await meanwhile(); go()
    return wrote
  }

  for (const closed of [false, true]) {
    it(`a person's Restore ${closed ? 'that Amazon has taken already' : 'still on its way'}: nothing goes low any more, and nothing is left remembered`, async () => {
      await stop(BUDGET); await drain()
      const wrote = await overtaken(() => stops.finishStop('c', { actor: BUDGET }), async () => { await lift(PERSON, { manual: true }); if (closed) await drain() })
      expect(wrote).toBe(0)
      await drain()
      expect(atAmazon()).toEqual({ g: 40, t1: 50, t2: 50 })
      expect(await nexus()).toEqual({ ...FREE, t1: [50, null], t2: [50, null] })
      await hoursPass(3); await finish()
      expect(atAmazon()).toEqual({ g: 40, t1: 50, t2: 50 })
    })
  }

  it('an ad group\'s own stop: the same', async () => {
    await inside(() => stops.suppressAdGroupBids('g', { actor: BUDGET })); await drain()
    expect(await overtaken(() => stops.finishAdGroupStop('g', { actor: BUDGET, reason: 'test' }), async () => { await inside(() => stops.restoreAdGroupBids('g', { actor: BUDGET })); await drain() })).toBe(0)
    await drain()
    expect(await nexus()).toEqual({ ...FREE, t1: [50, null], t2: [50, null] })
  })

  it('the write itself says "not sent"; under a stop of the campaign or of the ad group it is written', async () => {
    const low = () => inside(() => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents: 2 }, actor: BUDGET, force: true, lowBid: 'stop', remember: { suppressedFromBidCents: 35 } }))
    expect(await low()).toMatchObject({ ok: false, outboundQueueId: null, error: expect.stringMatching(/^not sent: the stop was lifted meanwhile/) })
    expect([(await nexus()).t1, await inside(() => db().outboundSyncQueue.count())]).toEqual([[35, null], 0])
    for (const table of ['campaign', 'adGroup'] as const) {
      await resetWorld()
      const id = table === 'campaign' ? 'c' : 'g'
      await inside(() => (db()[table] as unknown as { update: (a: object) => Promise<unknown> }).update({ where: { id }, data: { bidsSuppressedAt: new Date(), bidsSuppressedBy: BUDGET } }))
      expect(await low()).toMatchObject({ ok: true })
      expect((await nexus()).t1).toEqual([2, 35])
    }
  })
})

describe('an old bid is never lost', () => {
  it('a give-back that read the bids before another one wrote them: "nothing to change" is no proof that Amazon has them', async () => {
    await stop(RANK); await drain()
    // The second has read bids and writes (ad groups, then keywords); the first then does all of its own; the second goes on.
    let go = (): void => undefined
    const reached = new Promise<void>((r) => { world.slowRead = { of: 'adMutation.findMany', nth: 2, reached: r, go: new Promise<void>((done) => { go = done }) } })
    const second = lift(PERSON, { manual: true })
    await reached
    await lift(PERSON, { manual: true })
    go(); await second
    expect(await nexus()).toMatchObject({ g: [40, 40], t1: [35, 35], t2: [60, 60] })
    world.gate = (ask) => (ask.isSuppression ? OPEN : denied('connection_writes'))
    await drain()
    expect(await lost()).toEqual([])
    world.gate = () => OPEN
    await hoursPass(3); await finish()
    expect(atAmazon()).toEqual(FULL)
    expect(await nexus()).toEqual(FREE)
  })

  it('two give-backs at once, then every write refused', async () => {
    await moreKeywords()
    for (const [second, delay] of [[RANK, 4], [RANK, 20], [PERSON, 12], [PERSON, 45]] as const) {
      await stop(RANK); await drain()
      await Promise.all([lift(RANK), new Promise((r) => setTimeout(r, delay)).then(() => lift(second, second === PERSON ? { manual: true } : {}))])
      world.gate = (ask) => (ask.isSuppression ? OPEN : denied('connection_writes'))
      await drain()
      expect({ second, delay, lost: await lost() }).toEqual({ second, delay, lost: [] })
      world.gate = () => OPEN
      await hoursPass(3); await finish()
      expect((await nexus()).stop).toBe('none')
      expect([...world.amazon.values()].filter((b) => b === 2)).toEqual([])
    }
  })

  it('Nexus reads the full bid while Amazon holds the stop\'s, and the re-send is refused: still remembered, asked again, back', async () => {
    await stop(RANK); await drain()
    await inside(() => db().adTarget.update({ where: { id: 't1' }, data: { bidCents: 35 } })) // an old list read after the low write
    world.gate = (ask) => (ask.isSuppression ? OPEN : denied('campaign_allowlist'))
    for (let i = 0; i < 3; i++) { await lift(RANK); await drain() }
    expect((await nexus()).t1).toEqual([35, 35])
    world.gate = () => OPEN
    await hoursPass(3); await finish()
    expect(atAmazon()).toEqual(FULL)
    expect(await nexus()).toEqual(FREE)
  })

  it('one bid refused for itself (a lock, a highest bid): the others come back, that one is kept', async () => {
    await stop(RANK); await drain()
    world.gate = (ask) => (ask.isSuppression || ask.intendedValueCents !== 60 ? OPEN : denied('owner_locked'))
    await lift(RANK, { askFirst: true }); await drain()
    expect(atAmazon()).toEqual({ ...FULL, t2: 2 })
    expect(await nexus()).toMatchObject({ stop: 'lifting', t1: [35, null], t2: [2, 60] })
  })

  it('a price that moved, or a bid set once for good, while the old bids are still on their way back: that is what comes back', async () => {
    const price = () => inside(() => ACTION_HANDLERS.scale_bids_for_price_change!({ type: 'scale_bids_for_price_change', campaignId: 'c', oldPriceEur: 10, newPriceEur: 12 }, {}, { ruleId: 'c0123456789abcdefghijklmn', dryRun: false }))
    const open = async () => { await resetWorld(); await stop(BUDGET, { floorCents: 9 }); await drain(); world.gate = (ask) => (ask.isSuppression ? OPEN : denied('connection_writes')); await lift(BUDGET); await drain() }
    // Sent at once, and again when that is refused.
    for (const refused of [false, true]) {
      await open()
      if (!refused) world.gate = () => OPEN
      await price(); await drain()
      world.gate = () => OPEN
      await hoursPass(7); await finish()
      expect({ refused, ...atAmazon() }).toEqual({ refused, g: 40, t1: 42, t2: 72 })
      expect(await nexus()).toEqual({ ...FREE, t1: [42, null], t2: [72, null] })
    }
    await open(); world.gate = () => OPEN
    await inside(() => updateAdTargetWithSync({ adTargetId: 't2', patch: { bidCents: 45 }, actor: PERSON, asNormalBid: true, applyImmediately: true })); await drain()
    await hoursPass(7); await finish()
    expect(atAmazon()).toEqual({ ...FULL, t2: 45 })
  })

  describe('the largest bid change per step is a step of the normal bid, never of the stop\'s', () => {
    const LIMITS: Array<[string, () => Promise<unknown>]> = [
      ['the campaign\'s', () => inside(() => db().campaign.update({ where: { id: 'c' }, data: { dynamicBidding: { maxBidChangePct: 20 } } }))],
      ['the ads strategy\'s', () => inside(() => db().adsStrategy.create({ data: { market: 'IT', level: 'MARKET', scopeId: '*', label: 'Italy', maxChangePct: 20, updatedBy: 'user:u-1' } as never }))],
    ]
    const price = (to: number) => inside(() => ACTION_HANDLERS.scale_bids_for_price_change!({ type: 'scale_bids_for_price_change', campaignId: 'c', oldPriceEur: 10, newPriceEur: to }, {}, { ruleId: 'c0123456789abcdefghijklmn', dryRun: false }))
    const tracker = (bidCents: number) => inside(() => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents }, actor: PERSON, asNormalBid: true, applyImmediately: true }))
    const person = (bidCents: number) => inside(() => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents }, actor: PERSON, manual: true, applyImmediately: true }))
    const settle = async () => { await drain(); await hoursPass(7); await finish(); await lift(BUDGET); await drain() }
    afterEach(() => inside(() => db().adsStrategy.deleteMany({})))
    for (const [whose, limit] of LIMITS) for (const floorCents of [2, 9]) for (const state of ['an open lift', 'a stop in force'] as const) {
      it(`${whose}, ${state} at ${floorCents} cents`, async () => {
        await limit()
        const low = async () => {
          await inside(async () => { await db().adMutation.deleteMany({}); await db().outboundSyncQueue.deleteMany({}); await db().campaign.update({ where: { id: 'c' }, data: { bidsSuppressedAt: null, bidsSuppressedBy: null, bidsGiveBackAt: null, bidsGiveBackBy: null } }); for (const [id, bidCents] of [['t1', 35], ['t2', 60]] as const) { await db().adTarget.update({ where: { id }, data: { bidCents, suppressedFromBidCents: null } }); world.amazon.set(`X-${id}`, bidCents) } })
          await stop(BUDGET, { floorCents }); await drain()
          if (state === 'a stop in force') return
          world.gate = (ask) => (ask.isSuppression ? OPEN : denied('connection_writes')); await lift(BUDGET); await drain(); world.gate = () => OPEN
        }
        await low()
        expect(await price(12)).toMatchObject({ ok: true, output: { scaled: 2 } }) // 20 %: the whole of it
        await settle(); expect(atAmazon()).toEqual({ g: 40, t1: 42, t2: 72 })
        await low()
        expect(await price(15)).toMatchObject({ ok: true, output: { scaled: 2, heldByLargestChange: 2 } }) // 50 %: one step of the normal bid, and it says so
        await settle(); expect(atAmazon()).toEqual({ g: 40, t1: 42, t2: 72 })
        await low()
        expect(await tracker(50)).toMatchObject({ ok: true, stepped: { wantedCents: 50, bidCents: 42 } })
        await settle(); expect(atAmazon()).toEqual({ ...FULL, t1: 42 })
        await low() // a person's bid is sent as it is; what they are told is counted from the bid they see
        const own = await person(50)
        expect(own).toMatchObject({ ok: true }); expect(own.stepped).toBeUndefined()
        expect(own.warnings).toEqual([expect.stringMatching(/^a 43 % change \(35¢ → 50¢\) is more than the largest bid change 20 %/)])
        await settle(); expect(atAmazon()).toEqual({ ...FULL, t1: 50 })
      })
    }

    it('an ordinary change of an engine is still a step of the bid in force, and what was remembered comes back', async () => {
      await LIMITS[0]![1](); await stop(BUDGET, { floorCents: 9 }); await drain()
      world.gate = (ask) => (ask.isSuppression ? OPEN : denied('connection_writes')); await lift(BUDGET); await drain(); world.gate = () => OPEN
      await inside(() => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents: 30 }, actor: 'automation:auto-bid' as never }))
      expect((await nexus()).t1).toEqual([11, 35])
      await settle(); expect(atAmazon()).toEqual(FULL)
    })
  })

  it('behind a stop at 9 cents, refused for good, and then a later stop: the bid from before the first one comes back', async () => {
    await stop(BUDGET, { floorCents: 9 }); await drain()
    world.refuses.set('X-t2', ARCHIVED)
    await lift(BUDGET); await drain()
    await hoursPass(7); await finish(); await finish()
    expect(await nexus()).toEqual({ ...FREE, t2: [9, 60] })
    world.refuses.clear()
    await stop(PERSON, { manual: true, floorCents: 2 }); await drain()
    expect(await nexus()).toEqual({ ...LOW, stop: 'on', by: PERSON })
    await lift(PERSON, { manual: true }); await drain()
    expect(atAmazon()).toEqual(FULL)
  })

  it('an engine\'s own bid at a stop\'s level is not the normal bid', async () => {
    const at50 = () => inside(() => db().adTarget.update({ where: { id: 't1' }, data: { bidCents: 50, suppressedFromBidCents: 50 } }))
    for (const [actor, cents] of [['automation:bid-brain', 2], ['automation:bid-brain', 12], ['automation:auto-bid', 4]] as const) {
      await at50()
      await inside(() => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents: cents }, actor: actor as never, force: true }))
      expect({ actor, cents, t1: (await nexus()).t1 }).toEqual({ actor, cents, t1: [cents, 50] })
    }
    // A new normal bid of an engine still is.
    await at50()
    await inside(() => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents: 45 }, actor: 'automation:auto-bid' as never }))
    expect((await nexus()).t1).toEqual([45, 45])
  })

  it.each([
    ['its stop is over', null], ['its stop still has its mark', RANK], ['a second stop is on', BUDGET],
  ] as const)('a give-back the release before queued, whose bid only the queue row holds (%s): refused, it is remembered again and comes back', async (_when, still) => {
    await stop(RANK); await drain()
    // As that release did it: forgotten when queued, and queue rows that say nothing about a stop. This release makes none: its lift says what each row is, and
    // a forced raise without that word is refused in a stop. So these are the rows of a real lift, with that word and the memories taken away.
    await lift(RANK)
    await inside(async () => {
      for (const row of await db().outboundSyncQueue.findMany({ where: { syncStatus: 'PENDING' } })) {
        const { lowBid, ...payload } = row.payload as Record<string, unknown>
        expect([lowBid, payload.force]).toEqual(['back', true])
        await db().outboundSyncQueue.update({ where: { id: row.id }, data: { payload: payload as never } })
      }
      await db().adGroup.updateMany({ data: { suppressedFromBidCents: null } }); await db().adTarget.updateMany({ data: { suppressedFromBidCents: null } })
      await db().campaign.update({ where: { id: 'c' }, data: { bidsGiveBackAt: null, bidsGiveBackBy: null, ...(still ? { bidsSuppressedAt: new Date(), bidsSuppressedBy: still, bidsSuppressedFloorCents: 2 } : {}) } })
    })
    expect(await nexus()).toEqual({ ...FREE, stop: still ? 'on' : 'none', by: still }); expect(atAmazon()).toEqual(FLOORED)
    world.gate = HALTED
    await drain()
    expect(await nexus()).toEqual({ ...LOW, stop: still ? 'on' : 'lifting', by: still ?? RANK })
    world.gate = () => OPEN
    if (still) { await hoursPass(3); await finish(); expect(atAmazon()).toEqual(FLOORED); await lift(still); await drain() } // not before that stop ends
    await hoursPass(3); await finish()
    expect(atAmazon()).toEqual(FULL)
    expect(await nexus()).toEqual(FREE)
  })

  it('the bid brain\'s own give-back, forgotten when it was sent: refused, it is remembered again; landed, it is not', async () => {
    const low = () => inside(() => db().adTarget.update({ where: { id: 't1' }, data: { bidCents: 2, suppressedFromBidCents: null } }))
    const back = () => inside(() => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents: 35 }, actor: 'automation:bid-brain' as never, force: true, applyImmediately: true, lowBid: 'brain-back' }))
    await low(); await back()
    world.gate = HALTED; await drain()
    expect(await nexus()).toMatchObject({ stop: 'none', t1: [2, 35] })
    world.gate = () => OPEN
    await low(); await back(); await drain()
    expect(await nexus()).toMatchObject({ stop: 'none', t1: [35, null] })
  })

  it('a default bid still low is not dropped with a stop the bid brain lifts by its marks, and such a campaign does not join it', async () => {
    const { flooredNow } = await import('./bid-brain/enrollment.js')
    expect(await inside(() => flooredNow('c'))).toBeNull()
    await inside(() => db().adGroup.update({ where: { id: 'g' }, data: { defaultBidCents: 2, suppressedFromBidCents: 40 } }))
    expect(await inside(() => flooredNow('c'))).toContain('not back at Amazon yet')
  })

  it('an archived keyword, or one gone from Amazon, keeps its memory and keeps the campaign out of nothing', async () => {
    const { flooredNow } = await import('./bid-brain/enrollment.js')
    const { flooredKeywords } = await import('./brain/bidding-mode-load.js')
    await inside(() => db().adTarget.update({ where: { id: 't2' }, data: { bidCents: 2, suppressedFromBidCents: 60 } }))
    expect([await inside(() => flooredNow('c')), await inside(() => flooredKeywords(['c']))]).toEqual([expect.stringContaining('not back at Amazon yet'), new Map([['c', 1]])])
    for (const gone of [{ status: 'ARCHIVED' as const, orphanedAt: null }, { status: 'ENABLED' as const, orphanedAt: new Date() }]) {
      await inside(() => db().adTarget.update({ where: { id: 't2' }, data: gone }))
      expect([await inside(() => flooredNow('c')), await inside(() => flooredKeywords(['c']))]).toEqual([null, new Map()])
      expect((await nexus()).t2).toEqual([2, 60])
    }
  })
})
