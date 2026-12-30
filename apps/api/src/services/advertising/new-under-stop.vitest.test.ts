/**
 * A keyword, a target or an ad group that is made while a stop holds its campaign or its ad group starts at the stop's low bid; its own bid is remembered and
 * goes out when the stop ends. It used to go to Amazon with its own bid, and under a stop by hand it stayed there until the stop ended.
 * The real makers, stops, hourly job, queue and worker on PGlite; Amazon is a map (test-support/low-bid-world.ts). Made-up names and amounts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { OPEN, amazonMock, closeWorld, db, dbMock, denied, gateMock, hoursPass, inside, later, nexus, openWorld, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'

/** What Amazon was asked to make, in order, and what it says to it. */
const shop = vi.hoisted(() => ({ made: [] as Array<{ id: string; cents: number }>, refuses: null as string | null, meanwhile: null as (() => Promise<unknown>) | null, brain: false }))
vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('./ads-write-gate.js', (original) => gateMock(original as never))
vi.mock('./ads-api-client.js', async (original) => {
  const make = (kind: string) => async (_ctx: unknown, input: { bid?: number; defaultBid?: number }) => {
    const then = shop.meanwhile; shop.meanwhile = null; await then?.()
    if (shop.refuses) return { ok: false, mode: 'live', externalId: null, rawResponse: {}, error: shop.refuses }
    const cents = Math.round((input.bid ?? input.defaultBid ?? 0) * 100), externalId = `X-${kind}${shop.made.length + 1}`
    shop.made.push({ id: externalId, cents }); world.amazon.set(externalId, cents); return { ok: true, mode: 'live', externalId, rawResponse: {}, error: null }
  }
  return { ...(await amazonMock(original as never)), createKeyword: make('k'), createTarget: make('p'), createAdGroup: make('g'), createSdTarget: make('d'), createSbKeyword: make('b') }
})
vi.mock('./ads-profile-resolver.js', async (original) => ({ ...(await original<object>()), adsClientContextFor: async () => ({ profileId: 'P-TEST', region: 'EU' }) }))
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async () => 0) }))
vi.mock('./ads-engine-lock.js', async (original) => ({ ...(await original<object>()), guardLiveRun: async (_e: string, fn: () => Promise<unknown>) => ({ ran: true, value: await fn() }) }))
vi.mock('./ads-automation-state.service.js', async (original) => ({ ...(await original<object>()), getAutomationState: async () => ({ autonomy: 'AUTO', halted: false, degraded: false, haltReason: null }) }))
vi.mock('./bid-brain/live.js', async (original) => ({ ...(await original<object>()), brainOwnedCampaignIds: async (ids: string[]) => new Set(shop.brain ? ids : []) }))

