/**
 * Every hour that changes a bid remembers the bid before it, and gives it back: a fixed base bid, a ±% hour, the classic
 * bid multiplier — also when hours follow each other, a run is cut off, or the way back is refused. The real hourly loop,
 * dayparting job, suppression service, queue and worker on PGlite; Amazon is a map (test-support/low-bid-world.ts).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { HALTED, OPEN, amazonMock, atAmazon, closeWorld, db, dbMock, gateMock, inside, later, nexus, openWorld, queueMock, resetWorld, world } from '../test-support/low-bid-world.js'

vi.mock('../db.js', () => dbMock())
vi.mock('../lib/queue.js', () => queueMock())
vi.mock('../services/advertising/ads-write-gate.js', (original) => gateMock(original as never))
vi.mock('../services/advertising/ads-api-client.js', (original) => amazonMock(original as never))
vi.mock('../services/advertising/ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async () => 0) }))
vi.mock('../services/advertising/ads-engine-lock.js', async (original) => ({ ...(await original<object>()), guardLiveRun: async (_e: string, fn: () => Promise<unknown>) => ({ ran: true, value: await fn() }) }))
vi.mock('../services/advertising/ads-automation-state.service.js', async (original) => ({ ...(await original<object>()), getAutomationState: async () => ({ autonomy: 'AUTO', halted: false, degraded: false, haltReason: null }) }))

const { runRankDefendOnce } = await import('./ad-rank-defend.job.js')
const { runDaypartingOnce, giveBackMultiplier } = await import('./ad-dayparting.job.js')
const { drainAdsSyncOnce } = await import('../workers/ads-sync.worker.js')
const stops = await import('../services/advertising/ads-bid-suppression.service.js')
const { updateAdTargetWithSync } = await import('../services/advertising/ads-mutation.service.js')

const drain = () => inside(() => drainAdsSyncOnce(200))
const FULL = { g: 40, t1: 35, t2: 60 }
const target = (key: string, over: object = {}) => inside(() => db().rankTarget.create({ data: { key, name: key, placement: 'PLACEMENT_TOP', biasPct: 0, ...over } as never }))
const schedule = (over: object) => inside(() => db().adSchedule.create({ data: { id: 's', campaignId: 'c', name: 's', enabled: true, timezone: 'UTC', windows: [], ...over } as never }))
/** The plan's hour is this target now; one quarter-hour run, and Amazon takes what it sent. */
const hour = async (key: string) => { await inside(() => db().adSchedule.update({ where: { id: 's' }, data: { defaultTargetKey: key } })); await inside(() => runRankDefendOnce()); await drain() }
const classic = async () => { await inside(() => runDaypartingOnce()); await drain() }
const windows = (pct: number | null) => [{ startHour: 0, endHour: 24, ...(pct == null ? {} : { bidMultiplierPct: pct }) }]
const setWindows = (pct: number | null) => inside(() => db().adSchedule.update({ where: { id: 's' }, data: { windows: windows(pct) as never } }))
const bases = () => inside(async () => ({ g: (await db().adGroup.findUniqueOrThrow({ where: { id: 'g' } })).baseBidFromCents, ...Object.fromEntries((await db().adTarget.findMany({ orderBy: { id: 'asc' } })).map((t) => [t.id, t.baseBidFromCents])) }))
const NONE = { g: null, t1: null, t2: null }

vi.setConfig({ testTimeout: 60_000 })
beforeAll(openWorld, 180_000)
afterAll(closeWorld, 30_000)
beforeEach(resetWorld)

