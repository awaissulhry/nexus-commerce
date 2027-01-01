/**
 * BID BRAIN BB-7 — an owned campaign's hourly plan carried out by the brain, on a real PostgreSQL (the throwaway
 * PostgreSQL 17 of scripts/run-real-postgres-tests.mjs, row-level policies on, business profiles ON), the server switch
 * `live`, the ads mode LIVE (the real write gate) and Amazon a recorder (its current placements read, its PUT kept).
 *
 *   serving hour   the plan's placement % is written once, as the brain, inside the 120¢ ceiling; a rerun writes nothing;
 *                  rank-defend writes nothing for the campaign; the plan's receipt says what it holds
 *   Min-bid hour   every serving keyword floored to the plan's 3¢ as the brain, and ONE entry recorded for the anti-flap;
 *                  a rerun in the same hour writes nothing and records no second entry
 *   after it       the next serving hour gives the bids back in one write each (not 25 % at a time from 3¢); bid-page fix
 *                  10-10: the product cycle's run inside the floor (with evidence) stores the give-back, and the tick that
 *                  lifts the floor (no evidence) gives back the goal's bid, never "no evidence to pool"
 *   AB-2           a monthly-cap stop on an "up and down" campaign at 900 % top of search: the same tick sets every lane to
 *                  0 % and switches to down only (the campaign write, the gate asked) — 60¢ → 3¢; the lift gives the bids,
 *                  the lanes and the strategy back exactly; another engine may not touch the strategy; a campaign the brain
 *                  does not own and a shadow ceiling get nothing; a second stop the same UTC day keeps down only until the
 *                  next day; C: a person's own strategy during a stop is a hold the brain leaves until it ends; B4: with
 *                  the switch off, the stop owner's restore (or a person's Restore) gives the lanes and the strategy back;
 *                  B1/B2: op shadow, approved, puts them back and clears them; B3: op live is refused while one is owed;
 *                  a give-back whose placement write is refused keeps the saved lanes, says so, and runs again
 *
 * Values are made up (public repo).
 */
import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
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
const amz = vi.hoisted(() => ({ placements: [] as Array<{ placement: string; percentage: number }>, puts: [] as Array<{ externalId: string; patch: Record<string, unknown> }>, readFails: false }))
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
const { giveBackPlan, readSnapshot, setEnrollment } = await import('./enrollment.js')
const { BRAIN_ACTOR } = await import('./live.js')
const { setAutonomy } = await import('../ads-automation-state.service.js')
const { runRankDefendOnce } = await import('../../../jobs/ad-rank-defend.job.js')
const { restoreCampaignBids, suppressCampaignBids } = await import('../ads-bid-suppression.service.js')
const { applyRetailGuard } = await import('../ads-retail-readiness.service.js')
const { ADS_BID_BRAIN_ENROLLMENT_TOOLS } = await import('../../agents/tools/ads-bid-brain-enrollment.tools.js')
const { loadMarket } = await import('./load.js')
const { updateCampaignWithSync } = await import('../ads-mutation.service.js')
const { stackMaxCents } = await import('./stop-recipe.js')
const { decideApproval, runOrQueueTool } = await import('../../agents/approval-gate.service.js')

