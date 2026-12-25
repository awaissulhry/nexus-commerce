/**
 * The page Rank & share on a real PostgreSQL (PGlite), business profiles ON:
 *
 *   weeks     twelve weeks of every search in one answer: a week without a report and a week that was read in a wrong way are
 *             null and never 0; our products together, the best one apart; bids, money of the week, lists, what waits for a yes
 *   term      one search: our products, every bid line with what holds it, each week
 *   markets   which week a market shows and how good it is; a market without a report says so
 *   rules     the rules about share and about searches stand in their own list (without the Brain), are tested, archived and
 *             brought back by the bid-rule routes; an archived one is stopped at once, also for a check that is on its way
 *   proposals a no and its way back; one of another business cannot be touched
 *   business  no row of another business anywhere · money: a person without ad-spend money gets no money key
 *
 * Values are made up (public repo).
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { FEATURES } from '@nexus/shared/permissions'
import { formulaDatabase } from '../test-support/formula-database.js'
import { seedAdsFixture } from '../test-support/ads-fixtures.js'
import { withWorkspace } from '../lib/workspace-context.js'
import type { ResolvedPermissions } from '../lib/auth/rbac.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))

const A = 'rank_share_routes_alpha', B = 'rank_share_routes_beta', DAY = 86_400_000, WEEK = 7 * DAY
const business = (workspaceId: string) => ({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] })
const inA = <T>(fn: () => Promise<T>) => withWorkspace(business(A), fn), inB = <T>(fn: () => Promise<T>) => withWorkspace(business(B), fn)
const db = () => database.client as any
/** The Sunday a report week begins, `back` weeks before the newest one that is over by a few days. */
const sunday = (back: number) => { const t = new Date(Date.now() - 9 * DAY); t.setUTCHours(0, 0, 0, 0); return new Date(+t - t.getUTCDay() * DAY - back * WEEK) }
const key = (d: Date) => d.toISOString().slice(0, 10)

let app: FastifyInstance
let permissions: ResolvedPermissions = { isOwner: true, permissions: new Set() }
const ids: Record<string, string> = {}
type Line = { week: Date; q: string; asin: string; volume?: number; views?: number; ours: number; clicks?: number; ourClicks?: number; score?: number }
const line = (l: Line) => db().searchQueryPerformance.create({
  data: {
    marketplace: 'IT', reportPeriod: 'WEEK', startDate: l.week, searchQuery: l.q, asin: l.asin, searchQueryVolume: l.volume ?? 1000, searchQueryRank: l.score ?? 5,
    impressionsTotal: l.views ?? 20_000, impressionsBrand: l.ours, clicksTotal: l.clicks ?? 400, clicksBrand: l.ourClicks ?? 0, cartAddsTotal: 50, cartAddsBrand: 1, purchasesTotal: 10, purchasesBrand: 1,
  },
})
/** A rule as the builder stores it: our share under 5% → the bid 15% up, in c-it. */
const shareRule = (extra: Record<string, unknown> = {}) => ({
  name: 'Push where we are not seen', domain: 'advertising', trigger: 'SOV_BID', enabled: true, dryRun: true, autonomyLevel: 'PROPOSE', scopeMarketplace: 'IT',
  actions: [{ type: 'sov', control: 'manual', campaigns: [{ id: 'c-it' }] }],
  conditions: [{ conditions: [{ metric: 'Share of Voice', op: 'lt', value: '5' }], action: { op: 'incPct', value: '15' } }], ...extra,
})

