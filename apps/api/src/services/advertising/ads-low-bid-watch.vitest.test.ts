/**
 * The low-bid watch: every stop is looked at, whoever set it — is every bid low, is its owner still there, did the bids come
 * back — and what was left undone is finished or given back, inside every brake. The real watch, suppression service, queue
 * and worker on PGlite; Amazon is a map and the write gate answers what each test says (test-support/low-bid-world.ts).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { HALTED, OPEN, amazonMock, atAmazon, closeWorld, db, dbMock, denied, gateMock, hoursPass, inside, later, moreKeywords, nexus, openWorld, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'

vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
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
const { finishGiveBacks, runLowBidWatch, runLimit, lowBidWatchLine, lowBidWatchMode } = await import('./ads-low-bid-watch.service.js')
const { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js')
const { updateAdTargetWithSync } = await import('./ads-mutation.service.js')
const { applyRetailGuard } = await import('./ads-retail-readiness.service.js')
const { breakerLimits, engineForActor } = await import('./ads-engine-actors.js')
const { runRankDefendOnce } = await import('../../jobs/ad-rank-defend.job.js')

const RANK = 'automation:rank-defend-s' as const
const RULE_ID = 'c0123456789abcdefghijklmn'
const RULE = `automation:${RULE_ID}` as const
const drain = () => inside(() => drainAdsSyncOnce(200))
const goLow = async (actor: string = RANK) => { await inside(() => stops.suppressCampaignBids('c', { actor: actor as never, reason: 'night' })); await drain() }
/** The job as it runs, with a watch that may act (its default is to tell: `its own switch` below): first the give-backs that are under way, then the look. */
const watch = async (opts: object = {}) => {
  const finished = await inside(() => finishGiveBacks())
  const r = await inside(() => runLowBidWatch({ mode: 'act', ...opts })); await drain()
  return { ...r, findings: [...finished.findings, ...r.findings] }
}
const rule = (over: object = {}) => inside(() => db().automationRule.create({ data: { id: RULE_ID, name: 'Test rule', domain: 'advertising', trigger: 'SCHEDULE', enabled: true, dryRun: false, autonomyLevel: 'AUTO', actions: [{ type: 'dayparting_apply', timezone: 'UTC', campaignIds: ['c'], windows: ALL_DAY('pause') }], ...over } as never }))
const ALL_DAY = (adj: string) => [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '00:00', end: '00:00', adj }))
const LOW = { g: [2, 40], t1: [2, 35], t2: [2, 60] }
const FREE = { stop: 'none', by: null, g: [40, null], t1: [35, null], t2: [60, null] }
const FULL = { g: 40, t1: 35, t2: 60 }
const FLOORED = { g: 2, t1: 2, t2: 2 }

