/**
 * An ads write needs ONE database connection. Where its queue row goes was asked over a second one while the write's own
 * transaction was open: with one connection the write waited for itself until it timed out, and many writes at once could empty
 * a pool, each holding one connection and waiting for another. On a real PostgreSQL with a pool of one and of three; nothing
 * stands in for the destination of a row here. Runs with NEXUS_TEST_CONCURRENT_PG_URL (scripts/run-real-postgres-tests.mjs).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { amazonMock, closeWorld, db, dbMock, gateMock, inside, nexus, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'

vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('./ads-write-gate.js', (original) => gateMock(original as never))
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async () => 0) }))

const { bulkUpdateAdTargetBids, stopPress, updateAdTargetWithSync, updateCampaignWithSync } = await import('./ads-mutation.service.js')
const { suppressCampaignBids } = await import('./ads-bid-suppression.service.js')
const { inPress, personsWindow } = await import('./person-window.js')
const { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js')

const PERSON = 'user:u-1' as const, own = { actor: PERSON, manual: true }

describe.skipIf(!concurrentDatabaseUrl())('an ads write and its connections', () => {
  vi.setConfig({ testTimeout: 120_000, hookTimeout: 180_000 })
  const open = async (maxConnections: number) => { world.database = await concurrentDatabase({ maxConnections }); await resetWorld() }
  beforeEach(() => { world.outsideTheTransaction = [] })
  afterEach(async () => { await closeWorld() })

  it('a pool of one: a bid, a budget, a press that is stopped, a stop of the campaign and the worker', async () => {
    await open(1)
    await inside(() => db().channelConnection.create({ data: { channelType: 'AMAZON', isActive: true, externalAccountId: 'account-1' } as never }))
    expect(await inside(() => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents: 50 }, ...own, applyImmediately: true }))).toMatchObject({ ok: true })
    expect(await inside(() => updateCampaignWithSync({ campaignId: 'c', patch: { dailyBudget: 30 }, ...own }))).toMatchObject({ ok: true })
    const pressId = await inside(() => inPress({ stopWindow: 'person' }, PERSON, async () => { await bulkUpdateAdTargetBids({ entries: [{ adTargetId: 't2', bidCents: 70 }], ...own, stopWindow: 'person' }); return personsWindow()!.press.id }))
    expect(await inside(() => stopPress(pressId))).toMatchObject({ ok: true, count: 1 }); expect((await nexus()).t2).toEqual([60, null])
    await inside(() => suppressCampaignBids('c', { actor: 'automation:rank-defend-s' })); await inside(() => drainAdsSyncOnce(50))
    expect((await nexus()).t1).toEqual([2, 50])
    const rows = await inside(() => db().outboundSyncQueue.findMany({ select: { channelConnectionId: true } }))
    expect(rows.length).toBeGreaterThan(4); expect(rows.every((r) => r.channelConnectionId != null)).toBe(true) // every row still knows its account
    expect(world.outsideTheTransaction).toEqual([])
  })

  it('a pool of three: twenty bids at the same moment are all saved', async () => {
    await open(3)
    await inside(() => db().adTarget.createMany({ data: Array.from({ length: 20 }, (_, k) => ({ id: `b${k}`, adGroupId: 'g', kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: `word ${k}`, externalTargetId: `X-b${k}`, bidCents: 50 })) as never }))
    const all = await inside(() => Promise.all(Array.from({ length: 20 }, (_, k) => updateAdTargetWithSync({ adTargetId: `b${k}`, patch: { bidCents: 60 }, ...own }))))
    expect(all.filter((o) => o.ok)).toHaveLength(20)
    expect(await inside(() => db().outboundSyncQueue.count())).toBe(20); expect(world.outsideTheTransaction).toEqual([])
  })
})