beforeAll(async () => {
  database = await formulaDatabase()
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
  vi.stubEnv('NEXUS_AMAZON_ADS_MODE', 'live')
  for (const w of [A, B]) await database.db.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, CURRENT_TIMESTAMP)`, [w])
  await inA(async () => {
    const c = db()
    await seedAdsFixture(c)
    const p = await c.product.create({ data: { sku: 'JACKET-1', name: 'Race jacket', basePrice: '10.00', amazonAsin: 'B0RANKAA01' } })
    ids.product = p.id
    await c.adProductAd.create({ data: { adGroupId: 'g-c-it', asin: 'B0RANKAA01', productId: p.id, sku: 'JACKET-1' } })
    // Week 0 is full, 1 has no report at all, 2 was read in a wrong way (nothing of ours in any line), 3 is full.
    for (const back of [0, 3]) {
      const week = sunday(back)
      await line({ week, q: 'race jacket', asin: 'B0RANKAA01', volume: 1200 - back * 100, ours: back ? 200 : 600, ourClicks: 12, score: 3 })
      await line({ week, q: 'race jacket', asin: 'B0RANKAA02', volume: 1200 - back * 100, ours: back ? 0 : 200, score: 11 })
      await line({ week, q: 'winter jacket', asin: 'B0RANKAA02', ours: 0 })
      await line({ week, q: 'leather gloves', asin: 'B0RANKAA02', ours: 100, views: 0, clicks: 0 })
    }
    for (const q of ['race jacket', 'winter jacket', 'leather gloves', 'summer jacket']) await line({ week: sunday(2), q, asin: 'B0RANKAA01', ours: 0 })
    const spend = (date: Date, query: string, cents: number) => c.amazonAdsSearchTerm.create({ data: { profileId: 'P-IT-TEST', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', date, campaignId: 'EXT-c-it', adGroupId: 'EXT-g-c-it', query, clicks: 3, costMicros: BigInt(cents) * 10_000n, currencyCode: 'EUR', orders7d: 1 } })
    await spend(new Date(+sunday(0) + 2 * DAY), 'race jacket', 150)
    await spend(new Date(+sunday(0) + 3 * DAY), 'race jacket', 50)
    await spend(new Date(+sunday(3) + DAY), 'race jacket', 70)
    await c.amazonAdsDailyPerformance.create({ data: { profileId: 'P-IT-TEST', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', date: new Date(Date.now() - 5 * DAY), entityType: 'AD_TARGET', entityId: 'EXT-t-it', localEntityId: 't-it', clicks: 9, costMicros: 3_100_000n, currencyCode: 'EUR', orders7d: 2, sales7dCents: 5000, reportedAt: new Date() } })
    const list = await c.keywordWatchlist.create({ data: { marketplace: 'IT', name: 'Main words', source: 'manual', isDefault: true } })
    await c.keywordWatchlistTerm.createMany({ data: ['race jacket', 'never seen'].map((term) => ({ watchlistId: list.id, term, isBranded: false })) })
    ids.list = list.id
    ids.share = (await c.automationRule.create({ data: shareRule() })).id
    ids.search = (await c.automationRule.create({ data: shareRule({ name: 'Follow the season', trigger: 'KEYWORD_RANK_BID', enabled: false, autonomyLevel: 'OFF', actions: [{ type: 'keyword-tracker', campaigns: [{ id: 'c-it' }] }], conditions: [{ conditions: [{ metric: 'Search Volume', op: 'gte', value: '10000' }, { metric: 'ACOS', op: 'lt', value: '25' }], action: { op: 'incPct', value: '10' } }] }) })).id
    ids.bid = (await c.automationRule.create({ data: { ...shareRule({ name: 'A bid rule', trigger: 'TARGET_PERFORMANCE' }), actions: [{ type: 'bid', windowDays: 14, campaigns: [{ id: 'c-it' }] }] } })).id
    // The share rule changed the bid of "race jacket" after week 3 and before week 0.
    await c.advertisingActionLog.create({ data: { userId: `automation:${ids.share}`, actionType: 'AD_BID_UPDATE', entityType: 'AD_TARGET', entityId: 't-it', payloadBefore: { bidCents: 40 }, payloadAfter: { bidCents: 45 }, amazonResponseStatus: 'SUCCESS', createdAt: new Date(+sunday(1) + DAY) } })
  })
  await inB(async () => {
    const c = db()
    await c.searchQueryPerformance.create({ data: { marketplace: 'IT', reportPeriod: 'WEEK', startDate: sunday(0), searchQuery: 'secret search', asin: 'B0OTHER001', searchQueryVolume: 5000, impressionsTotal: 100, impressionsBrand: 50 } })
    const list = await c.keywordWatchlist.create({ data: { marketplace: 'IT', name: 'Their list', source: 'manual' } })
    await c.keywordWatchlistTerm.create({ data: { watchlistId: list.id, term: 'their word', isBranded: false } })
    ids.otherAsk = (await c.keywordBidProposal.create({ data: { marketplace: 'IT', term: 'race jacket', requestedBidCents: 99, matchedTargets: 1, matchedCampaigns: 1, actionableTargets: 1, actionableCampaigns: 1, excludedByReason: {}, targetIds: [], commitmentCents: 99, ceilingVerdict: 'NO_CEILING', ceilingMessage: '', confirmationText: '' } })).id
    ids.otherRule = (await c.automationRule.create({ data: shareRule({ name: 'Their rule' }) })).id
  })
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => {
    request.__rbacResolved = permissions
    ;(request as { authUser?: unknown }).authUser = { id: 'person-1' }
    withWorkspace(business(A), done)
  })
  for (const file of ['./advertising-rank-share.routes.js', './advertising-bid-rules.routes.js', './keyword-actions.routes.js']) await app.register((await import(/* @vite-ignore */ file)).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { vi.unstubAllEnvs(); await app?.close(); await database?.close() }, 30_000)

const get = async (path: string, status = 200) => { const r = await app.inject({ method: 'GET', url: `/api/advertising/${path}` }); expect(r.statusCode, r.body).toBe(status); return r.json() }
const post = async (path: string, payload: object = {}, status = 200) => { const r = await app.inject({ method: 'POST', url: `/api/advertising/${path}`, payload }); expect(r.statusCode, r.body).toBe(status); return r.json() }

describe('GET /advertising/rank-share/weeks', () => {
  it('twelve weeks of a search: no report and a wrong one are null, never 0; our products together, the best one apart', async () => {
    const d = await get('rank-share/weeks?market=IT')
    expect(d.weeks).toHaveLength(12)
    expect(d.weeks.slice(-4).map((w: any) => [w.week, w.state])).toEqual([[key(sunday(3)), 'full'], [key(sunday(2)), 'broken'], [key(sunday(1)), 'none'], [key(sunday(0)), 'full']])
    const race = d.rows['race jacket']
    expect(race.shares.slice(-4)).toEqual([0.01, null, null, 0.04])
    expect(race.searches.slice(-4)).toEqual([900, 1000, null, 1200])
    expect(race).toMatchObject({ products: 2, best: { asin: 'B0RANKAA01', share: 0.03, score: 3 }, cartShare: 0.04, orderShare: 0.2 })
    // A real zero stays a zero; a search without any count of the market has no share.
    expect(d.rows['winter jacket'].shares.at(-1)).toBe(0)
    expect(d.rows['leather gloves'].shares.at(-1)).toBeNull()
    expect(d.products.B0RANKAA01).toMatchObject({ id: ids.product, sku: 'JACKET-1', name: 'Race jacket' })
    expect(d.products.B0RANKAA02).toEqual({ id: null, sku: null, name: null, image: null })
  })
  it('the bids, the money of that week, the lists with their words', async () => {
    const d = await get('rank-share/weeks?market=IT')
    expect(d.bids['race jacket']).toEqual({ keywords: 1, campaigns: 1, bidCents: 45 })
    // A bid that a stop holds at 2 cents counts with the bid it comes back to; one that sleeps for good says no price.
    expect(d.bids['leather gloves'].bidCents).toBe(50)
    expect(d.bids['cheap boots'].bidCents).toBeNull()
    expect(d.spent['race jacket']).toEqual({ spendCents: 200, clicks: 6, orders: 2 })
    expect(d.lists).toEqual([{ id: ids.list, name: 'Main words', isDefault: true, source: 'manual', words: ['never seen', 'race jacket'] }])
    // Its best product stands in no ad of the ad group that bids on it.
    expect(d.other).toEqual(['leather gloves'])
  })
  it('an older week that somebody asks for; a week that is not there shows the usual one; a wrong market is refused', async () => {
    const old = await get(`rank-share/weeks?market=IT&week=${key(sunday(3))}`)
    expect([old.weeks.at(-1).week, old.rows['race jacket'].shares.at(-1), old.spent['race jacket'].spendCents]).toEqual([key(sunday(3)), 0.01, 70])
    expect((await get('rank-share/weeks?market=IT&week=2020-01-05')).weeks.at(-1).week).toBe(key(sunday(0)))
    expect((await get('rank-share/weeks?market=all', 400)).error).toContain('market')
    await get('rank-share/weeks?market=IT&week=soon', 400)
  })
  it('one campaign: only its products count as ours, the market stays the market', async () => {
    const d = await get('rank-share/weeks?market=IT&campaign=c-it')
    expect(d.rows['race jacket']).toMatchObject({ products: 1, best: { asin: 'B0RANKAA01' } })
    expect([d.rows['race jacket'].shares.at(-1), d.rows['race jacket'].searches.at(-1), d.rows['race jacket'].views.at(-1)]).toEqual([0.03, 1200, 20_000])
    // In this search only the other product has a line: that is no number, not a zero.
    expect(d.rows['winter jacket'].shares.at(-1)).toBeNull()
    expect((await get('rank-share/term?market=IT&q=race%20jacket&campaign=c-it')).products).toHaveLength(1)
  })
  it('a word of a list that was seen long ago says when; one that was never seen says nothing', async () => {
    const old = await inA(() => line({ week: sunday(20), q: 'never seen', asin: 'B0RANKAA01', ours: 400 }))
    const d = await get('rank-share/weeks?market=IT')
    expect(d.older).toEqual({ 'never seen': { week: key(sunday(20)), share: 0.02 } })
    await inA(() => db().searchQueryPerformance.delete({ where: { id: old.id } }))
    expect((await get('rank-share/weeks?market=IT')).older).toEqual({})
  })
  it('nothing of another business', async () => {
    const said = JSON.stringify([await get('rank-share/weeks?market=IT'), await get('rank-share/term?market=IT&q=secret%20search'), await get('rank-share/words?market=IT'), await get('rank-share/markets'), await get('rank-share/rules')])
    for (const theirs of ['their word', 'Their list', 'B0OTHER001', ids.otherAsk, ids.otherRule]) expect(said).not.toContain(theirs)
    expect((await get('rank-share/weeks?market=IT')).rows['secret search']).toBeUndefined()
  })
})

describe('GET /advertising/rank-share/term', () => {
  it('our products, each bid line with what holds it, each week, whatever the case of the letters', async () => {
    const d = await get('rank-share/term?market=IT&q=Race%20Jacket')
    expect(d).toMatchObject({ term: 'race jacket', week: key(sunday(0)), first: key(sunday(3)), last: { week: key(sunday(0)), share: 0.04 } })
    expect(d.products.map((p: any) => [p.asin, p.share, p.bidOn])).toEqual([['B0RANKAA01', 0.03, true], ['B0RANKAA02', 0.01, false]])
    expect(d.lines).toEqual([expect.objectContaining({ id: 't-it', campaignId: 'c-it', adGroupId: 'g-c-it', match: 'EXACT', bidCents: 45, normalCents: 45, open: true, state: 'runs', spendCents: 310, clicks: 9, orders: 2 })])
    expect(d.weeks.slice(-4).map((w: any) => [w.volume, w.share, w.spendCents])).toEqual([[900, 0.01, 70], [1000, null, 0], [null, null, 0], [1200, 0.04, 200]])
  })
  it('what holds a line: a stop, a low bid, no permission, a lock', async () => {
    const one = async (q: string) => (await get(`rank-share/term?market=IT&q=${encodeURIComponent(q)}`)).lines[0]
    expect(await one('leather gloves')).toMatchObject({ state: 'sleeps', bidCents: 2, normalCents: 50 })
    expect(await one('cheap boots')).toMatchObject({ state: 'sleeps', bidCents: 3 })
    expect(await one('winter jacket')).toMatchObject({ open: false, state: 'runs' })
    expect(await one('pinned jacket')).toMatchObject({ open: false })
    await inA(() => db().campaign.update({ where: { id: 'c-it' }, data: { bidsSuppressedAt: new Date() } }))
    expect(await one('race jacket')).toMatchObject({ state: 'heldLow' })
    await inA(() => db().campaign.update({ where: { id: 'c-it' }, data: { bidsSuppressedAt: null } }))
    expect((await get('rank-share/term?market=IT&q=nobody%20bids')).lines).toEqual([])
  })
})

describe('GET /advertising/rank-share/markets and /words', () => {
  it('the week of each market and how good it is; a market without a report says none', async () => {
    const d = await get('rank-share/markets'), of = (m: string) => d.markets.find((x: any) => x.market === m)
    expect(of('IT')).toMatchObject({ week: key(sunday(0)), newest: key(sunday(0)), state: 'good', searches: 3, products: 1, advertised: 1 })
    expect(of('UK')).toMatchObject({ week: null, state: 'none', searches: 0 })
    expect(d.mostDays).toBeGreaterThan(0)
    expect(d.report).toMatchObject({ silentNights: 0, lastLineAt: expect.any(String), places: { count: 0, newest: null } })
  })
  it('a newest week with far fewer lines: the market shows the one before, and says so', async () => {
    const thin = await inA(() => db().searchQueryPerformance.create({ data: { marketplace: 'IT', reportPeriod: 'WEEK', startDate: new Date(+sunday(0) + WEEK), searchQuery: 'race jacket', asin: 'B0RANKAA01', searchQueryVolume: 900, impressionsTotal: 100, impressionsBrand: 1 } }))
    const it = (await get('rank-share/markets')).markets.find((x: any) => x.market === 'IT')
    expect(it).toMatchObject({ week: key(sunday(0)), newest: key(new Date(+sunday(0) + WEEK)), state: 'older', newestSearches: 1 })
    await inA(() => db().searchQueryPerformance.delete({ where: { id: thin.id } }))
  })
  it('the exact keywords of a market for a list', async () => {
    const d = await get('rank-share/words?market=IT')
    expect(d.exact).toEqual(['brand jacket', 'cheap boots', 'leather gloves', 'pinned jacket', 'race jacket', 'winter jacket'])
    expect(d).toMatchObject({ harvested: [], sets: [] })
  })
})

describe('the rules about our share and about searches', () => {
  it('their own list, without the Brain; the page Bids does not list them', async () => {
    const mine = await get('bid-rules?family=rank'), bids = await get('bid-rules')
    expect(mine.rules.map((r: any) => r.name)).toEqual(['Push where we are not seen', 'Follow the season'])
    expect(mine.totals).toMatchObject({ rules: 2, on: 1 })
    expect(bids.rules.map((r: any) => r.id)).toEqual(['brain', ids.bid])
    expect(mine.rules[0].words.line).toBe('Our share of views under 5%: raise the bid by 15%')
    expect(mine.rules[1].words.line).toBe('Searches a week at least 10000 and ACoS under 25%: raise the bid by 10%')
    expect(mine.rules[0].sentence).toBe('If our share of views < 5 % → bid +15 %')
  })
  it('our share before and after the first change, over the same searches', async () => {
    const d = await get('rank-share/rules')
    expect(d.effects).toEqual({ [ids.share]: { from: 0.01, to: 0.04, searches: 1, week: key(sunday(0)) } })
    expect(d.strip).toMatchObject({ measured: expect.any(Number), enabledKeywords: expect.any(Number) })
  })
  it('the test of a saved one: what it would change now, and nothing is written', async () => {
    const before = await inA(() => db().advertisingActionLog.count())
    const d = await post('bid-rules/preview', { ruleId: ids.share })
    expect(d).toMatchObject({ ruleId: ids.share, saved: true, windowDays: null, wouldChange: 1 })
    expect(d.sample[0]).toMatchObject({ target: { id: 't-it' }, fromCents: 45, toCents: 52, held: null })
    expect(await inA(() => db().advertisingActionLog.count())).toBe(before)
  })
  it('archive stops it at once: what waits in the queue goes no more, its questions end, and a check on its way changes no bid', async () => {
    const actor = `automation:${ids.share}`
    const queued = () => inA(async () => {
      const q = await db().outboundSyncQueue.create({ data: { targetChannel: 'AMAZON', targetRegion: 'IT', syncStatus: 'PENDING', syncType: 'AD_BID_UPDATE', holdUntil: new Date(Date.now() + 5 * 60_000), externalListingId: 'EXT-t-it', payload: { entityType: 'AD_TARGET', entityId: 't-it', externalId: 'EXT-t-it', marketplace: 'IT', actor, reason: 'test', fieldChanges: [{ field: 'bid', oldValue: '45', newValue: '52' }] } } })
      await db().advertisingActionLog.create({ data: { userId: actor, actionType: 'AD_BID_UPDATE', entityType: 'AD_TARGET', entityId: 't-it', payloadBefore: { bidCents: 45 }, payloadAfter: { bidCents: 52 }, amazonResponseStatus: 'PENDING', outboundQueueId: q.id } })
      return q.id as string
    })
    const stateOf = (id: string) => inA(async () => (await db().outboundSyncQueue.findUnique({ where: { id } })).syncStatus)
    await inA(() => db().adsRuleSuggestion.create({ data: { ruleId: ids.share, entityType: 'AD_TARGET', entityId: 't-low', proposedAction: { type: 'bid_apply' }, proposedKey: 'x', status: 'pending' } }))
    const waited = await queued()
    expect(await post(`bid-rules/${ids.share}/archive`)).toMatchObject({ archived: true, level: 'OFF', expiredAsks: 1, cancelledWrites: 1 })
    expect(await stateOf(waited)).toBe('CANCELLED')
    // The keyword a check was at when the rule went: its write lands in the queue a moment later, and goes no more either.
    const late = await queued()
    await vi.waitFor(async () => expect(await stateOf(late)).toBe('CANCELLED'), { timeout: 10_000, interval: 250 })
    // The check reads the rule before each keyword, so the next one finds it Off.
    const { evaluateRule } = await import('../services/automation-rule.service.js')
    const writes = await inA(() => db().advertisingActionLog.count({ where: { userId: actor } }))
    const ran = await inA(() => evaluateRule({ ruleId: ids.share, context: { marketplace: 'IT', campaign: { id: 'c-it' }, adTarget: { id: 't-it', sovPct: 0.01 } } } as never))
    expect(ran).toMatchObject({ matched: false, actionResults: [] })
    expect(await inA(() => db().advertisingActionLog.count({ where: { userId: actor } }))).toBe(writes)
    expect((await inA(() => db().adTarget.findUnique({ where: { id: 't-it' } }))).bidCents).toBe(45)
  })
  it('bring back: among the rules again, and Off', async () => {
    expect((await get('bid-rules?family=rank')).rules.find((r: any) => r.id === ids.share)).toMatchObject({ archived: true })
    expect(await post(`bid-rules/${ids.share}/unarchive`)).toMatchObject({ archived: false, level: 'OFF' })
    expect((await get('bid-rules?family=rank')).rules.find((r: any) => r.id === ids.share)).toMatchObject({ archived: false, mode: { set: 'OFF', acts: 'OFF' }, nextRunAt: null })
    expect(await inA(() => db().automationRule.findUnique({ where: { id: ids.share } }))).toMatchObject({ domain: 'advertising', enabled: false, dryRun: true, autonomyLevel: 'OFF' })
  })
  it('a rule of another business is not found, on every route', async () => {
    for (const path of ['archive', 'unarchive', 'asks/undo']) await post(`bid-rules/${ids.otherRule}/${path}`, { suggestionIds: ['x'] }, 404)
    await get(`bid-rules/${ids.otherRule}/history`, 404)
    await get(`bid-rules/${ids.otherRule}/days`, 404)
    await post('bid-rules/preview', { ruleId: ids.otherRule }, 404)
    expect(await inB(() => db().automationRule.findUnique({ where: { id: ids.otherRule } }))).toMatchObject({ domain: 'advertising', enabled: true })
  })
})

describe('one bid for all lines of a search', () => {
  it('the look says what becomes of every line; a bid that waits stands in the list; a no and its way back', async () => {
    const look = await get('keyword-actions/preview?market=IT&term=race%20jacket&bidCents=50&lines=1')
    expect(look.lines).toEqual([{ id: 't-it', why: null }])
    expect((await get('keyword-actions/preview?market=IT&term=leather%20gloves&bidCents=50&lines=1')).lines).toEqual([{ id: 't-sup', why: 'suppressed_flag' }])
    expect((await get('keyword-actions/preview?market=IT&term=race%20jacket&bidCents=50')).lines).toBeUndefined()
    const made = await post('keyword-actions/propose', { market: 'IT', term: 'race jacket', bidCents: 50, userId: 'somebody-else' }, 201)
    expect((await get('rank-share/weeks?market=IT')).waiting).toEqual([expect.objectContaining({ id: made.id, term: 'race jacket', askCents: 50, bids: 1, campaigns: 1 })])
    expect(await inA(() => db().keywordBidProposal.findUnique({ where: { id: made.id } }))).toMatchObject({ proposedBy: 'person-1' })
    expect(await post('keyword-actions/dismiss', { proposalId: made.id })).toMatchObject({ status: 'DISMISSED' })
    expect((await get('rank-share/weeks?market=IT')).waiting).toEqual([])
    await post('keyword-actions/dismiss', { proposalId: made.id }, 409)
    expect(await post('keyword-actions/dismiss', { proposalId: made.id, back: true })).toMatchObject({ status: 'PROPOSED' })
    await post('keyword-actions/dismiss', { proposalId: ids.otherAsk }, 409)
    expect(await inB(() => db().keywordBidProposal.findUnique({ where: { id: ids.otherAsk } }))).toMatchObject({ status: 'PROPOSED' })
  })
})

it('a person who may not see ad spend gets every answer without a money key', async () => {
  permissions = { isOwner: false, permissions: new Set([FEATURES.adsView]) }
  try {
    const weeks = await get('rank-share/weeks?market=IT'), term = await get('rank-share/term?market=IT&q=race%20jacket')
    expect(JSON.stringify([weeks, term])).not.toMatch(/"(spendCents|bidCents|normalCents|maxCents|minCents|askCents)"/)
    expect(weeks.bids['race jacket']).toEqual({ keywords: 1, campaigns: 1 })
    expect(term.lines[0]).toMatchObject({ id: 't-it', state: 'runs' })
  } finally { permissions = { isOwner: true, permissions: new Set() } }
})
