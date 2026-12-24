/**
 * The low-bid watch: every stop is looked at, whoever set it — is every bid low, is its owner still there, did the bids come
 * back — and what was left undone is finished or given back, inside every brake. The real watch, suppression service, queue
 * and worker on PGlite; Amazon is a map and the write gate answers what each test says (test-support/low-bid-world.ts).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { HALTED, OPEN, amazonMock, atAmazon, closeWorld, db, dbMock, denied, destinationMock, gateMock, inside, later, nexus, openWorld, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'

vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('../outbound-destination.js', (original) => destinationMock(original as never))
vi.mock('./ads-write-gate.js', (original) => gateMock(original as never))
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
vi.mock('./ads-engine-lock.js', async (original) => ({ ...(await original<object>()), guardLiveRun: async (_e: string, fn: () => Promise<unknown>) => ({ ran: true, value: await fn() }) }))
const notices = vi.hoisted(() => [] as Array<{ type: string; title: string; body?: string }>)
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async (n: { type: string; title: string; body?: string }) => { notices.push(n); return 1 }) }))
const dial = vi.hoisted(() => ({ halted: false, autonomy: 'AUTO' }))
vi.mock('./ads-automation-state.service.js', async (original) => ({ ...(await original<object>()), getAutomationState: async () => ({ ...dial, degraded: false, haltReason: dial.halted ? 'test' : null }) }))
const stock = vi.hoisted(() => ({ verdict: 'pause' as string, products: 1 }))
vi.mock('./ads-retail-readiness.service.js', async (original) => ({
  ...(await original<object>()),
  analyzeRetailReadiness: async (o: { campaignId?: string }) => ({ generatedAt: '', campaigns: [{ campaignId: o.campaignId ?? 'c', verdict: stock.verdict, products: stock.products }], summary: {} }),
}))

const stops = await import('./ads-bid-suppression.service.js')
const { runLowBidWatch, lowBidWatchLine, lowBidWatchMode } = await import('./ads-low-bid-watch.service.js')
const { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js')
const { updateAdTargetWithSync } = await import('./ads-mutation.service.js')
const { applyRetailGuard } = await import('./ads-retail-readiness.service.js')
const { runRankDefendOnce } = await import('../../jobs/ad-rank-defend.job.js')

const RANK = 'automation:rank-defend-s' as const
const RULE_ID = 'c0123456789abcdefghijklmn'
const RULE = `automation:${RULE_ID}` as const
const drain = () => inside(() => drainAdsSyncOnce(200))
const goLow = async (actor: string = RANK) => { await inside(() => stops.suppressCampaignBids('c', { actor: actor as never, reason: 'night' })); await drain() }
/** The stop is some hours old, and so is everything that was refused. */
const hoursPass = async (h = 3) => {
  await later(7)
  await inside(async () => {
    const c = await db().campaign.findUniqueOrThrow({ where: { id: 'c' } })
    const back = (d: Date | null) => (d ? new Date(d.getTime() - h * 3_600_000) : null)
    await db().campaign.update({ where: { id: 'c' }, data: { bidsSuppressedAt: back(c.bidsSuppressedAt), bidsGiveBackAt: back(c.bidsGiveBackAt) } })
    for (const x of await db().campaignBidHistory.findMany({ select: { id: true, changedAt: true } })) await db().campaignBidHistory.update({ where: { id: x.id }, data: { changedAt: back(x.changedAt)! } })
    for (const x of await db().bidHold.findMany({ select: { id: true, createdAt: true } })) await db().bidHold.update({ where: { id: x.id }, data: { createdAt: back(x.createdAt)! } })
  })
}
const watch = async (opts: object = {}) => { const r = await inside(() => runLowBidWatch(opts)); await drain(); return r }
const rule = (over: object = {}) => inside(() => db().automationRule.create({ data: { id: RULE_ID, name: 'Test rule', domain: 'advertising', trigger: 'SCHEDULE', enabled: true, dryRun: false, autonomyLevel: 'AUTO', actions: [{ type: 'dayparting_apply', timezone: 'UTC', campaignIds: ['c'], windows: ALL_DAY('pause') }], ...over } as never }))
const ALL_DAY = (adj: string) => [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '00:00', end: '00:00', adj }))
const LOW = { g: [2, 40], t1: [2, 35], t2: [2, 60] }
const FREE = { stop: 'none', by: null, g: [40, null], t1: [35, null], t2: [60, null] }
const FULL = { g: 40, t1: 35, t2: 60 }
const FLOORED = { g: 2, t1: 2, t2: 2 }