const { runRankDefendCron } = await import('../../jobs/ad-rank-defend.job.js'), { runLowBidWatchOnce } = await import('../../jobs/ads-low-bid-watch.job.js'), { notifyAutomation } = await import('./ads-automation-notify.service.js'), { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js'), stops = await import('./ads-bid-suppression.service.js')
const { createAdGroupLocal, createKeywordLocal, createTargetLocal, pushExistingKeyword } = await import('./ads-create.service.js'), { applyPlan } = await import('./bulksheet/apply.js'), { buildPreview } = await import('./bulksheet/preview.js'), { writeHarvest } = await import('./harvest/write.js')

const drain = () => inside(() => drainAdsSyncOnce(200)), byHand = { actor: 'user:kim', manual: true, reason: 'test' } as const, KIM = { userId: 'user:kim', manual: true, requireAmazon: true } as const
/** The row in Nexus: its bid, what it remembers, and what Amazon has for it. */
const row = (id: string) => inside(async () => {
  const t = await db().adTarget.findUnique({ where: { id } }), g = t ? null : await db().adGroup.findUniqueOrThrow({ where: { id } }), ext = t?.externalTargetId ?? g?.externalAdGroupId ?? null
  return { bid: t?.bidCents ?? g!.defaultBidCents, low: (t ?? g)!.suppressedFromBidCents, amazon: ext ? world.amazon.get(ext) ?? null : null }
})
const hour = async (key: string) => { await inside(() => db().adSchedule.updateMany({ where: { campaignId: 'c' }, data: { defaultTargetKey: key } })); await inside(() => runRankDefendCron()); await drain() }
const campaignStop = (how: object) => ({ begin: async () => { await inside(() => stops.suppressCampaignBids('c', { reason: 'test', ...how } as never)); await drain() }, end: async () => { await inside(() => stops.restoreCampaignBids('c', { reason: 'test', ...how } as never)); await drain() } })
const HAND = campaignStop(byHand)
const KINDS = {
  'by hand': HAND, 'by the budget': campaignStop({ actor: 'automation:budget-manager' }), 'by the stock': campaignStop({ actor: 'automation:retail-guard' }),
  'of the ad group alone': { begin: async () => { await inside(() => stops.suppressAdGroupBids('g', { actor: 'automation:budget-manager', reason: 'test' })); await drain() }, end: async () => { await inside(() => stops.restoreAdGroupBids('g', { actor: 'automation:budget-manager', reason: 'test' })); await drain() } },
  'by a low hour of the plan': {
    begin: async () => {
      for (const [k, over] of [['hold', {}], ['min', { pause: true, floorBidCents: 2 }]] as const) await inside(() => db().rankTarget.create({ data: { key: k, name: k, placement: 'PLACEMENT_TOP', biasPct: 0, ...over } as never }))
      await inside(() => db().adSchedule.create({ data: { id: 's', campaignId: 'c', name: 's', enabled: true, timezone: 'UTC', windows: [], defaultTargetKey: 'hold' } as never })); await hour('min')
    }, end: () => hour('hold'),
  },
}
type Made = { id: string | null; keptForAfterStop?: { bidCents: number; nowCents: number } | null }
/** Everything that makes a bid at Amazon, at 45 cents. */
const MAKERS: Record<string, () => Promise<Made>> = {
  'a keyword by a person': () => inside(() => createKeywordLocal({ adGroupId: 'g', keywordText: 'new one', matchType: 'EXACT', bidEur: 0.45, ...KIM })),
  'a product target by a person': () => inside(() => createTargetLocal({ adGroupId: 'g', kind: 'PRODUCT', value: 'B000TEST01', bidEur: 0.45, ...KIM })),
  'a keyword by a rule': () => inside(() => createKeywordLocal({ adGroupId: 'g', keywordText: 'new one', matchType: 'EXACT', bidEur: 0.45, userId: 'automation:rule-1' })),
}
const making = Object.entries(MAKERS)

vi.setConfig({ testTimeout: 90_000 })
beforeAll(openWorld, 180_000)
afterAll(closeWorld, 30_000)
beforeEach(async () => { vi.mocked(notifyAutomation).mockClear(); await resetWorld(); Object.assign(shop, { made: [], refuses: null, meanwhile: null, brain: false }); world.gate = () => OPEN; await inside(async () => { await db().commandReceipt.deleteMany({}); await db().cronRun.deleteMany({}); await db().adSchedule.deleteMany({}) }) })

describe.each(Object.keys(KINDS) as Array<keyof typeof KINDS>)('a stop %s', (kind) => {
  it.each(making)('🔴 %s starts at the low bid, and its own bid goes out when the stop ends', async (_name, make) => {
    await KINDS[kind].begin(); const made = await make(); expect(made).toMatchObject({ id: expect.any(String), keptForAfterStop: { bidCents: 45, nowCents: 2 } })
    expect(shop.made.map((m) => m.cents)).toEqual([2]); expect(await row(made.id!)).toEqual({ bid: 2, low: 45, amazon: 2 }); await KINDS[kind].end(); expect(await row(made.id!)).toEqual({ bid: 45, low: null, amazon: 45 }); expect((await nexus()).stop).toBe('none')
  })
})
describe('what a stop holds, and what it does not', () => {
  it('🔴 a new ad group in a stopped campaign, and a keyword in it', async () => {
    await HAND.begin(); const g = await inside(() => createAdGroupLocal({ campaignId: 'c', name: 'Second', defaultBidEur: 0.5, ...KIM })), k = await inside(() => createKeywordLocal({ adGroupId: g.id!, keywordText: 'new one', matchType: 'BROAD', bidEur: 0.45, ...KIM }))
    expect(g).toMatchObject({ keptForAfterStop: { bidCents: 50, nowCents: 2 } }); expect(shop.made.map((m) => m.cents)).toEqual([2, 2]); await HAND.end(); expect([await row(g.id!), await row(k.id!)]).toEqual([{ bid: 50, low: null, amazon: 50 }, { bid: 45, low: null, amazon: 45 }])
  })
  it('🔴 an Excel file: said before the press for each line, and done', async () => {
    const look = () => inside(async () => {
      await db().importJobRow.deleteMany({}); await db().importJob.deleteMany({})
      const job = await db().importJob.create({ data: { jobName: 'sheet', source: 'upload', filename: 'sheet.xlsx', fileKind: 'xlsx', targetEntity: 'ads-bulksheet', columnMapping: {}, status: 'PENDING_PREVIEW', totalRows: 2 } as never })
      const values = [{ Entity: 'Keyword', 'Ad group ID': 'X-g', 'Keyword text': 'from a file', 'Match type': 'Exact', Bid: '0.45' }, { Entity: 'Ad group', 'Campaign ID': 'X-c', 'Ad group name': 'Third', 'Ad Group Default Bid': '0.50' }]
      for (const [rowIndex, v] of values.entries()) await db().importJobRow.create({ data: { jobId: job.id, rowIndex, status: 'PENDING', parsedValues: { entity: v.Entity, operation: 'Create', rowKey: '', baseline: '', values: { Product: 'Sponsored Products', Operation: 'Create', ...v } } } as never })
      return buildPreview(db() as never, job.id)
    })
    expect((await look()).rows.map((r) => [r.status, r.keptForAfterStop ?? null])).toEqual([['CREATE', null], ['CREATE', null]]); await HAND.begin(); const seen = await look()
    expect(seen.rows.map((r) => r.keptForAfterStop)).toEqual([{ bidCents: 45, nowCents: 2 }, { bidCents: 50, nowCents: 2 }])
    const out = await inside(() => applyPlan(db() as never, 'job-1', seen.rows, { applyImmediately: true, strict: false, conflicts: 'skip', actor: 'user:kim', manual: true } as never)); expect(shop.made.map((m) => m.cents)).toEqual([2, 2])
    expect(out.results.map((r) => r.message)).toEqual([expect.stringContaining('its own bid comes when the stop ends'), expect.stringContaining('its own bid comes when the stop ends')]); await HAND.end(); expect([...world.amazon].filter(([id]) => /X-[kg]\d/.test(id)).map(([, cents]) => cents)).toEqual([45, 50])
  })
  it('🔴 a harvest: into a stopped campaign it does not go at all, as before; into an ad group that is stopped alone it starts low', async () => {
    const harvest = (term: string) => inside(() => writeHarvest({ term, isAsin: false, match: 'EXACT', destAdGroupId: 'g', bidCents: 45, keywordTargetId: null, sources: [] } as never, { actor: 'automation:harvest', manual: false, reason: 'test' } as never))
    await HAND.begin(); expect(await harvest('one')).toMatchObject({ status: 'HELD', keyword: null }); await HAND.end(); await KINDS['of the ad group alone'].begin(); const out = await harvest('two')
    expect(shop.made.map((m) => m.cents)).toEqual([2]); expect(await row(out.keyword!.targetId!)).toEqual({ bid: 2, low: 45, amazon: 2 }); await KINDS['of the ad group alone'].end(); expect(await row(out.keyword!.targetId!)).toEqual({ bid: 45, low: null, amazon: 45 })
  })
  it('without a stop, and after it: its own bid at once', async () => {
    const one = await MAKERS['a keyword by a person']!(); expect(one.keptForAfterStop ?? null).toBeNull(); expect(await row(one.id!)).toEqual({ bid: 45, low: null, amazon: 45 })
    await HAND.begin(); await HAND.end(); const two = await MAKERS['a product target by a person']!(); expect(await row(two.id!)).toEqual({ bid: 45, low: null, amazon: 45 })
  })
  it('🔴 a stop at 9 cents: it starts at 9; an own bid of 5 cents is under it, stays 5 and is not remembered', async () => {
    await campaignStop({ ...byHand, floorCents: 9 }).begin(); const at = (word: string, bidEur: number) => inside(() => createKeywordLocal({ adGroupId: 'g', keywordText: word, matchType: 'EXACT', bidEur, ...KIM }))
    expect(await row((await at('one', 0.45)).id!)).toEqual({ bid: 9, low: 45, amazon: 9 }); expect(await row((await at('two', 0.05)).id!)).toEqual({ bid: 5, low: null, amazon: 5 })
  })
  it('Sponsored Brands and Display: as before, its own bid (a stop does not lower their bids, and would not bring this one back)', async () => {
    for (const adProduct of ['SPONSORED_BRANDS', 'SPONSORED_DISPLAY']) {
      await inside(() => db().campaign.update({ where: { id: 'c' }, data: { adProduct, costType: 'cpc', bidsSuppressedAt: new Date(), bidsSuppressedBy: 'automation:budget-manager', bidsSuppressedFloorCents: 2 } }))
      const k = await inside(() => createKeywordLocal({ adGroupId: 'g', keywordText: adProduct, matchType: 'EXACT', bidEur: 0.45, ...KIM })); expect(await row(k.id!)).toEqual({ bid: 45, low: null, amazon: 45 })
    }
  })
  it('🔴 Amazon refuses it: a person\'s leaves nothing behind, a rule\'s row is no high bid; sent again in the stop it starts low too', async () => {
    await HAND.begin(); shop.refuses = 'HTTP 400 INVALID_ARGUMENT keyword'; expect(await MAKERS['a keyword by a person']!()).toMatchObject({ id: null, ok: false }); expect(await inside(() => db().adTarget.count({ where: { expressionValue: 'new one' } }))).toBe(0)
    const made = await MAKERS['a keyword by a rule']!(); expect(await row(made.id!)).toEqual({ bid: 2, low: 45, amazon: null }); shop.refuses = null
    expect(await inside(() => pushExistingKeyword({ adTargetId: made.id!, userId: 'user:kim', manual: true }))).toMatchObject({ ok: true }); expect(await row(made.id!)).toEqual({ bid: 2, low: 45, amazon: 2 }); await HAND.end(); expect(await row(made.id!)).toEqual({ bid: 45, low: null, amazon: 45 })
  })
  it('🔴 a row of before the stop that Amazon never had, added again by a person in the stop', async () => {
    shop.refuses = 'HTTP 400 INVALID_ARGUMENT keyword'; const made = await MAKERS['a keyword by a rule']!(); shop.refuses = null; await HAND.begin(); const again = await inside(() => createKeywordLocal({ adGroupId: 'g', keywordText: 'new one', matchType: 'EXACT', bidEur: 0.55, ...KIM }))
    expect(again).toMatchObject({ id: made.id, keptForAfterStop: { bidCents: 55, nowCents: 2 } }); expect(await row(made.id!)).toEqual({ bid: 2, low: 55, amazon: 2 }); await HAND.end(); expect(await row(made.id!)).toEqual({ bid: 55, low: null, amazon: 55 })
  })
  it('a new ad group in an automatic campaign: as before, its own bid (Amazon makes four groups with it that nobody would remember)', async () => {
    await inside(() => db().campaign.update({ where: { id: 'c' }, data: { targetingType: 'AUTO' } })); await HAND.begin(); const g = await inside(() => createAdGroupLocal({ campaignId: 'c', name: 'Second', defaultBidEur: 0.5, ...KIM })); expect(await row(g.id!)).toEqual({ bid: 50, low: null, amazon: 50 })
  })
  it('a limit of the person is asked about the own bid, never about the low one', async () => {
    await HAND.begin(); const asked: unknown[] = []; world.gate = (ask) => { asked.push(ask.intendedValueCents); return denied('entity_bounds') }; expect(await MAKERS['a keyword by a person']!()).toMatchObject({ id: null }); expect(asked).toEqual([45]); expect(shop.made).toEqual([])
  })
  it('🔴 the stop ends while Amazon makes it: the own bid goes out; the stop begins meanwhile: it comes down', async () => {
    await HAND.begin(); shop.meanwhile = HAND.end; const one = await MAKERS['a keyword by a person']!(); await drain(); expect(await row(one.id!)).toEqual({ bid: 45, low: null, amazon: 45 })
    shop.meanwhile = HAND.begin; const two = await MAKERS['a product target by a person']!(); await drain(); expect(await row(two.id!)).toEqual({ bid: 2, low: 45, amazon: 2 }); await HAND.end(); expect(await row(two.id!)).toEqual({ bid: 45, low: null, amazon: 45 })
  })
  it('two stops: the lowest of them; an ad group that is stopped alone inside a stopped campaign goes out when both are over', async () => {
    await campaignStop({ ...byHand, floorCents: 9 }).begin(); await inside(() => stops.suppressCampaignBids('c', { actor: 'automation:retail-guard', reason: 'test', floorCents: 4 })); await drain(); const one = await MAKERS['a keyword by a person']!(); expect(await row(one.id!)).toEqual({ bid: 4, low: 45, amazon: 4 }); await HAND.end(); await HAND.end(); expect(await row(one.id!)).toEqual({ bid: 45, low: null, amazon: 45 })
    const alone = KINDS['of the ad group alone']; await alone.begin(); await HAND.begin(); const two = await MAKERS['a product target by a person']!(); expect((await row(two.id!)).amazon).toBe(2); await HAND.end(); expect((await row(two.id!)).amazon).toBe(2); await alone.end(); expect(await row(two.id!)).toEqual({ bid: 45, low: null, amazon: 45 })
  })
  it('Amazon refuses its own bid at the end of the stop: it stays low, and a person is told once', async () => {
    await HAND.begin(); const k = await MAKERS['a keyword by a person']!(), ext = (await inside(() => db().adTarget.findUniqueOrThrow({ where: { id: k.id! } }))).externalTargetId!; world.refuses.set(ext, (n) => (n === 45 ? 'HTTP 400 INVALID_ARGUMENT bid' : null)); await HAND.end()
    const look = async () => { await inside(() => runLowBidWatchOnce()); await drain() }, told = () => vi.mocked(notifyAutomation).mock.calls.map(([n]) => n as { type: string; body?: string }).filter((n) => n.type === 'ads_low_bids_refused')
    for (let day = 0; day < 6; day++) { await look(); await look(); await hoursPass(8); await inside(() => db().$executeRawUnsafe(`UPDATE "AdvertisingActionLog" SET "createdAt" = "createdAt" - interval '8 hours'`)) }
    expect((await row(k.id!)).amazon).toBe(2); expect((await nexus()).stop).toBe('none'); expect(told().map((n) => n.body)).toEqual([expect.stringMatching(/new one: €0\.02 now/)]); expect(world.calls.filter((c) => c === ext).length).toBeLessThan(4)
  })
  it('a campaign that the Brain runs: as before, its own bid; the Brain lowers it at its next run', async () => {
    await HAND.begin(); shop.brain = true; const made = await MAKERS['a keyword by a person']!(); expect(await row(made.id!)).toEqual({ bid: 45, low: null, amazon: 45 }); await later()
  })
})