const W = `bb7_plans_${randomBytes(4).toString('hex')}`
const business = { workspaceId: W, actorUserId: null, membershipId: null, roleKeys: [] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const rows = async <T,>(sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows as T[]
const bidOf = async (id: string) => (await rows<{ b: number }>('SELECT "bidCents" b FROM "AdTarget" WHERE id = $1', [id]))[0].b
const person = (userId: string, via: 'claude' | 'app') => ({
  kind: 'user' as const, userId, label: `Person ${userId}`, via, workspace: business,
  permissions: { isOwner: false, permissions: new Set<string>([...Object.values(FEATURES), ...Object.values(FIELDS)]) },
})
const NOW = new Date()
const DAY = 86_400_000
// The plan's clock (Europe/Rome, CEST in October): 12:00 serves the all-out target, 03:00 is a Min-bid hour.
const today = NOW.toISOString().slice(0, 10)
const NOON = new Date(`${today}T10:00:00Z`)
const NIGHT = new Date(`${today}T01:00:00Z`)
const at = (base: Date, minutes: number) => new Date(base.getTime() + minutes * 60_000)

describe.skipIf(!concurrentDatabaseUrl())('BB-7 — an owned campaign\'s hourly plan, carried out by the brain (real PostgreSQL)', { timeout: 120_000 }, () => {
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
  // Hours or days lie between two tests: what a person changed in the one before has arrived (while it waits, the brain yields).
  beforeEach(async () => { await inside(() => landAdWrites(database.client)) })

  it('a serving hour: the plan\'s placements written once, as the brain, inside the 120¢ ceiling; rank-defend leaves it', async () => {
    // A full run (the goal moves happen there); the ticks after it are the light between-slots ones.
    const r = await inside(() => runShadowOnce({ now: at(NOW, 1), mode: 'live', clockNow: NOON }))
    const it = r.markets.find((m) => m.market === 'IT')!
    expect(it.placements).toMatchObject({ written: 1, refused: 0 })
    expect(amz.puts).toHaveLength(1)
    const sent = Object.fromEntries((amz.puts[0].patch.placementBidding as typeof amz.placements).map((p) => [p.placement, p.percentage]))
    const maxBid = Math.max(...(await rows<{ b: number }>('SELECT "bidCents" b FROM "AdTarget" a JOIN "AdGroup" g ON g.id = a."adGroupId" WHERE g."campaignId" = \'c-it\' AND NOT a."isNegative"')).map((x) => x.b))
    expect(sent.PLACEMENT_TOP).toBe(Math.min(150, Math.floor((120 / maxBid - 1) * 100)))
    expect(sent.PLACEMENT_PRODUCT_PAGE).toBe(Math.min(50, Math.floor((120 / maxBid - 1) * 100)))
    expect(sent.PLACEMENT_TOP).toBeLessThan(150)
    expect(maxBid * (1 + sent.PLACEMENT_TOP / 100)).toBeLessThanOrEqual(120)
    const [log] = await rows<{ userId: string }>('SELECT "userId" FROM "AdvertisingActionLog" WHERE "entityId" = \'c-it\' AND "actionType" = \'update_placement_bidding\'')
    expect(log.userId).toBe(BRAIN_ACTOR)
    expect(await rows('SELECT "lastApplied" FROM "AdSchedule" WHERE "campaignId" = \'c-it\'')).toEqual([{ lastApplied: 'bb7-allout' }])
    // The same hour again: nothing to change.
    await inside(() => runShadowOnce({ now: at(NOW, 2), mode: 'live', onlyOwned: true, clockNow: at(NOON, 15) }))
    expect(amz.puts).toHaveLength(1)
    // Rank-defend runs the plan's schedule for every campaign but this one (its dry run shows what it would take).
    const rank = await inside(() => runRankDefendOnce({ dryRun: true }))
    expect(rank.brainOwned).toBe(1)
    expect(rank.decisions.map((d) => (d as { campaignId?: string }).campaignId)).not.toContain('c-it')
    expect(await rows('SELECT 1 FROM "AdvertisingActionLog" WHERE "entityId" = \'c-it\' AND "userId" LIKE \'automation:rank-%\'')).toEqual([])
    expect(amz.puts).toHaveLength(1)
  })

  it('a Min-bid hour: every serving keyword floored to 3¢ as the brain, one anti-flap entry; a rerun does nothing more', async () => {
    const before = { 't-it': await bidOf('t-it'), 't-low': await bidOf('t-low') }
    expect(before['t-it']).toBeGreaterThan(3)
    await inside(() => runShadowOnce({ now: at(NOW, 3), mode: 'live', onlyOwned: true, clockNow: NIGHT }))
    expect(await bidOf('t-it')).toBe(3)
    expect(await bidOf('t-low')).toBe(3)
    const floors = await rows<{ userId: string; n: number }>('SELECT "userId", count(*)::int n FROM "AdvertisingActionLog" WHERE "entityId" IN (\'t-it\', \'t-low\') AND "createdAt" > now() - interval \'1 minute\' AND "payloadAfter" ->> \'bidCents\' = \'3\' GROUP BY "userId"')
    expect(floors).toEqual([{ userId: BRAIN_ACTOR, n: 2 }])
    // Review 2 — the floors' memory, where rank-defend's and the stops' give-back read it.
    const [schedule] = await rows<{ id: string }>('SELECT id FROM "AdSchedule" WHERE "campaignId" = \'c-it\'')
    expect(await rows('SELECT "bidsSuppressedBy", "bidsSuppressedFloorCents" FROM "Campaign" WHERE id = \'c-it\'')).toEqual([{ bidsSuppressedBy: `automation:rank-defend-${schedule.id}`, bidsSuppressedFloorCents: 3 }])
    expect(await rows('SELECT id, "suppressedFromBidCents" AS m FROM "AdTarget" WHERE id IN (\'t-it\', \'t-low\') ORDER BY id')).toEqual([{ id: 't-it', m: before['t-it'] }, { id: 't-low', m: before['t-low'] }])
    const entries = () => rows<{ n: number }>('SELECT count(*)::int n FROM "AdvertisingActionLog" WHERE "entityId" = \'c-it\' AND "actionType" = \'custom_event\' AND ("payloadAfter" ->> \'rankMinBidEntry\')::boolean')
    expect(await entries()).toEqual([{ n: 1 }])
    const queued = (await rows<{ n: number }>('SELECT count(*)::int n FROM "OutboundSyncQueue" WHERE "workspaceId" = $1', [W]))[0].n
    await inside(() => runShadowOnce({ now: at(NOW, 4), mode: 'live', onlyOwned: true, clockNow: at(NIGHT, 15) }))
    expect(await entries()).toEqual([{ n: 1 }])
    expect((await rows<{ n: number }>('SELECT count(*)::int n FROM "OutboundSyncQueue" WHERE "workspaceId" = $1', [W]))[0].n).toBe(queued)
    // Live fix 10-08 — the same tick set every placement to 0 % (the floor is not lifted again at a placement); the rerun
    // in the same hour writes nothing more.
    expect(amz.puts).toHaveLength(2)
    const zeroed = amz.puts[1].patch.placementBidding as typeof amz.placements
    expect(zeroed.map((p) => p.placement)).toEqual(expect.arrayContaining(['PLACEMENT_TOP', 'PLACEMENT_PRODUCT_PAGE']))
    expect(zeroed.every((p) => p.percentage === 0)).toBe(true)
    const [zeroLog] = await rows<{ userId: string }>('SELECT "userId" FROM "AdvertisingActionLog" WHERE "entityId" = \'c-it\' AND "actionType" = \'update_placement_bidding\' ORDER BY "createdAt" DESC LIMIT 1')
    expect(zeroLog.userId).toBe(BRAIN_ACTOR)
    // Bid-page fix 10-10 — the product cycle's bids step runs once a data day, with evidence, inside this floor: it writes
    // nothing more and records no entry, and it stores the give-back the tick that lifts the floor uses.
    const putsInFloor = amz.puts.length
    await inside(() => runShadowOnce({ now: at(NOW, 4.5), mode: 'live', clockNow: at(NIGHT, 20), scope: { campaignIds: new Set(['c-it']), market: 'IT' } }))
    expect(amz.puts).toHaveLength(putsInFloor)
    expect(await entries()).toEqual([{ n: 1 }])
    expect((await rows<{ n: number }>('SELECT count(*)::int n FROM "OutboundSyncQueue" WHERE "workspaceId" = $1', [W]))[0].n).toBe(queued)
    const [inFloor] = await rows<{ layer: string; g: { fromCents: number; why: string } | null }>('SELECT layer, evidence -> \'giveBack\' g FROM "BidBrainDecision" WHERE "targetId" = \'t-it\' ORDER BY "createdAt" DESC LIMIT 1')
    expect(inFloor.layer).toBe('min_bid_hour')
    expect(inFloor.g).toMatchObject({ fromCents: before['t-it'], why: expect.stringMatching(/^goal: /) })
    ;(globalThis as { __bb7Before?: typeof before }).__bb7Before = before
  })

  it('the serving hour after gives each bid back in one write, not 25 % at a time from the floor', async () => {
    const before = (globalThis as { __bb7Before?: Record<string, number> }).__bb7Before!
    await inside(() => runShadowOnce({ now: at(NOW, 5), mode: 'live', onlyOwned: true, clockNow: at(NOON, 60) }))
    // Live fix 10-08 — the plan's lanes come back with the serving hour (its blended target sets all three).
    expect(amz.puts).toHaveLength(3)
    const lanes = Object.fromEntries((amz.puts[2].patch.placementBidding as typeof amz.placements).map((p) => [p.placement, p.percentage]))
    expect(lanes.PLACEMENT_TOP).toBeGreaterThan(0)
    expect(lanes.PLACEMENT_PRODUCT_PAGE).toBeGreaterThan(0)
    expect(lanes.PLACEMENT_REST_OF_SEARCH ?? 0).toBe(0)
    const back = await bidOf('t-it')
    // Back to the bid before the floor, or one step from it toward the goal: never 3¢ × 1.25.
    expect(back).toBeGreaterThanOrEqual(Math.floor(before['t-it'] * 0.75))
    const [last] = await rows<{ layer: string; why: string }>('SELECT layer, why FROM "BidBrainDecision" WHERE "targetId" = \'t-it\' ORDER BY "createdAt" DESC LIMIT 1')
    expect(last.layer).toBe('restore')
    expect(last.why).toMatch(/back to/)
    // Bid-page fix 10-10 — the bid given back is the goal's, decided with evidence during the floor: never "no evidence to pool".
    expect(last.why).toMatch(/the goal as the run with evidence decided it during the floor/)
    expect(last.why).not.toMatch(/no evidence to pool/)
    // The memory goes with the give-back, and the plan's floor mark with the last of it.
    expect(await rows('SELECT "suppressedFromBidCents" AS m FROM "AdTarget" WHERE id IN (\'t-it\', \'t-low\')')).toEqual([{ m: null }, { m: null }])
    expect(await rows('SELECT "bidsSuppressedAt" AS at FROM "Campaign" WHERE id = \'c-it\'')).toEqual([{ at: null }])
  })

  it('review 2 — handed back in a Min-bid hour (switch to shadow): the plan\'s own engine gives every bid back from the memory', async () => {
    const before = { 't-it': await bidOf('t-it'), 't-low': await bidOf('t-low') }
    await inside(() => runShadowOnce({ now: at(NOW, 6), mode: 'live', onlyOwned: true, clockNow: at(NIGHT, 30) }))
    expect(await bidOf('t-it')).toBe(3)
    const [schedule] = await rows<{ id: string }>('SELECT id FROM "AdSchedule" WHERE "campaignId" = \'c-it\'')
    vi.stubEnv('NEXUS_BID_BRAIN_MODE', 'shadow')
    try {
      // Rank-defend runs the campaign again (its dry run takes it) …
      const rank = await inside(() => runRankDefendOnce({ dryRun: true }))
      expect(rank.decisions.map((d) => (d as { campaignId?: string }).campaignId)).toContain('c-it')
      // … and its serving-hour give-back (restoreCampaignBids, as the plan's schedule) puts every bid back.
      await inside(() => restoreCampaignBids('c-it', { actor: `automation:rank-defend-${schedule.id}` as never, reason: 'test: serving hour' }))
      expect(await bidOf('t-it')).toBe(before['t-it'])
      expect(await bidOf('t-low')).toBe(before['t-low'])
      expect(await rows('SELECT "bidsSuppressedAt" AS at FROM "Campaign" WHERE id = \'c-it\'')).toEqual([{ at: null }])
    } finally {
      vi.stubEnv('NEXUS_BID_BRAIN_MODE', 'live')
    }
  })

  it('review 2 — op shadow is refused while a floor the brain set has no memory, and points to give-back', async () => {
    const tool = ADS_BID_BRAIN_ENROLLMENT_TOOLS[0]
    await database.pool.query('UPDATE "AdTarget" SET "bidCents" = 3, "suppressedFromBidCents" = NULL WHERE id = \'t-low\'')
    const refused = await inside(() => tool.handler({ campaignId: 'c-it', op: 'shadow' }, {} as never))
    expect(refused).toMatchObject({ ok: false, error: expect.stringMatching(/cannot go back to shadow now: 1 keyword sits at a floor the bid brain set that no engine would give back after it.*Use op give-back/) })
    // A memory no owner's mark points at is no better: still refused.
    await database.pool.query('UPDATE "AdTarget" SET "suppressedFromBidCents" = 5 WHERE id = \'t-low\'')
    expect(await inside(() => tool.handler({ campaignId: 'c-it', op: 'shadow' }, {} as never))).toMatchObject({ ok: false })
    // The memory and the plan's floor mark, as the brain's Min-bid floor leaves them: rank-defend gives it back — allowed.
    const [schedule] = await rows<{ id: string }>('SELECT id FROM "AdSchedule" WHERE "campaignId" = \'c-it\'')
    await database.pool.query('UPDATE "Campaign" SET "bidsSuppressedAt" = now(), "bidsSuppressedFloorCents" = 3, "bidsSuppressedBy" = $1 WHERE id = \'c-it\'', [`automation:rank-defend-${schedule.id}`])
    expect(await inside(() => tool.handler({ campaignId: 'c-it', op: 'shadow' }, {} as never))).toMatchObject({ ok: true })
    await database.pool.query('UPDATE "Campaign" SET "bidsSuppressedAt" = NULL, "bidsSuppressedFloorCents" = NULL, "bidsSuppressedBy" = NULL WHERE id = \'c-it\'')
    await database.pool.query('UPDATE "AdTarget" SET "bidCents" = 5, "suppressedFromBidCents" = NULL WHERE id = \'t-low\'')
  })

  it('review B1 — out of stock, then back in stock: the brain\'s own stock floor gives the bid back (never a stop)', async () => {
    const before = await bidOf('t-it')
    stock.out.add('g-c-it')
    await inside(() => runShadowOnce({ now: at(NOW, 20), mode: 'live', onlyOwned: true, clockNow: at(NOON, 120) }))
    const floor = await bidOf('t-it')
    expect(floor).toBeLessThan(before)
    expect(await rows('SELECT "suppressedFromBidCents" AS m FROM "AdTarget" WHERE id = \'t-it\'')).toEqual([{ m: before }])
    stock.out.clear()
    await inside(() => runShadowOnce({ now: at(NOW, 21), mode: 'live', onlyOwned: true, clockNow: at(NOON, 135) }))
    expect(await bidOf('t-it')).toBe(before)
    const [last] = await rows<{ layer: string }>('SELECT layer FROM "BidBrainDecision" WHERE "targetId" = \'t-it\' ORDER BY "createdAt" DESC LIMIT 1')
    expect(last.layer).toBe('restore')
  })

  it('review B1 — a give-back the gate refused (the worker put the floor back): the next tick gives it back again', async () => {
    const before = await bidOf('t-it')
    stock.out.add('g-c-it')
    await inside(() => runShadowOnce({ now: at(NOW, 22), mode: 'live', onlyOwned: true, clockNow: at(NOON, 150) }))
    const floor = await bidOf('t-it')
    stock.out.clear()
    await inside(() => runShadowOnce({ now: at(NOW, 23), mode: 'live', onlyOwned: true, clockNow: at(NOON, 165) }))
    expect(await bidOf('t-it')).toBe(before)
    // Refused at dispatch: the worker puts the floor back.
    await database.pool.query('UPDATE "AdTarget" SET "bidCents" = $1 WHERE id = \'t-it\'', [floor])
    // Pre-go-live 1 — a give-back still waiting at the floor: op shadow is refused (no engine would give it back).
    const waiting = await inside(() => ADS_BID_BRAIN_ENROLLMENT_TOOLS[0].handler({ campaignId: 'c-it', op: 'shadow' }, {} as never))
    expect(waiting).toMatchObject({ ok: false, error: expect.stringMatching(/cannot go back to shadow now: 1 keyword sits at a floor/) })
    await inside(() => runShadowOnce({ now: at(NOW, 24), mode: 'live', onlyOwned: true, clockNow: at(NOON, 180) }))
    expect(await bidOf('t-it')).toBe(before)
  })

  it('pre-go-live 3 — a monthly-cap stop declared during a Min-bid hour is still in force after the hour; a second owner\'s stop outlives the first', async () => {
    const BUDGET = 'automation:budget-manager-cron'
    const RETAIL = 'automation:retail-guard'
    const before = await bidOf('t-it')
    const night = new Date(NIGHT.getTime() + DAY)
    const noon = new Date(NOON.getTime() + DAY)
    await inside(() => runShadowOnce({ now: at(NOW, 25), mode: 'live', onlyOwned: true, clockNow: night }))
    expect(await bidOf('t-it')).toBe(3)
    // The cap is reached while the brain's Min-bid floor holds the mark: the stop lands (it takes the mark).
    expect(await inside(() => suppressCampaignBids('c-it', { actor: BUDGET as never, floorCents: 2, reason: 'monthly cap reached' }))).toBe(0)
    expect(await rows('SELECT "bidsSuppressedBy", "bidsSuppressedFloorCents" FROM "Campaign" WHERE id = \'c-it\'')).toEqual([{ bidsSuppressedBy: BUDGET, bidsSuppressedFloorCents: 2 }])
    await inside(() => runShadowOnce({ now: at(NOW, 26), mode: 'live', onlyOwned: true, clockNow: at(night, 15) }))
    expect(await bidOf('t-it')).toBe(2)
    // The Min-bid hour ends: the stop is still in force.
    await inside(() => runShadowOnce({ now: at(NOW, 27), mode: 'live', onlyOwned: true, clockNow: noon }))
    expect(await bidOf('t-it')).toBe(2)
    // A second owner's stop on top: kept as a STOP hold; the first owner's lift leaves it in force.
    await inside(() => suppressCampaignBids('c-it', { actor: RETAIL as never, floorCents: 2, reason: 'unsellable' }))
    expect(await rows('SELECT kind, by FROM "BidHold" WHERE "campaignId" = \'c-it\' AND "endedAt" IS NULL AND "targetId" IS NULL')).toEqual([{ kind: 'STOP', by: RETAIL }])
    await inside(() => restoreCampaignBids('c-it', { actor: BUDGET as never, reason: 'back under cap' }))
    await inside(() => runShadowOnce({ now: at(NOW, 28), mode: 'live', onlyOwned: true, clockNow: at(noon, 15) }))
    expect(await bidOf('t-it')).toBe(2)
    // The second owner lifts too: the bid comes back.
    await inside(() => restoreCampaignBids('c-it', { actor: RETAIL as never, reason: 'sellable again' }))
    await inside(() => runShadowOnce({ now: at(NOW, 29), mode: 'live', onlyOwned: true, clockNow: at(noon, 30) }))
    expect(await bidOf('t-it')).toBe(before)
  })

  it('review B2 — the plan switched off during its Min-bid floor: the next tick gives the bids back and clears its mark', async () => {
    const before = await bidOf('t-it')
    // Tomorrow's night (a new UTC day: the anti-flap count starts again).
    const tomorrowNight = new Date(NIGHT.getTime() + DAY)
    await inside(() => runShadowOnce({ now: at(NOW, 30), mode: 'live', onlyOwned: true, clockNow: tomorrowNight }))
    expect(await bidOf('t-it')).toBe(3)
    await database.pool.query('UPDATE "AdSchedule" SET enabled = false WHERE "campaignId" = \'c-it\'')
    await inside(() => runShadowOnce({ now: at(NOW, 31), mode: 'live', onlyOwned: true, clockNow: at(tomorrowNight, 15) }))
    expect(await bidOf('t-it')).toBe(before)
    expect(await rows('SELECT "bidsSuppressedAt" AS at FROM "Campaign" WHERE id = \'c-it\'')).toEqual([{ at: null }])
  })

  it('#513 review — the second owner\'s STOP hold takes the mark when the first lifts (its own 2¢ floor, not the strategy\'s 4¢); the retail guard lifts it once it no longer flags the campaign', async () => {
    const BUDGET = 'automation:budget-manager-cron'
    const RETAIL = 'automation:retail-guard'
    await database.pool.query('UPDATE "AdsStrategy" SET "stopMethod" = \'LOW_BIDS\', "stopBidCents" = 4 WHERE market = \'IT\' AND level = \'MARKET\'')
    try {
      const before = await bidOf('t-it')
      const noon = new Date(NOON.getTime() + 2 * DAY)
      await inside(() => suppressCampaignBids('c-it', { actor: BUDGET as never, floorCents: 5, reason: 'monthly cap reached' }))
      await inside(() => runShadowOnce({ now: at(NOW, 32), mode: 'live', onlyOwned: true, clockNow: noon }))
      expect(await bidOf('t-it')).toBe(5)
      // The guard's stop on top, at its own 2¢: a STOP hold, and the lower floor wins (not the strategy's 4¢ stop bid).
      await inside(() => suppressCampaignBids('c-it', { actor: RETAIL as never, floorCents: 2, reason: 'unsellable' }))
      await inside(() => runShadowOnce({ now: at(NOW, 33), mode: 'live', onlyOwned: true, clockNow: at(noon, 15) }))
      expect(await bidOf('t-it')).toBe(2)
      // The cap's owner lifts: the guard's stop takes the mark at its own floor; the hold ends; the saved bid stays.
      await inside(() => restoreCampaignBids('c-it', { actor: BUDGET as never, reason: 'back under cap' }))
      expect(await rows('SELECT "bidsSuppressedBy", "bidsSuppressedFloorCents" FROM "Campaign" WHERE id = \'c-it\'')).toEqual([{ bidsSuppressedBy: RETAIL, bidsSuppressedFloorCents: 2 }])
      expect(await rows('SELECT count(*)::int AS n FROM "BidHold" WHERE "campaignId" = \'c-it\' AND kind = \'STOP\' AND "endedAt" IS NULL')).toEqual([{ n: 0 }])
      expect(await rows('SELECT "floorCents", reason FROM "BidHold" WHERE "campaignId" = \'c-it\' AND kind = \'STOP\' AND by = $1 ORDER BY "createdAt" DESC LIMIT 1', [RETAIL])).toEqual([{ floorCents: 2, reason: 'unsellable' }])
      expect(await rows('SELECT "suppressedFromBidCents" AS m FROM "AdTarget" WHERE id = \'t-it\'')).toEqual([{ m: before }])
      await inside(() => runShadowOnce({ now: at(NOW, 34), mode: 'live', onlyOwned: true, clockNow: at(noon, 30) }))
      expect(await bidOf('t-it')).toBe(2)
      // The guard no longer flags it, minutes after its stop: too young to lift (#513 follow-up: 2-hour damping).
      expect(await inside(() => applyRetailGuard({ campaignIds: [], sellable: ['c-it'], actor: 'retail-guard' }))).toMatchObject({ lifted: [], waiting: ['c-it'] })
      // Two hours on: its run lifts its own stop, and the brain gives the bid back.
      await database.pool.query('UPDATE "Campaign" SET "bidsSuppressedAt" = "bidsSuppressedAt" - interval \'2 hours\' WHERE id = \'c-it\'')
      expect(await inside(() => applyRetailGuard({ campaignIds: [], sellable: ['c-it'], actor: 'retail-guard' }))).toMatchObject({ lifted: ['c-it'] })
      expect(await rows('SELECT "bidsSuppressedAt" AS at FROM "Campaign" WHERE id = \'c-it\'')).toEqual([{ at: null }])
      await inside(() => runShadowOnce({ now: at(NOW, 35), mode: 'live', onlyOwned: true, clockNow: at(noon, 45) }))
      expect(await bidOf('t-it')).toBe(before)
    } finally {
      await database.pool.query('UPDATE "AdsStrategy" SET "stopMethod" = NULL, "stopBidCents" = NULL WHERE market = \'IT\' AND level = \'MARKET\'')
    }
  })

  it('review 7 — a between-slots tick reads the owned campaigns only, no evidence, and stores no goal-less rows', async () => {
    const light = await inside(() => loadMarket('IT', { now: NOW, campaignIds: new Set(['c-it']), light: true }))
    expect([...light.campaigns.keys()]).toEqual(['c-it'])
    expect(light.evidence.size).toBe(0)
    expect(light.light).toBe(true)
    expect(await rows('SELECT count(*)::int n FROM "BidBrainDecision" WHERE layer = \'no_goal\'')).toEqual([{ n: 0 }])
  })

  it('live fix 10-08 — a Min-bid tick zeroes the placements with the floors; a give-back then puts the placements of LIVE time back', async () => {
    await database.pool.query('UPDATE "AdSchedule" SET enabled = true WHERE "campaignId" = \'c-it\'')
    // The placements the campaign had when it went LIVE, kept in its snapshot.
    await database.pool.query('UPDATE "BidBrainEnrollment" SET snapshot = jsonb_set(snapshot::jsonb, \'{placements}\', $1::jsonb) WHERE "campaignId" = \'c-it\'', [JSON.stringify([{ placement: 'PLACEMENT_TOP', percentage: 150 }, { placement: 'PLACEMENT_PRODUCT_PAGE', percentage: 50 }])])
    // The placements live now, as the serving hour before left them.
    amz.placements = [{ placement: 'PLACEMENT_TOP', percentage: 120 }, { placement: 'PLACEMENT_PRODUCT_PAGE', percentage: 40 }]
    await database.pool.query('UPDATE "Campaign" SET "dynamicBidding" = $1::jsonb WHERE id = \'c-it\'', [JSON.stringify({ strategy: 'LEGACY_FOR_SALES', placementBidding: amz.placements })])
    const night = new Date(NIGHT.getTime() + 3 * DAY)
    const puts = amz.puts.length
    await inside(() => runShadowOnce({ now: at(NOW, 40), mode: 'live', onlyOwned: true, clockNow: night }))
    expect(await bidOf('t-it')).toBe(3)
    expect(amz.puts.length).toBeGreaterThan(puts)
    expect((amz.puts.at(-1)!.patch.placementBidding as typeof amz.placements).every((p) => p.percentage === 0)).toBe(true)
    const [row] = await rows<{ snapshot: unknown }>('SELECT snapshot FROM "BidBrainEnrollment" WHERE "campaignId" = \'c-it\'')
    const plan = await inside(() => giveBackPlan('c-it', readSnapshot(row.snapshot)!))
    expect(plan.placements?.to).toEqual([{ placement: 'PLACEMENT_TOP', percentage: 150 }, { placement: 'PLACEMENT_PRODUCT_PAGE', percentage: 50 }])
    expect(plan.placements?.from.every((p) => p.percentage === 0)).toBe(true)
    expect(plan.raises).toBeGreaterThan(0)
  })

  it('AB-2 — a monthly-cap stop on an up-and-down campaign at 900 % top of search: lanes 0 % and down only with the 3¢ floors; the lift gives everything back exactly', async () => {
    const BUDGET = 'automation:budget-manager-cron'
    type P = { placement: string; percentage: number }
    // No plan here: a stop needs no hour. Settle first: the Min-bid floor and the lanes the test before left come back.
    await database.pool.query('UPDATE "AdSchedule" SET enabled = false WHERE "campaignId" = \'c-it\'')
    await inside(() => runShadowOnce({ now: at(NOW, 50), mode: 'live', onlyOwned: true, clockNow: at(NOW, 50) }))
    const memory = async () => (await rows<{ p: unknown; s: string | null; b: string }>('SELECT "suppressedFromPlacements" p, "suppressedFromBiddingStrategy" s, "biddingStrategy" b FROM "Campaign" WHERE id = \'c-it\''))[0]
    expect(await memory()).toMatchObject({ p: null, s: null })
    const LIVE: P[] = [{ placement: 'PLACEMENT_TOP', percentage: 900 }, { placement: 'PLACEMENT_PRODUCT_PAGE', percentage: 50 }]
    amz.placements = LIVE
    await database.pool.query('UPDATE "Campaign" SET "biddingStrategy" = \'AUTO_FOR_SALES\', "dynamicBidding" = $1::jsonb WHERE id IN (\'c-it\', \'c-pin\')', [JSON.stringify({ placementBidding: LIVE })])
    // c-pin: allowlisted, never enrolled, held at a stop by the cap too — the brain decides it in shadow only.
    await database.pool.query('UPDATE "Campaign" SET "bidsSuppressedAt" = now(), "bidsSuppressedFloorCents" = 3, "bidsSuppressedBy" = $1 WHERE id = \'c-pin\'', [BUDGET])
    const before = await bidOf('t-it')
    expect(before).toBeGreaterThan(3)
    expect(stackMaxCents(3, LIVE, 'AUTO_FOR_SALES')).toBe(60)
    const switches = () => rows<{ before: string; after: string; layer: string; queued: boolean }>('SELECT "payloadBefore" ->> \'biddingStrategy\' AS before, "payloadAfter" ->> \'biddingStrategy\' AS after, evidence -> \'brain\' ->> \'layer\' AS layer, "outboundQueueId" IS NOT NULL AS queued FROM "AdvertisingActionLog" WHERE "entityId" = \'c-it\' AND "actionType" = \'AD_BIDDING_STRATEGY_UPDATE\' AND "userId" = $1 ORDER BY "createdAt"', [BRAIN_ACTOR])

    await inside(() => suppressCampaignBids('c-it', { actor: BUDGET as never, floorCents: 3, reason: 'monthly cap reached' }))
    // The server switch in shadow: the brain owns nothing, so nothing of the recipe happens.
    vi.stubEnv('NEXUS_BID_BRAIN_MODE', 'shadow')
    const puts = amz.puts.length
    let shadowRun = ''
    try {
      shadowRun = (await inside(() => runShadowOnce({ now: at(NOW, 51), mode: 'shadow', clockNow: at(NOW, 51) }))).runId
    } finally {
      vi.stubEnv('NEXUS_BID_BRAIN_MODE', 'live')
    }
    expect(amz.puts.length).toBe(puts)
    expect(await memory()).toEqual({ p: null, s: null, b: 'AUTO_FOR_SALES' })
    expect(await switches()).toEqual([])
    // (The shadow run's rows hold the same decisions: dropped, so the live run's rows — with the recipe's why — are stored.)
    await database.pool.query('DELETE FROM "BidBrainDecision" WHERE "runId" = $1', [shadowRun])

    // Live: one full run (c-pin decided in shadow beside it). The keywords at 3¢, every lane at 0 %, down only.
    await inside(() => runShadowOnce({ now: at(NOW, 52), mode: 'live', clockNow: at(NOW, 52) }))
    expect(await bidOf('t-it')).toBe(3)
    expect(amz.puts.length).toBe(puts + 1)
    expect(amz.puts.at(-1)!.externalId).toBe('EXT-c-it')
    expect((amz.puts.at(-1)!.patch.placementBidding as P[]).every((p) => p.percentage === 0)).toBe(true)
    expect(await memory()).toEqual({ p: LIVE, s: 'AUTO_FOR_SALES', b: 'LEGACY_FOR_SALES' })
    expect(await switches()).toEqual([{ before: 'AUTO_FOR_SALES', after: 'LEGACY_FOR_SALES', layer: 'stop', queued: true }])
    const bids = (await rows<{ b: number }>('SELECT "bidCents" b FROM "AdTarget" a JOIN "AdGroup" g ON g.id = a."adGroupId" WHERE g."campaignId" = \'c-it\' AND NOT a."isNegative"')).map((x) => x.b)
    expect(stackMaxCents(Math.max(...bids), amz.placements, (await memory()).b)).toBe(3)
    const [last] = await rows<{ why: string }>('SELECT why FROM "BidBrainDecision" WHERE "targetId" = \'t-it\' ORDER BY "createdAt" DESC LIMIT 1')
    expect(last.why).toMatch(/stop recipe: every placement at 0 %; bidding strategy up and down → down only while the stop lasts/)
    // Not owned: c-pin keeps its lanes and its strategy, and holds no memory.
    expect(amz.puts.some((x) => x.externalId === 'EXT-c-pin')).toBe(false)
    expect(await rows('SELECT "biddingStrategy" b, "suppressedFromPlacements" p, "suppressedFromBiddingStrategy" s FROM "Campaign" WHERE id = \'c-pin\'')).toEqual([{ b: 'AUTO_FOR_SALES', p: null, s: null }])
    // A rerun in the stop writes nothing more.
    await inside(() => runShadowOnce({ now: at(NOW, 53), mode: 'live', onlyOwned: true, clockNow: at(NOW, 53) }))
    expect(amz.puts.length).toBe(puts + 1)
    expect(await switches()).toHaveLength(1)

    // One owner per lever: another automatic writer may not set the strategy back; nothing changes.
    const other = await inside(() => updateCampaignWithSync({ campaignId: 'c-it', patch: { biddingStrategy: 'AUTO_FOR_SALES' }, actor: 'automation:retail-guard', reason: 'test', askGate: true }))
    expect(other).toMatchObject({ ok: false, error: expect.stringMatching(/one writer per lever\): automation:retail-guard may not change its bidding strategy/) })
    expect((await memory()).b).toBe('LEGACY_FOR_SALES')

    // The cap lifts: the bids, the lanes and the strategy come back in the same tick, exactly as before the stop.
    await inside(() => restoreCampaignBids('c-it', { actor: BUDGET as never, reason: 'back under cap' }))
    await inside(() => runShadowOnce({ now: at(NOW, 54), mode: 'live', onlyOwned: true, clockNow: at(NOW, 54) }))
    expect(await bidOf('t-it')).toBe(before)
    expect(amz.puts.length).toBe(puts + 2)
    expect(amz.puts.at(-1)!.patch.placementBidding).toEqual(LIVE)
    expect(await memory()).toEqual({ p: null, s: null, b: 'AUTO_FOR_SALES' })
    expect(await switches()).toEqual([
      { before: 'AUTO_FOR_SALES', after: 'LEGACY_FOR_SALES', layer: 'stop', queued: true },
      { before: 'LEGACY_FOR_SALES', after: 'AUTO_FOR_SALES', layer: 'restore', queued: true },
    ])
    await database.pool.query('UPDATE "Campaign" SET "bidsSuppressedAt" = NULL, "bidsSuppressedFloorCents" = NULL, "bidsSuppressedBy" = NULL WHERE id = \'c-pin\'')
  })

  it('AB-2 — the anti-flap: a second stop the same UTC day switches down again; its end keeps down only until the next UTC day, and says why', async () => {
    const BUDGET = 'automation:budget-manager-cron'
    const strategy = async () => (await rows<{ b: string; s: string | null }>('SELECT "biddingStrategy" b, "suppressedFromBiddingStrategy" s FROM "Campaign" WHERE id = \'c-it\''))[0]
    const before = await bidOf('t-it')
    await inside(() => suppressCampaignBids('c-it', { actor: BUDGET as never, floorCents: 3, reason: 'monthly cap reached again' }))
    await inside(() => runShadowOnce({ now: at(NOW, 55), mode: 'live', onlyOwned: true, clockNow: at(NOW, 55) }))
    // The third switch today: the switch down is the stop's brake, never held back.
    expect(await strategy()).toEqual({ b: 'LEGACY_FOR_SALES', s: 'AUTO_FOR_SALES' })
    expect(await bidOf('t-it')).toBe(3)
    await inside(() => restoreCampaignBids('c-it', { actor: BUDGET as never, reason: 'back under cap' }))
    const r = await inside(() => runShadowOnce({ now: at(NOW, 56), mode: 'live', onlyOwned: true, clockNow: at(NOW, 56) }))
    expect(await bidOf('t-it')).toBe(before)
    expect(await strategy()).toEqual({ b: 'LEGACY_FOR_SALES', s: 'AUTO_FOR_SALES' })
    const it = r.markets.find((m) => m.market === 'IT')!
    expect(it.strategies?.byCampaign.get('c-it')).toMatchObject({ sent: 'held', why: expect.stringMatching(/kept down only until tomorrow \(UTC\): it switched 3 times today, at most 2 a day/) })
    // The lanes do not wait for the strategy: they are back.
    expect(amz.placements).toEqual([{ placement: 'PLACEMENT_TOP', percentage: 900 }, { placement: 'PLACEMENT_PRODUCT_PAGE', percentage: 50 }])
    // The next UTC day: the count starts again, and up and down comes back.
    await inside(() => runShadowOnce({ now: at(NOW, 57), mode: 'live', onlyOwned: true, clockNow: new Date(NOW.getTime() + DAY) }))
    expect(await strategy()).toEqual({ b: 'AUTO_FOR_SALES', s: null })
  })

  it('🔴 a stop passes the pin of the places through the real gate, and its end gives the pinned % back; an hour of a plan does not pass it', async () => {
    const BUDGET = 'automation:budget-manager-cron', clock = (m: number) => new Date(NOW.getTime() + DAY + m * 60_000), LIVE = [{ placement: 'PLACEMENT_TOP', percentage: 900 }, { placement: 'PLACEMENT_PRODUCT_PAGE', percentage: 50 }]
    const memory = async () => (await rows<{ p: unknown }>('SELECT "suppressedFromPlacements" p FROM "Campaign" WHERE id = \'c-it\''))[0].p, tick = (m: number) => inside(() => runShadowOnce({ now: at(NOW, m), mode: 'live', onlyOwned: true, clockNow: clock(m) }))
    expect(amz.placements).toEqual(LIVE)
    await database.pool.query('UPDATE "Campaign" SET "pinPlacement" = true, "pinnedBy" = \'user:u-owner\', "biddingStrategy" = \'LEGACY_FOR_SALES\' WHERE id = \'c-it\'')
    try {
      await inside(() => suppressCampaignBids('c-it', { actor: BUDGET as never, floorCents: 3, reason: 'monthly cap reached' })); await tick(58)
      expect(amz.placements.every((p) => p.percentage === 0)).toBe(true); expect(await memory()).toEqual(LIVE)
      // The brain itself, where no stop is on, is refused as before.
      const { updatePlacementBidding } = await import('../ads-create.service.js'), ask = (percentage: number, more: object = {}) => inside(() => updatePlacementBidding({ campaignId: 'c-it', adjustments: [{ placement: 'PLACEMENT_PRODUCT_PAGE', percentage }], partial: true, actor: 'automation:bid-brain', reason: 'an hour', ...more }))
      await inside(() => restoreCampaignBids('c-it', { actor: BUDGET as never, reason: 'back under cap' })); await tick(59)
      expect(amz.placements).toEqual(LIVE); expect(await memory()).toBeNull()
      // Also with the mark of a stop, where it asks for more.
      for (const r of [await ask(300), await ask(0), await ask(60, { lowers: true })]) expect(r).toMatchObject({ ok: false, deniedAt: 'authority_pin' })
      expect(amz.placements).toEqual(LIVE)
    } finally { await database.pool.query('UPDATE "Campaign" SET "pinPlacement" = false, "pinnedBy" = NULL, "biddingStrategy" = \'AUTO_FOR_SALES\' WHERE id = \'c-it\'') }
  })

  it('AB-2 C — a person\'s own strategy during a stop is a hold: the brain leaves it until it ends, then the stop switches again', async () => {
    const BUDGET = 'automation:budget-manager-cron'
    const clock = (m: number) => new Date(NOW.getTime() + 3 * DAY + m * 60_000)
    const strategyNow = async () => (await rows<{ b: string; s: string | null }>('SELECT "biddingStrategy" b, "suppressedFromBiddingStrategy" s FROM "Campaign" WHERE id = \'c-it\''))[0]
    await inside(() => suppressCampaignBids('c-it', { actor: BUDGET as never, floorCents: 3, reason: 'monthly cap reached' }))
    await inside(() => runShadowOnce({ now: at(NOW, 60), mode: 'live', onlyOwned: true, clockNow: clock(0) }))
    expect(await strategyNow()).toEqual({ b: 'LEGACY_FOR_SALES', s: 'AUTO_FOR_SALES' })
    // The Owner sets up and down himself during the stop: his own strategy, held 60 days like his bid.
    const own = await inside(() => updateCampaignWithSync({ campaignId: 'c-it', patch: { biddingStrategy: 'AUTO_FOR_SALES' }, actor: 'user:u-owner', reason: 'my own strategy', manual: true, askGate: true }))
    expect(own).toMatchObject({ ok: true })
    expect(await rows('SELECT kind, by, round(extract(epoch from (until - "createdAt")) / 86400)::int AS days FROM "BidHold" WHERE "campaignId" = \'c-it\' AND kind = \'STRATEGY\' AND "endedAt" IS NULL')).toEqual([{ kind: 'STRATEGY', by: 'user:u-owner', days: 60 }])
    const r = await inside(() => runShadowOnce({ now: at(NOW, 61), mode: 'live', onlyOwned: true, clockNow: clock(15) }))
    expect((await strategyNow()).b).toBe('AUTO_FOR_SALES')
    expect(r.markets.find((m) => m.market === 'IT')!.strategies?.byCampaign.get('c-it')).toMatchObject({ sent: 'held', why: expect.stringMatching(/a person's own \(held by user:u-owner until \d{4}-\d{2}-\d{2}\): kept up and down/) })
    // His hold holds the strategy, never the bids: the stop keeps them at 3¢.
    expect(await bidOf('t-it')).toBe(3)
    // The hold ends with the stop still running: down only again. The person's change arrived long before (while it waits, the brain yields).
    await inside(() => landAdWrites(database.client))
    await database.pool.query('UPDATE "BidHold" SET "endedAt" = now(), "endedBy" = \'test\' WHERE "campaignId" = \'c-it\' AND kind = \'STRATEGY\'')
    await inside(() => runShadowOnce({ now: at(NOW, 62), mode: 'live', onlyOwned: true, clockNow: clock(30) }))
    expect((await strategyNow()).b).toBe('LEGACY_FOR_SALES')
  })

  it('AB-2 B4 — the server switch off in a stop: the stop owner\'s restore gives back the lanes and the strategy the brain saved; with no stop left, a person\'s Restore does', async () => {
    const BUDGET = 'automation:budget-manager-cron'
    type P = { placement: string; percentage: number }
    const LIVE: P[] = [{ placement: 'PLACEMENT_TOP', percentage: 900 }, { placement: 'PLACEMENT_PRODUCT_PAGE', percentage: 50 }]
    const memory = async () => (await rows<{ b: string; p: unknown; s: string | null }>('SELECT "biddingStrategy" b, "suppressedFromPlacements" p, "suppressedFromBiddingStrategy" s FROM "Campaign" WHERE id = \'c-it\''))[0]
    // As the last test left it: in the cap's stop, every lane at 0 %, down only, both saved.
    expect(await memory()).toEqual({ b: 'LEGACY_FOR_SALES', p: LIVE, s: 'AUTO_FOR_SALES' })
    expect(amz.placements.every((p) => p.percentage === 0)).toBe(true)
    vi.stubEnv('NEXUS_BID_BRAIN_MODE', 'shadow')
    try {
      // The cap's owner lifts its stop on a campaign the brain no longer runs: bids, lanes and strategy come back.
      await inside(() => restoreCampaignBids('c-it', { actor: BUDGET as never, reason: 'back under cap' }))
      expect(await bidOf('t-it')).toBeGreaterThan(3)
      expect(amz.puts.at(-1)!.patch.placementBidding).toEqual(LIVE)
      expect(await memory()).toEqual({ b: 'AUTO_FOR_SALES', p: null, s: null })
      // Leftovers with no stop in force (a switch back the anti-flap held when the switch went off): a person's Restore.
      amz.placements = [{ placement: 'PLACEMENT_TOP', percentage: 0 }, { placement: 'PLACEMENT_PRODUCT_PAGE', percentage: 0 }]
      await database.pool.query('UPDATE "Campaign" SET "biddingStrategy" = \'LEGACY_FOR_SALES\', "dynamicBidding" = $1::jsonb, "suppressedFromPlacements" = $2::jsonb, "suppressedFromBiddingStrategy" = \'AUTO_FOR_SALES\' WHERE id = \'c-it\'', [JSON.stringify({ placementBidding: amz.placements }), JSON.stringify(LIVE)])
      await inside(() => restoreCampaignBids('c-it', { actor: 'user:u-owner' as never, reason: 'control plane: restore', manual: true }))
      expect(amz.puts.at(-1)!.patch.placementBidding).toEqual(LIVE)
      expect(await memory()).toEqual({ b: 'AUTO_FOR_SALES', p: null, s: null })
      // A campaign that never had the recipe: its restore is exactly as before (no memory, nothing more written).
      const puts = amz.puts.length
      expect(await inside(() => restoreCampaignBids('c-pin', { actor: 'user:u-owner' as never, manual: true }))).toBe(0)
      expect(amz.puts.length).toBe(puts)
    } finally {
      vi.stubEnv('NEXUS_BID_BRAIN_MODE', 'live')
    }
  })

  it('AB-2 B1/B2 — a hand-back in a stop: give-back plans the strategy back; op shadow, approved, puts the strategy back, and the lanes come when the stop ends', async () => {
    const BUDGET = 'automation:budget-manager-cron'
    const LIVE = [{ placement: 'PLACEMENT_TOP', percentage: 900 }, { placement: 'PLACEMENT_PRODUCT_PAGE', percentage: 50 }]
    const tool = ADS_BID_BRAIN_ENROLLMENT_TOOLS[0]
    await inside(() => suppressCampaignBids('c-it', { actor: BUDGET as never, floorCents: 3, reason: 'monthly cap reached' }))
    await inside(() => runShadowOnce({ now: at(NOW, 63), mode: 'live', onlyOwned: true, clockNow: new Date(NOW.getTime() + 4 * DAY) }))
    expect(await rows('SELECT "biddingStrategy" b, "suppressedFromPlacements" p, "suppressedFromBiddingStrategy" s FROM "Campaign" WHERE id = \'c-it\'')).toEqual([{ b: 'LEGACY_FOR_SALES', p: LIVE, s: 'AUTO_FOR_SALES' }])
    // The give-back's card: the LIVE-time bids and placements, and the strategy the stop switched.
    const [row] = await rows<{ snapshot: unknown }>('SELECT snapshot FROM "BidBrainEnrollment" WHERE "campaignId" = \'c-it\'')
    expect((await inside(() => giveBackPlan('c-it', readSnapshot(row.snapshot)!))).biddingStrategy).toEqual({ from: 'LEGACY_FOR_SALES', to: 'AUTO_FOR_SALES' })
    const back = await inside(() => tool.handler({ campaignId: 'c-it', op: 'give-back' }, {} as never)) as { ok: boolean; preview: { effect: string; reachNote: string } }
    expect(back.preview.effect).toMatch(/and the bidding strategy a stop switched to down only back to up and down, as the person who approves it/)
    expect(back.preview.reachNote).toMatch(/placements and the bidding strategy at Amazon/)
    // Op shadow: its card says what goes back first, and what waits: the stop goes on without the brain, and 900 % on 3 cents would be a click of 30.
    const card = await inside(() => tool.handler({ campaignId: 'c-it', op: 'shadow' }, {} as never)) as { ok: boolean; preview: { effect: string; reachNote: string; raises: string[] } }
    expect(card.preview.effect).toMatch(/First it puts back what a stop saved, as the person who approves it: the bidding strategy, up and down \(it is down only now\)\. A stop is on, so the percents of its places stay at 0 % and come back when the stop ends\.$/)
    expect(card.preview.reachNote).toMatch(/It writes the bidding strategy a stop saved at Amazon/)
    expect(card.preview.raises).toEqual(expect.arrayContaining([expect.stringMatching(/placements a stop set to 0 % back to their value before it, when the stop ends/), expect.stringMatching(/up and down/)]))
    const puts = amz.puts.length
    const done = await inside(async () => {
      const run = await database.client.agentRun.create({ data: { agentKey: 'mcp', trigger: 'manual', status: 'done', via: 'claude', userId: 'u-asker' } })
      const asked = await runOrQueueTool('set-bid-brain-enrollment', { campaignId: 'c-it', op: 'shadow', why: 'test hand-back' }, person('u-asker', 'claude'), run.id)
      expect(asked).toMatchObject({ ok: true, mode: 'queued' })
      return decideApproval(asked.approvalId!, 'approve', person('u-approver', 'app'))
    })
    expect(done).toMatchObject({ ok: true, status: 'executed', result: { warnings: ['Italy exact: a stop is on, so the percents of its places stay at 0 % and come back when the stop ends.'] } })
    expect(await rows('SELECT mode FROM "BidBrainEnrollment" WHERE "campaignId" = \'c-it\'')).toEqual([{ mode: 'SHADOW' }])
    expect(amz.puts).toHaveLength(puts)
    expect(amz.placements.every((l) => l.percentage === 0)).toBe(true)
    expect(await rows('SELECT "biddingStrategy" b, "suppressedFromPlacements" p, "suppressedFromBiddingStrategy" s FROM "Campaign" WHERE id = \'c-it\'')).toEqual([{ b: 'AUTO_FOR_SALES', p: LIVE.map((l) => ({ ...l, since: expect.any(String) })), s: null }]) // from now on this stop's own
    // Nobody can bring them back in the middle of the stop, and the refusal says when they come.
    expect(await inside(() => tool.handler({ campaignId: 'c-it', op: 'give-back' }, {} as never))).toMatchObject({ ok: false, error: 'Italy exact is in shadow already: a stop is on, so the percents of its places stay at 0 % and come back when the stop ends.' })
    // The quarter-hourly look in the stop: nothing more goes out, and nothing is forgotten.
    await inside(async () => (await import('../stop-places.js')).finishPlaces())
    expect(amz.placements.every((l) => l.percentage === 0)).toBe(true)
    expect(await rows('SELECT "userId" FROM "AdvertisingActionLog" WHERE "entityId" = \'c-it\' AND "actionType" = \'AD_BIDDING_STRATEGY_UPDATE\' ORDER BY "createdAt" DESC LIMIT 1')).toEqual([{ userId: 'user:u-approver' }])
    // The cap's owner lifts later: the bids come back, and then the places. Nothing is owed any more.
    await inside(() => restoreCampaignBids('c-it', { actor: BUDGET as never, reason: 'back under cap' }))
    expect(await bidOf('t-it')).toBeGreaterThan(3)
    expect(amz.puts.at(-1)!.patch.placementBidding).toEqual(LIVE)
    expect(await rows('SELECT "suppressedFromPlacements" p, "suppressedFromBiddingStrategy" s FROM "Campaign" WHERE id = \'c-it\'')).toEqual([{ p: null, s: null }])
    // Until Amazon has them the campaign does not go LIVE; then the ads worker forgets the bids from before (low-bid-memory.ts).
    expect(await inside(() => tool.handler({ campaignId: 'c-it', op: 'live' }, {} as never))).toMatchObject({ ok: false, error: expect.stringMatching(/not back at Amazon yet after a stop/) })
    await database.pool.query('UPDATE "AdTarget" t SET "suppressedFromBidCents" = NULL FROM "AdGroup" g WHERE g.id = t."adGroupId" AND g."campaignId" = \'c-it\'')
    await database.pool.query('UPDATE "AdGroup" SET "suppressedFromBidCents" = NULL WHERE "campaignId" = \'c-it\'')
    await database.pool.query('UPDATE "Campaign" SET "bidsGiveBackAt" = NULL, "bidsGiveBackBy" = NULL WHERE id = \'c-it\'')
  })

  it('AB-2 B3 — op live never drops a memory that is still owed: LIVE is refused until it is given back; a settled one is dropped', async () => {
    const tool = ADS_BID_BRAIN_ENROLLMENT_TOOLS[0]
    // Leftovers on the campaign in shadow: down only, up and down saved (a stop that ended while nobody gave it back).
    await database.pool.query('UPDATE "Campaign" SET "biddingStrategy" = \'LEGACY_FOR_SALES\', "suppressedFromBiddingStrategy" = \'AUTO_FOR_SALES\' WHERE id = \'c-it\'')
    await expect(inside(() => setEnrollment({ campaignId: 'c-it', marketplace: 'IT', op: 'live', by: 'user:test', now: NOW }))).rejects.toThrow(/cannot go LIVE yet: a stop's saved settings are still owed: the bidding strategy it switched to down only \(up and down saved\)/)
    expect(await rows('SELECT mode FROM "BidBrainEnrollment" WHERE "campaignId" = \'c-it\'')).toEqual([{ mode: 'SHADOW' }])
    expect(await rows('SELECT "suppressedFromBiddingStrategy" s FROM "Campaign" WHERE id = \'c-it\'')).toEqual([{ s: 'AUTO_FOR_SALES' }])
    // The tool's op live gives it back first, as the approver: its card says so.
    const card = await inside(() => tool.handler({ campaignId: 'c-it', op: 'live' }, {} as never)) as { ok: boolean; preview: { effect: string; raises: string[] } }
    expect(card.ok).toBe(true)
    expect(card.preview.effect).toMatch(/First it puts back what a stop saved, as the person who approves it: the bidding strategy, up and down \(it is down only now\)/)
    // Settled (someone set the strategy back since): nothing owed — LIVE drops the old memory.
    await database.pool.query('UPDATE "Campaign" SET "biddingStrategy" = \'AUTO_FOR_SALES\' WHERE id = \'c-it\'')
    await inside(() => setEnrollment({ campaignId: 'c-it', marketplace: 'IT', op: 'live', by: 'user:test', now: NOW }))
    expect(await rows('SELECT "suppressedFromBiddingStrategy" s, "suppressedFromPlacements" p FROM "Campaign" WHERE id = \'c-it\'')).toEqual([{ s: null, p: null }])
  })

  it('AB-2 follow-up b — a give-back whose placement write is refused keeps the saved lanes, says so, and runs again', async () => {
    const BUDGET = 'automation:budget-manager-cron'
    const LIVE = [{ placement: 'PLACEMENT_TOP', percentage: 900 }, { placement: 'PLACEMENT_PRODUCT_PAGE', percentage: 50 }]
    const tool = ADS_BID_BRAIN_ENROLLMENT_TOOLS[0]
    const memory = async () => (await rows<{ b: string; p: unknown; s: string | null }>('SELECT "biddingStrategy" b, "suppressedFromPlacements" p, "suppressedFromBiddingStrategy" s FROM "Campaign" WHERE id = \'c-it\''))[0]
    const giveBack = () => inside(async () => {
      const run = await database.client.agentRun.create({ data: { agentKey: 'mcp', trigger: 'manual', status: 'done', via: 'claude', userId: 'u-asker' } })
      const asked = await runOrQueueTool('set-bid-brain-enrollment', { campaignId: 'c-it', op: 'give-back', why: 'test give-back' }, person('u-asker', 'claude'), run.id)
      expect(asked).toMatchObject({ ok: true, mode: 'queued' })
      return decideApproval(asked.approvalId!, 'approve', person('u-approver', 'app'))
    })
    // c-it LIVE (the last test), up and down, its lanes as they were when it went LIVE; a cap's stop: 0 %, down only, saved.
    await inside(() => suppressCampaignBids('c-it', { actor: BUDGET as never, floorCents: 3, reason: 'monthly cap reached' }))
    await inside(() => runShadowOnce({ now: at(NOW, 64), mode: 'live', onlyOwned: true, clockNow: new Date(NOW.getTime() + 5 * DAY) }))
    expect(await memory()).toEqual({ b: 'LEGACY_FOR_SALES', p: LIVE, s: 'AUTO_FOR_SALES' })
    // The stop has ended, and the brain has not looked since: the lanes are still at 0 %.
    await inside(() => restoreCampaignBids('c-it', { actor: BUDGET as never, reason: 'back under cap' }))
    expect(await memory()).toEqual({ b: 'LEGACY_FOR_SALES', p: LIVE, s: 'AUTO_FOR_SALES' })
    // Amazon's placements cannot be read: the give-back's placement write is refused. The saved lanes stay; it says so.
    amz.readFails = true
    const puts = amz.puts.length
    try {
      const first = await giveBack()
      expect(first).toMatchObject({ ok: true, status: 'executed', result: { mode: 'SHADOW', gaveBack: { placementsNotRestored: expect.stringMatching(/^placements not restored: Amazon's current placement settings .* — the lanes a stop saved are kept; run give-back again$/) } } })
      expect((first.result as { warnings?: string[] }).warnings).toEqual([
        expect.stringMatching(/^Italy exact: placements not restored: .*run give-back again\.$/),
      ])
      expect(await bidOf('t-it')).toBeGreaterThan(3) // no stop is on: the bids are back at once
    } finally {
      amz.readFails = false
    }
    expect(amz.puts.length).toBe(puts)
    // The strategy came back (its own write); the saved lanes are kept, owed — never dropped with the lanes at 0 %.
    expect(await memory()).toEqual({ b: 'AUTO_FOR_SALES', p: LIVE, s: null })
    // Run again: allowed from shadow while the lanes are owed; this time the placements come back and the memory goes.
    const card = await inside(() => tool.handler({ campaignId: 'c-it', op: 'give-back' }, {} as never)) as { ok: boolean; preview: { effect: string; enrollment: { from: string; to: string } } }
    expect(card).toMatchObject({ ok: true, preview: { enrollment: { from: 'SHADOW', to: 'SHADOW' }, effect: expect.stringMatching(/^Runs the give-back of .* again \(its placements were not restored the last time; it is in shadow already\)/) } })
    expect(await giveBack()).toMatchObject({ ok: true, status: 'executed', result: { mode: 'SHADOW' } })
    expect(amz.puts.at(-1)!.patch.placementBidding).toEqual(LIVE)
    expect(await memory()).toEqual({ b: 'AUTO_FOR_SALES', p: null, s: null })
    // Nothing owed any more: a third give-back from shadow is refused as before.
    expect(await inside(() => tool.handler({ campaignId: 'c-it', op: 'give-back' }, {} as never))).toMatchObject({ ok: false, error: expect.stringMatching(/in shadow: the brain wrote nothing to give back/) })
  })

  it('it leaves the brain in two stops, by the tool: no bid and no place goes up until the second one has ended, then those of LIVE time are back', async () => {
    const BUDGET = 'automation:budget-manager-cron', RETAIL = 'automation:retail-guard'
    const tool = ADS_BID_BRAIN_ENROLLMENT_TOOLS[0], day = new Date(NOW.getTime() + 6 * DAY)
    const settled = async () => {
      await database.pool.query('UPDATE "AdTarget" t SET "suppressedFromBidCents" = NULL FROM "AdGroup" g WHERE g.id = t."adGroupId" AND g."campaignId" = \'c-it\'')
      await database.pool.query('UPDATE "AdGroup" SET "suppressedFromBidCents" = NULL WHERE "campaignId" = \'c-it\'')
      await database.pool.query('UPDATE "Campaign" SET "bidsGiveBackAt" = NULL, "bidsGiveBackBy" = NULL WHERE id = \'c-it\'')
    }
    await settled()
    // LIVE at these bids; the brain moved both since.
    const before = { it: await bidOf('t-it'), low: await bidOf('t-low') }
    await inside(() => setEnrollment({ campaignId: 'c-it', marketplace: 'IT', op: 'live', by: 'user:test', now: NOW }))
    await database.pool.query('UPDATE "AdTarget" SET "bidCents" = "bidCents" + CASE id WHEN \'t-it\' THEN 12 ELSE 7 END WHERE id IN (\'t-it\', \'t-low\')')
    await inside(() => suppressCampaignBids('c-it', { actor: BUDGET as never, floorCents: 3, reason: 'monthly cap reached' }))
    await inside(() => suppressCampaignBids('c-it', { actor: RETAIL as never, floorCents: 2, reason: 'unsellable' }))
    await inside(() => runShadowOnce({ now: at(NOW, 65), mode: 'live', onlyOwned: true, clockNow: day }))
    expect([await bidOf('t-it'), await bidOf('t-low')]).toEqual([2, 2])
    expect(await rows('SELECT DISTINCT layer FROM "BidBrainDecision" WHERE "targetId" = \'t-it\' AND "decidedCents" = 2 AND "createdAt" = $1', [at(NOW, 65)])).toEqual([{ layer: 'stop' }])
    const [{ now: from }] = await rows<{ now: Date }>('SELECT now() AS now')
    const raised = () => rows('SELECT "entityId" FROM "AdvertisingActionLog" WHERE "createdAt" > $1 AND "outboundQueueId" IS NOT NULL AND "entityType" IN (\'AD_TARGET\', \'AD_GROUP\') AND (COALESCE("payloadAfter" ->> \'bidCents\', "payloadAfter" ->> \'defaultBidCents\'))::int > (COALESCE("payloadBefore" ->> \'bidCents\', "payloadBefore" ->> \'defaultBidCents\'))::int', [from])
    const done = await inside(async () => {
      const run = await database.client.agentRun.create({ data: { agentKey: 'mcp', trigger: 'manual', status: 'done', via: 'claude', userId: 'u-asker' } })
      const asked = await runOrQueueTool('set-bid-brain-enrollment', { campaignId: 'c-it', op: 'give-back', why: 'test two stops' }, person('u-asker', 'claude'), run.id)
      return decideApproval(asked.approvalId!, 'approve', person('u-approver', 'app'))
    })
    expect(done).toMatchObject({ ok: true, status: 'executed', result: { mode: 'SHADOW', gaveBack: { afterTheStop: expect.any(Number), placesAfterTheStop: true } } })
    expect((done.result as { warnings?: string[] }).warnings).toEqual([
      expect.stringMatching(/^Italy exact: a stop is on, so \d+ bids of the give-back go out when it has ended\.$/),
      'Italy exact: a stop is on, so the percents of its places stay at 0 % and come back when the stop ends.',
    ])
    const zero = () => amz.placements.every((l) => l.percentage === 0)
    expect([await raised(), zero()]).toEqual([[], true])
    // The first stop ends: the other one holds the campaign, and nothing moves.
    await inside(() => restoreCampaignBids('c-it', { actor: BUDGET as never, reason: 'back under cap' }))
    expect(await rows('SELECT "bidsSuppressedBy" FROM "Campaign" WHERE id = \'c-it\'')).toEqual([{ bidsSuppressedBy: RETAIL }])
    expect([await bidOf('t-it'), await bidOf('t-low'), (await raised()).length, zero()]).toEqual([2, 2, 0, true])
    await inside(() => restoreCampaignBids('c-it', { actor: RETAIL as never, reason: 'sellable' }))
    expect({ it: await bidOf('t-it'), low: await bidOf('t-low') }).toEqual(before)
    expect(amz.placements).toEqual([{ placement: 'PLACEMENT_TOP', percentage: 900 }, { placement: 'PLACEMENT_PRODUCT_PAGE', percentage: 50 }])
  })
})
