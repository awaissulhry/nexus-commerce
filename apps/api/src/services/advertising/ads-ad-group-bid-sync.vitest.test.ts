/**
 * An ad group's default bid is read from Amazon, never guessed (ads-ad-group-bid-sync.service.ts): a new ad group made in
 * Seller Central, the hourly read, and what a stop and its give-back do with it. The real import, sync, suppression
 * service, queue and worker on PGlite; Amazon is a map (test-support/low-bid-world.ts).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { HALTED, OPEN, amazonMock, closeWorld, db, dbMock, destinationMock, gateMock, inside, later, nexus, openWorld, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'

vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('../outbound-destination.js', (original) => destinationMock(original as never))
vi.mock('./ads-write-gate.js', (original) => gateMock(original as never))
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async () => 0) }))

const { suppressCampaignBids, restoreCampaignBids, applyBaseBidDelta } = await import('./ads-bid-suppression.service.js')
const { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js')
const { ingestAdGroups } = await import('./ads-v1-sync.service.js')
const { syncAdGroupDefaultBids } = await import('./ads-ad-group-bid-sync.service.js')
const { updateAdGroupWithSync } = await import('./ads-mutation.service.js')

const RANK = 'automation:rank-defend-plan1' as const
const drain = () => inside(() => drainAdsSyncOnce(200))
const read = () => inside(() => syncAdGroupDefaultBids({ profileId: 'P', region: 'EU', externalCampaignIds: ['X-c'] }))
const arrives = () => inside(() => ingestAdGroups('P', [{ adGroupId: 'X-h', campaignId: 'X-c', name: 'made at Amazon', state: 'ENABLED' } as never]))
const madeThere = () => inside(() => db().adGroup.findFirstOrThrow({ where: { externalAdGroupId: 'X-h' }, select: { defaultBidCents: true, suppressedFromBidCents: true } }))

vi.setConfig({ testTimeout: 60_000 })
beforeAll(openWorld, 180_000)
afterAll(closeWorld, 30_000)
beforeEach(async () => { await resetWorld(); world.adGroupsAtAmazon.set('X-h', { campaignId: 'X-c' }); world.amazon.set('X-h', 20) })

describe('an ad group made in Seller Central', () => {
  it('arrives with the bid it has at Amazon, and a stop gives back that bid', async () => {
    await arrives()
    expect(await madeThere()).toEqual({ defaultBidCents: 20, suppressedFromBidCents: null })
    await inside(() => suppressCampaignBids('c', { actor: RANK })); await drain()
    expect(world.amazon.get('X-h')).toBe(2)
    await inside(() => restoreCampaignBids('c', { actor: RANK })); await drain()
    expect(world.amazon.get('X-h')).toBe(20)
  })

  it('its bid could not be read: it is "not known" (0), so nothing lowers, remembers or changes it until it is', async () => {
    world.amazon.delete('X-h')
    await arrives()
    expect((await madeThere()).defaultBidCents).toBe(0)
    await inside(() => suppressCampaignBids('c', { actor: RANK })); await drain()
    await inside(() => restoreCampaignBids('c', { actor: RANK })); await drain()
    await inside(() => applyBaseBidDelta('c', 20, { actor: RANK })); await drain()
    expect(world.sent.filter((s) => s.id === 'X-h')).toEqual([])
    world.amazon.set('X-h', 20)
    expect(await read()).toMatchObject({ updated: 1 })
    expect(await madeThere()).toEqual({ defaultBidCents: 20, suppressedFromBidCents: null })
  })

  it('known already: the import leaves its bid alone', async () => {
    await arrives(); world.amazon.set('X-h', 25); await arrives()
    expect((await madeThere()).defaultBidCents).toBe(20)
  })
})

describe('the hourly read', () => {
  it('corrects an old guess, and holds back an edit on its way', async () => {
    world.amazon.set('X-g', 33)
    await read()
    expect((await nexus()).g).toEqual([33, null])
    await inside(() => updateAdGroupWithSync({ adGroupId: 'g', patch: { defaultBidCents: 50 }, actor: 'user:u-1', manual: true }))
    await read()
    expect((await nexus()).g).toEqual([50, null])
  })

  it('never takes a stop\'s low bid for the normal one; a bid a person set at Amazon meanwhile comes back', async () => {
    await inside(() => suppressCampaignBids('c', { actor: RANK })); await drain()
    await inside(() => restoreCampaignBids('c', { actor: RANK }))
    world.gate = HALTED
    await drain(); await read()
    expect((await nexus()).g).toEqual([2, 40])
    await later(1)
    world.amazon.set('X-g', 55)
    await read()
    expect((await nexus()).g).toEqual([55, 55])
    world.gate = () => OPEN
    await inside(() => restoreCampaignBids('c', { actor: RANK })); await drain()
    expect(world.amazon.get('X-g')).toBe(55)
    expect(await nexus()).toMatchObject({ stop: 'none', g: [55, null] })
  })
})
