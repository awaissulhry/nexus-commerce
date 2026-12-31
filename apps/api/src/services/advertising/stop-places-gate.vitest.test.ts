/**
 * The percents of a stop through the REAL write gate: a pin and the Owner's lock hold them for every other writer, but what Nexus set to 0 for a stop comes back to
 * the very value that is held (`givesBack`, ads-write-gate.ts); and an hourly plan that may not write there gives nothing back. Made-up names and amounts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { amazonMock, atAmazon, closeWorld, db, dbMock, inside, openWorld, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'
vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
const told = vi.hoisted(() => [] as string[])
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async (n: { type: string; title: string; body: string }) => { told.push(`${n.type}: ${n.body}`); return 1 }) }))
vi.mock('./ads-engine-lock.js', async (original) => ({ ...(await original<object>()), engineLockHeld: async () => ({ held: false }), guardLiveRun: async (_e: string, fn: () => Promise<unknown>) => ({ ran: true, value: await fn() }), liveRunRefusal: async () => null }))
vi.mock('./ads-automation-state.service.js', async (original) => ({ ...(await original<object>()), getAutomationState: async () => ({ autonomy: 'AUTO', halted: false, degraded: false, haltReason: null, effectivelyStopped: false }) }))
/** The Owner locked the placements lever of this campaign at his own value (his product's brain); the gate and the engines read it here. */
const lock = vi.hoisted(() => ({ on: false }))
vi.mock('./brain/lever-owners.js', async (original) => ({ ...(await original<object>()), campaignLeverOwners: async (ids: string[]) => new Map(lock.on ? ids.map((id) => [id, { campaignId: id, name: id, market: 'IT', levers: { placements: { kind: 'locked', productId: 'p', market: 'IT', why: 'locked by the Owner' } } }]) : []) }))

