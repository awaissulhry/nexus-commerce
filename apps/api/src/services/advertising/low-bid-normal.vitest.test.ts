/**
 * One answer to "what is the normal bid?" (normal-bid.ts), and everybody who works from a bid asks it: a person's change in
 * a low hour, the rules, a price that moved, a copy of a campaign, the engine outside Nexus. The real services, queue and
 * worker on PGlite; Amazon is a map (test-support/low-bid-world.ts).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { HALTED, OPEN, amazonMock, atAmazon, closeWorld, db, dbMock, denied, destinationMock, gateMock, inside, nexus, openWorld, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'

vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('../outbound-destination.js', (original) => destinationMock(original as never))
vi.mock('./ads-write-gate.js', (original) => gateMock(original as never))
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async () => 0) }))

const { normalBidCents, normalDefaultBidCents, isHeldLow, isLifting, isStopped, shownBid } = await import('./normal-bid.js')
const stops = await import('./ads-bid-suppression.service.js')
const { updateAdGroupWithSync, updateAdTargetWithSync, bulkUpdateAdTargetBids } = await import('./ads-mutation.service.js')
const { rollbackByActionLogId, previewRollbackOfAction } = await import('./rollback.service.js')
const { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js')
const { ACTION_HANDLERS } = await import('../automation-rule.service.js') as unknown as { ACTION_HANDLERS: Record<string, (a: object, c: object, m: object) => Promise<{ ok: boolean; output?: Record<string, unknown> }>> }
await import('./automation-action-handlers.js')
const { loadSourceCampaigns } = await import('./ads-blueprint.service.js')
const { getBidContexts } = await import('./bidding-bridge.service.js')
const { detectKeywordConflicts } = await import('./keyword-conflicts.service.js')
const { getAccountKeywordContests } = await import('./ads-keyword-contests.service.js')
const { getKeywordTerm } = await import('./keyword-term.service.js')
const { buildPreview } = await import('./bulksheet/preview.js')
const { applyPlan } = await import('./bulksheet/apply.js')
const { applyHarvest } = await import('./ads-harvest.service.js')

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
    // A +20 % hour that was refused: the bid from before the hour stands, and that is no stop's bid. A stop on top of an hour is.
    expect([isHeldLow({ bidCents: 35, suppressedFromBidCents: 42, baseBidFromCents: 35 }), isHeldLow({ bidCents: 2, suppressedFromBidCents: 42, baseBidFromCents: 35 }), isHeldLow({ bidCents: 2, suppressedFromBidCents: 18, baseBidFromCents: 35 })]).toEqual([false, true, true])
    expect(shownBid({ bidCents: 2, suppressedFromBidCents: 35 })).toEqual({ bidCents: 35, lowNowCents: 2 })
    expect(shownBid({ bidCents: 35 })).toEqual({ bidCents: 35 })
    // The mark alone says that a stop is in force; what is left of an older lift beside it says nothing.
    const at = new Date()
    expect([{ bidsSuppressedAt: at }, { bidsSuppressedAt: at, bidsGiveBackAt: at }, { bidsGiveBackAt: at }, {}].map((m) => [isStopped(m), isLifting(m)])).toEqual([[true, false], [true, false], [false, true], [false, false]])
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

  it('a person\'s own limits still ask, and a bid on its way back goes as any other', async () => {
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

  it('a price that moved after an hour with +20 %: the bid from before that hour is scaled, not the hour\'s', async () => {
    await inside(() => stops.applyBaseBidDelta('c', 20, { actor: RANK })); await drain()
    await goLow()
    await run('scale_bids_for_price_change', { campaignId: 'c', oldPriceEur: 100, newPriceEur: 60 })
    await giveBack()
    await inside(() => stops.revertBaseBidDelta('c', { actor: RANK })); await drain()
    expect(atAmazon()).toEqual({ g: 40, t1: 21, t2: 36 })
  })
})

describe('what is listed, and what starts from a listed bid', () => {
  it('keyword clashes, the contest board and the keyword page say the normal bid at night', async () => {
    await goLow()
    // A rival of keyword one, not low: at 20 it bids less than the stopped 35, though more than the 2 in force now.
    await inside(async () => {
      await db().campaign.create({ data: { id: 'c2', name: 'Rival', type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'IT', status: 'ENABLED', externalCampaignId: 'X-c2', dailyBudget: '20.00', startDate: new Date('2026-01-01T00:00:00Z') } as never })
      await db().adGroup.create({ data: { id: 'g2', campaignId: 'c2', name: 'Rival group', externalAdGroupId: 'X-g2', defaultBidCents: 20 } as never })
      await db().adTarget.create({ data: { id: 't9', adGroupId: 'g2', kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: 'kw t1', externalTargetId: 'X-t9', bidCents: 20 } as never })
    })
    const clash = await inside(() => detectKeywordConflicts(db() as never, 'c'))
    expect(clash!.conflicts[0]!.contenders.map((c) => [c.campaignId, c.bidCents]).sort()).toEqual([['c', 35], ['c2', 20]])
    const board = await inside(() => getAccountKeywordContests({ marketplace: 'IT' }))
    expect(board.contests[0]!.contenders.map((c) => [c.campaignId, c.bidCents]).sort()).toEqual([['c', 35], ['c2', 20]])
    const page = await inside(() => getKeywordTerm({ market: 'IT', keyword: 'kw t1' } as never))
    expect(JSON.stringify(page)).toContain('"minBidCents":35,"maxBidCents":35')
  })

  it('a sheet: the day\'s file uploaded at night is no change, and a new bid in it waits for the stop\'s end', async () => {
    await goLow()
    const file = (bid: string) => inside(async () => {
      await db().importJobRow.deleteMany({}); await db().importJob.deleteMany({})
      const job = await db().importJob.create({ data: { jobName: 'sheet', source: 'upload', filename: 'sheet.xlsx', fileKind: 'xlsx', targetEntity: 'ads-bulksheet', columnMapping: {}, status: 'PENDING_PREVIEW', totalRows: 1 } as never })
      await db().importJobRow.create({ data: { jobId: job.id, rowIndex: 0, status: 'PENDING', parsedValues: { entity: 'Keyword', operation: 'Update', rowKey: '', baseline: '', values: { Product: 'Sponsored Products', Entity: 'Keyword', Operation: 'Update', 'Keyword ID': 'X-t1', Bid: bid } } } as never })
      return buildPreview(db() as never, job.id)
    })
    expect((await file('0.35')).rows[0]).toMatchObject({ status: 'UNCHANGED', diffs: [] })
    const changed = await file('0.42')
    expect(changed.rows[0]).toMatchObject({ status: 'UPDATE', diffs: [{ field: 'Bid', current: '0.35', next: '0.42' }] })
    expect(await inside(() => applyPlan(db() as never, 'job-1', changed.rows, { applyImmediately: true, strict: false, conflicts: 'skip', actor: 'user:u-1', manual: true } as never))).toMatchObject({ applied: 1 })
    await drain()
    expect(world.sent).toEqual([])
    expect((await nexus()).t1).toEqual([2, 42])
  })

  it('a harvested keyword that starts at "the ad group\'s bid" starts at the normal one', async () => {
    await goLow()
    // Found by an automatic campaign; it goes to the ad group that is low now.
    await inside(async () => {
      await db().campaign.create({ data: { id: 'auto', name: 'Automatic', type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'IT', status: 'ENABLED', externalCampaignId: 'X-auto', dailyBudget: '20.00', startDate: new Date('2026-01-01T00:00:00Z') } as never })
      await db().adGroup.create({ data: { id: 'g-auto', campaignId: 'auto', name: 'Automatic', externalAdGroupId: 'X-g-auto', targetingType: 'AUTO', defaultBidCents: 25 } as never })
    })
    world.gate = () => denied('campaign_allowlist') // the new keyword stays in Nexus: only its bid is asked here
    await inside(() => applyHarvest({
      graduations: [{ query: 'made up term', externalAdGroupId: 'X-g-auto', externalCampaignId: 'X-auto', clicks: 0, orders: 0, costCents: 0, salesCents: 0, impressions: 10 } as never],
      plan: { 'X-g-auto': { graduate: ['EXACT'], negate: [], bid: { mode: 'adGroupDefault' } } } as never, destinations: { EXACT: 'g' }, userId: 'user:u-1',
    }))
    expect((await inside(() => db().adTarget.findFirstOrThrow({ where: { expressionValue: 'made up term', isNegative: false } }))).bidCents).toBe(40)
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

describe('what a screen counts a percent from', () => {
  it('the budget canvas and the suggestions list hand out the normal bid while a stop holds it low, and the bid in force otherwise', async () => {
    const { getOntologyChildren } = await import('./ads-ontology.service.js')
    const { attachDecisionData } = await import('./ads-suggestions.service.js')
    const suggestion = { id: 's1', status: 'pending', entityType: 'AD_TARGET', entityId: 't1', entityName: 'kw t1', marketplace: 'IT', proposedAction: { type: 'bid_apply', op: 'incPct', value: 20 }, createdAt: new Date() }
    const read = () => inside(async () => ({
      group: (await getOntologyChildren({ parentType: 'campaign', parentId: 'c' })).children.map((c) => c.defaultBidCents),
      keywords: Object.fromEntries((await getOntologyChildren({ parentType: 'adgroup', parentId: 'g' })).children.map((c) => [c.id, c.bidCents])),
      suggestion: (await attachDecisionData([suggestion] as never[])).map((x) => { const y = x as unknown as { current: { bidCents?: number }; suggested: { bidCents?: number } }; return [y.current.bidCents, y.suggested.bidCents] }),
    }))
    const normal = { group: [40], keywords: { t1: 35, t2: 60 }, suggestion: [[35, 42]] }
    expect(await read()).toEqual(normal)
    await goLow()
    expect(await read()).toEqual(normal)
  })
})
