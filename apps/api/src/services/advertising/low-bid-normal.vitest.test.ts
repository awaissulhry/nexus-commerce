/**
 * One answer to "what is the normal bid?" (normal-bid.ts), and everybody who works from a bid asks it: a person's change in
 * a low hour, the rules, a price that moved, a copy of a campaign, the engine outside Nexus. The real services, queue and
 * worker on PGlite; Amazon is a map (test-support/low-bid-world.ts).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { HALTED, OPEN, amazonMock, atAmazon, closeWorld, db, dbMock, destinationMock, gateMock, inside, nexus, openWorld, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'

vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('../outbound-destination.js', (original) => destinationMock(original as never))
vi.mock('./ads-write-gate.js', (original) => gateMock(original as never))
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async () => 0) }))

const { normalBidCents, normalDefaultBidCents, isHeldLow, isStopped, shownBid } = await import('./normal-bid.js')
const stops = await import('./ads-bid-suppression.service.js')
const { updateAdGroupWithSync, updateAdTargetWithSync, bulkUpdateAdTargetBids } = await import('./ads-mutation.service.js')
const { rollbackByActionLogId, previewRollbackOfAction } = await import('./rollback.service.js')
const { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js')
const { ACTION_HANDLERS } = await import('../automation-rule.service.js') as unknown as { ACTION_HANDLERS: Record<string, (a: object, c: object, m: object) => Promise<{ ok: boolean; output?: Record<string, unknown> }>> }
await import('./automation-action-handlers.js')
const { loadSourceCampaigns } = await import('./ads-blueprint.service.js')
const { getBidContexts } = await import('./bidding-bridge.service.js')

const RANK = 'automation:rank-defend-plan1' as const
const drain = () => inside(() => drainAdsSyncOnce(200))
const goLow = async () => { await inside(() => stops.suppressCampaignBids('c', { actor: RANK, reason: 'night' })); await drain(); world.sent = [] }
const giveBack = async () => { await inside(() => stops.restoreCampaignBids('c', { actor: RANK, reason: 'day' })); await drain() }
const person = { actor: 'user:u-1', manual: true, askGate: true } as const
const rows = () => inside(() => db().outboundSyncQueue.count())

vi.setConfig({ testTimeout: 60_000 })
beforeAll(openWorld, 180_000)
afterAll(closeWorld, 30_000)
beforeEach(resetWorld)

describe('the normal bid (pure)', () => {
  it('the hour\'s baseline, else the bid before the stop, else the bid now', () => {
    expect(normalBidCents({ bidCents: 40 })).toBe(40)
    expect(normalBidCents({ bidCents: 2, suppressedFromBidCents: 35 })).toBe(35)
    expect(normalBidCents({ bidCents: 42, baseBidFromCents: 35 })).toBe(35)
    expect(normalBidCents({ bidCents: 2, suppressedFromBidCents: 42, baseBidFromCents: 35 })).toBe(35)
    // Back already, or a person chose 2 cents: the memory says nothing more.
    expect(normalBidCents({ bidCents: 50, suppressedFromBidCents: 35 })).toBe(50)
    expect(normalDefaultBidCents({ defaultBidCents: 2, suppressedFromBidCents: 40 })).toBe(40)
    expect([isHeldLow({ bidCents: 2, suppressedFromBidCents: 35 }), isHeldLow({ bidCents: 35, suppressedFromBidCents: 35 }), isHeldLow({ bidCents: 2, suppressedFromBidCents: null })]).toEqual([true, false, false])
    expect(shownBid({ bidCents: 2, suppressedFromBidCents: 35 })).toEqual({ bidCents: 35, lowNowCents: 2 })
    expect(shownBid({ bidCents: 35 })).toEqual({ bidCents: 35 })
    expect([isStopped({ bidsSuppressedAt: new Date() }), isStopped({ bidsSuppressedAt: new Date(), bidsGiveBackAt: new Date() }), isStopped({})]).toEqual([true, false, false])
  })
})

describe('a person changes a bid while a stop holds it low', () => {
  it('it is the normal bid: kept now, nothing sent, and it comes back when the stop ends', async () => {
    await goLow()
    const queued = await rows()
    expect(await inside(() => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents: 42 }, ...person }))).toMatchObject({ ok: true, outboundQueueId: null, error: null, keptForAfterStop: { bidCents: 42, nowCents: 2 } })
    expect(await inside(() => updateAdGroupWithSync({ adGroupId: 'g', patch: { defaultBidCents: 44 }, ...person }))).toMatchObject({ ok: true, keptForAfterStop: { bidCents: 44, nowCents: 2 } })
    expect(await inside(() => bulkUpdateAdTargetBids({ entries: [{ adTargetId: 't2', bidCents: 55 }], ...person }))).toMatchObject({ applied: 1, skipped: 0 })
    expect(await rows()).toBe(queued)
    await drain()
    expect(world.sent).toEqual([])
    expect(await nexus()).toMatchObject({ stop: 'on', g: [2, 44], t1: [2, 42], t2: [2, 55] })
    await giveBack()
    expect(atAmazon()).toEqual({ g: 44, t1: 42, t2: 55 })
    expect(await nexus()).toMatchObject({ stop: 'none', g: [44, null], t1: [42, null], t2: [55, null] })
  })

  it('Undo of it puts the bid before the stop back in the memory; nothing is sent either', async () => {
    await goLow()
    const r = await inside(() => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents: 42 }, ...person }))
    expect(await inside(() => previewRollbackOfAction(r.actionLogId!))).toMatchObject({ eligible: true })
    expect(await inside(() => rollbackByActionLogId({ actionLogId: r.actionLogId!, actor: 'user:u-1', reason: 'undo', manual: true, onlyIfStillStands: true }))).toMatchObject({ reversed: 1 })
    expect((await nexus()).t1).toEqual([2, 35])
    expect(world.sent).toEqual([])
  })

  it('a pause with a bid: the pause goes now, the bid waits', async () => {
    await goLow()
    expect(await inside(() => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents: 42, status: 'PAUSED' }, ...person }))).toMatchObject({ ok: true, outboundQueueId: expect.any(String), keptForAfterStop: { bidCents: 42 } })
    await drain()
    expect(world.sent).toEqual([])
    const t = await inside(() => db().adTarget.findUniqueOrThrow({ where: { id: 't1' } }))
    expect([t.status, t.bidCents, t.suppressedFromBidCents]).toEqual(['PAUSED', 2, 42])
  })

  it('his own limits still ask him, and a bid on its way back goes as any other', async () => {
    await goLow()
    await inside(() => db().campaign.update({ where: { id: 'c' }, data: { maxBidCents: 60 } }))
    expect(await inside(() => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents: 90 }, ...person }))).toMatchObject({ ok: false, needsConfirmation: { limits: [{ limit: 'entity_bounds' }] } })
    expect((await nexus()).t1).toEqual([2, 35])
    await inside(() => stops.restoreCampaignBids('c', { actor: RANK }))
    expect(await inside(() => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents: 42 }, ...person, applyImmediately: true }))).toMatchObject({ ok: true, outboundQueueId: expect.any(String) })
    await drain()
    expect(world.amazon.get('X-t1')).toBe(42)
    expect((await nexus()).t1).toEqual([42, null])
  })

  it('without a stop, and in an hour with a ±% bid: sent now, and in that hour it is the bid the hour gives back', async () => {
    await inside(() => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents: 42 }, ...person, applyImmediately: true })); await drain()
    expect(world.amazon.get('X-t1')).toBe(42)
    await inside(() => stops.applyBaseBidDelta('c', 50, { actor: RANK })); await drain()
    expect(world.amazon.get('X-t1')).toBe(63)
    await inside(() => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents: 50 }, ...person, applyImmediately: true })); await drain()
    await inside(() => stops.revertBaseBidDelta('c', { actor: RANK })); await drain()
    expect(world.amazon.get('X-t1')).toBe(50)
  })
})

describe('rules in a low hour', () => {
  const meta = { ruleId: 'r1', dryRun: false }
  const run = (type: string, action: object, context: object = {}) => inside(() => ACTION_HANDLERS[type]!({ type, ...action }, context, meta))
  it('"bid down 20 %" does not raise 2 cents to 5, "bid up", "defend rank" and "to the floor" wait: each says why', async () => {
    await goLow()
    for (const r of [
      await run('bid_down', { percent: 20 }, { adTarget: { id: 't1' } }), await run('bid_up', { percent: 20 }, { adTarget: { id: 't1' } }),
      await run('bid_down', { percent: 20, target: 'ad_group' }, { adGroup: { id: 'g' } }), await run('bid_up', { percent: 20, target: 'ad_group' }, { adGroup: { id: 'g' } }),
      await run('lower_bid_to_floor', { adTargetId: 't1' }), await run('raise_bids_for_rank_defense', { campaignId: 'c' }),
    ]) expect(r).toMatchObject({ ok: true, output: { skipped: 'held-low', why: expect.stringContaining('held low for now (2¢') } })
    await drain()
    expect(world.sent).toEqual([])
    await giveBack()
    expect(atAmazon()).toEqual({ g: 40, t1: 35, t2: 60 })
    expect(await run('bid_down', { percent: 20 }, { adTarget: { id: 't1' } })).toMatchObject({ ok: true, output: { newBidCents: 28 } })
  })

  it('a price that moved scales the bid that comes back, and nothing is sent in the low hour', async () => {
    await goLow()
    expect(await run('scale_bids_for_price_change', { campaignId: 'c', oldPriceEur: 100, newPriceEur: 60 })).toMatchObject({ ok: true, output: { scaled: 2, sentWhenTheStopEnds: 2 } })
    await drain()
    expect(world.sent).toEqual([])
    expect(await nexus()).toMatchObject({ t1: [2, 21], t2: [2, 36] })
    await giveBack()
    expect(atAmazon()).toEqual({ g: 40, t1: 21, t2: 36 })
  })
})

describe('copies and other engines', () => {
  it('a copy plans the normal bids; the playbook capture still gets both numbers', async () => {
    await goLow()
    const [copy] = (await inside(() => loadSourceCampaigns({ campaignIds: ['c'] }))).campaigns
    expect(copy!.adGroups[0]).toMatchObject({ defaultBidCents: 40 })
    expect(copy!.adGroups[0]!.targets.map((t) => t.bidCents).sort()).toEqual([35, 60])
    const [captured] = (await inside(() => loadSourceCampaigns({ campaignIds: ['c'], withFloorMemory: true }))).campaigns
    expect(captured!.adGroups[0]).toMatchObject({ defaultBidCents: 2, suppressedFromBidCents: 40 })
  })

  it('the engine outside Nexus gets no keyword a stop holds low, and gets it back after', async () => {
    await inside(async () => {
      await db().adTarget.updateMany({ data: { clicks: 10 } })
      await db().amazonAdsConnection.deleteMany({})
      await db().amazonAdsConnection.create({ data: { profileId: 'P-TEST', marketplace: 'IT', region: 'EU', isActive: true, accountLabel: 'Test' } as never })
    })
    const contexts = () => inside(() => getBidContexts({ marketplace: 'IT' }))
    expect(await contexts()).toHaveLength(2)
    await goLow()
    expect(await contexts()).toEqual([])
    world.gate = HALTED; await giveBack(); expect(await contexts()).toEqual([])
    world.gate = () => OPEN; await giveBack()
    expect((await contexts()).map((c) => c.currentBidMinor).sort()).toEqual([35, 60])
  })
})
