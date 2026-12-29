/**
 * A person sets a bid while a stop holds the campaign or the ad group: it waits for the end of the stop, whatever the normal bid is. A keyword whose own bid
 * is as low as the stop's (2 to 4 cents) had nothing for the stop to remember, so a new bid for it went to Amazon in the middle of the stop.
 * The real stops, hourly jobs, mutation layer, queue and worker on PGlite; Amazon is a map (test-support/low-bid-world.ts). Made-up names and amounts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { OPEN, amazonMock, closeWorld, db, dbMock, gateMock, hoursPass, inside, later, meanwhile, nexus, openWorld, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'

vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('./ads-write-gate.js', (original) => gateMock(original as never))
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async () => 0) }))
vi.mock('./ads-engine-lock.js', async (original) => ({ ...(await original<object>()), guardLiveRun: async (_e: string, fn: () => Promise<unknown>) => ({ ran: true, value: await fn() }) }))
vi.mock('./ads-automation-state.service.js', async (original) => ({ ...(await original<object>()), getAutomationState: async () => ({ autonomy: 'AUTO', halted: false, degraded: false, haltReason: null }) }))

const { runRankDefendCron } = await import('../../jobs/ad-rank-defend.job.js'), { runDaypartingCron } = await import('../../jobs/ad-dayparting.job.js'), { runLowBidWatchOnce } = await import('../../jobs/ads-low-bid-watch.job.js'), { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js')
const stops = await import('./ads-bid-suppression.service.js'), { bulkUpdateAdTargetBids, updateAdGroupWithSync, updateAdTargetWithSync, updateCampaignWithSync } = await import('./ads-mutation.service.js')
const { previewRollbackOfAction, rollbackByActionLogId } = await import('./rollback.service.js'), { stopPress } = await import('./stop-writes.js'), { inPress, personsWindow } = await import('./person-window.js')
const { buildPreview } = await import('./bulksheet/preview.js'), { applyPlan } = await import('./bulksheet/apply.js')

type Id = 't1' | 'g'
const BOTH: Id[] = ['t1', 'g'], KIM = { actor: 'user:kim', manual: true, applyImmediately: true } as const
const drain = () => inside(() => drainAdsSyncOnce(200)), sentFor = (id: string) => world.sent.filter((s) => s.id === `X-${id}`).map((s) => s.cents), atAmazon = (id: string) => world.amazon.get(`X-${id}`)
const row = async (id: string) => (await nexus())[id]
/** The normal bid of this row is this one, in Nexus and at Amazon. */
const normal = async (id: string, cents: number) => { world.amazon.set(`X-${id}`, cents); await inside(() => (id === 'g' ? db().adGroup.update({ where: { id }, data: { defaultBidCents: cents } }) : db().adTarget.update({ where: { id }, data: { bidCents: cents } }))) }
const set = (id: string, cents: number, how: object = {}) => inside(() => (id === 'g' ? updateAdGroupWithSync({ adGroupId: 'g', patch: { defaultBidCents: cents }, ...KIM, ...how }) : updateAdTargetWithSync({ adTargetId: id, patch: { bidCents: cents }, ...KIM, ...how })))