describe('an hourly plan', () => {
  beforeEach(async () => {
    await target('hold'); await target('fixed', { bidMode: 'absolute', bidValueCents: 90 }); await target('plus', { bidMode: 'deltaPct', bidDeltaPct: 20 })
    await target('min', { pause: true, floorBidCents: 2 }); await target('low', { bidMode: 'suppress' })
    await schedule({ defaultTargetKey: 'hold' })
  })

  it('an hour with a fixed ad group bid gives the bid before it back, however often it is looked at', async () => {
    await hour('fixed'); await hour('fixed')
    expect(atAmazon()).toEqual({ ...FULL, g: 90 })
    expect(await bases()).toEqual({ ...NONE, g: 40 })
    await hour('hold')
    expect(atAmazon()).toEqual(FULL)
    expect(await bases()).toEqual(NONE)
    expect(world.sent.filter((s) => s.id === 'X-g')).toHaveLength(2)
  })

  it('±% → fixed → low → hold: each hour starts from the normal bids, and they come back', async () => {
    await hour('plus')
    expect(atAmazon()).toEqual({ g: 48, t1: 42, t2: 72 })
    await hour('fixed')
    expect(atAmazon()).toEqual({ ...FULL, g: 90 })
    await hour('min')
    expect(atAmazon()).toEqual({ g: 2, t1: 2, t2: 2 })
    await hour('hold')
    expect(atAmazon()).toEqual(FULL)
    expect(await bases()).toEqual(NONE)
    expect((await nexus()).stop).toBe('none')
  })

  it.each([['fixed', { g: 90, t1: 3, t2: 60 }], ['triple', { g: 9, t1: 9, t2: 180 }]] as const)('a normal bid of 3 cents through "%s", then a low hour: 3 cents comes back, never the hour\'s bid', async (first, during) => {
    await target('triple', { bidMode: 'deltaPct', bidDeltaPct: 200 })
    await inside(async () => { await db().adGroup.update({ where: { id: 'g' }, data: { defaultBidCents: 3 } }); await db().adTarget.update({ where: { id: 't1' }, data: { bidCents: 3 } }) })
    world.amazon.set('X-g', 3); world.amazon.set('X-t1', 3)
    await hour(first)
    expect(atAmazon()).toEqual(during)
    await hour('min')
    for (let i = 0; i < 3; i++) { await hour('hold'); await later(1) }
    expect(atAmazon()).toEqual({ g: 3, t1: 3, t2: 60 })
    expect(await bases()).toEqual(NONE)
    expect((await nexus()).stop).toBe('none')
  })

  it('an hour of −30 % over a normal bid of 4 cents, then a low hour: 4 cents comes back, not the 3 of the hour', async () => {
    await target('less', { bidMode: 'deltaPct', bidDeltaPct: -30 })
    await inside(async () => { await db().adGroup.update({ where: { id: 'g' }, data: { defaultBidCents: 4 } }); await db().adTarget.update({ where: { id: 't1' }, data: { bidCents: 4 } }) })
    world.amazon.set('X-g', 4); world.amazon.set('X-t1', 4)
    await hour('less')
    expect(atAmazon()).toEqual({ g: 3, t1: 3, t2: 42 })
    await hour('min')
    expect(atAmazon()).toEqual({ g: 2, t1: 2, t2: 2 })
    for (let i = 0; i < 3; i++) { await hour('hold'); await later(1) }
    expect(atAmazon()).toEqual({ g: 4, t1: 4, t2: 60 })
    expect(await bases()).toEqual(NONE)
    expect((await nexus()).stop).toBe('none')
  })

  it('±% → low → "base bid low": no bid goes up inside the low hours, and the ±% bid is never the normal one', async () => {
    await hour('plus'); await hour('min')
    world.sent = []
    await hour('low')
    expect(atAmazon()).toEqual({ g: 2, t1: 2, t2: 2 })
    expect(world.sent).toEqual([])
    await hour('hold')
    expect(atAmazon()).toEqual(FULL)
    expect(await bases()).toEqual(NONE)
  })

  it('after a low hour, a +20 % hour that is refused: the next hour starts from the normal bids, and the +20 % never comes back', async () => {
    await target('less', { bidMode: 'deltaPct', bidDeltaPct: -50 })
    await hour('min')
    await inside(() => db().adSchedule.update({ where: { id: 's' }, data: { defaultTargetKey: 'plus' } }))
    await inside(() => runRankDefendOnce()) // the bids back and the +20 % in one run, both still in the queue
    world.gate = HALTED
    await drain()
    await inside(() => db().adSchedule.update({ where: { id: 's' }, data: { defaultTargetKey: 'less' } }))
    world.gate = () => OPEN
    for (let i = 0; i < 2; i++) { await inside(() => runRankDefendOnce()); await drain(); await later(1) }
    expect(atAmazon()).toEqual({ g: 20, t1: 18, t2: 30 })
    await hour('hold'); await later(1); await hour('hold')
    expect(atAmazon()).toEqual(FULL)
    expect(await bases()).toEqual(NONE)
    expect((await nexus()).stop).toBe('none')
  })

  it('a price that moves in a +20 % hour, or in a low hour on top of it, is still there after the hour', async () => {
    await import('../services/advertising/automation-action-handlers.js')
    const { ACTION_HANDLERS } = (await import('../services/automation-rule.service.js')) as unknown as { ACTION_HANDLERS: Record<string, (...a: unknown[]) => Promise<unknown>> }
    for (const hours of [['plus'], ['plus', 'min']]) {
      await inside(async () => { for (const [id, bidCents] of [['t1', 35], ['t2', 60]] as const) await db().adTarget.update({ where: { id }, data: { bidCents } }) }); world.amazon.set('X-t1', 35); world.amazon.set('X-t2', 60)
      for (const h of hours) await hour(h)
      await inside(() => ACTION_HANDLERS.scale_bids_for_price_change!({ type: 'scale_bids_for_price_change', campaignId: 'c', oldPriceEur: 10, newPriceEur: 12 }, {}, { ruleId: 'c0123456789abcdefghijklmn', dryRun: false })); await drain()
      await hour('hold'); await hour('hold')
      expect({ hours, ...atAmazon() }).toEqual({ hours, g: 40, t1: 42, t2: 72 })
      expect(await bases()).toEqual(NONE)
    }
  })

  it('the largest bid change per step holds a price that moves in a +20 % hour, and the baseline takes the same step', async () => {
    await import('../services/advertising/automation-action-handlers.js')
    const { ACTION_HANDLERS } = (await import('../services/automation-rule.service.js')) as unknown as { ACTION_HANDLERS: Record<string, (...a: unknown[]) => Promise<unknown>> }
    await inside(() => db().campaign.update({ where: { id: 'c' }, data: { dynamicBidding: { maxBidChangePct: 20 } } }))
    await hour('plus')
    await inside(() => ACTION_HANDLERS.scale_bids_for_price_change!({ type: 'scale_bids_for_price_change', campaignId: 'c', oldPriceEur: 10, newPriceEur: 15 }, {}, { ruleId: 'c0123456789abcdefghijklmn', dryRun: false })); await drain()
    const now = await nexus()
    expect({ t1: now.t1, t2: now.t2, bases: await bases() }).toEqual({ t1: [50, null], t2: [86, null], bases: { g: 40, t1: 42, t2: 72 } })
    await hour('hold'); await hour('hold')
    expect(atAmazon()).toEqual({ g: 40, t1: 42, t2: 72 })
  })

  it('the way back of a fixed bid is refused: asked again at the next look', async () => {
    await hour('fixed')
    world.gate = HALTED
    await hour('plus') // 40 → 48 is a lowering of 90, so it lands; the keywords' +20 % is refused
    world.gate = () => OPEN
    await hour('hold')
    expect(atAmazon()).toEqual(FULL)
    expect(await bases()).toEqual(NONE)
  })
})