vi.setConfig({ testTimeout: 60_000 })
beforeAll(openWorld, 180_000)
afterAll(closeWorld, 30_000)
beforeEach(async () => { await resetWorld(); notices.length = 0; dial.halted = false; dial.autonomy = 'AUTO'; stock.verdict = 'pause'; stock.products = 1 })

describe('nothing to do', () => {
  it('no stop, or a stop of a person or a running rule with every bid low: nothing is written, nobody is told', async () => {
    expect((await watch()).findings).toEqual([])
    await rule()
    for (const by of ['user:u-1', RULE]) {
      await goLow(by); await hoursPass()
      const sent = world.sent.length
      expect((await watch()).findings).toEqual([])
      expect(world.sent).toHaveLength(sent)
      expect(await nexus()).toEqual({ ...LOW, stop: 'on', by })
      await inside(() => stops.restoreCampaignBids('c', { actor: by as never, manual: true })); await drain()
    }
    expect(notices).toEqual([])
  })
})

describe('a give-back that did not land', () => {
  it('is asked again until Amazon holds the bids, also a person\'s', async () => {
    await goLow('user:u-1')
    await inside(() => stops.restoreCampaignBids('c', { actor: 'user:u-1', manual: true }))
    world.gate = () => denied('connection')
    await drain(); await hoursPass()
    const refused = await watch()
    expect(refused.findings).toMatchObject([{ outcome: 'asked-again', writes: 0, waits: expect.stringContaining('connection') }])
    expect(notices).toMatchObject([{ type: 'ads_low_bids_stuck', body: expect.stringContaining('Test campaign') }])
    world.gate = () => OPEN
    expect((await watch()).findings).toMatchObject([{ outcome: 'asked-again', writes: 3 }])
    expect(atAmazon()).toEqual(FULL)
    expect(await nexus()).toEqual(FREE)
    expect((await watch()).findings).toEqual([])
  })

  it('waits while ads automation is stopped, and never goes past today\'s limits', async () => {
    await goLow()
    await inside(() => stops.restoreCampaignBids('c', { actor: RANK }))
    world.gate = HALTED
    await drain(); await hoursPass()
    dial.halted = true
    expect((await watch()).findings).toMatchObject([{ writes: 0, waits: expect.stringContaining('stopped') }])
    dial.halted = false; world.gate = () => OPEN
    await inside(() => db().campaign.update({ where: { id: 'c' }, data: { maxBidCents: 45 } }))
    await watch()
    expect(atAmazon()).toEqual({ ...FULL, t2: 45 })
    expect((await nexus()).stop).toBe('none')
  })

  it('a lowest bid set since would lift a bid above the one remembered: that one is left for a person, and told', async () => {
    await goLow()
    await inside(() => stops.restoreCampaignBids('c', { actor: RANK }))
    world.gate = HALTED
    await drain(); await hoursPass(); world.gate = () => OPEN
    await inside(() => db().campaign.update({ where: { id: 'c' }, data: { minBidCents: 38 } }))
    expect((await watch()).findings).toMatchObject([{ outcome: 'asked-again', writes: 2, waits: expect.stringContaining('1 bid(s) were not accepted') }])
    expect(atAmazon()).toEqual({ ...FULL, t1: 2 })
    expect((await nexus()).t1).toEqual([2, 35])
  })
})

