/**
 * The time to stop a change. A person's own change waits 20 seconds when its caller asks for it (`stopWindow: 'person'`), what
 * Nexus does alone waits 5 minutes, a stop goes at once. Until then DELETE /advertising/mutations/:id takes it back: nothing
 * reaches Amazon, and Nexus holds what it held before. The real services, queue rows and worker on PGlite; Amazon is a map
 * (test-support/low-bid-world.ts). Only the clock is moved.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { amazonMock, atAmazon, closeWorld, db, dbMock, destinationMock, gateMock, inside, nexus, openWorld, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'

vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('../outbound-destination.js', (original) => destinationMock(original as never))
vi.mock('./ads-write-gate.js', (original) => gateMock(original as never))
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async () => 0) }))

const { PERSON_STOP_WINDOW_MS } = await import('./stop-window.js')
const { bulkUpdateAdTargetBids, cancelPendingMutation, updateAdGroupWithSync, updateAdTargetWithSync, updateCampaignWithSync } = await import('./ads-mutation.service.js')
const { runAsPersonApproved } = await import('../agents/tool-types.js')
const stops = await import('./ads-bid-suppression.service.js')
const { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js')

const PERSON = 'user:u-1' as const, ENGINE = 'automation:auto-bid' as const, BUDGET = 'automation:budget-manager-cron' as const
const FULL = { g: 40, t1: 35, t2: 60 }
const asks = { actor: PERSON, manual: true, stopWindow: 'person' } as const
const drain = () => inside(() => drainAdsSyncOnce(200))
const bid = (bidCents: number, more: object = {}, adTargetId = 't1') => inside(() => updateAdTargetWithSync({ adTargetId, patch: { bidCents }, ...asks, ...more }))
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

  it('the second is stopped while the first still waits: the first goes', async () => {
    await bid(50); at(10); const second = await bid(70)
    await cancel(second.outboundQueueId)
    expect((await nexus()).t1).toEqual([50, null])
    at(21); await drain()
    expect(world.sent).toEqual([{ id: 'X-t1', cents: 50 }])
  })
})

describe('a stop in the window', () => {
  it('a stop during the window of a raise wins: only the low bid is sent, and the raise comes back with the rest', async () => {
    await bid(50); at(5)
    await inside(() => stops.suppressCampaignBids('c', { actor: BUDGET }))
    at(21); await drain()
    expect(atAmazon()).toEqual({ g: 2, t1: 2, t2: 2 }); expect(world.sent.filter((s) => s.cents !== 2)).toEqual([])
    await inside(() => stops.restoreCampaignBids('c', { actor: BUDGET })); await drain()
    expect(atAmazon()).toEqual({ ...FULL, t1: 50 })
  })
})