describe('the classic bid multiplier', () => {
  it('on and off: the bids before come back exactly, past the largest change per step', async () => {
    await schedule({ windows: windows(-50) })
    await classic()
    expect(atAmazon()).toEqual({ ...FULL, t1: 18, t2: 30 })
    await inside(() => db().campaign.update({ where: { id: 'c' }, data: { dynamicBidding: { maxBidChangePct: 20 } } }))
    await setWindows(null); await classic()
    expect(atAmazon()).toEqual(FULL)
    expect(await bases()).toEqual(NONE)
  })

  it('a run cut off after the bids moved: the next one does not multiply them again', async () => {
    await schedule({ windows: windows(50) })
    await classic()
    expect(atAmazon()).toEqual({ ...FULL, t1: 53, t2: 90 })
    // As if it had ended before it wrote down what landed.
    await inside(async () => {
      const s = await db().adSchedule.findUniqueOrThrow({ where: { id: 's' } })
      const { __set__: _landed, ...saved } = s.originalBids as Record<string, unknown>
      await db().adSchedule.update({ where: { id: 's' }, data: { originalBids: saved as never } })
      await db().adTarget.update({ where: { id: 't2' }, data: { bidCents: 60, baseBidFromCents: null } }) // and t2 not reached
    })
    await classic()
    expect(atAmazon()).toEqual({ ...FULL, t1: 53, t2: 90 })
    await setWindows(null); await classic()
    expect(atAmazon()).toEqual(FULL)
  })

  it('the way back refused: asked again on the next run', async () => {
    await schedule({ windows: windows(-50) })
    await classic()
    await setWindows(null)
    world.gate = HALTED
    await classic()
    expect(atAmazon()).toEqual({ ...FULL, t1: 18, t2: 30 })
    world.gate = () => OPEN
    await classic()
    expect(atAmazon()).toEqual(FULL)
    expect(await bases()).toEqual(NONE)
  })

  /** Amazon does not answer: the write runs out of tries, and Nexus and Amazon hold different bids. */
  const busy = async (run: () => Promise<unknown>) => { world.fail = 'HTTP 503'; await run(); for (let i = 0; i < 4; i++) { await later(0); await drain() } world.fail = null }

  it('Amazon busy when one window follows another: no bid of the window before stays, and no baseline is lost', async () => {
    await schedule({ windows: windows(50) })
    await classic()
    await setWindows(-20)
    await busy(classic)
    expect(atAmazon()).toEqual({ ...FULL, t1: 53, t2: 90 })
    expect(await bases()).toEqual({ ...NONE, t1: 35, t2: 60 })
    await later(1); await classic() // the window asks again for the bids that did not land
    expect(atAmazon()).toEqual({ ...FULL, t1: 28, t2: 48 })
    await setWindows(null); await classic()
    expect(atAmazon()).toEqual(FULL)
    expect(await bases()).toEqual(NONE)
  })

  it('Amazon busy at a change, and the last window ends before it is asked again: the bids from before the first window come back', async () => {
    await schedule({ windows: windows(50) })
    await classic()
    await setWindows(-20); await busy(classic)
    await setWindows(null); await classic(); await later(7); await classic()
    expect(atAmazon()).toEqual(FULL)
    expect(await bases()).toEqual(NONE)
  })

  it('one bid still held low by a stop whose give-back is refused: the next window does not take it for somebody else\'s, and its bid from before comes back', async () => {
    await schedule({ windows: windows(50) })
    await classic()
    await inside(() => stops.suppressCampaignBids('c', { actor: 'automation:budget-manager-cron' })); await drain()
    world.refuses.set('X-t2', 'amazon_rejected: [{"errorType":"rangeError","errorValue":{"rangeError":{"message":"Bid is too high"}}}]')
    await inside(() => stops.restoreCampaignBids('c', { actor: 'automation:budget-manager-cron' })); await drain()
    await setWindows(-20); await classic()
    expect(atAmazon()).toEqual({ ...FULL, t1: 28, t2: 2 })
    expect(await bases()).toEqual({ ...NONE, t1: 35, t2: 60 })
    world.refuses.clear()
    await setWindows(null); await classic(); await later(7)
    await inside(() => stops.restoreCampaignBids('c', { actor: 'automation:budget-manager-cron' })); await drain(); await classic()
    expect(atAmazon()).toEqual(FULL)
    expect(await bases()).toEqual(NONE)
  })

  it('a bid another engine set inside the window stays, and its baseline goes with the window', async () => {
    await schedule({ windows: windows(50) })
    await classic()
    await inside(() => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents: 44 }, actor: 'automation:auto-bid', applyImmediately: true })); await drain()
    await setWindows(null); await classic()
    expect(atAmazon()).toEqual({ ...FULL, t1: 44 })
    expect(await bases()).toEqual(NONE)
  })

  it('a bid a person set inside the window stays theirs', async () => {
    await schedule({ windows: windows(-50) })
    await classic()
    await inside(() => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents: 25 }, actor: 'user:u-1', manual: true, applyImmediately: true })); await drain()
    await setWindows(null); await classic(); await classic()
    expect(atAmazon()).toEqual({ ...FULL, t1: 25 })
    expect(await bases()).toEqual(NONE)
  })

  it('it becomes an hourly plan while −50 % is on: the plan gives the bids back — also from a snapshot without baselines', async () => {
    await target('hold')
    for (const old of [false, true]) {
      if (!old) { await schedule({ windows: windows(-50) }); await classic() } else {
        await inside(async () => {
          await db().adSchedule.update({ where: { id: 's' }, data: { originalBids: { __mult__: -50, t1: 35, t2: 60, __set__: { t1: 18, t2: 30 } } } })
          await db().adTarget.update({ where: { id: 't1' }, data: { bidCents: 18 } }); await db().adTarget.update({ where: { id: 't2' }, data: { bidCents: 30 } })
        })
        world.amazon.set('X-t1', 18); world.amazon.set('X-t2', 30)
      }
      await inside(() => db().adSchedule.update({ where: { id: 's' }, data: { windows: [], defaultTargetKey: 'hold' } }))
      await classic(); await hour('hold')
      expect(atAmazon()).toEqual(FULL)
      expect(await bases()).toEqual(NONE)
      expect((await inside(() => db().adSchedule.findUniqueOrThrow({ where: { id: 's' } }))).originalBids).toEqual({})
    }
  })

  it('switched off, and in a low hour of its own: the bids before the multiplier come back', async () => {
    await schedule({ windows: windows(-50) })
    await classic()
    const s = await inside(() => db().adSchedule.findUniqueOrThrow({ where: { id: 's' } }))
    expect(await inside(() => giveBackMultiplier(s, 'switched off'))).toMatchObject({ restored: 2, deferred: false }); await drain()
    expect(atAmazon()).toEqual(FULL)
    await classic()
    await setWindows(null)
    await inside(() => db().adSchedule.update({ where: { id: 's' }, data: { windows: [{ startHour: 0, endHour: 0 }] as never } })) // closed all day
    await classic()
    expect(atAmazon()).toEqual({ g: 2, t1: 2, t2: 2 })
    await setWindows(null); await classic(); await classic()
    expect(atAmazon()).toEqual(FULL)
    expect(await bases()).toEqual(NONE)
  })
})