describe('the owner of the stop is gone', () => {
  for (const [what, change] of [
    ['deleted', async () => undefined],
    ['switched off', async () => { await rule({ enabled: false }) }],
    ['edited: this campaign is out', async () => { await rule({ actions: [{ type: 'dayparting_apply', timezone: 'UTC', campaignIds: ['other'], windows: ALL_DAY('pause') }] }) }],
    ['past its low hours, with no hours of normal bids', async () => { await rule({ actions: [{ type: 'dayparting_apply', timezone: 'UTC', campaignIds: ['c'], windows: [{ day: (new Date().getUTCDay() + 3) % 7, start: '01:00', end: '02:00', adj: 'pause' }] }] }) }],
  ] as const) {
    it(`a rule ${what}: the bids come back`, async () => {
      await goLow(RULE); await change(); await hoursPass()
      const r = await watch()
      expect(r.findings).toMatchObject([{ outcome: 'given-back', writes: 3 }])
      expect(atAmazon()).toEqual(FULL)
      expect(await nexus()).toEqual(FREE)
      expect(notices).toMatchObject([{ type: 'ads_low_bids_back' }])
      expect(lowBidWatchLine(r)).toContain('given-back=1')
    })
  }

  it('a rule that waits for its hours of normal bids still holds it; one in its low hours too', async () => {
    await rule({ actions: [{ type: 'dayparting_apply', timezone: 'UTC', campaignIds: ['c'], windows: [{ day: (new Date().getUTCDay() + 3) % 7, start: '01:00', end: '02:00', adj: 'pause' }, { day: (new Date().getUTCDay() + 3) % 7, start: '02:00', end: '03:00', adj: 'enable' }] }] })
    await goLow(RULE); await hoursPass()
    expect((await watch()).findings).toEqual([])
    expect(atAmazon()).toEqual(FLOORED)
  })

  it('out of stock, set by a rule or by a person\'s approval: back in stock, the bids come back — not before two hours, and not on a guess', async () => {
    for (const actor of [RULE, 'user:u-1']) {
      await inside(() => applyRetailGuard({ campaignIds: ['c'], actor })); await drain()
      expect(atAmazon()).toEqual(FLOORED)
      await hoursPass(1)
      stock.verdict = 'ok'
      expect((await watch()).findings).toEqual([])
      await hoursPass(2)
      stock.verdict = 'pause'
      expect((await watch()).findings).toEqual([])
      stock.verdict = 'ok'; stock.products = 0
      expect((await watch()).findings).toEqual([])
      stock.products = 1
      expect((await watch()).findings).toMatchObject([{ outcome: 'given-back', writes: 3 }])
      expect(await nexus()).toEqual(FREE)
      expect(atAmazon()).toEqual(FULL)
      stock.verdict = 'pause'
    }
  })

  it('refused by a lock: one question to the gate, no write per bid, and the stop stays whole', async () => {
    await goLow(RULE); await hoursPass()
    world.gate = () => denied('owner_locked')
    world.asked = 0
    const rows = await inside(() => db().outboundSyncQueue.count())
    expect((await watch()).findings).toMatchObject([{ outcome: 'given-back', writes: 0, waits: expect.stringContaining('owner_locked') }])
    expect(world.asked).toBe(1)
    expect(await inside(() => db().outboundSyncQueue.count())).toBe(rows)
    expect(await nexus()).toEqual({ ...LOW, stop: 'on', by: RULE })
  })

  it('a leftover of an hourly plan on a live campaign is a person\'s to give back: told, not touched', async () => {
    await goLow(); await hoursPass()
    expect((await watch()).findings).toMatchObject([{ outcome: 'told', why: expect.stringContaining('no plan or schedule holds it any more') }])
    expect(atAmazon()).toEqual(FLOORED)
    expect(notices).toMatchObject([{ type: 'ads_low_bids_stuck' }])
  })
})

describe('a stop in force with bids above it', () => {
  it('a keyword added in the low hour, and a low bid Amazon never took, come down; each is remembered and comes back', async () => {
    await inside(() => db().adSchedule.create({ data: { id: 's', campaignId: 'c', name: 's', enabled: true, timezone: 'UTC', windows: [], defaultTargetKey: 'min' } as never }))
    world.gate = (ask) => (ask.intendedValueCents === 2 && world.asked === 2 ? denied('connection') : OPEN)
    await goLow()
    world.gate = () => OPEN
    expect(Object.values(atAmazon()).filter((b) => b !== 2)).toHaveLength(1)
    await inside(() => db().adTarget.create({ data: { id: 't3', adGroupId: 'g', kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: 'kw t3', externalTargetId: 'X-t3', bidCents: 70 } as never }))
    world.amazon.set('X-t3', 70)
    await hoursPass()
    expect((await watch()).findings).toMatchObject([{ outcome: 'lowered', writes: 2 }])
    expect({ ...atAmazon(), t3: world.amazon.get('X-t3') }).toEqual({ ...FLOORED, t3: 2 })
    expect(await nexus()).toEqual({ ...LOW, stop: 'on', by: RANK, t3: [2, 70] })
    await inside(() => stops.restoreCampaignBids('c', { actor: RANK })); await drain()
    expect({ ...atAmazon(), t3: world.amazon.get('X-t3') }).toEqual({ ...FULL, t3: 70 })
  })

  it('lowers while ads automation is stopped, but not on a paused campaign, nor above a bid already lower', async () => {
    await rule()
    await goLow(RULE); await hoursPass()
    await inside(() => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents: 20 }, actor: 'automation:x', force: true, applyImmediately: true })); await drain()
    await inside(() => db().campaign.update({ where: { id: 'c' }, data: { status: 'PAUSED' } }))
    expect((await watch()).findings).toEqual([])
    await inside(async () => { await db().campaign.update({ where: { id: 'c' }, data: { status: 'ENABLED' } }); await db().adTarget.update({ where: { id: 't2' }, data: { bidCents: 1 } }) })
    dial.halted = true
    expect((await watch()).findings).toMatchObject([{ outcome: 'lowered', writes: 1 }])
    expect((await nexus()).t1).toEqual([2, 35])
    expect((await nexus()).t2).toEqual([1, 60])
  })
})

