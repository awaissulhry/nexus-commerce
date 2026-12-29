/**
 * A stop of the Brain never leaves a bid at the low bid that the Brain had set: what it lowered comes back, whoever or whatever stopped the Brain, and in
 * whichever moment. The Brain's own runs, the write gate, the queue, the ads worker and the low-bid watch are the real ones, on a real PostgreSQL with
 * business profiles ON; Amazon is a map of bids. All names and amounts are made up.
 */
import { randomBytes } from 'node:crypto'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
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
/** Amazon: the bid it holds for each keyword. While `says` is set it refuses every bid with that. */
const amazon = vi.hoisted(() => ({ bids: new Map<string, number>(), sent: [] as Array<[string, number]>, says: null as string | null, places: [] as Array<{ placement: string; percentage: number }>, type: 'LEGACY_FOR_SALES' }))
vi.mock('../ads-api-client.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  adsMode: () => 'live',
  listCampaignsV3: async (_ctx: unknown, q: { campaignIds?: string[] }) => (q.campaignIds ?? []).map((id) => ({ campaignId: id, dynamicBidding: { strategy: amazon.type, placementBidding: amazon.places } })),
  updateCampaign: async (_ctx: unknown, _id: string, patch: { placementBidding?: typeof amazon.places; biddingStrategy?: string }) => { amazon.places = patch.placementBidding ?? amazon.places; amazon.type = patch.biddingStrategy ?? amazon.type; return { ok: true, mode: 'live', rawResponse: {} } },
  updateTarget: async (_ctx: unknown, id: string, patch: { bid?: number }) => {
    if (patch.bid == null) return { ok: true, mode: 'live', rawResponse: {} }
    if (amazon.says) return { ok: false, mode: 'live', rawResponse: null, error: amazon.says }
    amazon.bids.set(id, Math.round(patch.bid * 100)); amazon.sent.push([id, Math.round(patch.bid * 100)])
    return { ok: true, mode: 'live', rawResponse: {} }
  },
}))
const notices = vi.hoisted(() => [] as string[])
vi.mock('../ads-automation-notify.service.js', async (o) => ({ ...(await o<object>()), notifyAutomation: async (n: { title: string; body?: string }) => { notices.push(`${n.title} | ${n.body ?? ''}`); return 1 } }))
/** Which ad groups are out of stock. */
const stock = vi.hoisted(() => ({ out: new Set<string>() }))
vi.mock('../ads-stock-risk.service.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  readStockAdGroups: async () => ({ adGroups: [...stock.out].map((id) => ({ id, risk: 'out-of-stock', products: [{ units: 0, daysOfCover: 0, lowBelowDays: 7, hasBuyBox: true }] })) }),
}))

const { runShadowOnce } = await import('./shadow.js')
const { setEnrollment } = await import('./enrollment.js')
const { endBrainKill, setBrainKill } = await import('../brain/kill-switch.js')
const { setAutonomy } = await import('../ads-automation-state.service.js')
const { drainAdsSyncOnce } = await import('../../../workers/ads-sync.worker.js')
const { runLowBidWatchOnce } = await import('../../../jobs/ads-low-bid-watch.job.js')

