/**
 * The time to stop a change. A person's own change waits 20 seconds when its caller asks for it (`stopWindow: 'person'`), what
 * Nexus does alone waits 5 minutes, a stop goes at once. Until then DELETE /advertising/mutations/:id takes it back: nothing
 * reaches Amazon, and Nexus holds what it held before. The real services, queue rows and worker on PGlite; Amazon is a map
 * (test-support/low-bid-world.ts). Only the clock is moved.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { amazonMock, atAmazon, closeWorld, db, dbMock, gateMock, inside, nexus, openWorld, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'

vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('./ads-write-gate.js', (original) => gateMock(original as never))
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async () => 0) }))

const { PERSON_STOP_WINDOW_MS } = await import('./stop-window.js')
const { bulkUpdateAdTargetBids, cancelPendingMutation, updateAdGroupWithSync, updateAdTargetWithSync, updateCampaignWithSync } = await import('./ads-mutation.service.js')
const { runAsPersonApproved } = await import('../agents/tool-types.js')
const stops = await import('./ads-bid-suppression.service.js')
const { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js')

const PERSON = 'user:u-1' as const, ENGINE = 'automation:auto-bid' as const, RANK = 'automation:rank-defend-plan1' as const, BUDGET = 'automation:budget-manager-cron' as const
const FULL = { g: 40, t1: 35, t2: 60 }
const asks = { actor: PERSON, manual: true, stopWindow: 'person' } as const
const drain = () => inside(() => drainAdsSyncOnce(200))
const bid = (bidCents: number, more: object = {}, adTargetId = 't1') => inside(() => updateAdTargetWithSync({ adTargetId, patch: { bidCents }, ...asks, ...more }))
const bases = () => inside(async () => ({ g: (await db().adGroup.findUniqueOrThrow({ where: { id: 'g' } })).baseBidFromCents, ...Object.fromEntries((await db().adTarget.findMany()).map((t) => [t.id, t.baseBidFromCents])) }))
const queueRow = (id: string) => inside(() => db().outboundSyncQueue.findUniqueOrThrow({ where: { id } }))
const cancel = (id: string | null) => inside(() => cancelPendingMutation(id!))
const start = Date.now()
/** So many seconds after the start of the test: only the clock moves. */
const at = (seconds: number) => vi.setSystemTime(start + seconds * 1000)
const isoAt = (seconds: number) => new Date(start + seconds * 1000).toISOString()

vi.setConfig({ testTimeout: 60_000 })
beforeAll(openWorld, 180_000)
afterAll(closeWorld)
beforeEach(async () => { await resetWorld(); vi.useFakeTimers({ toFake: ['Date'] }); at(0) })
afterEach(() => { vi.useRealTimers() })