const { runRankDefendCron } = await import('../../jobs/ad-rank-defend.job.js'), { runLowBidWatchOnce } = await import('../../jobs/ads-low-bid-watch.job.js'), { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js')
const { restoreCampaignBids, suppressCampaignBids } = await import('./ads-bid-suppression.service.js')
type Lanes = Record<string, number>
const T = 'PLACEMENT_TOP', P = 'PLACEMENT_PRODUCT_PAGE', BUDGET = 'automation:budget-manager-cron', DAY = 'automation:dayparting-s'
const list = (l: Lanes) => Object.entries(l).map(([placement, percentage]) => ({ placement, percentage })), map = (l: ReadonlyArray<{ placement: string; percentage: number }> = []): Lanes => Object.fromEntries([...l].filter((x) => x.percentage > 0).map((x) => [x.placement, x.percentage]).sort())
const amazon = () => map(world.lanes.get('X-c'))
const have = async (l: Lanes) => { world.lanes.set('X-c', list(l)); await inside(() => db().campaign.update({ where: { id: 'c' }, data: { dynamicBidding: { strategy: 'LEGACY_FOR_SALES', placementBidding: list(l) } } })) }
const drain = () => inside(() => drainAdsSyncOnce(200)), watch = async () => { const line = await inside(() => runLowBidWatchOnce()); await drain(); return line }
const stop = async (actor: string) => { await inside(() => suppressCampaignBids('c', { actor: actor as never, reason: 'test' })); await drain() }
const end = async (actor: string) => { await inside(() => restoreCampaignBids('c', { actor: actor as never, reason: 'test' })); await drain() }
vi.setConfig({ testTimeout: 60_000 })
beforeAll(async () => { for (const [k, v] of Object.entries({ NEXUS_AMAZON_ADS_MODE: 'live', NEXUS_BID_BRAIN_MODE: 'live' })) vi.stubEnv(k, v); await openWorld(); await inside(() => db().amazonAdsConnection.create({ data: { profileId: 'P-TEST', marketplace: 'IT', region: 'EU', isActive: true, accountLabel: 'Test', mode: 'production', writesEnabledAt: new Date() } as never })) }, 180_000)
afterAll(async () => { vi.unstubAllEnvs(); await closeWorld() }, 30_000)
beforeEach(async () => { await resetWorld(); lock.on = false; told.length = 0; await have({ [T]: 40, [P]: 20 }) })
const LOW = { g: 2, t1: 2, t2: 2 }, NORMAL = { g: 40, t1: 35, t2: 60 }

describe('a pin or a lock of the places, and a stop', () => {
  it('no lock: 0 and back', async () => { await stop(DAY); expect([atAmazon(), amazon()]).toEqual([LOW, {}]); await end(DAY); expect([atAmazon(), amazon()]).toEqual([NORMAL, { [T]: 40, [P]: 20 }]) })
  it('the Owner locked the places at his value; a closed window of a classic schedule stops it and opens again', async () => {
    lock.on = true; await stop(DAY); const inStop = [atAmazon(), amazon()]; await end(DAY); for (let i = 0; i < 4; i++) await watch()
    expect({ inStop, bids: atAmazon(), after: amazon() }).toEqual({ inStop: [LOW, {}], bids: NORMAL, after: { [T]: 40, [P]: 20 } })
  })
  it('the same with the budget stop, and Amazon is busy at the first try of the way back: the watch finishes', async () => {
    lock.on = true; await stop(BUDGET); world.lanesAnswer = { takes: false, error: 'HTTP 429 Too Many Requests' }; await end(BUDGET); world.lanesAnswer = null; for (let i = 0; i < 4; i++) await watch(); expect(amazon()).toEqual({ [T]: 40, [P]: 20 })
  })
  it('the Owner locked the places at his value, and an hourly plan (top 300) that leaves the campaign alone; the budget stops it and gives it back', async () => {
    await inside(async () => { await db().rankTarget.create({ data: { key: 'top300', name: 'top300', placement: T, biasPct: 300 } as never }); await db().adSchedule.create({ data: { id: 's', campaignId: 'c', name: 's', enabled: true, timezone: 'UTC', windows: [] as never, defaultTargetKey: 'top300' } as never }) })
    lock.on = true; await inside(() => runRankDefendCron()); expect(amazon()).toEqual({ [T]: 40, [P]: 20 }); await stop(BUDGET); await end(BUDGET); await inside(() => runRankDefendCron()); await watch(); expect(amazon()).toEqual({ [T]: 40, [P]: 20 })
  })
  it('a person pins the places (their page) in the middle of the stop', async () => {
    await stop(BUDGET); await inside(() => db().campaign.update({ where: { id: 'c' }, data: { pinPlacement: true } })); await end(BUDGET); for (let i = 0; i < 4; i++) await watch(); expect([atAmazon(), amazon()]).toEqual([NORMAL, { [T]: 40, [P]: 20 }])
  })
  it('they were pinned before the stop: the pin holds, and the percents stay as they are, as before', async () => { await inside(() => db().campaign.update({ where: { id: 'c' }, data: { pinPlacement: true } })); await stop(BUDGET); await watch(); expect([atAmazon(), amazon()]).toEqual([LOW, { [T]: 40, [P]: 20 }]); await end(BUDGET); await watch(); expect([atAmazon(), amazon()]).toEqual([NORMAL, { [T]: 40, [P]: 20 }]) })
  it('🔴 only the way back passes them: a rule and an engine are still refused', async () => {
    const { updatePlacementBidding } = await import('./ads-create.service.js'), ask = (actor: string) => inside(() => updatePlacementBidding({ campaignId: 'c', adjustments: list({ [T]: 90 }), partial: true, actor, reason: 'test' }))
    lock.on = true; expect(await ask('automation:rule-1')).toMatchObject({ ok: false, deniedAt: 'owner_locked' }); lock.on = false
    await inside(() => db().campaign.update({ where: { id: 'c' }, data: { pinPlacement: true } })); expect(await ask('automation:rule-1')).toMatchObject({ ok: false, deniedAt: 'authority_pin' }); expect(amazon()).toEqual({ [T]: 40, [P]: 20 })
  })
})