const schedule = (over: object) => inside(() => db().adSchedule.create({ data: { id: 's', campaignId: 'c', name: 's', enabled: true, timezone: 'UTC', windows: [], ...over } as never }))
const hour = async (key: string) => { await inside(() => db().adSchedule.updateMany({ where: { campaignId: 'c' }, data: { defaultTargetKey: key } })); await inside(() => runRankDefendCron()); await drain() }
const plan = async (key: string) => {
  for (const [k, over] of [['hold', {}], ['min', { pause: true, floorBidCents: 2 }], ['plus', { bidMode: 'deltaPct', bidDeltaPct: 20 }]] as const) await inside(() => db().rankTarget.create({ data: { key: k, name: k, placement: 'PLACEMENT_TOP', biasPct: 0, ...over } as never }))
  await schedule({ defaultTargetKey: 'hold' }); await hour(key)
}
const window = async (startHour: number, endHour: number) => { await inside(() => db().adSchedule.update({ where: { id: 's' }, data: { windows: [{ startHour, endHour }] as never } })); await inside(() => runDaypartingCron()); await drain() }
const HERE = new Date().getUTCHours(), byHand = { actor: 'user:kim', manual: true, reason: 'test' } as const
const campaignStop = (how: { actor: string; manual?: boolean }, floorCents?: number) => ({
  begin: async () => { await inside(() => stops.suppressCampaignBids('c', { ...how, reason: 'test', floorCents } as never)); await drain() },
  end: async () => { await inside(() => stops.restoreCampaignBids('c', { ...how, reason: 'test' } as never)); await drain() },
})
const HAND = campaignStop(byHand)
const KINDS = {
  'by hand': HAND, 'by the budget': campaignStop({ actor: 'automation:budget-manager' }), 'by the stock': campaignStop({ actor: 'automation:retail-guard' }),
  'of the ad group alone, by the budget': {
    begin: async () => { await inside(() => stops.suppressAdGroupBids('g', { actor: 'automation:budget-manager', reason: 'test' })); await drain() }, end: async () => { await inside(() => stops.restoreAdGroupBids('g', { actor: 'automation:budget-manager', reason: 'test' })); await drain() },
  },
  'by a low hour of the plan': { begin: () => plan('min'), end: () => hour('hold') },
  'by a closed window of a classic schedule': { begin: async () => { await schedule({}); await window((HERE + 2) % 24, (HERE + 2) % 24 + 1) }, end: () => window(0, 24) },
}
/** `hoursPass` for the change log: a bid that waits is older than what became of it. */
const logAges = (hours: number) => inside(() => db().$executeRawUnsafe(`UPDATE "AdvertisingActionLog" SET "createdAt" = "createdAt" - interval '${hours} hours'`))

vi.setConfig({ testTimeout: 90_000 })
beforeAll(openWorld, 180_000)
afterAll(closeWorld, 30_000)
beforeEach(async () => { await resetWorld(); world.gate = () => OPEN; await inside(async () => { await db().cronRun.deleteMany({}); await db().adSchedule.deleteMany({}) }) })