describe('who waits how long', () => {
  it('a person\'s change waits 20 seconds, then it is sent once; the answer says until when, and the job is due then', async () => {
    expect(PERSON_STOP_WINDOW_MS).toBe(20_000)
    const r = await bid(50)
    expect(r).toMatchObject({ ok: true, stopUntil: isoAt(20) })
    expect((await queueRow(r.outboundQueueId!)).holdUntil?.toISOString()).toBe(isoAt(20))
    expect(world.jobs).toEqual([{ queueId: r.outboundQueueId, delay: expect.any(Number) }])
    expect(world.jobs[0]!.delay).toBeGreaterThanOrEqual(20_000); expect(world.jobs[0]!.delay).toBeLessThan(21_500)
    at(19); await drain()
    expect(atAmazon()).toEqual(FULL)
    at(21); await drain(); await drain()
    expect(world.sent).toEqual([{ id: 'X-t1', cents: 50 }])
  })

  it('an ad group\'s bid, a campaign\'s budget and a switch back on wait the same', async () => {
    await inside(() => db().adTarget.update({ where: { id: 't2' }, data: { status: 'PAUSED' } }))
    for (const r of [
      await inside(() => updateAdGroupWithSync({ adGroupId: 'g', patch: { defaultBidCents: 45 }, ...asks })),
      await inside(() => updateCampaignWithSync({ campaignId: 'c', patch: { dailyBudget: 25 }, ...asks })),
      await inside(() => updateAdTargetWithSync({ adTargetId: 't2', patch: { status: 'ENABLED' }, ...asks })),
    ]) expect(r).toMatchObject({ ok: true, stopUntil: isoAt(20) })
  })

  it('an engine, a rule, a request a person approved and an unmarked write that ask for it get what they get today', async () => {
    const fiveMinutes = async (r: { outboundQueueId: string | null; stopUntil?: string | null }) => {
      expect(r.stopUntil).toBe(isoAt(300))
      expect((await queueRow(r.outboundQueueId!)).holdUntil?.toISOString()).toBe(isoAt(300))
      expect(world.jobs.at(-1)).toEqual({ queueId: r.outboundQueueId, delay: 300_000 })
    }
    await fiveMinutes(await bid(36, { actor: ENGINE }))
    await fiveMinutes(await bid(37, { actor: 'automation:c0123456789abcdefghijklmn', manual: false }))
    await fiveMinutes(await bid(38, { manual: false }))
    const approved = await inside(() => runAsPersonApproved(() => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents: 39 }, ...asks })))
    expect(approved).toMatchObject({ ok: true, stopUntil: null })
    expect((await queueRow(approved.outboundQueueId!)).holdUntil?.toISOString()).toBe(isoAt(0))
  })

  it('who does not ask: at once and 5 minutes as before; "at once" wins over the 20 seconds', async () => {
    expect(await bid(36, { stopWindow: undefined })).toMatchObject({ stopUntil: isoAt(300) })
    expect(world.jobs.at(-1)!.delay).toBe(300_000)
    expect(await bid(37, { stopWindow: undefined, applyImmediately: true })).toMatchObject({ stopUntil: null })
    expect(world.jobs.at(-1)!.delay).toBe(300_000) // the minute sweep sends it, as before
    expect(await bid(38, { applyImmediately: true })).toMatchObject({ stopUntil: null })
    expect(world.jobs.at(-1)!.delay).toBeLessThan(1_500)
  })

  it.each(['PAUSED', 'ARCHIVED'] as const)('a person\'s %s "at once", as the Ad Manager sends it, does not wait for the minute sweep: its job comes at once', async (status) => {
    const now = { ...asks, stopWindow: undefined, applyImmediately: true }
    for (const press of [() => updateAdTargetWithSync({ adTargetId: 't2', patch: { status }, ...now }), () => updateCampaignWithSync({ campaignId: 'c', patch: { status }, ...now })]) {
      const r = await inside<{ ok: boolean; outboundQueueId: string | null }>(press)
      expect(r).toMatchObject({ ok: true, stopUntil: null }); expect(world.jobs.at(-1)).toEqual({ queueId: r.outboundQueueId, delay: expect.any(Number) }); expect(world.jobs.at(-1)!.delay).toBeLessThan(1_500)
    }
    // An engine's own is left to the sweep, as before.
    await inside(() => updateAdTargetWithSync({ adTargetId: 't1', patch: { status }, ...now, actor: ENGINE, manual: undefined })); expect(world.jobs.at(-1)!.delay).toBe(300_000)
  })

  it('a stop never waits: a pause and an archive go at once, whatever is asked; an undo and a give-back as today', async () => {
    for (const status of ['PAUSED', 'ARCHIVED'] as const) {
      const r = await inside(() => updateAdTargetWithSync({ adTargetId: 't2', patch: { status }, ...asks }))
      expect(r).toMatchObject({ ok: true, stopUntil: null })
      expect((await queueRow(r.outboundQueueId!)).holdUntil?.toISOString()).toBe(isoAt(0))
      expect(world.jobs.at(-1)!.delay).toBeLessThan(1_500)
    }
    expect(await inside(() => updateCampaignWithSync({ campaignId: 'c', patch: { status: 'PAUSED' }, ...asks }))).toMatchObject({ stopUntil: null })
    expect(await bid(36, { reversal: true })).toMatchObject({ stopUntil: isoAt(300) })
    expect(await bid(37, { reversal: true, applyImmediately: true })).toMatchObject({ stopUntil: null })
    expect(await bid(40, { force: true })).toMatchObject({ stopUntil: isoAt(300) })
  })

  it('nothing queued, nothing to stop', async () => {
    expect((await bid(35)).stopUntil).toBeUndefined()
    await inside(() => stops.suppressCampaignBids('c', { actor: BUDGET })); await drain()
    const kept = await bid(50)
    expect(kept).toMatchObject({ ok: true, outboundQueueId: null, keptForAfterStop: { bidCents: 50 } })
    expect(kept.stopUntil).toBeUndefined()
  })
})

