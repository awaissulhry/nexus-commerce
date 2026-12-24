/**
 * A sync from Amazon never takes a stop's low bid for the normal bid (low-bid-memory.ts keepStopMemory): the hourly keyword
 * list, the target list and the export import. The real syncs, suppression service, queue and worker on PGlite; Amazon is a
 * map (test-support/low-bid-world.ts).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { HALTED, OPEN, amazonMock, atAmazon, closeWorld, db, dbMock, destinationMock, gateMock, inside, later, nexus, openWorld, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'

vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('../outbound-destination.js', (original) => destinationMock(original as never))
vi.mock('./ads-write-gate.js', (original) => gateMock(original as never))
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async () => 0) }))

const { suppressCampaignBids, restoreCampaignBids } = await import('./ads-bid-suppression.service.js')
const { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js')
const { syncKeywordsForAdGroups } = await import('./ads-keyword-list-sync.service.js')
const { ingestTargets } = await import('./ads-v1-sync.service.js')
const { reconcileFailedAmazonWrites } = await import('./ads-write-reconcile.service.js')

const RANK = 'automation:rank-defend-plan1' as const
const drain = () => inside(() => drainAdsSyncOnce(200))
const goLow = async () => { await inside(() => suppressCampaignBids('c', { actor: RANK, reason: 'night' })); await drain() }
const giveBack = () => inside(() => restoreCampaignBids('c', { actor: RANK, reason: 'day' }))
const listSync = () => inside(() => syncKeywordsForAdGroups({ profileId: 'P', region: 'EU', externalAdGroupIds: ['X-g'] }))
const imported = (cents: number) => inside(() => ingestTargets([{ targetId: 'X-t1', adGroupId: 'X-g', targetType: 'KEYWORD', targetDetails: { keyword: 'kw t1', matchType: 'EXACT' }, state: 'ENABLED', bid: cents / 100 } as never]))
const FULL = { g: 40, t1: 35, t2: 60 }

vi.setConfig({ testTimeout: 60_000 })
beforeAll(openWorld, 180_000)
afterAll(closeWorld, 30_000)
beforeEach(resetWorld)

describe('a low bid read back from Amazon', () => {
  it('the way back refused, then the list sync and the import: 2¢ is never the bid that comes back', async () => {
    await goLow()
    world.gate = HALTED
    await giveBack(); await drain()
    await listSync(); await imported(2); await listSync()
    expect(await nexus()).toMatchObject({ stop: 'lifting', t1: [2, 35], t2: [2, 60] })
    world.gate = () => OPEN
    await giveBack(); await drain()
    expect(atAmazon()).toEqual(FULL)
    expect(await nexus()).toMatchObject({ stop: 'none', t1: [35, null], t2: [60, null] })
  })

  it('Amazon busy at the give-back, and the sync comes first: the waiting bid is held, and lands', async () => {
    await goLow()
    await giveBack()
    world.fail = 'HTTP 429 too many requests'
    for (let i = 0; i < 4; i++) { await drain(); await later(0) }
    world.fail = null
    await listSync(); await imported(2)
    expect(await nexus()).toMatchObject({ t1: [35, 35], t2: [60, 60] })
    await drain()
    expect(atAmazon()).toEqual(FULL)
  })

  it('a give-back that failed before its memory was kept: the bid and its failed sign stay, so the sweep sends it again', async () => {
    await inside(() => db().adTarget.update({ where: { id: 't1' }, data: { lastSyncStatus: 'FAILED', lastSyncError: 'HTTP 503', lastSyncedAt: new Date(Date.now() - 3_600_000) } }))
    world.amazon.set('X-t1', 2)
    await listSync(); await imported(2)
    expect((await nexus()).t1).toEqual([35, null])
    expect((await inside(() => reconcileFailedAmazonWrites())).adTargets).toBe(1)
    await drain()
    expect(atAmazon()).toEqual(FULL)
  })

  it('any other failed bid is synced as before', async () => {
    await inside(() => db().adTarget.update({ where: { id: 't1' }, data: { bidCents: 50, lastSyncStatus: 'FAILED', lastSyncError: 'HTTP 503' } }))
    await listSync()
    expect((await nexus()).t1).toEqual([35, null])
  })
})

describe('another bid than the low one at Amazon', () => {
  it('a person set it there in the low hour: it is the normal bid, and comes back when the stop ends', async () => {
    await goLow()
    await later(1)
    world.amazon.set('X-t1', 50)
    await listSync()
    expect(await nexus()).toMatchObject({ stop: 'on', t1: [50, 50], t2: [2, 60] })
    await giveBack(); await drain()
    expect(atAmazon()).toEqual({ ...FULL, t1: 50 })
    expect(await nexus()).toMatchObject({ stop: 'none', t1: [50, null], t2: [60, null] })
  })

  it('a stop of several days (no recent write): the same', async () => {
    await goLow()
    await later(80)
    world.amazon.set('X-t1', 50)
    await imported(50)
    expect((await nexus()).t1).toEqual([50, 50])
  })

  it('a list read just after the write may be old: nothing is concluded from it', async () => {
    await goLow()
    world.amazon.set('X-t1', 50)
    await listSync()
    expect((await nexus()).t1).toEqual([50, 35])
  })

  it('the full bid, because the low one never landed: Nexus shows it, and the memory stays', async () => {
    await goLow()
    await later(1)
    world.amazon.set('X-t1', 35)
    await listSync()
    expect((await nexus()).t1).toEqual([35, 35])
  })

  it('an earlier stop bid of Nexus itself is no person\'s bid', async () => {
    await inside(() => suppressCampaignBids('c', { actor: RANK, floorCents: 9 })); await drain()
    const { refloorCampaignBids } = await import('./ads-bid-suppression.service.js')
    await inside(() => refloorCampaignBids('c', { actor: RANK, floorCents: 2 })); await drain()
    await later(1)
    world.amazon.set('X-t1', 9)
    await listSync()
    expect((await nexus()).t1).toEqual([9, 35])
  })

  it('no bid in the answer: the row keeps its own', async () => {
    await goLow()
    world.amazon.delete('X-t1')
    await listSync()
    expect((await nexus()).t1).toEqual([2, 35])
  })
})