vi.setConfig({ testTimeout: 60_000 })
beforeAll(openWorld, 180_000)
afterAll(closeWorld, 30_000)
beforeEach(async () => { vi.unstubAllEnvs(); vi.stubEnv('NEXUS_ENABLE_RANK_DEFEND', '1'); vi.stubEnv('NEXUS_BUDGET_ENFORCE_APPLY', '1'); await resetWorld(); notices.length = 0; dial.halted = false; dial.autonomy = 'AUTO'; stock.verdict = 'pause'; stock.products = 1 })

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
    expect(notices).toMatchObject([{ type: 'ads_low_bids_open', body: expect.stringContaining('Test campaign') }])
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

  it('refused: a few questions to the gate (one when it is the whole campaign\'s), no write per bid, and the stop stays whole', async () => {
    await goLow(RULE); await hoursPass()
    for (const [deniedAt, questions] of [['owner_locked', 3], ['campaign_allowlist', 1]] as const) {
      world.gate = () => denied(deniedAt)
      world.asked = 0
      const rows = await inside(() => db().outboundSyncQueue.count())
      expect((await watch()).findings).toMatchObject([{ outcome: 'given-back', writes: 0, waits: expect.stringContaining(deniedAt) }])
      expect(world.asked).toBe(questions)
      expect(await inside(() => db().outboundSyncQueue.count())).toBe(rows)
      expect(await nexus()).toEqual({ ...LOW, stop: 'on', by: RULE })
    }
  })

  it('a leftover of an hourly plan on a live campaign is a person\'s to give back: told, not touched', async () => {
    await goLow(); await hoursPass()
    expect((await watch()).findings).toMatchObject([{ outcome: 'told', why: expect.stringContaining('no plan or schedule holds it any more') }])
    expect(atAmazon()).toEqual(FLOORED)
    // It opens the list where these bids stand.
    expect(notices).toMatchObject([{ type: 'ads_low_bids_stuck', href: '/marketing/ads/rules-automation/bid?view=keywords&show=low' }])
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
    // A raise that was in the queue when the stop came, or that Amazon took from somebody else: in a stop nothing automatic queues one any more.
    await inside(() => db().adTarget.update({ where: { id: 't1' }, data: { bidCents: 20 } })); world.amazon.set('X-t1', 20)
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

  it('a person gave the campaign\'s bids back a moment before the bids went low, or since: told, and no mark comes back over it', async () => {
    const BUDGET = 'automation:budget-manager-cron'
    for (const restore of ['before', 'since'] as const) {
      await resetWorld(); notices.length = 0
      const low = async () => { for (const [id, was] of [['t1', 35], ['t2', 60]] as const) await inside(() => db().adTarget.update({ where: { id }, data: { bidCents: 2, suppressedFromBidCents: was } })) }
      const wrote = (entityId: string, from: number, to: number, actor: string, minutesAgo: number) => inside(() => db().adMutation.create({ data: { entityType: 'AD_TARGET', entityId, field: 'bid', previousValue: String(from), intendedValue: String(to), state: 'APPLIED', actor, idempotencyKey: `${entityId}-${restore}-${minutesAgo}`, createdAt: new Date(Date.now() - minutesAgo * 60_000) } as never }))
      await low(); await wrote('t1', 35, 2, BUDGET, 180); await wrote('t2', 60, 2, BUDGET, 180)
      await inside(() => db().advertisingActionLog.create({ data: { userId: 'user:u-1', actionType: 'AD_BID_UPDATE', entityType: 'AD_GROUP', entityId: 'g', payloadBefore: { defaultBidCents: 2 }, payloadAfter: { defaultBidCents: 40, gaveBack: true }, createdAt: new Date(Date.now() - (restore === 'before' ? 200 : 90) * 60_000) } as never }))
      expect((await watch()).findings).toMatchObject([{ outcome: 'told', bids: 2, writes: 0, why: expect.stringMatching(/lowered these bids together .*, and a person gave the campaign's bids back/) }])
      expect((await nexus()).stop).toBe('none')
      // Nobody gave them back near that time: the mark is put back as before.
      await inside(() => db().advertisingActionLog.updateMany({ where: { userId: 'user:u-1' }, data: { createdAt: new Date(Date.now() - 300 * 60_000) } }))
      expect((await watch()).findings).toMatchObject([{ outcome: 'mark-repaired' }])
    }
  })

  it('bids born low with a planned bid (a build that waits for its start) are no stop: nothing is marked or raised', async () => {
    await inside(() => db().adTarget.update({ where: { id: 't1' }, data: { bidCents: 2, suppressedFromBidCents: 35 } }))
    expect((await watch()).findings).toEqual([])
    expect((await nexus()).stop).toBe('none')
  })
})

describe('a low bid whose campaign is not stopped', () => {
  const BRAIN = 'automation:bid-brain'
  const sent = () => world.sent.length
  const bids = () => Object.fromEntries(world.amazon)

  it('one keyword the bid brain stopped, the brain off: that one is told, the other eleven bids stay up, no mark', async () => {
    await moreKeywords()
    await inside(() => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents: 2 }, actor: BRAIN as never, force: true, applyImmediately: true })); await drain()
    await inside(() => db().adTarget.update({ where: { id: 't1' }, data: { suppressedFromBidCents: 35 } }))
    const before = bids()
    for (let i = 0; i < 3; i++) {
      await hoursPass()
      expect((await watch()).findings).toMatchObject([{ outcome: 'told', bids: 1, writes: 0, why: expect.stringContaining('"kw t1" (€0.02, before €0.35)') }])
    }
    // In the money of the campaign.
    const c = (await inside(() => db().campaign.findFirst({ where: { adGroups: { some: { targets: { some: { id: 't1' } } } } }, select: { id: true, dailyBudgetCurrency: true } })))!
    await inside(() => db().campaign.update({ where: { id: c.id }, data: { dailyBudgetCurrency: 'GBP' } })); await hoursPass()
    expect((await watch()).findings).toMatchObject([{ outcome: 'told', why: expect.stringContaining('"kw t1" (£0.02, before £0.35)') }])
    await inside(() => db().campaign.update({ where: { id: c.id }, data: { dailyBudgetCurrency: c.dailyBudgetCurrency } }))
    expect(bids()).toEqual(before)
    expect((await nexus()).stop).toBe('none')
  })

  it('the one bid left over from a stop that was lifted comes back alone; nothing else moves', async () => {
    await goLow('user:u-1')
    world.refuses.set('X-t2', 'amazon_rejected: [{"errorType":"entityNotFoundError"}]')
    await inside(() => stops.restoreCampaignBids('c', { actor: 'user:u-1', manual: true })); await drain()
    // Closed without it, as after a keyword that was gone for a while.
    await inside(() => db().campaign.update({ where: { id: 'c' }, data: { bidsGiveBackAt: null, bidsGiveBackBy: null } }))
    await inside(() => db().adTarget.update({ where: { id: 't2' }, data: { orphanedAt: null, orphanReason: null } }))
    world.refuses.clear(); await hoursPass(7); world.sent = []
    expect((await watch()).findings).toMatchObject([{ outcome: 'given-back-alone', bids: 1, writes: 1 }])
    expect(world.sent).toEqual([{ id: 'X-t2', cents: 60 }])
    expect(await nexus()).toEqual(FREE)
    expect((await watch()).findings).toEqual([])
  })

  it('Amazon refuses its old bid for good: told by name with the reason, and not asked again', async () => {
    await goLow('user:u-1')
    world.refuses.set('X-t2', 'amazon_rejected: [{"errorType":"entityStateError","errorValue":{"entityStateError":{"message":"Archived entity cannot be modified"}}}]')
    for (let i = 0; i < 2; i++) { await inside(() => stops.restoreCampaignBids('c', { actor: 'user:u-1', manual: true })); await drain(); if (!i) await later(7) }
    await inside(async () => {
      await db().campaign.update({ where: { id: 'c' }, data: { bidsGiveBackAt: null, bidsGiveBackBy: null } })
      for (const m of await db().adMutation.findMany({ where: { intendedValue: '2' }, select: { id: true, createdAt: true } })) await db().adMutation.update({ where: { id: m.id }, data: { createdAt: new Date(m.createdAt.getTime() - 9 * 3_600_000) } })
    })
    world.calls = []
    expect((await watch()).findings).toMatchObject([{ outcome: 'told', bids: 1, why: expect.stringMatching(/"kw t2".*Amazon refuses its old bid: Archived entity cannot be modified/) }])
    expect(world.calls).toEqual([])
  })

  it('some bids of a campaign low together are no proof of a stop of the whole campaign: no mark, nobody else goes low', async () => {
    await moreKeywords()
    // Four of twelve: a run cut off long ago, or a rule that lowered a few keywords.
    for (const id of ['t1', 't2', 't3', 't4']) await inside(async () => updateAdTargetWithSync({ adTargetId: id, patch: { bidCents: 2 }, actor: RULE as never, force: true, applyImmediately: true, remember: { suppressedFromBidCents: (await db().adTarget.findUniqueOrThrow({ where: { id } })).bidCents } }))
    await drain(); await rule(); await hoursPass()
    const n = sent()
    expect((await watch()).findings).toMatchObject([{ outcome: 'told', bids: 4 }])
    expect(sent()).toBe(n)
    expect((await nexus()).stop).toBe('none')
  })
})

describe('nothing is written where nothing serves', () => {
  it('a paused campaign and an archived keyword: not raised, not lowered; the rest comes back with the campaign', async () => {
    await goLow(RULE) // the rule does not exist: its stop is to be given back
    await inside(async () => { await db().campaign.update({ where: { id: 'c' }, data: { status: 'PAUSED' } }); await db().adTarget.update({ where: { id: 't1' }, data: { status: 'ARCHIVED' } }) })
    await hoursPass(); world.calls = []
    expect((await watch()).findings).toEqual([])
    expect((await inside(() => finishGiveBacks())).findings).toEqual([])
    await inside(() => db().campaign.update({ where: { id: 'c' }, data: { status: 'ENABLED' } }))
    expect((await watch()).findings).toMatchObject([{ outcome: 'given-back', writes: 2 }])
    expect(world.calls.sort()).toEqual(['X-g', 'X-t2'])
  })
})

describe('a stop whose engine does not run', () => {
  const NAMES: Array<[string, string, () => void]> = [
    ['automation:rank-defend-s', 'the hourly bid plans do not run on this server', () => vi.stubEnv('NEXUS_ENABLE_RANK_DEFEND', '0')],
    ['automation:budget-manager-cron', 'budget enforcement only watches', () => vi.stubEnv('NEXUS_BUDGET_ENFORCE_APPLY', '0')],
    ['automation:old-engine', 'nothing in Nexus runs under that name', () => undefined],
    ['automation:bid-brain', 'the bid brain does not run this campaign any more', () => undefined],
  ]
  for (const [by, why, off] of NAMES) {
    it(`${by}: told, once per look, and no bid moves`, async () => {
      if (by === RANK) await inside(() => db().adSchedule.create({ data: { id: 's', campaignId: 'c', name: 's', enabled: true, timezone: 'UTC', windows: [], defaultTargetKey: 'min' } as never }))
      await goLow(by); await hoursPass()
      off()
      expect((await watch()).findings).toMatchObject([{ outcome: 'told', bids: 3, writes: 0, why: expect.stringContaining(why) }])
      expect(notices).toMatchObject([{ type: 'ads_low_bids_stuck', body: expect.stringContaining('3 bids') }])
      expect(atAmazon()).toEqual(FLOORED)
    })
  }

  it('while its engine runs, nothing is told', async () => {
    await goLow('automation:budget-manager-cron'); await hoursPass()
    expect((await watch()).findings).toEqual([])
  })
})

describe('an owner that is gone, with another stop beside it', () => {
  it('the other stop holds the campaign from then on; no bid moves', async () => {
    await goLow(RULE)
    await inside(() => stops.suppressCampaignBids('c', { actor: 'user:u-1', manual: true })); await drain(); await hoursPass()
    expect((await watch()).findings).toMatchObject([{ outcome: 'mark-repaired', bids: 0, why: expect.stringContaining('the stop is theirs now') }])
    expect(await nexus()).toEqual({ ...LOW, stop: 'on', by: 'user:u-1' })
    expect((await watch()).findings).toEqual([])
  })
})

describe('an ad group stopped on its own', () => {
  it('a keyword added since comes down, and a refused give-back is asked again', async () => {
    const BUDGET = 'automation:budget-manager-cron' as const
    const age = () => inside(async () => { const g = await db().adGroup.findUniqueOrThrow({ where: { id: 'g' } }); const old = new Date(Date.now() - 3_600_000); await db().adGroup.update({ where: { id: 'g' }, data: { bidsSuppressedAt: g.bidsSuppressedAt ? old : null, bidsGiveBackAt: g.bidsGiveBackAt ? old : null } }) })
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
  it('tells unless it is set to act: looks and tells, writes nothing; off: does nothing', async () => {
    await goLow(RULE); await hoursPass()
    const sent = world.sent.length
    expect((await watch({ mode: 'tell' })).findings).toMatchObject([{ outcome: 'given-back', writes: 0, waits: expect.stringContaining('only tells') }])
    expect(await watch({ mode: 'off' })).toMatchObject({ stops: 0, findings: [] })
    expect(world.sent).toHaveLength(sent)
    expect([lowBidWatchMode('act'), lowBidWatchMode(undefined)]).toEqual(['act', 'tell'])
    expect([lowBidWatchMode(''), lowBidWatchMode('OFF'), lowBidWatchMode(' tell '), lowBidWatchMode('yes')]).toEqual(['tell', 'off', 'tell', 'tell'])
  })

  const twelve = async (over: () => Promise<unknown>) => { await moreKeywords(); await over(); await hoursPass() }
  const CASES: Array<[string, () => Promise<unknown>]> = [
    ['the owner is gone', () => goLow(RULE)],
    ['bids above the stop', async () => { await rule(); await goLow(RULE); await inside(() => db().adTarget.updateMany({ where: { id: { in: ['t2', 't5'] } }, data: { bidCents: 60 } })) }],
    ['an ad group stopped on its own, with a new keyword', async () => { await inside(() => stops.suppressAdGroupBids('g', { actor: 'automation:budget-manager-cron' })); await drain(); await inside(() => db().adTarget.update({ where: { id: 't3' }, data: { bidCents: 50 } })) }],
    ['the mark is lost', async () => { await goLow(); await inside(() => db().campaign.update({ where: { id: 'c' }, data: { bidsSuppressedAt: null, bidsSuppressedBy: null, bidsSuppressedFloorCents: null } })) }],
    ['one bid refused for itself', async () => { await goLow(RULE); world.gate = (ask) => (ask.isSuppression || ask.intendedValueCents !== 60 ? OPEN : denied('owner_locked')) }],
  ]
  it('a give-back that is under way is not the watch\'s: it finds nothing there, and the finishing counts what is left', async () => {
    await goLow(); await inside(() => stops.restoreCampaignBids('c', { actor: RANK }))
    world.gate = (ask) => (ask.isSuppression || ask.intendedValueCents !== 60 ? OPEN : denied('owner_locked'))
    await drain(); await hoursPass()
    for (const mode of ['tell', 'act'] as const) expect((await inside(() => runLowBidWatch({ mode }))).findings).toEqual([])
    expect((await inside(() => finishGiveBacks())).findings).toMatchObject([{ outcome: 'asked-again', bids: 1, writes: 0, waits: expect.stringContaining('owner_locked') }])
  })

  for (const [what, make] of CASES) {
    it(`tell says exactly what act then does — ${what}`, async () => {
      await twelve(make)
      const all = () => inside(async () => JSON.stringify([await db().campaign.findMany(), await db().adGroup.findMany(), await db().adTarget.findMany({ orderBy: { id: 'asc' } }), await db().outboundSyncQueue.count(), await db().adMutation.count(), await db().advertisingActionLog.count(), await db().bidHold.count()], (_k, v) => (typeof v === 'bigint' ? String(v) : v)))
      const before = await all()
      const told = await inside(() => runLowBidWatch({ mode: 'tell' }))
      expect(await all()).toBe(before)
      const list = (f: typeof told.findings) => f.map((x) => ({ campaign: x.name, does: x.outcome, bids: x.bids, why: x.why }))
      const acted = await watch()
      expect(told.findings.length).toBeGreaterThan(0)
      expect(list(acted.findings)).toEqual(list(told.findings))
      expect(acted.findings.reduce((s, f) => s + f.writes, 0)).toBe(told.findings.filter((f) => f.outcome !== 'told' && f.outcome !== 'mark-repaired').reduce((s, f) => s + f.bids, 0))
    })
  }
})

describe('the anomaly breaker', () => {
  it('a give-back of a long campaign is spread over runs, so an hour of them stays far below the limit that halts all ads automation', async () => {
    const limits = breakerLimits()
    for (const by of ['automation:low-bid-watch', 'automation:low-bid-finish']) {
      const bucket = engineForActor(by)!
      expect(runLimit(bucket) * 4, by).toBeLessThan(limits[bucket]) // four runs an hour
    }
    // The same with a small limit: a run may write a tenth of it.
    vi.stubEnv('NEXUS_ADS_ENGINE_CAPS', JSON.stringify({ 'low-bid-watch': { breakerPerHour: 60 }, 'low-bid-finish': { breakerPerHour: 200 } }))
    const per = runLimit('low-bid-watch')
    await inside(() => db().adTarget.createMany({ data: Array.from({ length: per + 10 }, (_, k) => ({ id: `l${k}`, adGroupId: 'g', kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: `long ${k}`, externalTargetId: `X-l${k}`, bidCents: 2, suppressedFromBidCents: 50 })) as never }))
    await goLow(RULE); await hoursPass()
    const first = (await watch()).findings
    expect(first).toMatchObject([{ outcome: 'given-back', bids: per + 13, writes: per, waits: '13 more in the next runs' }])
    expect((await nexus()).stop).toBe('lifting')
    await inside(() => db().campaign.update({ where: { id: 'c' }, data: { bidsGiveBackAt: new Date(Date.now() - 3_600_000) } }))
    expect((await watch()).findings).toMatchObject([{ outcome: 'asked-again', writes: 13 }])
    expect((await nexus()).stop).toBe('none')
    expect([...world.amazon.values()].filter((b) => b === 2)).toEqual([])
  })

  it('a refused way back of an hour\'s bids is asked again under the same limit per run', async () => {
    vi.stubEnv('NEXUS_ADS_ENGINE_CAPS', JSON.stringify({ 'low-bid-finish': { breakerPerHour: 20 } }))
    expect(runLimit('low-bid-finish')).toBe(2)
    await inside(async () => {
      for (const [id, base] of [['t1', 35], ['t2', 60]] as const) await db().adTarget.update({ where: { id }, data: { bidCents: base + 10, baseBidFromCents: base } })
      await db().adGroup.update({ where: { id: 'g' }, data: { defaultBidCents: 50, baseBidFromCents: 40 } })
      for (const [entityType, entityId, bid] of [['AD_GROUP', 'g', 40], ['AD_TARGET', 't1', 35], ['AD_TARGET', 't2', 60]] as const) await db().adMutation.create({ data: { entityType, entityId, field: entityType === 'AD_GROUP' ? 'defaultBid' : 'bid', previousValue: String(bid + 10), intendedValue: String(bid), state: 'FAILED', actor: RULE, idempotencyKey: `back-${entityId}`, createdAt: new Date(Date.now() - 7 * 3_600_000) } as never })
    })
    world.amazon.set('X-g', 50); world.amazon.set('X-t1', 45); world.amazon.set('X-t2', 70)
    expect((await watch()).findings).toMatchObject([{ outcome: 'asked-again', bids: 3, writes: 2, waits: expect.stringContaining('next runs') }])
  })

  it('never brings the last hour above half of its limit, whoever wrote the rest; and finishing is not held up by what another engine wrote', async () => {
    const wrote = (userId: string, n: number) => inside(() => db().advertisingActionLog.createMany({ data: Array.from({ length: n }, () => ({ userId, actionType: 'AD_BID_UPDATE', entityType: 'AD_TARGET', entityId: 'x', payloadBefore: {}, payloadAfter: {} })) as never }))
    const half = (key: 'low-bid-watch' | 'low-bid-finish') => Math.floor(breakerLimits()[key] / 2)
    await goLow(RULE); await hoursPass()
    await wrote('automation:low-bid-watch', half('low-bid-watch') - 1)
    expect((await watch()).findings).toMatchObject([{ outcome: 'given-back', writes: 1 }])
    const liftedHourAgo = () => inside(() => db().campaign.update({ where: { id: 'c' }, data: { bidsGiveBackAt: new Date(Date.now() - 3_600_000) } }))
    await liftedHourAgo(); await wrote('automation:low-bid-finish', half('low-bid-finish') - 1)
    expect((await watch()).findings).toMatchObject([{ outcome: 'asked-again', bids: 2, writes: 1 }])
    // The first way back of a bid does not fill the hour (stop-writes-count.ts); any other write does.
    await liftedHourAgo(); await wrote('automation:low-bid-finish', 1)
    expect((await watch()).findings).toMatchObject([{ outcome: 'asked-again', bids: 1, writes: 0, waits: expect.stringContaining('next runs') }])
    await inside(() => db().advertisingActionLog.updateMany({ data: { createdAt: new Date(Date.now() - 2 * 3_600_000) } }))
    expect((await watch()).findings).toMatchObject([{ outcome: 'asked-again', writes: 1 }])
    expect(atAmazon()).toEqual(FULL)
  })
})