describe('stopped in time', () => {
  it('nothing reaches Amazon and the old value stands; asked again, it says it was stopped', async () => {
    const r = await bid(50)
    at(19)
    expect(await cancel(r.outboundQueueId)).toEqual({ ok: true, error: null, restored: ['bid'], kept: [] })
    expect((await nexus()).t1).toEqual([35, null])
    at(400); await drain()
    expect(world.sent).toEqual([])
    expect(await cancel(r.outboundQueueId)).toMatchObject({ ok: false })
  })

  it('a turn-on that released a keyword kept paused: paused again, and kept paused as before', async () => {
    const hold = { keptPausedAt: new Date(start - 86_400_000), keptPausedBy: 'user:u-2', keptPausedUntil: new Date(start + 9 * 86_400_000), keptPausedReason: 'too dear' }
    await inside(() => db().adTarget.update({ where: { id: 't1' }, data: { status: 'PAUSED', ...hold } }))
    const row = () => inside(() => db().adTarget.findUniqueOrThrow({ where: { id: 't1' }, select: { status: true, keptPausedAt: true, keptPausedBy: true, keptPausedUntil: true, keptPausedReason: true } }))
    const r = await inside(() => updateAdTargetWithSync({ adTargetId: 't1', patch: { status: 'ENABLED' }, releaseKeptPaused: true, ...asks }))
    expect(r.stopUntil).toBe(isoAt(20)); expect(await row()).toMatchObject({ status: 'ENABLED', keptPausedAt: null })
    expect(await cancel(r.outboundQueueId)).toMatchObject({ ok: true, restored: ['status'] })
    expect(await row()).toEqual({ status: 'PAUSED', ...hold })
  })

  it('a bulk of three with one stopped: two are sent, each line had its own time', async () => {
    await inside(() => db().adTarget.create({ data: { id: 't3', adGroupId: 'g', kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: 'kw t3', externalTargetId: 'X-t3', bidCents: 50 } as never }))
    const r = await inside(() => bulkUpdateAdTargetBids({ entries: [{ adTargetId: 't1', bidCents: 41 }, { adTargetId: 't2', bidCents: 61 }, { adTargetId: 't3', bidCents: 51 }], ...asks }))
    expect(r.outcomes.map((o) => o.stopUntil)).toEqual([isoAt(20), isoAt(20), isoAt(20)])
    expect(await cancel(r.outcomes[1]!.outboundQueueId)).toMatchObject({ ok: true })
    at(21); await drain()
    expect(world.sent).toEqual([{ id: 'X-t1', cents: 41 }, { id: 'X-t3', cents: 51 }])
    expect((await nexus()).t2).toEqual([60, null])
  })

  it('too late: it was sent, nothing is put back', async () => {
    const r = await bid(50)
    at(21)
    expect(await cancel(r.outboundQueueId)).toEqual({ ok: false, error: 'grace_expired' })
    await drain()
    expect(await cancel(r.outboundQueueId)).toEqual({ ok: false, error: 'not_pending:SUCCESS' })
    expect((await nexus()).t1).toEqual([50, null]); expect(atAmazon().t1).toBe(50)
  })
})

