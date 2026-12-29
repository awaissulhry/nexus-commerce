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
/** Which ad groups are out of stock; `small`: there is some, for 3 days. */
const stock = vi.hoisted(() => ({ out: new Set<string>(), small: false }))
vi.mock('../ads-stock-risk.service.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  readStockAdGroups: async () => ({ adGroups: [...[...stock.out].map((id) => ({ id, risk: 'out-of-stock', products: [{ units: 0, daysOfCover: 0, lowBelowDays: 7, hasBuyBox: true }] })), ...(stock.small ? [{ id: 'g-c-it', risk: 'low-stock', products: [{ units: 9, daysOfCover: 3, lowBelowDays: 7, hasBuyBox: true }] }] : [])] }),
}))

const { runShadowOnce } = await import('./shadow.js')
const { setEnrollment } = await import('./enrollment.js')
const { endBrainKill, setBrainKill } = await import('../brain/kill-switch.js')
const { setAutonomy } = await import('../ads-automation-state.service.js')
const { suppressCampaignBids } = await import('../ads-bid-suppression.service.js')
const { updateAdTargetWithSync } = await import('../ads-mutation.service.js')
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
const brain = (clock: Date = NOON, onlyOwned = true) => inside(() => runShadowOnce({ now: new Date(NOW.getTime() + ++looks * 60_000), mode: 'live', onlyOwned, clockNow: new Date(clock.getTime() + (looks % 12) * 60_000) }))
/** Its full look: it reads the ad numbers too, and then the goal would like more for one of the two keywords, and less for the other. */
const fullLook = (clock?: Date) => brain(clock, false)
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
    stock.out.clear(); stock.small = false; amazon.says = null; amazon.sent = []; notices.length = 0
    await killEnds(); await inside(() => landAdWrites(database.client))
    await rows('DELETE FROM "OutboundSyncQueue" WHERE "workspaceId" = $1', [W]); await rows('DELETE FROM "AdMutation" WHERE "workspaceId" = $1', [W]); await rows('DELETE FROM "BidBrainDecision" WHERE "workspaceId" = $1', [W]); await rows('DELETE FROM "AdvertisingActionLog" WHERE "workspaceId" = $1', [W]); await rows('DELETE FROM "CampaignBidHistory" WHERE "workspaceId" = $1', [W]); await rows('DELETE FROM "BidHold" WHERE "workspaceId" = $1', [W])
    await rows('UPDATE "Campaign" SET "bidsSuppressedAt" = NULL, "bidsSuppressedBy" = NULL, "bidsSuppressedFloorCents" = NULL, "bidsGiveBackAt" = NULL, "bidsGiveBackBy" = NULL, "liveBidWritesEnabled" = true WHERE id = \'c-it\'')
    await rows('UPDATE "BidBrainEnrollment" SET mode = \'LIVE\' WHERE "campaignId" = \'c-it\'')
    for (const id of ids) { await rows('UPDATE "AdTarget" SET "bidCents" = $1, "suppressedFromBidCents" = NULL WHERE id = $2', [OWN[id], id]); amazon.bids.set(`EXT-${id}`, OWN[id]) }
  })

  const lowNow = () => Promise.all(ids.map(async (id) => (await row(id)).bid)), HOME = ids.map((id) => OWN[id])
  /** The mark of a stop of the budget. */
  const budget = (on: boolean) => rows(`UPDATE "Campaign" SET "bidsSuppressedAt" = ${on ? 'now()' : 'NULL'}, "bidsSuppressedBy" = ${on ? "'automation:budget-manager-cron'" : 'NULL'}, "bidsSuppressedFloorCents" = ${on ? 2 : 'NULL'} WHERE id = 'c-it'`)
  /** The newest line in the changes of this keyword: who, which bid, and why. */
  const lastLine = async (id: string) => (await rows<{ by: string; to: string; why: string }>('SELECT "changedBy" "by", "newValue" "to", reason why FROM "CampaignBidHistory" WHERE "entityId" = $1 ORDER BY "changedAt" DESC LIMIT 1', [id]))[0]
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
    it.each([
      ['an hour of the plan holds the bids at 24', async () => { await brain(EVENING); await send(); expect(await lowNow()).toEqual([24, 24]) }, EVENING],
      ['a low hour holds the bids at 3', night, NIGHT],
      ['the product is sold out', soldOut, NOON],
      ['it is sold out in an hour that holds the bids at 24', async () => { await brain(EVENING); await send(); stock.out.add('g-c-it'); await brain(EVENING); await send(); expect(await lowNow()).toEqual([2, 2]) }, EVENING],
    ] as const)('🔴 %s, and each look is a full one, with other wishes of the goal: the bids from before come back', async (_what, before, clock) => {
      await before(); await kill(); const sent = amazon.sent.length
      for (let i = 0; i < 2; i++) { await fullLook(clock); await send() } expect(amazon.sent).toHaveLength(sent)
      stock.out.clear(); await fullLook(NOON); await send(); await home(); await fullLook(NOON); await send(); await fullLook(EVENING); await send(); await home()
      expect((await rows<{ goal: number }>('SELECT "goalBidCents" goal FROM "BidBrainDecision" WHERE "targetId" = \'t-it\' ORDER BY "createdAt" DESC LIMIT 1'))[0]!.goal).toBeGreaterThan(45) // the page still says what the goal would like
    })
    it('🔴 sold out is over and the stock is still small: up to what the small stock allows, and then to the bid from before', async () => {
      await soldOut(); await kill(); stock.out.clear(); stock.small = true; await brain(); await send(); expect(await lowNow()).toEqual([32, 21]); stock.small = false; await fullLook(); await send(); await home()
    })
    it('the reason for the low bid still holds: nothing goes up, and the watch says what is low, why, and when it comes back', async () => { await soldOut(); await kill(); await hours(); expect(await lowNow()).toEqual([2, 2]); expect(atAmazon()).toEqual({ 't-it': 2, 't-low': 2 }); expect(notices.join()).toMatch(/1 campaign with bids still low.*"race jacket" \(€0\.02, before €0\.45\).*lowered by the Brain\. The Brain is stopped there since 20\d\d-.*the old bids? comes? back when the reason for the low bids? is over\. You can set (it|them) yourself on the page Bids/) })
  })

  it('🔴 nobody stops it: sold out is over and the stock is still small: up in its steps, and at once to the bid from before when there is enough', async () => {
    await soldOut(); stock.out.clear(); stock.small = true; await brain(); await send(); expect(await lowNow()).toEqual([5, 5]); await brain(); await send(); expect(await lowNow()).toEqual([6, 6])
    stock.small = false; await brain(); await send(); await home()
  })

  describe('it climbs back in steps, because the stock is still small: a step is never its own bid', () => {
    /** A low hour had the bids at 3; now the stock is small, and the running Brain wants 32 and 21, but goes in steps. */
    const climbs = async (steps = 1) => { await night(); stock.small = true; for (let i = 0; i < steps; i++) { await brain(NOON); await send() } expect((await lowNow())[0]).toBe([5, 6, 8][steps - 1]) }
    const note = async () => (await rows<{ wish: number; went: number | null }>('SELECT "decidedCents" wish, (evidence -> \'sent\' ->> \'cents\')::int went FROM "BidBrainDecision" WHERE "targetId" = \'t-it\' ORDER BY "createdAt" DESC LIMIT 1'))[0]
    it('🔴 its row says what was really sent, and its wish beside it', async () => { await climbs(); expect(await note()).toEqual({ wish: 32, went: 5 }); stock.small = false; await brain(NOON); expect(await note()).toEqual({ wish: 45, went: null }) })
    it.each([1, 2, 3].flatMap((n) => [
      [n, 'a night', async () => { await brain(NIGHT); await send() }],
      [n, 'sold out', async () => { stock.out.add('g-c-it'); await brain(NOON); await send(); stock.out.clear() }],
      [n, 'a stop of the budget', async () => { await budget(true); await brain(NOON); await send(); await budget(false) }],
    ] as const))('🔴 %i steps up, a person stops it, and then comes %s: when all is over, the bids from before come back', async (n, _what, then) => {
      const at = { productId: 'p-one', market: 'IT' }; await climbs(n); await kill(at)
      try { await then(); stock.small = false; await fullLook(NOON); await send(); await home() } finally { await killEnds(at) }
    })
    it('🔴 the rows of the release before say only the wish: the write itself says what was sent', async () => {
      await climbs(2); await rows('UPDATE "BidBrainDecision" SET evidence = evidence::jsonb #- \'{sent,cents}\' WHERE "workspaceId" = $1', [W])
      await kill(); await brain(NIGHT); await send(); stock.small = false; await fullLook(NOON); await send(); await home()
    })
    it('the climb goes on in its steps, up to what the small stock allows, and a low bid in between forgets nothing', async () => {
      await climbs(3); await brain(NIGHT); await send(); expect(await lowNow()).toEqual([3, 3]); for (let i = 0; i < 11; i++) { await brain(NOON); await send() } expect(await lowNow()).toEqual([32, 21])
      stock.small = false; await brain(NOON); await send(); await home()
    })
    it('🔴 nobody stops it: an hour is over, and the first look is a full one that goes up in a step: the step is not their own bid', async () => {
      await brain(EVENING); await send(); expect(await lowNow()).toEqual([24, 24]); await fullLook(NOON); await send(); expect((await lowNow())[0]).toBe(30)
      await brain(NOON); await send(); expect(atAmazon()).toEqual(OWN)
    })
  })

  describe('a bid that did not arrive, and a later look had counted on it', () => {
    const shut = (open: boolean) => rows('UPDATE "Campaign" SET "liveBidWritesEnabled" = $1 WHERE id = \'c-it\'', [open])
    /** The bid that stood before is back in Nexus: the write gate refused the newer one. */
    const refused = async () => { await shut(false); await send(); await shut(true) }
    it.each([['the Brain runs', false], ['a person has stopped it', true]] as const)('🔴 a stop of 2 cents in a low hour of 3 is refused after the next look: the bids stand at 3, and come back (%s)', async (_what, stopped) => {
      await night(); stock.out.add('g-c-it'); await brain(NIGHT); await brain(NIGHT); await refused(); expect(await lowNow()).toEqual([3, 3])
      if (stopped) await kill()
      await brain(NIGHT); await send(); stock.out.clear(); await brain(NOON); await send(); await home()
    })
    it.each([['a small look', brain], ['a full look', fullLook]] as const)('🔴 the way back is refused after %s that read the bids as up: they come back all the same', async (_what, look) => {
      await soldOut(); stock.out.clear(); await brain(NOON); await kill(); await look(NOON); await refused(); expect(await lowNow()).toEqual([2, 2]); await brain(NOON); await send(); await home()
    })
    it('🔴 the hour is over, and its way up is refused after a full look: the 24 is not their own bid', async () => {
      await brain(EVENING); await send(); expect(await lowNow()).toEqual([24, 24]); await brain(NOON); await kill(); await fullLook(NOON); await refused(); expect(await lowNow()).toEqual([24, 24]); await brain(NOON); await send(); await home()
    })
    it.each([['the Brain runs', false], ['a person has stopped it', true]] as const)('🔴 sold out, then a small stock, then enough, and the last way up is refused after a full look (%s)', async (_what, stopped) => {
      await brain(EVENING); await send(); stock.out.add('g-c-it'); await brain(EVENING); await send(); expect(await lowNow()).toEqual([2, 2])
      if (stopped) await kill()
      // As far as the small stock allows: a running Brain in its steps, a stopped one at once.
      const up = stopped ? 24 : 5; stock.out.clear(); stock.small = true; await brain(NOON); await send(); expect((await lowNow())[0]).toBe(up)
      stock.small = false; await brain(NOON); await (stopped ? fullLook(NOON) : brain(NOON)); await refused(); expect((await lowNow())[0]).toBe(up)
      await brain(NOON); await send(); await home()
    })
    it('🔴 its low bid is refused by the stop, and what it had remembered for it stays behind: that is no stop of somebody', async () => {
      await brain(EVENING); await send(); stock.out.add('g-c-it'); await brain(EVENING); await kill(); await send(); expect(await row('t-it')).toEqual({ bid: 24, memory: 24 })
      stock.out.clear(); await brain(NOON); await brain(NOON); await refused(); expect(await lowNow()).toEqual([24, 24]); await brain(NOON); await send(); expect(atAmazon()).toEqual(OWN)
    })
    it('🔴 Amazon never took the hour\'s bid, and then the stop refuses the low one: Nexus has the hour\'s 24, and goes back to the bid that Amazon has', async () => {
      amazon.says = 'HTTP 503 service busy'; await brain(EVENING); for (let i = 0; i < 3; i++) await send(); expect(atAmazon()).toEqual(OWN); stock.out.add('g-c-it'); await brain(EVENING); await send(); await kill(); amazon.says = null; await send(); expect(await lowNow()).toEqual([24, 24])
      await fullLook(EVENING); stock.out.clear(); await fullLook(NOON); await send(); expect(atAmazon()).toEqual(OWN); expect(await lowNow()).toEqual(HOME)
    })
    it('a person set the bid that a low hour had once: it is theirs, and stays', async () => {
      await night(); await brain(NOON); await send(); await home(); await inside(() => updateAdTargetWithSync({ adTargetId: 't-it', patch: { bidCents: 3 }, actor: PERSON, manual: true, applyImmediately: true } as never)); await send()
      for (let i = 0; i < 2; i++) { await brain(NOON); await send() } expect(atAmazon()).toEqual({ 't-it': 3, 't-low': 30 })
    })
  })

  it('🔴 nobody stops it: an hour holds the bids at 24, nothing arrives in the night, and then a stop of the budget comes and goes', async () => {
    await brain(EVENING); await send(); expect(await lowNow()).toEqual([24, 24])
    const mark = (at: string) => rows(`UPDATE "Campaign" SET "bidsSuppressedAt" = ${at}, "bidsSuppressedBy" = 'automation:budget-manager-cron', "bidsSuppressedFloorCents" = 2 WHERE id = 'c-it'`)
    await brain(NIGHT); await brain(NOON); await mark('now()'); await brain(NOON); await send(); expect(atAmazon()).toEqual({ 't-it': 2, 't-low': 2 })
    await rows('UPDATE "Campaign" SET "bidsSuppressedAt" = NULL, "bidsSuppressedBy" = NULL, "bidsSuppressedFloorCents" = NULL WHERE id = \'c-it\''); await brain(NOON); await send(); await home()
  })
  it('🔴 nobody stops it: sold out at 2 cents, back in stock in a low hour of 3 cents, and the hour ends', async () => {
    await soldOut(); await brain(NIGHT); await send(); stock.out.clear(); await brain(NIGHT); await send(); expect(await lowNow()).toEqual([3, 3]); await brain(NOON); await send(); await home()
  })

  describe('on the day this goes live', () => {
    /** The rows the release before had queued: they do not say how far the way back may go. */
    const queuedBefore = async () => expect((await rows<{ id: string }>('UPDATE "OutboundSyncQueue" SET payload = payload::jsonb - \'backTo\' WHERE "syncStatus" = \'PENDING\' AND "workspaceId" = $1 AND payload ->> \'lowBid\' = \'brain-back\' RETURNING id', [W])).length).toBe(ids.length)
    it('🔴 its way back waits in the queue, and a person stops the Brain: refused once, and the next look asks again', async () => {
      await soldOut(); stock.out.clear(); await brain(); await queuedBefore(); await kill(); await send()
      expect(atAmazon()).toEqual({ 't-it': 2, 't-low': 2 }); expect(await row('t-it')).toEqual({ bid: 2, memory: 45 })
      await brain(); await send(); await home()
    })
    it('nobody stops the Brain: its way back arrives as it was sent', async () => { await soldOut(); stock.out.clear(); await brain(); await queuedBefore(); await send(); await home() })
    it('🔴 refused before, and the Brain does not run the campaign any more: the watch asks again', async () => {
      await soldOut(); stock.out.clear(); await brain(); await queuedBefore(); await rows('UPDATE "BidBrainEnrollment" SET mode = \'SHADOW\' WHERE "campaignId" = \'c-it\'')
      await rows('UPDATE "Campaign" SET "liveBidWritesEnabled" = false WHERE id = \'c-it\''); await send(); expect(await row('t-it')).toEqual({ bid: 2, memory: 45 })
      await rows('UPDATE "Campaign" SET "liveBidWritesEnabled" = true WHERE id = \'c-it\''); await hoursPass(1); await watch(); await home()
    })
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

  describe('a campaign that the Brain does not run any more', () => {
    const left = () => rows('UPDATE "BidBrainEnrollment" SET mode = \'SHADOW\' WHERE "campaignId" = \'c-it\'')
    const waits = async () => { await soldOut(); stock.out.clear(); await brain(); await left() }
    const shut = (open: boolean) => rows('UPDATE "Campaign" SET "liveBidWritesEnabled" = $1 WHERE id = \'c-it\'', [open])
    /** Asked again after a day at the latest: every quarter of an hour the watch looks. */
    const day = async () => { for (let i = 0; i < 8; i++) { await hoursPass(3); await watch() } }

    it('🔴 the write gate said no, and it is open again: Nexus asks for the bid once more, also while its watch only tells', async () => {
      await waits(); await shut(false); await send(); expect(await row('t-it')).toEqual({ bid: 2, memory: 45 }); await shut(true); await hoursPass(1); await watch(); await home()
      expect(await lastLine('t-it')).toMatchObject({ by: 'automation:low-bid-finish', to: '45', why: expect.stringMatching(/^Nexus sent it again, because it had not arrived/) })
    })
    it('🔴 Amazon was busy until the queue gave up', async () => { await waits(); amazon.says = 'HTTP 503 service busy'; for (let i = 0; i < 4; i++) await send(); expect(await row('t-it')).toEqual({ bid: 2, memory: 45 }); amazon.says = null; await hoursPass(1); await watch(); await home() })
    it('🔴 Amazon refused the number: asked again after its hours, not before', async () => { await waits(); amazon.says = 'HTTP 400 INVALID_ARGUMENT bid'; await send(); amazon.says = null; await hoursPass(1); await watch(); expect(atAmazon()).toEqual({ 't-it': 2, 't-low': 2 }); await day(); await home() })
    it.each([
      ['a person set another bid since', async () => { await rows('UPDATE "AdTarget" SET "suppressedFromBidCents" = NULL, "bidCents" = 7 WHERE id = \'t-it\''); amazon.bids.set('EXT-t-it', 7) }, 7],
      ['a stop holds the campaign now', async () => { await inside(() => suppressCampaignBids('c-it', { actor: 'automation:budget-manager-cron', reason: 'test' })) }, 2],
      ['a person has locked its bids', async () => { await rows('UPDATE "Campaign" SET "pinBids" = true WHERE id = \'c-it\'') }, 2],
      ['the campaign is paused', async () => { await rows('UPDATE "Campaign" SET status = \'PAUSED\' WHERE id = \'c-it\'') }, 2],
    ] as const)('%s: Nexus leaves it alone', async (_what, then, stays) => {
      try { await waits(); await shut(false); await send(); await shut(true); await then(); await send(); await day(); expect(atAmazon()['t-it']).toBe(stays) } finally { await rows('UPDATE "Campaign" SET "pinBids" = false, status = \'ENABLED\' WHERE id = \'c-it\'') }
    })
    it('nobody asked it back: it stays with a person, as every leftover, and the watch tells', async () => { await soldOut(); await left(); await day(); expect(atAmazon()).toEqual({ 't-it': 2, 't-low': 2 }); expect(notices.join()).toMatch(/bids still low.*does not run the campaign any more/) })
    it('the Brain runs it: only the Brain asks', async () => { await soldOut(); stock.out.clear(); await brain(); await shut(false); await send(); await shut(true); const n = amazon.sent.length; await day(); expect(amazon.sent).toHaveLength(n); await brain(); await send(); await home() })
  })
})
