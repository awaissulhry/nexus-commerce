/**
 * A person pinned the places of a campaign that the bid brain runs, and a stop comes (the Owner, 1 January 2027: a stop also sets pinned places to 0 %). On a real
 * PostgreSQL, the whole tick of the brain, the real write gate, and a stand-in for Amazon that can be busy, lose its answer or be changed by hand.
 *
 *   a stop        0 % at Amazon, what Amazon had saved before it; busy or unanswered: asked again at the next tick
 *   its end       the pinned percents exactly, or what a person set since (in Nexus or at Amazon), never the plan's; also where the next hour is a Min-bid hour
 *   not a stop    the hours of the plan, its Min-bid hour, and what such an hour had saved before the pin
 *   random days   `FUZZ=from:how many` lives others
 *
 * Values are made up (public repo).
 */
import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { concurrentDatabase, concurrentDatabaseUrl } from '../../../test-support/concurrent-database.js'
import { seedAdsFixture } from '../../../test-support/ads-fixtures.js'
import { landAdWrites } from '../../../test-support/land-ad-writes.js'
import { withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../../db.js', () => ({ default: new Proxy({}, { get: (_target, key) => Reflect.get(database.client, key) }) }))
vi.mock('../../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() },
    getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}),
    getRedisRuntimeStatus: () => ({ configured: false, status: 'not-initialized' }), resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(),
    redis: { connection: null },
  }
})
/** Amazon, as a recorder: the campaign's current placements, and every placement PUT. */
const amz = vi.hoisted(() => ({ placements: [] as Array<{ placement: string; percentage: number }>, puts: [] as Array<{ externalId: string; patch: Record<string, unknown> }>, readFails: false, answer: null as null | { takes: boolean; error: string } }))
vi.mock('../ads-api-client.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../ads-api-client.js')>()
  return {
    ...real,
    listCampaignsV3: async (_ctx: unknown, q: { campaignIds?: string[] }) => {
      if (amz.readFails) throw new Error('Amazon read timed out')
      return (q.campaignIds ?? []).map((id) => ({ campaignId: id, dynamicBidding: { strategy: 'LEGACY_FOR_SALES', placementBidding: amz.placements } }))
    },
    updateCampaign: async (_ctx: unknown, externalId: string, patch: Record<string, unknown>) => {
      amz.puts.push({ externalId, patch })
      if (amz.answer) { if (amz.answer.takes) amz.placements = (patch.placementBidding as typeof amz.placements | undefined) ?? amz.placements; return { ok: false, mode: 'live', error: amz.answer.error, rawResponse: {} } }
      amz.placements = (patch.placementBidding as typeof amz.placements | undefined) ?? amz.placements
      return { ok: true, mode: 'live', rawResponse: {} }
    },
  }
})

/** The stock judge (ads-stock-risk.service.ts), stood in for: which ad groups are out of stock. */
const stock = vi.hoisted(() => ({ out: new Set<string>() }))
vi.mock('../ads-stock-risk.service.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  readStockAdGroups: async () => ({ adGroups: [...stock.out].map((id) => ({ id, risk: 'out-of-stock', products: [{ units: 0, daysOfCover: 0, lowBelowDays: 7, hasBuyBox: true }] })) }),
}))

const { runShadowOnce } = await import('./shadow.js')
const { setEnrollment } = await import('./enrollment.js')
const { BRAIN_ACTOR } = await import('./live.js')
const { setAutonomy } = await import('../ads-automation-state.service.js')
const { restoreCampaignBids, suppressCampaignBids } = await import('../ads-bid-suppression.service.js')
const { updatePlacementBidding } = await import('../ads-create.service.js'), { finishPlaces } = await import('../stop-places.js'), { reconcileFailedAmazonWrites } = await import('../ads-write-reconcile.service.js')