describe('a second change within the window', () => {
  it('replaces the first: one send, the newest', async () => {
    const first = await bid(50); at(10); const second = await bid(70)
    expect(second.stopUntil).toBe(isoAt(30))
    at(21); await drain()
    expect(world.sent).toEqual([]); expect((await queueRow(first.outboundQueueId!)).errorCode).toBe('ADS_SUPERSEDED')
    at(31); await drain()
    expect(world.sent).toEqual([{ id: 'X-t1', cents: 70 }])
  })

  it('the second is stopped after the first was replaced: neither was sent, so Nexus holds what Amazon holds', async () => {
    await bid(50); at(10); const second = await bid(70)
    at(21); await drain(); at(25)
    expect(await cancel(second.outboundQueueId)).toMatchObject({ ok: true, restored: ['bid'] })
    expect((await nexus()).t1).toEqual([35, null])
    at(400); await drain(); expect(world.sent).toEqual([])
  })

  it('the second is stopped while the first still waits: the first goes', async () => {
    await bid(50); at(10); const second = await bid(70)
    await cancel(second.outboundQueueId)
    expect((await nexus()).t1).toEqual([50, null])
    at(21); await drain()
    expect(world.sent).toEqual([{ id: 'X-t1', cents: 50 }])
  })

  it('the first cannot be stopped while the second stands on it; the second, then the first: back to the bid before both', async () => {
    const first = await bid(50); at(10); const second = await bid(70)
    expect(await cancel(first.outboundQueueId)).toMatchObject({ ok: false, error: 'newer_change' })
    expect((await nexus()).t1).toEqual([70, null])
    await cancel(second.outboundQueueId); expect((await nexus()).t1).toEqual([50, null]); await cancel(first.outboundQueueId)
    expect((await nexus()).t1).toEqual([35, null])
    at(400); await drain(); expect(world.sent).toEqual([])
  })

  it('the same for a budget', async () => {
    const budget = (dailyBudget: number) => inside(() => updateCampaignWithSync({ campaignId: 'c', patch: { dailyBudget }, ...asks }))
    await budget(25); at(10); const second = await budget(30)
    at(21); await drain(); at(25); await cancel(second.outboundQueueId)
    expect(Number((await inside(() => db().campaign.findUniqueOrThrow({ where: { id: 'c' } }))).dailyBudget)).toBe(20)
  })
})