const W = `brain_back_${randomBytes(4).toString('hex')}`, PERSON = 'user:u-1'
const business = { workspaceId: W, actorUserId: null, membershipId: null, roleKeys: [] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const rows = async <T,>(sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows as T[]
const row = async (id: string) => (await rows<{ bid: number; memory: number | null }>('SELECT "bidCents" bid, "suppressedFromBidCents" memory FROM "AdTarget" WHERE id = $1', [id]))[0]!
const NOW = new Date(), DAY = 86_400_000, today = NOW.toISOString().slice(0, 10)
// The plan's clock (Europe/Rome): at 12:00 it serves, at 03:00 its bids are low, and in the evening a click may cost 24 cents at most.
const NOON = new Date(`${today}T10:00:00Z`), NIGHT = new Date(`${today}T01:00:00Z`), EVENING = new Date(`${today}T19:30:00Z`)
/** One look of the Brain, as every quarter of an hour: the clock of the plan is `clock`. */
let looks = 0
const brain = (clock: Date = NOON) => inside(() => runShadowOnce({ now: new Date(NOW.getTime() + ++looks * 60_000), mode: 'live', onlyOwned: true, clockNow: new Date(clock.getTime() + (looks % 12) * 60_000) }))
/** The five minutes of an engine's write are over, and the queue is sent. */
const send = async () => {
  await rows('UPDATE "OutboundSyncQueue" SET "holdUntil" = now() - interval \'1 second\', "nextRetryAt" = NULL WHERE "syncStatus" = \'PENDING\' AND "workspaceId" = $1', [W])
  await inside(() => drainAdsSyncOnce(100))
}
/** So many hours go by for every write, and for what the watch looks at. */
const hoursPass = (h: number) => Promise.all(['"AdMutation" SET "createdAt" = "createdAt"', '"CampaignBidHistory" SET "changedAt" = "changedAt"', '"AdvertisingActionLog" SET "createdAt" = "createdAt"'].map((x) => rows(`UPDATE ${x} - $1 * interval '1 hour' WHERE "workspaceId" = $2`, [h, W])))
const watch = async () => { await inside(() => runLowBidWatchOnce()); await send() }
const kill = (over: object = {}) => inside(() => setBrainKill({ lever: 'bids', reason: 'a test', by: PERSON, ...over } as never)).then((r) => expect(r).toMatchObject({ ok: true }))
const killEnds = (over: object = {}) => inside(() => endBrainKill({ lever: 'bids', by: PERSON, ...over } as never))
const OWN = { 't-it': 45, 't-low': 30 } as const, ids = Object.keys(OWN) as Array<keyof typeof OWN>
const atAmazon = () => Object.fromEntries(ids.map((id) => [id, amazon.bids.get(`EXT-${id}`)]))

describe.skipIf(!concurrentDatabaseUrl())('a stop of the Brain leaves no bid low (real PostgreSQL)', { timeout: 120_000 }, () => {
  beforeAll(async () => {
    for (const [k, v] of Object.entries({ NEXUS_WORKSPACES_ENABLED: '1', NEXUS_BID_BRAIN_MODE: 'live', NEXUS_AMAZON_ADS_MODE: 'live' })) vi.stubEnv(k, v)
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
      await db.rankTarget.create({ data: { key: 'low', name: 'Min bid', pause: true, floorBidCents: 3 } })
      await db.rankTarget.create({ data: { key: 'top', name: 'Top', placement: 'PLACEMENT_TOP', biasPct: 0, maxCpcCents: 24 } })
      await db.rankTarget.create({ data: { key: 'hold', name: 'Hold', placement: 'PLACEMENT_TOP', biasPct: 0 } })
      await db.adSchedule.create({ data: { campaignId: 'c-it', name: 'a plan', timezone: 'Europe/Rome', windows: [{ startHour: 0, endHour: 8, targetKey: 'low' }, { startHour: 20, endHour: 23, targetKey: 'top' }], defaultTargetKey: 'hold' } })
      await db.adTarget.deleteMany({ where: { id: 't-sup' } })
      await db.product.create({ data: { id: 'p-one', sku: 'TEST-ONE', name: 'Test product', basePrice: 50, amazonAsin: 'B0TEST0001' } as never })
      await db.adProductAd.create({ data: { adGroupId: 'g-c-it', productId: 'p-one', asin: 'B0TEST0001', sku: 'TEST-ONE', externalAdId: 'EXT-ad', status: 'ENABLED' } as never })
      await setAutonomy('AUTO', 'test')
      await setEnrollment({ campaignId: 'c-it', marketplace: 'IT', op: 'live', by: 'user:test', now: NOW })
    })
  }, 180_000)
  afterAll(async () => { await database?.close(); vi.unstubAllEnvs() }, 60_000)
  beforeEach(async () => {
    stock.out.clear(); amazon.says = null; amazon.sent = []; notices.length = 0
    await killEnds(); await inside(() => landAdWrites(database.client))
    await rows('DELETE FROM "OutboundSyncQueue" WHERE "workspaceId" = $1', [W]); await rows('DELETE FROM "AdMutation" WHERE "workspaceId" = $1', [W]); await rows('DELETE FROM "BidBrainDecision" WHERE "workspaceId" = $1', [W]); await rows('DELETE FROM "AdvertisingActionLog" WHERE "workspaceId" = $1', [W]); await rows('DELETE FROM "CampaignBidHistory" WHERE "workspaceId" = $1', [W])
    await rows('UPDATE "Campaign" SET "bidsSuppressedAt" = NULL, "bidsSuppressedBy" = NULL, "bidsSuppressedFloorCents" = NULL, "bidsGiveBackAt" = NULL, "bidsGiveBackBy" = NULL, "liveBidWritesEnabled" = true WHERE id = \'c-it\'')
    await rows('UPDATE "BidBrainEnrollment" SET mode = \'LIVE\' WHERE "campaignId" = \'c-it\'')
    for (const id of ids) { await rows('UPDATE "AdTarget" SET "bidCents" = $1, "suppressedFromBidCents" = NULL WHERE id = $2', [OWN[id], id]); amazon.bids.set(`EXT-${id}`, OWN[id]) }
  })

  const lowNow = () => Promise.all(ids.map(async (id) => (await row(id)).bid)), HOME = ids.map((id) => OWN[id])
  /** Some hours, as the server lives them: the Brain and the watch look, and the queue is sent. */
  const hours = async (clock?: Date, n = 3) => { for (let i = 0; i < n; i++) { await brain(clock); await send(); await hoursPass(3); await watch() } }
  const soldOut = async () => { stock.out.add('g-c-it'); await brain(); await send(); expect(await lowNow()).toEqual([2, 2]); expect(atAmazon()).toEqual({ 't-it': 2, 't-low': 2 }) }
  const night = async () => { await brain(NIGHT); await send(); expect(await lowNow()).toEqual([3, 3]) }
  /** Every bid is its own again, at Amazon and in Nexus, and nothing is remembered. */
  const home = async () => { expect(atAmazon()).toEqual(OWN); for (const id of ids) expect(await row(id)).toEqual({ bid: OWN[id], memory: null }) }

  describe('its stop switch', () => {
    const WHERE = { 'for all': {}, 'for one market': { market: 'IT' }, 'for one product': { productId: 'p-one', market: 'IT' } }
    /** What was going on at the press, and what comes after it. */
    const WHEN: Record<string, [() => Promise<void>, () => Promise<void>]> = {
      'the way back waits in the queue': [async () => { await soldOut(); stock.out.clear(); await brain(); expect(await lowNow()).toEqual(HOME) }, async () => { await send() }],
      'the product is sold out, and comes back later': [soldOut, async () => { await hours(); expect(await lowNow()).toEqual([2, 2]); stock.out.clear(); await brain(); await send() }],
      'it is a low hour of the plan, and the hour ends': [night, async () => { await hours(NIGHT); expect(await lowNow()).toEqual([3, 3]); await brain(NOON); await send() }],
      'the low hour is over, and the way back waits': [async () => { await night(); await brain(NOON) }, async () => { await send() }],
    }
    it.each(Object.keys(WHERE).flatMap((w) => Object.keys(WHEN).map((x) => [w, x] as const)))('🔴 %s, while %s: every bid comes back, and then the Brain writes no bid any more', async (where, when) => {
      const [before, after] = WHEN[when]!; await before()
      const at = WHERE[where as keyof typeof WHERE]; await kill(at)
      try {
        await after(); await home()
        // Its stop is a stop: no low hour, no other bid.
        const sent = amazon.sent.length; await hours(NIGHT, 1); await hours(NOON, 1); stock.out.add('g-c-it'); await hours(NOON, 1); expect(amazon.sent).toHaveLength(sent); await home()
      } finally { await killEnds(at) }
    })
    it('🔴 the bid from before, not the higher one that the Brain wanted next', async () => {
      await soldOut(); stock.out.clear(); await brain()
      // Its goal had moved to a higher bid while the keyword was low: that raise is not the end of its work.
      await rows('UPDATE "OutboundSyncQueue" SET payload = jsonb_set(payload::jsonb, \'{fieldChanges,0,newValue}\', \'"55"\') WHERE "syncStatus" = \'PENDING\' AND payload ->> \'entityId\' = \'t-it\''); await rows('UPDATE "AdMutation" SET "intendedValue" = \'55\' WHERE "entityId" = \'t-it\' AND state = \'PENDING\''); await rows('UPDATE "AdTarget" SET "bidCents" = 55 WHERE id = \'t-it\'')
      await kill(); await send(); expect(atAmazon()).toEqual({ 't-it': 2, 't-low': 30 }); await brain(); await send(); await home()
    })
    it('🔴 an hour of the plan holds a bid lower: after it, its own bid is back', async () => { await brain(EVENING); await send(); expect(await lowNow()).toEqual([24, 24]); await kill(); await hours(EVENING, 1); expect(await lowNow()).toEqual([24, 24]); await brain(NOON); await send(); await home(); await hours(EVENING, 1); await home() })
    it('🔴 stopped in a low hour of 3 cents, and then the product is sold out: the bid stays at 3, and comes back when both are over', async () => {
      await night(); await kill(); stock.out.add('g-c-it'); await hours(NOON); expect(await lowNow()).toEqual([3, 3]); stock.out.clear(); await brain(); await send(); await home()
    })
    it('🔴 the stock is back in an hour that holds the bid lower: first up to that hour, and after it to its own bid', async () => {
      await soldOut(); await kill(); await hours(EVENING, 1); stock.out.clear(); await brain(EVENING); await send(); expect(atAmazon()).toEqual({ 't-it': 24, 't-low': 24 }); await brain(NOON); await send(); await home()
    })
    it('the reason for the low bid still holds: nothing goes up', async () => { await soldOut(); await kill(); await hours(); expect(await lowNow()).toEqual([2, 2]); expect(atAmazon()).toEqual({ 't-it': 2, 't-low': 2 }) })
  })

  it('🔴 nobody stops it: sold out at 2 cents, back in stock in a low hour of 3 cents, and the hour ends', async () => {
    await soldOut(); await brain(NIGHT); await send(); stock.out.clear(); await brain(NIGHT); await send(); expect(await lowNow()).toEqual([3, 3]); await brain(NOON); await send(); await home()
  })

  describe('its other levers', () => {
    const TOP = [{ placement: 'PLACEMENT_TOP', percentage: 40 }]
    const top = () => amazon.places.find((p) => p.placement === 'PLACEMENT_TOP')?.percentage ?? 0
    const start = async (type = 'LEGACY_FOR_SALES') => { amazon.places = TOP; amazon.type = type; await rows('UPDATE "Campaign" SET "dynamicBidding" = $1::jsonb, "biddingStrategy" = $2::"BiddingStrategy" WHERE id = \'c-it\'', [JSON.stringify({ placementBidding: TOP }), type]) }
    afterEach(async () => { await rows('UPDATE "Campaign" SET "dynamicBidding" = NULL, "biddingStrategy" = \'LEGACY_FOR_SALES\', "suppressedFromPlacements" = NULL, "suppressedFromBiddingStrategy" = NULL WHERE id = \'c-it\''); amazon.places = [] })
    const stopped = (lever: string, work: () => Promise<void>) => kill({ lever }).then(work).finally(() => inside(() => endBrainKill({ lever, by: PERSON } as never)))
    it('🔴 the places, set to 0 % for a low hour, come back; and then the Brain moves no place any more', async () => {
      await start(); await night(); expect(top()).toBe(0)
      await stopped('placements', async () => { await hours(NIGHT, 1); expect(top()).toBe(0); await brain(NOON); expect(top()).toBe(40); await hours(NIGHT, 1); await hours(EVENING, 1); expect(top()).toBe(40) })
    })
    it('the bidding type, set to down only for a low hour, stays down only: nobody switches it as a side step', async () => {
      await start('AUTO_FOR_SALES'); await night(); expect(amazon.type).toBe('legacyForSales')
      await stopped('biddingStrategy', async () => { await hours(NOON); expect(amazon.type).toBe('legacyForSales'); await home() })
    })
  })
})
