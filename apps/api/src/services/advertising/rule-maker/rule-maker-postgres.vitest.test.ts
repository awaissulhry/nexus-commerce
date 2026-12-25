/**
 * The page "New rule" on a real PostgreSQL (the throwaway one of scripts/run-real-postgres-tests.mjs; row-level policies on,
 * the app as the restricted login): the places a rule can be given, and the test of a rule that is not saved, for all
 * seven kinds.
 *
 *   writes nothing   after the seed the app's login is READ ONLY for PostgreSQL itself, so a test that tried to write a row
 *                    would fail with "cannot execute … in a read-only transaction"; that the lock works is proven first
 *   the engine       its numbers are the ones of the previews that exist (previewAdsRuleDraft, previewWasteRule)
 *   every line       a line that stays says why: low on purpose is not offered, no sale = no answer, the rule's own limit
 *   the business     another business sees none of it
 *
 * Values are made up (public repo).
 */
import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { RuleTryAnswer } from '@nexus/shared/ads-rule-maker'
import { concurrentDatabase, concurrentDatabaseUrl } from '../../../test-support/concurrent-database.js'
import { seedAdsFixture } from '../../../test-support/ads-fixtures.js'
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

const { tryRule } = await import('./try.js')
const { ruleMakerPlaces } = await import('./places.js')
const { previewAdsRuleDraft } = await import('../ads-rule-preview.service.js')
const { previewWasteRule } = await import('../waste-rules/preview.js')

const W = `maker_${randomBytes(4).toString('hex')}`, OTHER = `maker_other_${randomBytes(4).toString('hex')}`
const scope = (workspaceId: string) => ({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] })
const inside = <T>(work: () => Promise<T>, w = W) => withWorkspace(scope(w), work)
const DAY = 86_400_000
/** In every window a rule may have, and settled for every kind of ad. */
const day = new Date(Math.floor((Date.now() - 16 * DAY) / DAY) * DAY)
const euros = (e: number) => BigInt(Math.round(e * 1e6))

const block = (conditions: Array<[string, string, string, string?]>, action: Record<string, unknown> = { op: 'set', value: '' }) => ({
  match: 'all', lookback: 'Last 14 Days', exclude: 'Last 7 Days', conditions: conditions.map(([metric, op, value, s]) => ({ metric, op, value, ...(s ? { scope: s } : {}) })), action,
})
const picks = (...ids: string[]) => ids.map((id) => ({ id, name: id }))
const ask = async (actions: unknown[], conditions: unknown[], scopeMarketplace: string | null = null, w = W): Promise<RuleTryAnswer> => {
  const out = await inside(() => tryRule({ actions, conditions, scopeMarketplace }), w)
  if (!out.ok) throw new Error(JSON.stringify(out))
  return out
}