describe('a stop, a lift and an hour with its own bids', () => {
  it('a stop during the window of a raise wins: only the low bid is sent, and the raise comes back with the rest', async () => {
    await bid(50); at(5)
    await inside(() => stops.suppressCampaignBids('c', { actor: BUDGET }))
    at(21); await drain()
    expect(atAmazon()).toEqual({ g: 2, t1: 2, t2: 2 }); expect(world.sent.filter((s) => s.cents !== 2)).toEqual([])
    await inside(() => stops.restoreCampaignBids('c', { actor: BUDGET })); await drain()
    expect(atAmazon()).toEqual({ ...FULL, t1: 50 })
  })

  for (const sent of [false, true]) it(`the raise is stopped after the stop came (its low bids ${sent ? 'at Amazon already' : 'still waiting'}): the bid that comes back is the one from before the raise`, async () => {
    const raise = await bid(50); at(5)
    await inside(() => stops.suppressCampaignBids('c', { actor: BUDGET })); if (sent) await drain()
    expect((await nexus()).t1).toEqual([2, 50])
    expect(await cancel(raise.outboundQueueId)).toMatchObject({ ok: true, kept: ['bid'] })
    expect((await nexus()).t1).toEqual([2, 35])
    at(21); await drain()
    expect(atAmazon()).toEqual({ g: 2, t1: 2, t2: 2 })
    await inside(() => stops.restoreCampaignBids('c', { actor: BUDGET })); await drain()
    expect(atAmazon()).toEqual(FULL); expect((await nexus()).t1).toEqual([35, null])
  })

  it('on a bid a lift has not brought back yet: the low bid and what it remembers are as before, and the old bid still comes back', async () => {
    await inside(() => db().campaign.update({ where: { id: 'c' }, data: { bidsGiveBackAt: new Date(start - 3_600_000), bidsGiveBackBy: BUDGET } }))
    await inside(() => db().adTarget.update({ where: { id: 't1' }, data: { bidCents: 2, suppressedFromBidCents: 35 } }))
    const r = await bid(50)
    expect((await nexus()).t1).toEqual([50, 50])
    expect(await cancel(r.outboundQueueId)).toMatchObject({ ok: true, restored: ['bid'] })
    expect((await nexus()).t1).toEqual([2, 35])
  })

  it('in an hour with its own bids: the hour\'s bid and the normal bid are both as before', async () => {
    await inside(() => stops.applyBaseBidDelta('c', 20, { actor: RANK })); await drain()
    expect([(await nexus()).t1, (await bases()).t1]).toEqual([[42, null], 35])
    const r = await bid(50)
    expect((await bases()).t1).toBe(50)
    await cancel(r.outboundQueueId)
    expect([(await nexus()).t1, (await bases()).t1]).toEqual([[42, null], 35])
    await inside(() => stops.revertBaseBidDelta('c', { actor: RANK })); await drain()
    expect(atAmazon()).toEqual(FULL)
  })

  it('the same hour, and a stop in the window: the raise is gone from the memory and from the normal bid', async () => {
    await inside(() => stops.applyBaseBidDelta('c', 20, { actor: RANK })); await drain()
    const r = await bid(50); at(5)
    await inside(() => stops.suppressCampaignBids('c', { actor: BUDGET })); await drain()
    expect([(await nexus()).t1, (await bases()).t1]).toEqual([[2, 50], 50])
    await cancel(r.outboundQueueId)
    expect([(await nexus()).t1, (await bases()).t1]).toEqual([[2, 42], 35])
  })

  it('the hour ends in the window: the raise is stopped, and the way back to the normal bid is still known', async () => {
    await inside(() => stops.applyBaseBidDelta('c', 20, { actor: RANK })); await drain()
    const r = await bid(50); at(5)
    await inside(() => stops.revertBaseBidDelta('c', { actor: RANK }))
    await cancel(r.outboundQueueId)
    await inside(() => stops.revertBaseBidDelta('c', { actor: RANK })); at(400); await drain()
    expect(atAmazon().t1).toBe(35); expect([(await nexus()).t1, (await bases()).t1]).toEqual([[35, null], null])
  })
})