const W = `bb7_plans_${randomBytes(4).toString('hex')}`
const business = { workspaceId: W, actorUserId: null, membershipId: null, roleKeys: [] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const rows = async <T,>(sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows as T[]
const bidOf = async (id: string) => (await rows<{ b: number }>('SELECT "bidCents" b FROM "AdTarget" WHERE id = $1', [id]))[0].b
const NOW = new Date()
const DAY = 86_400_000
// The plan's clock (Europe/Rome, CEST in October): 12:00 serves the all-out target, 03:00 is a Min-bid hour.
const today = NOW.toISOString().slice(0, 10)
const NOON = new Date(`${today}T10:00:00Z`)
const NIGHT = new Date(`${today}T01:00:00Z`)
const at = (base: Date, minutes: number) => new Date(base.getTime() + minutes * 60_000)

describe.skipIf(!concurrentDatabaseUrl())('pinned places of a campaign that the bid brain runs (real PostgreSQL)', { timeout: 120_000 }, () => {
  beforeAll(async () => {
    vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
    vi.stubEnv('NEXUS_BID_BRAIN_MODE', 'live')
    vi.stubEnv('NEXUS_AMAZON_ADS_MODE', 'live')
    database = await concurrentDatabase()
    await database.pool.query('INSERT INTO "Workspace" (id,name,status,"createdByUserId","creationKey","updatedAt") VALUES ($1,$1,\'active\',\'test\',$1,now())', [W])
    await inside(async () => {
      const db = database.client
      await seedAdsFixture(db)
      const data = []
      for (const [target, d] of Object.entries({ 't-it': { clicks: 6, orders: 1 }, 't-low': { clicks: 2, orders: 0 } })) {
        for (let i = 1; i < 38; i++) {
          data.push({
            profileId: 'P-IT-TEST', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', date: new Date(NOW.getTime() - i * DAY), entityType: 'AD_TARGET',
            entityId: `EXT-${target}`, localEntityId: target, clicks: d.clicks, costMicros: BigInt(d.clicks * 300_000), currencyCode: 'EUR',
            orders7d: d.orders, sales7dCents: d.orders * 8000, reportedAt: new Date(NOW.getTime() - 3_600_000),
          })
        }
      }
      await db.amazonAdsDailyPerformance.createMany({ data })
      await db.adsStrategy.create({ data: { market: 'IT', level: 'MARKET', label: 'Test market (IT)', targetKind: 'ACOS', targetPct: 20, maxBidCents: 80, maxChangePct: 25, goal: 'PROFIT', updatedBy: 'user:test' } })
      await db.rankTarget.create({ data: { key: 'bb7-min', name: 'Min bid', pause: true, floorBidCents: 3 } })
      await db.rankTarget.create({ data: { key: 'bb7-allout', name: 'All-out', placement: 'PLACEMENT_TOP', biasPct: 150, maxCpcCents: 120, lanes: [{ placement: 'PLACEMENT_TOP', biasPct: 150 }, { placement: 'PLACEMENT_PRODUCT_PAGE', biasPct: 50 }] } })
      await db.adSchedule.create({ data: { campaignId: 'c-it', name: 'IT TEST PLAN', timezone: 'Europe/Rome', windows: [{ startHour: 0, endHour: 8, targetKey: 'bb7-min' }], defaultTargetKey: 'bb7-allout' } })
      await setAutonomy('AUTO', 'test')
      await setEnrollment({ campaignId: 'c-it', marketplace: 'IT', op: 'live', by: 'user:test', now: NOW })
    })
  }, 180_000)
  afterAll(async () => { await database?.close(); vi.unstubAllEnvs() }, 60_000)

  type Lanes = Record<string, number>
  const T = 'PLACEMENT_TOP', P = 'PLACEMENT_PRODUCT_PAGE', BUDGET = 'automation:budget-manager-cron', OWNER = 'user:u-owner', BUSY = { takes: false, error: 'HTTP 429 Too Many Requests' }, LOST = { takes: true, error: 'fetch failed: timeout' }
  const list = (l: Lanes) => Object.entries(l).map(([placement, percentage]) => ({ placement, percentage })), map = (l: unknown): Lanes => Object.fromEntries(((l as typeof amz.placements | null) ?? []).filter((x) => x.percentage > 0).map((x) => [x.placement, x.percentage]).sort() as Array<[string, number]>)
  const amazon = () => map(amz.placements), LIVE: Lanes = { [P]: 50, [T]: 900 }, noon = (m = 1) => at(NOON, m), night = (m = 1) => at(NIGHT, m)
  let n = 1
  const tick = (clock: Date = noon()) => inside(() => runShadowOnce({ now: at(NOW, ++n), mode: 'live', onlyOwned: true, clockNow: clock })), put = (sql: string, more: unknown[] = []) => database.pool.query(`UPDATE "Campaign" SET ${sql} WHERE id = 'c-it'`, more)
  const memory = async () => (await rows<{ p: unknown }>('SELECT "suppressedFromPlacements" p FROM "Campaign" WHERE id = \'c-it\''))[0]!.p
  const lanesBidding = (l: Lanes) => JSON.stringify({ placementBidding: list(l) }), pinIt = (on = true) => put(`"pinPlacement" = ${on}, "pinnedBy" = '${OWNER}'`)
  /** The campaign as it serves, with these percents at Amazon and in Nexus. */
  const have = async (l: Lanes, pinned = true) => { amz.answer = null; amz.placements = list(l); await put('"biddingStrategy" = \'LEGACY_FOR_SALES\', "suppressedFromPlacements" = NULL, "suppressedFromBiddingStrategy" = NULL, "lastSyncStatus" = \'SUCCESS\', "dynamicBidding" = $1::jsonb', [lanesBidding(l)]); await pinIt(pinned) }
  /** The import of the settings, every 20 minutes. */
  const read = () => put('"dynamicBidding" = $1::jsonb', [JSON.stringify({ placementBidding: amz.placements })])
  const stop = () => inside(() => suppressCampaignBids('c-it', { actor: BUDGET as never, floorCents: 3, reason: 'monthly cap reached' })), end = () => inside(() => restoreCampaignBids('c-it', { actor: BUDGET as never, reason: 'back under cap' }))
  const own = (placement: string, percentage: number) => inside(() => updatePlacementBidding({ campaignId: 'c-it', adjustments: [{ placement, percentage }], partial: true, actor: OWNER, manual: true, reason: 'mine' }))
  const plan = (on: boolean) => database.pool.query('UPDATE "AdSchedule" SET enabled = $1', [on])
  /** A plan enters its Min-bid hour at most twice a day: each test, and each random day, counts anew. */
  const freshHours = () => database.pool.query('DELETE FROM "AdvertisingActionLog" WHERE "actionType" = \'custom_event\'')
  beforeEach(async () => { await freshHours(); stock.out.clear(); vi.stubEnv('NEXUS_BID_BRAIN_MODE', 'live'); await end(); await plan(true); await have({}, false); await tick(); await inside(() => landAdWrites(database.client)) })

  it('🔴 a stop sets them to 0 %, and its end gives them back exactly: not the percents of the plan (150 and 50)', async () => {
    await have(LIVE); await tick(); expect(amazon()).toEqual(LIVE)
    await stop(); await tick(); expect([await bidOf('t-it'), amazon()]).toEqual([3, {}]); const puts = amz.puts.length; await tick(); expect(amz.puts.length).toBe(puts)
    await end(); await tick(); expect(await bidOf('t-it')).toBeGreaterThan(3); expect([amazon(), await memory()]).toEqual([LIVE, null]); await tick(); expect(amazon()).toEqual(LIVE)
  })
  it('the same when the products are out of stock (only the brain knows), and the watch leaves it to the brain', async () => {
    await have(LIVE); stock.out = new Set((await rows<{ id: string }>('SELECT id FROM "AdGroup" WHERE "campaignId" = \'c-it\'')).map((g) => g.id)); await tick(); expect(amazon()).toEqual({}); await inside(() => finishPlaces()); expect(amazon()).toEqual({})
    stock.out.clear(); await tick(); expect([amazon(), await memory()]).toEqual([LIVE, null])
  })
  it('🔴 no stop was ever on: the hours of the plan leave them alone, and what a Min-bid hour had saved before the pin stays saved until the pin is lifted', async () => {
    await have(LIVE); await tick(night()); expect([await bidOf('t-it'), amazon(), await memory()]).toEqual([3, LIVE, null]); await tick(noon()); expect(amazon()).toEqual(LIVE)
    await have({ [T]: 150, [P]: 50 }, false); await tick(night()); expect(amazon()).toEqual({}); await pinIt(); await tick(night()); for (let i = 0; i < 3; i++) await tick(noon(i)); expect(amazon()).toEqual({})
    // Nor does a stop that comes and goes then: they were pinned at 0.
    await stop(); await tick(); await end(); await tick(); expect(amazon()).toEqual({}); await pinIt(false); await tick(); expect(amazon()).toEqual({ [T]: 150, [P]: 50 })
  })
  it('🔴 pinned in the middle of a stop, also of one that came over a Min-bid hour: the percents from before come back', async () => {
    await plan(false); await have(LIVE, false); await stop(); await tick(); await pinIt(); await end(); await tick(); expect([amazon(), await memory()]).toEqual([LIVE, null])
    await have(LIVE, false); await stop(); await tick(); await pinIt(); await tick(); await tick(); await end(); await tick(); expect([amazon(), await memory()]).toEqual([LIVE, null])
    await plan(true); await have({ [T]: 150, [P]: 50 }, false); await tick(night()); await stop(); await tick(night()); await pinIt(); await end(); await tick(noon()); expect(amazon()).toEqual({ [T]: 150, [P]: 50 })
  })
  it('🔴 the stop ends inside a Min-bid hour: they come back at once, as outside of the brain', async () => {
    await have(LIVE); await tick(night()); await stop(); await tick(night()); expect(amazon()).toEqual({}); await end(); await tick(night()); expect([await bidOf('t-it'), amazon(), await memory()]).toEqual([3, LIVE, null]); await tick(noon()); expect(amazon()).toEqual(LIVE)
  })
  it('🔴 changed at Amazon: minutes before the stop (Nexus does not know it yet), and in the stop', async () => {
    await have(LIVE); amz.placements = list({ [T]: 100, [P]: 50 }); await stop(); await tick(); await end(); await tick(); expect(amazon()).toEqual({ [T]: 100, [P]: 50 })
    await have({ [P]: 50 }); amz.placements = list(LIVE); await stop(); await tick(); expect(amazon()).toEqual({}); await end(); await tick(); await read(); await tick(); expect(amazon()).toEqual(LIVE)
    await have(LIVE); await stop(); await tick(); amz.placements = list({ [T]: 100 }); await read(); await tick(); expect(amazon()).toEqual({}); await end(); await tick(); expect(amazon()).toEqual({ [T]: 100, [P]: 50 })
    // While Amazon was too busy for the 0 %.
    await have(LIVE); await stop(); amz.answer = BUSY; await tick(); amz.answer = null; amz.placements = list({ [T]: 100, [P]: 50 }); await tick(); expect(amazon()).toEqual({}); await end(); await tick(); expect(amazon()).toEqual({ [T]: 100, [P]: 50 })
    // In the first minutes after a pin that came in the middle of the stop.
    for (const imported of [true, false]) { await plan(false); await have(LIVE, false); await stop(); await tick(); await pinIt(); amz.placements = list({ [T]: 70 }); if (imported) await read(); await tick(); await read(); await tick(); expect(amazon()).toEqual({}); await end(); await tick(); expect([amazon(), await memory()]).toEqual([{ [T]: 70, [P]: 50 }, null]) }
  })
  it('🔴 Amazon is busy, or its answer is lost, at the 0 % and at the way back: the next tick asks again, without an import', async () => {
    for (const answer of [BUSY, LOST]) {
      await have(LIVE); await stop(); amz.answer = answer; await tick(); amz.answer = null; await tick(); expect(amazon()).toEqual({})
      await end(); amz.answer = answer; await tick(); await tick(); amz.answer = null; await tick(); expect([amazon(), await memory()]).toEqual([LIVE, null])
    }
  })
  it('a person sets one in Nexus in the stop: the next look sets it to 0 again, and theirs comes back', async () => {
    await have(LIVE); await stop(); await tick(); await own(T, 100); await tick(); expect(amazon()).toEqual({}); await end(); await tick(); expect([amazon(), await memory()]).toEqual([{ [T]: 100, [P]: 50 }, null])
  })
  it('the server switch of the brain goes off or on in the middle of a stop', async () => {
    await have(LIVE); await stop(); await tick(); vi.stubEnv('NEXUS_BID_BRAIN_MODE', 'shadow'); await inside(() => finishPlaces()); expect(amazon()).toEqual({}); await end(); await inside(() => finishPlaces()); expect([amazon(), await memory()]).toEqual([LIVE, null])
    await have(LIVE); await stop(); expect(amazon()).toEqual({}); vi.stubEnv('NEXUS_BID_BRAIN_MODE', 'live'); await tick(); expect(amazon()).toEqual({}); await end(); await tick(); expect([amazon(), await memory()]).toEqual([LIVE, null])
  })
  it('🔴 the brain is switched on in a Min-bid hour of the old engine: bids that it remembers are no stop, and pinned places stay', async () => {
    await have(LIVE); await database.pool.query('DELETE FROM "BidBrainDecision"'); await database.pool.query('UPDATE "AdvertisingActionLog" SET "userId" = \'automation:x\' WHERE "userId" = $1', [BRAIN_ACTOR]); const [s] = await rows<{ id: string }>('SELECT id FROM "AdSchedule" WHERE "campaignId" = \'c-it\'')
    vi.stubEnv('NEXUS_BID_BRAIN_MODE', 'shadow'); await inside(() => suppressCampaignBids('c-it', { actor: `automation:rank-defend-${s!.id}` as never, floorCents: 3, reason: 'Min-bid hour' })); vi.stubEnv('NEXUS_BID_BRAIN_MODE', 'live'); await inside(() => landAdWrites(database.client))
    await tick(night()); await tick(noon()); expect([amazon(), await memory()]).toEqual([LIVE, null])
    await database.pool.query('UPDATE "AdTarget" SET "bidCents" = 40, "suppressedFromBidCents" = NULL WHERE "adGroupId" IN (SELECT id FROM "AdGroup" WHERE "campaignId" = \'c-it\') AND NOT "isNegative"'); await put('"bidsSuppressedAt" = NULL, "bidsSuppressedFloorCents" = NULL, "bidsSuppressedBy" = NULL')
  })
  it('🔴 a memory from a version that did not note who wrote it is not given back past the pin', async () => {
    await have({ [T]: 100 }); await put('"suppressedFromPlacements" = $1::jsonb', [JSON.stringify(list(LIVE))]); await tick(); expect(amazon()).toEqual({ [T]: 100 }); await stop(); await tick(); expect(amazon()).toEqual({}); await end(); await tick(); expect(amazon()).toEqual({ [T]: 100 })
  })
  it('🔴 the stop has ended, and a Min-bid hour keeps them at 0 when a person pins: they stay until the pin is lifted, also when the brain leaves the campaign', async () => {
    const plans = { [T]: 150, [P]: 50 }
    await have(plans, false); await tick(); await stop(); await tick(); await end(); await tick(night()); await pinIt(); await tick(night()); await tick(); expect(amazon()).toEqual({}); vi.stubEnv('NEXUS_BID_BRAIN_MODE', 'shadow'); await inside(() => finishPlaces()); expect(amazon()).toEqual({}); vi.stubEnv('NEXUS_BID_BRAIN_MODE', 'live'); await pinIt(false); await tick(); expect(amazon()).toEqual(plans)
    await freshHours(); await have(plans, false); await tick(night()); await stop(); await tick(night()); await end(); await tick(night()); await pinIt(); await tick(night()); await tick(); expect(amazon()).toEqual({})
    // A stop outside of the brain then, over a percent that the person set: theirs comes back.
    vi.stubEnv('NEXUS_BID_BRAIN_MODE', 'shadow'); await own(T, 100); await stop(); expect(amazon()).toEqual({}); await end(); await inside(() => finishPlaces()); expect(amazon()).toMatchObject({ [T]: 100 })
  })
  it('🔴 Amazon is busy when a person sets one in a stop, and they pin it, before or after: theirs comes back', async () => {
    await plan(false)
    for (const first of [true, false]) { await have(LIVE, false); await stop(); await tick(); if (first) await pinIt(); amz.answer = BUSY; await own(T, 100); amz.answer = null; if (!first) await pinIt(); await tick(); await end(); await tick(); await tick(); expect([amazon(), await memory()]).toEqual([{ [T]: 100, [P]: 50 }, null]) }
    // The same with the brain away for a while.
    await have(LIVE, false); await stop(); await tick(); vi.stubEnv('NEXUS_BID_BRAIN_MODE', 'shadow'); await inside(() => finishPlaces()); await own(T, 100); await pinIt(); vi.stubEnv('NEXUS_BID_BRAIN_MODE', 'live'); await tick(); await end(); await tick(); await tick(); expect([amazon(), await memory()]).toEqual([{ [T]: 100, [P]: 50 }, null])
  })
  it('🔴 a place that the brain does not manage (Amazon Business): 0 in the stop, also when it is set at Amazon meanwhile, and back after it, also when the pin is lifted in between', async () => {
    const B = 'SITE_AMAZON_BUSINESS'; await plan(false)
    await have({ [B]: 200 }); await stop(); await tick(); expect(amazon()).toEqual({}); await pinIt(false); await end(); await tick(); await read(); await tick(); expect([amazon(), await memory()]).toEqual([{ [B]: 200 }, null])
    await have({ [T]: 900 }); await stop(); await tick(); amz.placements = list({ [B]: 70 }); await read(); await tick(); expect(amazon()).toEqual({}); await end(); await tick(); expect(amazon()).toEqual({ [B]: 70, [T]: 900 })
  })
  it('🔴 Amazon is busy at the 0 %, and the pin is lifted before it is asked again: 0 at the next tick, without an import', async () => {
    await plan(false); await have(LIVE); await stop(); amz.answer = BUSY; await tick(); await pinIt(false); await tick(); amz.answer = null; await tick(); expect(amazon()).toEqual({}); await end(); await tick(); expect([amazon(), await memory()]).toEqual([LIVE, null])
  })
  it('🔴 changed by hand at Amazon after the end of the stop, before the brain looks: it stays, whether Nexus has read it or not', async () => {
    await plan(false)
    for (const imported of [true, false]) for (const first of [LIVE, { [P]: 50 }] as Lanes[]) { await have(first); await stop(); await tick(); await end(); amz.placements = list({ [T]: 70 }); if (imported) await read(); await tick(); await read(); await tick(); expect([amazon(), await memory()]).toEqual([{ [T]: 70, [P]: 50 }, null]) }
    const B = 'SITE_AMAZON_BUSINESS'; await have(LIVE); await stop(); await tick(); await end(); amz.placements = list({ [B]: 70 }); await read(); await tick(); expect(amazon()).toEqual({ ...LIVE, [B]: 70 })
  })
  it('🔴 a Min-bid hour, the brain goes away, a stop outside of it comes, and a person pins: the percents from before come back', async () => {
    const plans = { [T]: 150, [P]: 50 }; await have(plans, false); await tick(night()); vi.stubEnv('NEXUS_BID_BRAIN_MODE', 'shadow'); await stop(); await inside(() => finishPlaces()); await pinIt(); await end(); await inside(() => finishPlaces()); await inside(() => finishPlaces()); expect([amazon(), await memory()]).toEqual([plans, null])
  })
  it('🔴 Amazon says no for good once at the way back: asked again hours later, with every place that was set to 0', async () => {
    const B = 'SITE_AMAZON_BUSINESS'; await plan(false); await have({ [B]: 200 }); await stop(); await tick(); await end(); amz.answer = { takes: false, error: '[ADS-LIVE] PUT /sp/campaigns → 400: INVALID_ARGUMENT' }; await tick(); amz.answer = null; await tick(); expect(amazon()).toEqual({})
    const kept = await memory() as Array<{ refused: object }>; await put('"suppressedFromPlacements" = $1::jsonb', [JSON.stringify(kept.map((l) => ({ ...l, refused: { ...l.refused, at: new Date(Date.now() - 7 * 3_600_000).toISOString() } })))]); await tick(); expect([amazon(), await memory()]).toEqual([{ [B]: 200 }, null])
  })
  it('🔴 nobody else passes the pin: the brain with an hour, pinned after its run had read the campaign, and a write that says it gives back', async () => {
    const { writeOwnedPlacements } = await import('./live-writer.js'), { openEngineGuard } = await import('../ads-engine-guard.js'), { minBidLanes } = await import('./plan-hour.js')
    await have(LIVE); const guard = await inside(() => openEngineGuard('bid-brain', { now: new Date() })), ask = (more: object) => inside(() => updatePlacementBidding({ campaignId: 'c-it', adjustments: list({ [T]: 0 }), partial: true, actor: BRAIN_ACTOR, reason: 'x', ...more }))
    for (const by of [undefined, { held: 'hour' as const, note: false }, { held: 'stop' as const, note: false }]) expect(await inside(() => writeOwnedPlacements([{ campaignId: 'c-it', market: 'IT', lanes: minBidLanes('LEGACY_FOR_SALES'), current: list(LIVE), maxBidCents: 3, dataDay: today, key: 'bb7-min', note: 'an hour', recipe: 'stop', ...(by ? { by } : {}) }], { runId: 'r', guard }))).toMatchObject({ written: 0, refused: 1 })
    for (const more of [{}, { endsFloor: true }, { brainStop: true }]) expect(await ask(more)).toMatchObject({ ok: false, deniedAt: 'authority_pin' }); expect([amazon(), await memory()]).toEqual([LIVE, null])
  })

  for (const moves of [false, true]) it(`🔴 random days${moves ? ', the pin comes and goes (no plan)' : ', pinned, under a plan'}: in a stop, once Amazon answers, every percent is 0 after a tick; after it the last one that a person chose`, async () => {
    const [from, count] = (process.env.FUZZ ?? '1:12').split(':').map(Number) as [number, number], wrong: string[] = [], groups = (await rows<{ id: string }>('SELECT id FROM "AdGroup" WHERE "campaignId" = \'c-it\'')).map((g) => g.id)
    const random = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
    for (let seed = from; seed < from + count; seed++) {
      const r = random(seed * 7919 + 13), pick = <X,>(a: readonly X[]): X => a[Math.floor(r() * a.length)]!; for (let i = 0; i < 5; i++) r()
      stock.out.clear(); await end(); await plan(!moves); const first: Lanes = { [T]: pick([0, 300, 900]), [P]: pick([0, 40]) }; await have(first, !moves || r() < 0.5); await tick(); const want: Lanes = { ...first }, did: string[] = [JSON.stringify(first)]; let cap = false, clock = noon()
      // Where no pin is, a 0 % that Amazon was too busy for is sent again by the sweep of failed writes.
      const look = async () => { if (moves) await inside(() => reconcileFailedAmazonWrites({ limit: 50 })); await tick(clock) }, on = () => cap || stock.out.size > 0, check = (when: string, l: Lanes) => { if (JSON.stringify(amazon()) !== JSON.stringify(map(list(l)))) wrong.push(`seed ${seed}: ${when} ${JSON.stringify(amazon())}, wants ${JSON.stringify(map(list(l)))}: ${did.join(' | ')}`) }
      for (let i = 0; i < 14 && !wrong.length; i++) {
        const op = pick(['stop', 'stop', 'end', 'end', 'out of stock', 'in stock', 'busy', 'lost', 'fine', 'fine', 'person', 'amazon', 'amazon', 'night', 'noon', 'import', 'sweep', 'watch', 'tick', 'tick', 'tick', ...(moves ? ['pin', 'pin', 'lift', 'lift'] : [])])
        if (op === 'person') { if (amz.answer) continue; const p = pick([T, P]), pct = pick([0, 55, 250]); did.push(`person ${p} ${pct}`); await own(p, pct); want[p] = pct }
        // At Amazon by hand, where a percent that is not 0 is somebody's: in a stop a 0 there is the stop's.
        // Where no pin is, the brain gives back what it had saved itself (old): then nobody changes it at Amazon in the stop, and the look at its end comes first.
        else if (op === 'amazon') { const free = !(await rows<{ p: boolean }>('SELECT "pinPlacement" p FROM "Campaign" WHERE id = \'c-it\''))[0]!.p; if (amz.answer || (free && on())) continue; const p = pick([T, P]), pct = pick([70, 120]); if (moves && !on()) { did.push('tick'); await look() } did.push(`at Amazon ${p} ${pct}`); amz.placements = list({ ...map(amz.placements), [p]: pct }); await read(); want[p] = pct; if (on()) { did.push('tick'); await tick(clock) } }
        else { did.push(op); if (op === 'stop') { await stop(); cap = true } else if (op === 'end') { await end(); cap = false } else if (op === 'out of stock') stock.out = new Set(groups); else if (op === 'in stock') stock.out.clear(); else if (op === 'pin' || op === 'lift') await pinIt(op === 'pin'); else if (op === 'busy') amz.answer = BUSY; else if (op === 'lost') amz.answer = LOST; else if (op === 'fine') amz.answer = null; else if (op === 'night') { await freshHours(); clock = night() } else if (op === 'noon') clock = noon(); else if (op === 'import') await read(); else if (op === 'sweep') await inside(() => reconcileFailedAmazonWrites({ limit: 50 })); else if (op === 'watch') await inside(() => finishPlaces()); else { await look(); if (!amz.answer) check(on() ? 'in the stop' : 'without a stop', on() ? {} : want) } }
      }
      amz.answer = null; await look(); check('at the end of the day', on() ? {} : want); await end(); stock.out.clear(); did.push('everything ends'); await tick(clock); await tick(noon()); check('after it', want); if ((await memory()) != null) wrong.push(`seed ${seed}: a memory stays ${JSON.stringify(await memory())}: ${did.join(' | ')}`)
      if (wrong.length > 2) break
    }
    expect(wrong).toEqual([])
  }, 3_600_000)
})