describe.skipIf(!concurrentDatabaseUrl())('the rule maker (real PostgreSQL)', { timeout: 120_000 }, () => {
  beforeAll(async () => {
    vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
    database = await concurrentDatabase()
    for (const w of [W, OTHER]) await database.pool.query('INSERT INTO "Workspace" (id,name,status,"createdByUserId","creationKey","updatedAt") VALUES ($1,$1,\'active\',\'test\',$1,now())', [w])
    await inside(async () => {
      const db = database.client
      await seedAdsFixture(db)
      const perf = (entityType: string, id: string, clicks: number, spend: number, orders: number, sales: number, marketplace = 'IT') => db.amazonAdsDailyPerformance.create({
        data: { profileId: 'P-IT-TEST', marketplace, adProduct: 'SPONSORED_PRODUCTS', date: day, entityType, entityId: `EXT-${id}`, localEntityId: id, reportedAt: new Date(), reportRunId: 'job-1', impressions: clicks * 20, clicks, costMicros: euros(spend), currencyCode: 'EUR', sales7dCents: sales * 100, orders7d: orders },
      })
      await perf('AD_TARGET', 't-it', 20, 10, 1, 20) // ACoS 50%
      await perf('AD_TARGET', 't-sup', 9, 4, 0, 0) // low on purpose
      await perf('AD_TARGET', 't-off', 12, 6, 1, 10) // Nexus may not change its campaign
      await db.adTarget.create({ data: { id: 't-none', adGroupId: 'g-c-it', kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: 'no sale jacket', bidCents: 40, externalTargetId: 'EXT-t-none' } })
      await perf('AD_TARGET', 't-none', 15, 5, 0, 0)
      await perf('AD_TARGET', 't-uk', 30, 9, 1, 12, 'UK')
      await perf('CAMPAIGN', 'c-it', 60, 40, 4, 100)
      await perf('CAMPAIGN', 'c-pin', 30, 12, 0, 0)
      const place = (placement: string, clicks: number, spend: number, orders: number, sales: number) => db.amazonAdsPlacementReport.create({
        data: { profileId: 'P-IT-TEST', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', date: day, campaignId: 'EXT-c-it', localCampaignId: 'c-it', placement, impressions: 500, clicks, costMicros: euros(spend), currencyCode: 'EUR', sales7dCents: sales * 100, orders7d: orders },
      })
      await place('Top of Search on-Amazon', 30, 25, 4, 100)
      await place('Other on-Amazon', 25, 15, 0, 0)
      await db.campaign.update({ where: { id: 'c-it' }, data: { dynamicBidding: { placementBidding: [{ placement: 'PLACEMENT_REST_OF_SEARCH', percentage: 40 }] } } })
      await db.campaign.create({ data: { id: 'c-broad', name: 'Italy broad', type: 'SP', adProduct: 'SPONSORED_PRODUCTS', targetingType: 'MANUAL', marketplace: 'IT', externalCampaignId: 'EXT-c-broad', dailyBudget: '12.00', startDate: new Date('2026-01-01T00:00:00Z'), liveBidWritesEnabled: true } })
      await db.adGroup.create({ data: { id: 'g-broad', campaignId: 'c-broad', name: 'broad jackets', externalAdGroupId: 'EXT-g-broad' } })
      await db.adTarget.create({ data: { id: 't-broad', adGroupId: 'g-broad', kind: 'KEYWORD', expressionType: 'BROAD', expressionValue: 'jacket', bidCents: 30, externalTargetId: 'EXT-t-broad' } })
      const search = (query: string, clicks: number, spend: number, orders: number, sales: number) => db.amazonAdsSearchTerm.create({
        data: { profileId: 'P-IT-TEST', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', date: day, campaignId: 'EXT-c-broad', adGroupId: 'EXT-g-broad', matchType: 'BROAD', query, impressions: 300, clicks, costMicros: euros(spend), currencyCode: 'EUR', sales7dCents: sales * 100, orders7d: orders },
      })
      await search('textile jacket men', 20, 8, 3, 90)
      await search('kids jacket', 40, 16, 0, 0)
      await search('brandco jacket', 30, 9, 0, 0)
      await search('one order jacket', 10, 3, 1, 40)
      await db.adKeywordProtection.create({ data: { mode: 'WHITELIST', term: 'brandco', matchType: 'CONTAINS' } })
      await db.automationRule.create({ data: { id: 'r-other', name: 'Raise what sells', domain: 'advertising', trigger: 'TARGET_PERFORMANCE', enabled: true, autonomyLevel: 'PROPOSE', conditions: [], actions: [{ type: 'bid', campaigns: picks('c-it', 'c-pin') }] as never } })
      await db.automationRule.create({ data: { id: 'r-off', name: 'Switched off', domain: 'advertising', trigger: 'TARGET_PERFORMANCE', enabled: false, autonomyLevel: 'OFF', conditions: [], actions: [{ type: 'bid', campaigns: picks('c-it') }] as never } })
      await db.budgetSchedule.create({ data: { id: 's-1', name: 'Evenings', enabled: true, campaigns: picks('c-it') as never } })
      await db.adSchedule.create({ data: { id: 'p-1', name: 'Night', campaignId: 'c-it', enabled: true } })
    })
    // Read only from its next session on; the pool closes the ones of the seed after ten quiet seconds.
    await database.pool.query(`ALTER ROLE runtime_${database.name} SET default_transaction_read_only = on`)
    await new Promise((done) => setTimeout(done, 11_000))
  }, 180_000)
  afterAll(async () => { await database?.close(); vi.unstubAllEnvs() }, 60_000)

  it('the lock works: this session can write nothing', async () => {
    await expect(inside(() => database.client.automationRule.update({ where: { id: 'r-off' }, data: { name: 'x' } }))).rejects.toThrow(/read-only transaction/)
  })

  it('bid: what changes, what has no answer, what Nexus may not touch, and which check stops the rest', async () => {
    const actions = [{ type: 'bid', campaigns: picks('c-it', 'c-off', 'c-uk'), bidFloor: 0.05, bidCeiling: 1.5, windowDays: 30 }]
    const conditions = [block([['Clicks', 'gte', '10']], { op: 'targetAcos', value: '25' })]
    const out = await ask(actions, conditions, 'IT')
    expect(out).toMatchObject({ kind: 'bid', days: 30, seen: 4, inMarket: 3, fits: 3, workedOut: 3, noAnswer: 1, low: 2 })
    const line = (id: string) => out.rows.find((r) => r.id === id)
    expect(line('t-it')).toMatchObject({ name: 'race jacket', campaign: 'Italy exact', nowCents: 45, reads: { Clicks: 20, ACOS: 50 } })
    expect(line('t-it')!.nextCents).toBeLessThan(45)
    expect(line('t-none')).toMatchObject({ stays: 'noAnswer', reads: { Clicks: 15, ACOS: null } })
    expect(line('t-off')).toMatchObject({ stays: 'locked' })
    // Low on purpose is never offered to a rule: it is counted, not listed.
    expect(line('t-sup')).toBeUndefined()
    expect(out.others).toEqual([{ id: 'r-other', name: 'Raise what sells', campaigns: 1 }])
    const old = await inside(() => previewAdsRuleDraft({ actions, conditions, scopeMarketplace: 'IT' })) as { matched: number; rows: Array<{ targetId: string; proposedEur: number }> }
    expect(out.fits).toBe(old.matched)
    expect(line('t-it')!.nextCents).toBe(Math.round(old.rows.find((r) => r.targetId === 't-it')!.proposedEur * 100))
    const strict = await ask(actions, [block([['ACOS', 'gt', '95'], ['Clicks', 'gte', '10']], { op: 'decPct', value: '10' })], 'IT')
    expect(strict).toMatchObject({ fits: 0, rows: [], misses: [{ key: 'ACOS', op: 'gt', value: '95', none: 1, no: 2 }] })
  })

  it('bid: the rule\'s own limit is said, a pause asks, and the rule that is changed is not "another rule"', async () => {
    const action = { type: 'bid', campaigns: picks('c-it'), bidFloor: 0.05, bidCeiling: 0.46, windowDays: 30 }
    const up = await ask([action], [block([['ACOS', 'gt', '10']], { op: 'incPct', value: '20' })])
    expect(up.rows).toMatchObject([{ id: 't-it', nowCents: 45, nextCents: 46, tag: 'limit' }])
    const at = await ask([{ ...action, bidCeiling: 0.45 }], [block([['ACOS', 'gt', '10']], { op: 'incPct', value: '20' })])
    expect(at.rows).toMatchObject([{ id: 't-it', stays: 'limit' }])
    const pause = await ask([action], [block([['Sales', 'eq', '0'], ['Clicks', 'gte', '10']], { op: 'pauseTarget', value: '' })])
    expect(pause.rows).toMatchObject([{ id: 't-none', pauses: true, tag: 'asks' }])
    const own = await inside(() => tryRule({ actions: [action], conditions: [block([['Clicks', 'gte', '1']], { op: 'incPct', value: '5' })], scopeMarketplace: null, ruleId: 'r-other' }))
    expect(own).toMatchObject({ ok: true, others: [] })
  })

  it('budget and place: the engine\'s numbers, the schedule and the hourly plan that decide there too', async () => {
    const budget = { type: 'budget', campaigns: picks('c-it', 'c-pin'), budgetFloor: 1, budgetCeiling: null, windowDays: 30 }
    const conditions = [block([['Orders', 'gte', '2'], ['ACOS', 'lte', '45']], { op: 'incPct', value: '20' })]
    const b = await ask([budget], conditions)
    expect(b).toMatchObject({ total: 2, seen: 2, fits: 1, changes: 1, schedules: 1, spendCents: 4000, salesCents: 10000 })
    expect(b.rows).toMatchObject([{ id: 'c-it', nowCents: 2000, nextCents: 2400, reads: { Orders: 4, ACOS: 40 } }])
    const place = { type: 'placement', campaigns: picks('c-it'), placeFloor: 0, placeCeiling: 900, windowDays: 30 }
    const p = await ask([place], [block([['Sales', 'eq', '0', 'ros'], ['Clicks', 'gte', '20', 'ros']], { op: 'decPct', value: '30', placeTarget: 'ros' })])
    expect(p.rows).toMatchObject([{ place: 'ros', nowPct: 40, nextPct: 28, tag: 'plan', reads: { 'ros:Sales': 0, 'ros:Clicks': 25 } }])
    // The money of these lines is the money of the place the checks read, not of the whole campaign.
    expect(p).toMatchObject({ spendCents: 1500, salesCents: 0 })
  })

  it('harvest: where each search goes and with which bid; what is not offered is counted', async () => {
    const mappings = [{ groups: [{ id: 'g-broad', campaignId: 'c-broad', look: true, types: { P: false, E: false, product: false } }, { id: 'g-c-it', campaignId: 'c-it', look: false, types: { P: false, E: true, product: false } }] }]
    const action = { type: 'keyword-harvesting', mappings, dedupe: true, negateInSource: true, bid: { mode: 'cpcPlus', value: '10' }, searchTerms: [], filters: {} }
    const out = await ask([action], [block([['PPC Orders', 'gte', '2']])])
    expect(out).toMatchObject({ total: 4, seen: 1, fits: 1, changes: 1 })
    expect(out.rows).toMatchObject([{ name: 'textile jacket men', campaign: 'Italy broad', goesTo: [{ adGroup: 'group c-it', campaign: 'Italy exact', as: 'exact', bidCents: 44 }] }])
    const filtered = await ask([{ ...action, searchTerms: [{ term: 'men', op: 'not' }] }], [block([['PPC Orders', 'gte', '2']])])
    expect(filtered.rows).toMatchObject([{ stays: 'filter' }])
  })

  it('negative: what is blocked, a protected word is not, and "Stop waste alone" is the test its own preview runs', async () => {
    const mappings = [{ groups: [{ id: 'g-broad', campaignId: 'c-broad', look: true, types: { P: false, E: true, product: false } }] }]
    const action = { type: 'negative-targeting', mappings, dedupe: true, protectConverting: true, protectDays: 30, negationLevel: 'adgroup', searchTerms: [], filters: {} }
    const conditions = [block([['Sales', 'eq', '0'], ['Clicks', 'gte', '5']])]
    const out = await ask([action], conditions)
    expect(out).toMatchObject({ seen: 2, fits: 2, changes: 1, stays: 1 })
    expect(out.rows).toMatchObject([
      { name: 'kids jacket', goesTo: [{ adGroup: 'broad jackets', as: 'exact' }], reads: { Clicks: 40, Spend: 16 } },
      { name: 'brandco jacket', stays: 'closed', words: '“brandco” is a protected word.' },
    ])
    for (const kind of ['NEGATE_TERM', 'PAUSE_KEYWORD']) {
      const waste = [{ ...action, stopWaste: { kind, windowDays: 60, minClicks: 5, cpaMultiple: 0.5, spendFloorCents: 100 } }]
      const mine = await ask(waste, conditions)
      const old = await inside(() => previewWasteRule({ builder: { actions: waste, conditions, scopeMarketplace: null }, limit: 100 })) as { data: { wouldChange: number; wouldAsk: number; sample: Array<{ row: { name: string } }> } }
      expect({ change: mine.changes, ask: mine.asks, names: mine.rows.map((r) => r.name).sort() }).toEqual({ change: old.data.wouldChange, ask: old.data.wouldAsk, names: old.data.sample.map((s) => s.row.name).sort() })
    }
  })

  it('share and searches: without numbers from Amazon it says so; an empty rule is not an error', async () => {
    const share = await ask([{ type: 'sov', campaigns: picks('c-it') }], [block([['Share of Voice', 'lt', '1']], { op: 'incPct', value: '15' })])
    expect(share).toMatchObject({ total: 4, seen: 0, fits: 0, days: null })
    const place = await ask([{ type: 'keyword-tracker', campaigns: picks('c-it') }], [block([['Organic Rank', 'gt', '50']], { op: 'incPct', value: '15' })])
    expect(place).toMatchObject({ seen: 0, noSource: 'Organic Rank' })
    for (const type of ['bid', 'budget', 'placement', 'sov', 'keyword-tracker', 'keyword-harvesting', 'negative-targeting']) expect(await ask([{ type }], [])).toMatchObject({ ok: true, total: 0, rows: [] })
  })

  it('a check the engine has no number for is named, not left out', async () => {
    expect(await inside(() => tryRule({ actions: [{ type: 'bid', campaigns: picks('c-it') }], conditions: [block([['Moon phase', 'gt', '1']], { op: 'decPct', value: '5' })], scopeMarketplace: null }))).toEqual({ ok: false, error: 'A check has no number behind it.', metrics: ['Moon phase'] })
  })

  it('the places: every campaign with its highest normal bid, the ad groups by how they match, the last day read', async () => {
    const out = await inside(() => ruleMakerPlaces({ groups: true }))
    expect(out.campaigns.map((c) => c.id).sort()).toEqual(['c-broad', 'c-it', 'c-off', 'c-pin', 'c-sb', 'c-uk'])
    // 2 cents now, 50 when the stop is over: the highest bid is the normal one.
    expect(out.campaigns.find((c) => c.id === 'c-it')).toMatchObject({ topBidCents: 50, market: 'IT', program: 'SP', targeting: 'MANUAL', spendCents: 4000, salesCents: 10000 })
    expect(Object.fromEntries(out.adGroups.map((g) => [g.id, g.match]))).toMatchObject({ 'g-broad': 'broad', 'g-c-it': 'exact' })
    expect(out.protectedWords).toBe(1)
    expect(out.readsUntil.sp > out.readsUntil.other).toBe(true)
    expect((await inside(() => ruleMakerPlaces({ groups: false }))).adGroups).toEqual([])
  })

  it('another business sees none of it', async () => {
    expect((await inside(() => ruleMakerPlaces({ groups: true }), OTHER))).toMatchObject({ campaigns: [], adGroups: [], products: [], protectedWords: 0 })
    expect(await ask([{ type: 'bid', campaigns: picks('c-it') }], [block([['Clicks', 'gte', '1']], { op: 'incPct', value: '5' })], null, OTHER)).toMatchObject({ total: 0, fits: 0, others: [] })
  })
})