describe('the routes', () => {
  let app: FastifyInstance
  beforeAll(async () => {
    const { default: routes } = await import('../../routes/advertising.routes.js')
    app = Fastify()
    app.addHook('preHandler', (request, _reply, done) => { (request as unknown as { authUser: { id: string } }).authUser = { id: 'u-1' }; done() })
    app.addHook('preHandler', (_request, _reply, done) => { void inside(async () => done()) })
    await app.register(routes, { prefix: '/api' }); await app.ready()
  }, 180_000)
  afterAll(async () => { await app?.close() })
  const send = async (method: 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) => { const r = await app.inject({ method, url: `/api/advertising${url}`, ...(payload ? { payload } : {}) }); return { status: r.statusCode, body: r.json() as Record<string, any> } }

  it('`stopWindow: "person"` in the body, `stopUntil` in the answer; another word is as if nothing was asked', async () => {
    const window = { stopWindow: 'person' }
    expect((await send('PATCH', '/ad-targets/t1', { bidCents: 41, ...window })).body).toMatchObject({ ok: true, stopUntil: isoAt(20) })
    expect((await send('PATCH', '/ad-groups/g', { defaultBidCents: 41, ...window })).body).toMatchObject({ ok: true, stopUntil: isoAt(20) })
    expect((await send('PATCH', '/campaigns/c', { dailyBudget: 22, ...window })).body).toMatchObject({ ok: true, stopUntil: isoAt(20) })
    expect((await send('PATCH', '/campaigns/c', { status: 'PAUSED', ...window })).body).toMatchObject({ ok: true, stopUntil: null })
    const bulk = await send('POST', '/ad-targets/bulk-bid', { entries: [{ adTargetId: 't1', bidCents: 42 }, { adTargetId: 't2', bidCents: 62 }], ...window })
    expect(bulk.body.outcomes.map((o: { stopUntil: string }) => o.stopUntil)).toEqual([isoAt(20), isoAt(20)])
    const plan = await send('POST', '/budget-manager/scenario/commit', { ...window, changes: [{ entityType: 'target', entityId: 't2', kind: 'targetBid', bidCents: 63 }, { entityType: 'campaign', entityId: 'c', kind: 'suppress' }] })
    expect(plan.body.results).toMatchObject([{ ok: true, outboundQueueId: expect.any(String), stopUntil: isoAt(20) }, { ok: true }])
    expect((await send('PATCH', '/ad-groups/g', { name: 'Another name', stopWindow: 'short' })).body).toMatchObject({ ok: true, stopUntil: isoAt(300) })
  })

  it('a sheet: every row says its own time, an archive in it goes at once; a budget moved between campaigns says both', async () => {
    const { applyPlan } = await import('./bulksheet/apply.js')
    const row = (rowIndex: number, targetId: string, more: object) => ({ rowIndex, entity: 'Keyword', targetId, label: targetId, diffs: [], ...more })
    const out = await inside(() => applyPlan(db() as never, 'job-1', [row(0, 't1', { status: 'UPDATE', diffs: [{ field: 'Bid', current: '0.35', next: '0.42' }] }), row(1, 't2', { status: 'ARCHIVE' })] as never, { applyImmediately: false, stopWindow: 'person', strict: false, conflicts: 'skip', actor: PERSON, manual: true }))
    expect(out.results).toMatchObject([{ outcome: 'APPLIED', outboundQueueId: expect.any(String), stopUntil: isoAt(20) }, { outcome: 'APPLIED', stopUntil: null }])
    await inside(() => db().campaign.create({ data: { id: 'c2', name: 'Second campaign', type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'IT', status: 'ENABLED', externalCampaignId: 'X-c2', dailyBudget: '20.00', startDate: new Date('2026-01-01T00:00:00Z'), liveBidWritesEnabled: true } as never }))
    const moved = await send('POST', '/budget-transfer', { fromId: 'c', toId: 'c2', cents: 500 })
    expect(moved.body).toMatchObject({ ok: true, from: { outboundQueueId: expect.any(String), stopUntil: isoAt(300) }, to: { outboundQueueId: expect.any(String), stopUntil: isoAt(300) } })
  })

  it('stop it in time, and too late with the reason', async () => {
    const one = (await send('PATCH', '/ad-targets/t1', { bidCents: 41, stopWindow: 'person' })).body
    expect(await send('DELETE', `/mutations/${one.outboundQueueId}`)).toMatchObject({ status: 200, body: { ok: true, restored: ['bid'] } })
    expect(await send('DELETE', `/mutations/${one.outboundQueueId}`)).toMatchObject({ status: 409, body: { ok: false, alreadySent: false, reason: expect.stringMatching(/stopped already/) } })
    const two = (await send('PATCH', '/ad-targets/t1', { bidCents: 43, stopWindow: 'person' })).body
    at(21)
    expect(await send('DELETE', `/mutations/${two.outboundQueueId}`)).toMatchObject({ status: 409, body: { ok: false, error: 'grace_expired', alreadySent: false, reason: expect.stringMatching(/^Too late/) } })
    await drain()
    expect(await send('DELETE', `/mutations/${two.outboundQueueId}`)).toMatchObject({ status: 409, body: { ok: false, error: 'not_pending:SUCCESS', alreadySent: true, reason: expect.stringMatching(/^Already sent/) } })
    expect((await send('DELETE', '/mutations/none')).status).toBe(404)
  })
})