describe.each(BOTH)('%s: its own bid is as low as the stop\'s, and a person sets 45 cents', (id) => {
  it.each(Object.keys(KINDS) as Array<keyof typeof KINDS>)('🔴 a stop %s: it waits, and goes out when the stop ends', async (kind) => {
    await normal(id, 2); const { begin, end } = KINDS[kind]; await begin(); world.sent = []
    expect(await set(id, 45)).toMatchObject({ ok: true, error: null, outboundQueueId: null, keptForAfterStop: { bidCents: 45, nowCents: 2 } }); await drain()
    expect(sentFor(id)).toEqual([]); expect(await row(id)).toEqual([2, 45])
    await end(); expect(sentFor(id)).toEqual([45]); expect(await row(id)).toEqual([45, null]); expect((await nexus()).stop).toBe('none')
  })
  it.each([[2, 2], [3, 2], [4, 2], [2, 5], [3, 5], [4, 5]])('🔴 a normal bid of %i cents under a stop at %i cents', async (own, floor) => {
    await normal(id, own); const { begin, end } = campaignStop(byHand, floor), low = Math.min(own, floor); await begin(); world.sent = []
    expect(await set(id, 45)).toMatchObject({ ok: true, outboundQueueId: null, keptForAfterStop: { bidCents: 45, nowCents: low } }); await drain()
    expect(sentFor(id)).toEqual([]); expect(await row(id)).toEqual([low, 45]); await end(); expect(sentFor(id)).toEqual([45]); expect(await row(id)).toEqual([45, null])
  })
  it('🔴 a second bid in the same stop waits too, and the same one again changes nothing; then only the last one goes out', async () => {
    await normal(id, 2); await HAND.begin(); world.sent = []; await set(id, 45); expect(await set(id, 45)).toMatchObject({ ok: true, error: 'no_changes', keptForAfterStop: { bidCents: 45 } })
    expect(await set(id, 50)).toMatchObject({ ok: true, outboundQueueId: null, keptForAfterStop: { bidCents: 50 } }); await drain(); expect(sentFor(id)).toEqual([]); await HAND.end(); expect(sentFor(id)).toEqual([50])
  })
  it('🔴 the stop\'s 2 cents were set by the person during the stop, and then 45', async () => {
    await HAND.begin(); expect(await set(id, 2)).toMatchObject({ ok: true, becameNormal: { bidCents: 2 } }); world.sent = []
    expect(await set(id, 45)).toMatchObject({ ok: true, outboundQueueId: null, keptForAfterStop: { bidCents: 45, nowCents: 2 } }); await drain(); expect(sentFor(id)).toEqual([]); await HAND.end(); expect(sentFor(id)).toEqual([45])
  })
  it('🔴 "Take back" in the stop: nothing is sent, and the own low bid stays after the stop', async () => {
    await normal(id, 2); await HAND.begin(); world.sent = []; const { actionLogId } = await set(id, 45)
    expect(await inside(() => previewRollbackOfAction(actionLogId!))).toMatchObject({ eligible: true })
    expect(await inside(() => rollbackByActionLogId({ actionLogId: actionLogId!, actor: 'user:kim', reason: 'test', manual: true, onlyIfStillStands: true }))).toMatchObject({ ok: true, reversed: 1 }); await HAND.end(); await later(); await drain()
    expect(sentFor(id).filter((c) => c !== 2)).toEqual([]); expect(atAmazon(id)).toBe(2); expect((await row(id) as number[])[0]).toBe(2)
  })
  it.each(['by hand', 'of the ad group alone, by the budget', 'by a low hour of the plan'] as const)('🔴 a stop %s: "Take back" of the 2 cents that the person had set before it: the old bid waits too', async (kind) => {
    const old = atAmazon(id), { actionLogId } = await set(id, 2); await drain(); expect(atAmazon(id)).toBe(2); await KINDS[kind].begin(); world.sent = []
    const r = await inside(() => rollbackByActionLogId({ actionLogId: actionLogId!, actor: 'user:kim', reason: 'test', manual: true, onlyIfStillStands: true })); await drain()
    expect(r).toMatchObject({ ok: true, reversed: 1, normalBack: { stop: 1, normalBidCents: old } }); expect(sentFor(id)).toEqual([]); expect(await row(id)).toEqual([2, old]); await KINDS[kind].end(); expect(sentFor(id)).toEqual([old])
  })
  it('🔴 "Take back" of the own 2 cents in an hour with another bid, during a stop: the bid of that hour waits too', async () => {
    await plan('plus'); world.amazon.set(`X-${id}`, 23); await inside(() => (id === 'g' ? db().adGroup.update({ where: { id }, data: { defaultBidCents: 23, baseBidFromCents: 2 } }) : db().adTarget.update({ where: { id }, data: { bidCents: 23, baseBidFromCents: 2 } })))
    const { actionLogId } = await set(id, 2); await drain(); await HAND.begin(); world.sent = []; const r = await inside(() => rollbackByActionLogId({ actionLogId: actionLogId!, actor: 'user:kim', reason: 'test', manual: true, onlyIfStillStands: true })); await drain()
    expect(r).toMatchObject({ ok: true, reversed: 1, normalBack: { stop: 1, plan: 0 } }); expect(sentFor(id)).toEqual([]); expect(await row(id)).toEqual([2, 23]); await HAND.end(); expect(sentFor(id)).toEqual([23])
  })
  it('"Take back" after the stop: the same answer as for a bid that the stop had lowered', async () => {
    const after = async (own: number) => { await normal(id, own); await HAND.begin(); const { actionLogId } = await set(id, 45); await HAND.end(); expect(atAmazon(id)).toBe(45); return inside(() => rollbackByActionLogId({ actionLogId: actionLogId!, actor: 'user:kim', reason: 'test', manual: true, onlyIfStillStands: true, ownLimits: 'yes' })) }
    const lowered = await after(35), own = await after(2); expect({ ok: own.ok, reversed: own.reversed, reason: own.reason }).toEqual({ ok: lowered.ok, reversed: lowered.reversed, reason: lowered.reason })
  })
  it('🔴 "Stop" of the press: nothing of it stands', async () => {
    await normal(id, 2); await HAND.begin(); world.sent = []; let press = ''
    await inside(() => inPress({ stopWindow: 'person' }, 'user:kim', async () => {
      press = personsWindow()!.press.id; const how = { applyImmediately: false, stopWindow: 'person' } as const; await set(id, 45, how); await set('t2', 70, how); await updateCampaignWithSync({ campaignId: 'c', patch: { dailyBudget: 25 }, ...KIM, ...how })
    }))
    expect(await row(id)).toEqual([2, 45]); const out = await inside(() => stopPress(press, { id: 'kim', may: () => true })); expect(out).toMatchObject({ ok: true, count: 1 }); expect(out.tookBack).toHaveLength(2)
    await HAND.end(); await later(); await drain(); expect(atAmazon(id)).toBe(2); expect(atAmazon('t2')).toBe(60)
  })
  it('🔴 Amazon refuses the 45 at the end of the stop: the own low bid stands, and nothing is asked for ever', async () => {
    await normal(id, 2); await HAND.begin(); await set(id, 45); world.refuses.set(`X-${id}`, (n) => (n === 45 ? 'HTTP 400 INVALID_ARGUMENT bid' : null)); await HAND.end()
    for (let i = 0; i < 4; i++) { await hoursPass(8); await logAges(8); await inside(() => runLowBidWatchOnce()); await drain(); }
    expect(atAmazon(id)).toBe(2); expect((await row(id) as number[])[0]).toBe(2); expect((await nexus()).stop).toBe('none')
  })
  it('🔴 in a low hour of a plan: the next hour works from the 45, and it is the normal bid after it', async () => {
    await normal(id, 2); await plan('plus'); await hour('min'); world.sent = []; expect(await set(id, 45)).toMatchObject({ ok: true, outboundQueueId: null, keptForAfterStop: { bidCents: 45 } }); expect(sentFor(id)).toEqual([])
    await hour('plus'); await later(); await hour('plus'); expect(atAmazon(id)).toBe(54); await hour('hold'); await later(); await hour('hold'); expect(atAmazon(id)).toBe(45); expect(await row(id)).toEqual([45, null])
  })
  it('🔴 the stop ends in the same moment: the bid is sent, or the person hears to set it again; it never stays behind', async () => {
    await normal(id, 2); await HAND.begin(); world.sent = []; meanwhile(id === 'g' ? 'adGroup.findUnique' : 'adTarget.findUnique', 1, HAND.end)
    const r = await set(id, 45); await drain(); expect(r.ok ? atAmazon(id) : r.error).toEqual(r.ok ? 45 : expect.stringContaining('ended a moment ago')); expect((await row(id) as unknown[])[1]).toBeNull()
  })
  it.each([2, 35])('🔴 the stop begins in the same moment, after the bid was read (a normal bid of %i cents): it waits, and it is the one that comes back', async (own) => {
    await normal(id, own); world.sent = []; meanwhile(id === 'g' ? 'adGroup.findUnique' : 'adTarget.findUnique', 1, HAND.begin)
    expect(await set(id, 45)).toMatchObject({ ok: true, outboundQueueId: null, keptForAfterStop: { bidCents: 45, nowCents: 2 } }); await drain(); expect(sentFor(id)).not.toContain(45); expect(await row(id)).toEqual([2, 45])
    await HAND.end(); expect(atAmazon(id)).toBe(45); expect(await row(id)).toEqual([45, null])
  })
  it('🔴 a pause and a bid, and the stop ends in the same moment: nothing is changed, and the person hears it', async () => {
    await normal(id, 2); await HAND.begin(); world.sent = []; meanwhile(id === 'g' ? 'adGroup.findUnique' : 'adTarget.findUnique', 1, HAND.end)
    const r = await inside(() => (id === 'g' ? updateAdGroupWithSync({ adGroupId: 'g', patch: { defaultBidCents: 45, status: 'PAUSED' }, ...KIM }) : updateAdTargetWithSync({ adTargetId: id, patch: { bidCents: 45, status: 'PAUSED' }, ...KIM }))); await drain()
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining('the stop was lifted meanwhile') }); expect(await row(id)).toEqual([2, null]); expect(sentFor(id).filter((c) => c !== 2)).toEqual([])
  })
  describe('a bid that the stop could not get down (Amazon refused the 2 cents): 40 is still in force', () => {
    beforeEach(async () => { world.refuses.set(`X-${id}`, (n) => (n === 2 ? 'HTTP 400 INVALID_ARGUMENT bid' : null)); await normal(id, 40); await HAND.begin(); world.sent = []; expect(((await row(id)) as number[])[0]).toBe(40) })
    it('🔴 a higher one waits', async () => { expect(await set(id, 50)).toMatchObject({ ok: true, outboundQueueId: null, keptForAfterStop: { bidCents: 50, nowCents: 40 } }); await drain(); expect(sentFor(id)).toEqual([]) })
    // On purpose: waiting would leave the higher bid in force, all the time that the stop is on.
    it('a LOWER one goes out at once, in the middle of the stop', async () => { expect(await set(id, 30)).toMatchObject({ ok: true, outboundQueueId: expect.any(String) }); await drain(); expect(sentFor(id)).toEqual([30]); expect(atAmazon(id)).toBe(30); expect((await nexus()).stop).toBe('on') })
  })
  it('🔴 a pause and a bid in one: the pause goes now, the bid waits, and "Take back" takes both', async () => {
    await normal(id, 2); await HAND.begin(); world.sent = []; const r = await inside(() => (id === 'g' ? updateAdGroupWithSync({ adGroupId: 'g', patch: { defaultBidCents: 45, status: 'PAUSED' }, ...KIM }) : updateAdTargetWithSync({ adTargetId: id, patch: { bidCents: 45, status: 'PAUSED' }, ...KIM })))
    expect(r).toMatchObject({ ok: true, outboundQueueId: expect.any(String), keptForAfterStop: { bidCents: 45, nowCents: 2 } }); await drain(); expect(sentFor(id)).toEqual([]); expect(await row(id)).toEqual([2, 45])
    expect(await inside(() => rollbackByActionLogId({ actionLogId: r.actionLogId!, actor: 'user:kim', reason: 'test', manual: true, onlyIfStillStands: true }))).toMatchObject({ ok: true, reversed: 1 }); await drain(); await HAND.end(); await later(); await drain(); expect(atAmazon(id)).toBe(2)
  })
  it('Sponsored Brands and Display: a stop marks such a campaign and does not lower its bids, so a bid goes at once as before', async () => {
    for (const adProduct of ['SPONSORED_BRANDS', 'SPONSORED_DISPLAY']) {
      await normal(id, 35); await inside(() => db().campaign.update({ where: { id: 'c' }, data: { adProduct, costType: 'cpc', bidsSuppressedAt: new Date(), bidsSuppressedBy: 'automation:budget-manager', bidsSuppressedFloorCents: 2 } }))
      const r = await set(id, 45, { allowSbSd: true }); expect(r.keptForAfterStop ?? null).toBeNull(); expect(r.outboundQueueId ?? r.error).toEqual(expect.any(String)); expect((await row(id) as unknown[])[1]).toBeNull()
    }
  })
  it('without a stop it goes at once, and so does one whose stop is over', async () => {
    await normal(id, 2); expect(await set(id, 45)).toMatchObject({ ok: true, outboundQueueId: expect.any(String) }); await drain(); expect(atAmazon(id)).toBe(45)
    await normal(id, 2); await HAND.begin(); await HAND.end(); expect(await set(id, 45)).toMatchObject({ ok: true, outboundQueueId: expect.any(String) }); await drain(); expect(atAmazon(id)).toBe(45)
  })
})