describe('a stop that lost its mark', () => {
  it('bids lowered and remembered, no mark: marked again as its owner\'s, and the owner\'s next run gives them back', async () => {
    await goLow(); await later(3)
    await inside(() => db().campaign.update({ where: { id: 'c' }, data: { bidsSuppressedAt: null, bidsSuppressedBy: null, bidsSuppressedFloorCents: null } }))
    await inside(async () => {
      await db().rankTarget.create({ data: { key: 'hold', name: 'hold', placement: 'PLACEMENT_TOP', biasPct: 0 } as never })
      await db().adSchedule.create({ data: { id: 's', campaignId: 'c', name: 's', enabled: true, timezone: 'UTC', windows: [], defaultTargetKey: 'hold' } as never })
    })
    expect((await watch()).findings).toMatchObject([{ outcome: 'mark-repaired' }])
    expect(await nexus()).toEqual({ ...LOW, stop: 'on', by: RANK })
    await inside(() => runRankDefendOnce()); await drain()
    expect(atAmazon()).toEqual(FULL)
    expect(await nexus()).toEqual(FREE)
  })

  it('bids born low with a planned bid (a build that waits for its start) are no stop: nothing is marked or raised', async () => {
    await inside(() => db().adTarget.update({ where: { id: 't1' }, data: { bidCents: 2, suppressedFromBidCents: 35 } }))
    expect((await watch()).findings).toEqual([])
    expect((await nexus()).stop).toBe('none')
  })
})

describe('an ad group stopped on its own', () => {
  it('a keyword added since comes down, and a refused give-back is asked again', async () => {
    const BUDGET = 'automation:budget-manager-cron' as const
    const age = () => inside(async () => { const g = await db().adGroup.findUniqueOrThrow({ where: { id: 'g' } }); const old = new Date(Date.now() - 3_600_000); await db().adGroup.update({ where: { id: 'g' }, data: { bidsSuppressedAt: old, bidsGiveBackAt: g.bidsGiveBackAt ? old : null } }) })
    await inside(() => stops.suppressAdGroupBids('g', { actor: BUDGET })); await drain()
    await inside(() => db().adTarget.create({ data: { id: 't3', adGroupId: 'g', kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: 'kw t3', externalTargetId: 'X-t3', bidCents: 70 } as never }))
    await age()
    expect((await watch()).findings).toMatchObject([{ outcome: 'lowered', writes: 1 }])
    expect(world.amazon.get('X-t3')).toBe(2)
    await inside(() => stops.restoreAdGroupBids('g', { actor: BUDGET }))
    world.gate = HALTED
    await drain(); await later(7); await age(); world.gate = () => OPEN
    expect((await watch()).findings).toMatchObject([{ outcome: 'asked-again', writes: 4 }])
    expect({ ...atAmazon(), t3: world.amazon.get('X-t3') }).toEqual({ ...FULL, t3: 70 })
  })
})

describe('its own switch', () => {
  it('tell: looks and tells, writes nothing; off: does nothing; anything else acts', async () => {
    await goLow(RULE); await hoursPass()
    const sent = world.sent.length
    expect((await watch({ mode: 'tell' })).findings).toMatchObject([{ outcome: 'given-back', writes: 0, waits: expect.stringContaining('only tells') }])
    expect(await watch({ mode: 'off' })).toMatchObject({ stops: 0, findings: [] })
    expect(world.sent).toHaveLength(sent)
    expect([lowBidWatchMode(''), lowBidWatchMode('OFF'), lowBidWatchMode(' tell '), lowBidWatchMode('yes')]).toEqual(['act', 'off', 'tell', 'act'])
  })
})