it('🔴 many at once: the own low bid and the one that the stop lowered both wait, and both are counted', async () => {
  await normal('t1', 2); await HAND.begin(); world.sent = []
  const r = await inside(() => bulkUpdateAdTargetBids({ entries: [{ adTargetId: 't1', bidCents: 45 }, { adTargetId: 't2', bidCents: 70 }], ...KIM }))
  expect(r).toMatchObject({ applied: 2, failed: 0 }); expect(r.outcomes.map((o) => o.keptForAfterStop)).toEqual([{ bidCents: 45, nowCents: 2 }, { bidCents: 70, nowCents: 2 }])
  await drain(); expect(world.sent).toEqual([]); await HAND.end(); expect([atAmazon('t1'), atAmazon('t2')]).toEqual([45, 70])
})
it('🔴 an Excel file: the row waits, and goes out when the stop ends', async () => {
  await normal('t1', 2); await HAND.begin(); world.sent = []
  await inside(async () => {
    await db().importJobRow.deleteMany({}); await db().importJob.deleteMany({})
    const job = await db().importJob.create({ data: { jobName: 'sheet', source: 'upload', filename: 'sheet.xlsx', fileKind: 'xlsx', targetEntity: 'ads-bulksheet', columnMapping: {}, status: 'PENDING_PREVIEW', totalRows: 1 } as never })
    await db().importJobRow.create({ data: { jobId: job.id, rowIndex: 0, status: 'PENDING', parsedValues: { entity: 'Keyword', operation: 'Update', rowKey: '', baseline: '', values: { Product: 'Sponsored Products', Entity: 'Keyword', Operation: 'Update', 'Keyword ID': 'X-t1', Bid: '0.45' } } } as never })
    const seen = await buildPreview(db() as never, job.id); expect(await applyPlan(db() as never, 'job-1', seen.rows, { applyImmediately: true, strict: false, conflicts: 'skip', actor: 'user:kim', manual: true } as never)).toMatchObject({ applied: 1 })
  })
  await drain(); expect(world.sent).toEqual([]); expect(await row('t1')).toEqual([2, 45]); await HAND.end(); expect(atAmazon('t1')).toBe(45)
})
