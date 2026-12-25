/**
 * The page "New campaign" and its makers, through the real routes with the key of a press, the real services and the real
 * write gate in LIVE mode, on PGlite (production schema). Amazon and eBay are recorders: they keep what a create asked for.
 *
 *   bidding   whatever a caller sends, the campaign that goes to Amazon says "down only": Super Wizard, Quick, Guided, Single,
 *             a copy, an AI goal, a campaign made alone. A file of changes cannot make a campaign at all
 *   start     at the lowest bid with the planned bids kept, at the planned bids, or paused: what the person chose, no more
 *   press     the same key twice makes one campaign, at Amazon and at eBay
 *   starts    each press is one record with what arrived; another business sees none of it; the list of the copies stays theirs
 *   drafts    a person's own, whole or as a list; the oldest makes room
 *
 * Every name and number is made up.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AdsMakerDraft, AdsStart, AdsStartDetail } from '@nexus/shared/ads-makers'
import { formulaDatabase } from '../test-support/formula-database.js'
import { seedAdsFixture } from '../test-support/ads-fixtures.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { permissionForRoute } from '../lib/auth/permissions-manifest.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_t, p) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), p) }) }
})
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() },
    getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}),
    getRedisRuntimeStatus: () => ({ configured: false, status: 'not-initialized' }), resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(),
    redis: null,
  }
})
vi.mock('../services/outbound-destination.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  resolveDestinations: async (_db: unknown, rows: unknown[]) => rows.map(() => ({ connectionId: null, reason: 'NO_ACCOUNT' })),
}))
vi.mock('../services/advertising/ads-cache.js', () => ({ cached: async (_k: string, _t: number, work: () => Promise<unknown>) => work(), peekCached: async () => undefined, putCached: () => undefined, flushAdsCache: async () => undefined }))

interface Asked { name: string; biddingStrategy?: string; state?: string; dailyBudget?: number }
const amz = vi.hoisted(() => ({ n: 0, campaigns: [] as Asked[], bids: [] as number[], strategies: [] as string[] }))
vi.mock('../services/advertising/ads-api-client.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../services/advertising/ads-api-client.js')>()
  const create = (resource: string, idField: string) => async (_ctx: unknown, args: Asked & { bid?: number; defaultBid?: number; dryRun?: boolean }) => {
    // As the real client: a dry run writes the letter and sends none.
    if (args.dryRun) return { ok: true, mode: 'dry-run', externalId: null, rawResponse: { wouldSend: { body: args } }, error: null }
    if (resource === 'campaigns') amz.campaigns.push({ name: args.name, biddingStrategy: args.biddingStrategy, state: args.state, dailyBudget: args.dailyBudget })
    const bid = args.bid ?? args.defaultBid
    if (bid != null) amz.bids.push(Number(bid))
    const raw = { [resource]: { success: [{ index: 0, [idField]: `AMZ-${++amz.n}` }], error: [] } }
    return { ok: true, mode: 'live', externalId: real.v3CreateResult(raw, resource, idField).externalId, rawResponse: raw, error: null }
  }
  const clauses = (adGroupId: string) => ['QUERY_HIGH_REL_MATCHES', 'QUERY_BROAD_REL_MATCHES', 'ASIN_SUBSTITUTE_RELATED', 'ASIN_ACCESSORY_RELATED'].map((type) => ({ targetId: `AUTO-${adGroupId}-${type}`, adGroupId, expressionType: 'AUTO', state: 'ENABLED', expression: [{ type }] }))
  return {
    ...real,
    createCampaign: create('campaigns', 'campaignId'), createAdGroup: create('adGroups', 'adGroupId'), createKeyword: create('keywords', 'keywordId'),
    createTarget: create('targetingClauses', 'targetId'), createProductAd: create('productAds', 'adId'),
    createNegativeKeyword: async () => ({ ok: true, mode: 'live', externalId: `AMZ-NK-${++amz.n}`, rawResponse: {} }),
    createNegativeProductTarget: async () => ({ ok: true, mode: 'live', externalId: `AMZ-NT-${++amz.n}`, rawResponse: {} }),
    listTargets: async (_ctx: unknown, o: { adGroupIds?: string[] }) => (o.adGroupIds ?? []).flatMap(clauses),
    updateTarget: async (_ctx: unknown, _id: string, patch: { bid?: number }) => { if (patch.bid != null) amz.bids.push(Number(patch.bid)); return { ok: true, mode: 'live', rawResponse: {}, error: null } },
    listCampaignsV3: async (_ctx: unknown, o?: { campaignIds?: string[] }) => (o?.campaignIds ?? []).map((campaignId) => ({ campaignId, dynamicBidding: { strategy: 'LEGACY_FOR_SALES', placementBidding: [] } })),
    updateCampaign: async (_ctx: unknown, _id: string, patch: { biddingStrategy?: string }) => { if (patch.biddingStrategy) amz.strategies.push(patch.biddingStrategy); return { ok: true, mode: 'live', rawResponse: {}, error: null } },
    listAdGroupsV3: async () => [], listKeywords: async () => [], listProductAds: async () => [], listNegativeKeywords: async () => [], listNegativeTargets: async () => [],
  }
})
vi.mock('../services/advertising/ai-goal-suggest.service.js', async (importOriginal) => ({ ...(await importOriginal<object>()), resolveGoalBids: async () => ({}) }))

/** eBay's writes as recorders; its route, its key and its record are real. */
const ebay = vi.hoisted(() => ({ made: [] as string[], endDate: null as string | null }))
vi.mock('../services/marketing/ebay-ads-write.service.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createCampaign: async (_ctx: unknown, input: { name: string }) => { ebay.made.push(input.name); const id = `eb-${ebay.made.length}`; return { ok: true, mode: 'live', campaignId: id, externalCampaignId: `EB-${id}` } },
  updateCampaignIdentification: async () => { if (ebay.endDate) throw new Error(ebay.endDate); return {} },
  promoteListings: async (_ctx: unknown, i: { items: Array<{ listingId: string }> }) => ({ results: i.items.map((x, n) => ({ key: x.listingId, ok: n === 0, ...(n ? { error: 'not a fixed price' } : {}) })) }),
}))

const businesses = { own: LEGACY_WORKSPACE_ID, other: 'ws-makers-other' }
let here: keyof typeof businesses = 'own', me = 'u-1', app: FastifyInstance
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: businesses[here], actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const db = () => database.client
const call = async (method: 'GET' | 'POST' | 'DELETE' | 'PATCH', url: string, payload?: object, key?: string) => {
  const r = await app.inject({ method, url: `/api${url}`, ...(payload ? { payload } : {}), ...(key ? { headers: { 'idempotency-key': key } } : {}) })
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null }
}
const starts = async (): Promise<AdsStart[]> => (await call('GET', '/advertising/makers/starts')).body.items
const start = async (name: string) => (await starts()).find((s) => s.name === name)!

const PRODUCT = { sku: 'TEST-MK-1', asin: 'B0TESTMK01' }
const three = (tag: string, more: object = {}) => ({
  market: 'IT', productGroupName: tag, products: [PRODUCT], placementBids: { tos: '20' },
  campaigns: [
    { id: 'a', name: `${tag} - SP - Auto`, kind: 'auto', bidEur: 0.35, budgetEur: 6, biddingStrategy: 'AUTO_FOR_SALES', autoGroups: [{ key: 'CLOSE_MATCH', enabled: true, bidEur: 0.35 }] },
    { id: 'b', name: `${tag} - SP - Research`, kind: 'keyword', matchType: 'Broad', bidEur: 0.4, budgetEur: 7, biddingStrategy: 'MANUAL', keywords: ['test jacket'] },
  ], ...more,
})
const single = (name: string, more: object = {}) => ({ market: 'IT', name, products: [PRODUCT], budgetEur: 5, defaultBidEur: 0.4, biddingStrategy: 'updown', keywords: [{ text: 'test jacket', matchType: 'EXACT', bidEur: 0.5 }], ...more })

beforeAll(async () => {
  database = await formulaDatabase()
  await db().workspace.create({ data: { id: businesses.other, name: 'Another business', slug: 'makers-other' } as never }).catch(() => undefined)
  await inside(async () => {
    await seedAdsFixture(db())
    await db().product.create({ data: { sku: PRODUCT.sku, name: 'Test jacket', basePrice: '99.00', amazonAsin: PRODUCT.asin } })
    await db().marketplace.create({ data: { channel: 'AMAZON', code: 'IT', name: 'Amazon IT', region: 'EU', currency: 'EUR', language: 'it' } })
  })
  const [{ default: ads }, { default: ai }, { default: makers }, { default: ebayAds }, { registerCommandIdempotency }] = await Promise.all([
    import('./advertising.routes.js'), import('./advertising-ai.routes.js'), import('./advertising-makers.routes.js'), import('./ebay-ads.routes.js'), import('../lib/command-idempotency.js'),
  ])
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { (request as unknown as { authUser: object }).authUser = { id: me }; withWorkspace({ workspaceId: businesses[here], actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, done) })
  registerCommandIdempotency(app)
  for (const routes of [ads, ai, makers, ebayAds]) await app.register(routes, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { vi.unstubAllEnvs(); await app?.close(); await database?.close() }, 30_000)
beforeEach(() => { vi.stubEnv('NEXUS_AMAZON_ADS_MODE', 'live'); here = 'own'; me = 'u-1'; amz.campaigns = []; amz.bids = []; amz.strategies = []; ebay.made = []; ebay.endDate = null })

const DOWN = 'legacyForSales'
describe('a new campaign bids down only, whatever its request says', () => {
  it.each(['super-wizard', 'quick', 'guided', 'simple'])('%s', async (maker) => {
    const r = await call('POST', '/advertising/campaign-builder/sp-super-wizard/launch', three(`Down ${maker}`, { maker, startAt: 'full' }))
    expect(r.body).toMatchObject({ ok: true })
    expect(amz.campaigns.map((c) => c.biddingStrategy)).toEqual([DOWN, DOWN])
    expect((await inside(() => db().campaign.findMany({ where: { name: { startsWith: `Down ${maker} - ` } }, select: { biddingStrategy: true } }))).map((c) => String(c.biddingStrategy))).toEqual(['LEGACY_FOR_SALES', 'LEGACY_FOR_SALES'])
  })
  it.each(['updown', 'fixed'])('one campaign, asked for "%s"', async (biddingStrategy) => {
    expect((await call('POST', '/advertising/campaign-builder/single/launch', single(`Down one ${biddingStrategy}`, { biddingStrategy }))).body.ok).toBe(true)
    expect(amz.campaigns).toMatchObject([{ biddingStrategy: DOWN }])
  })
  it('a campaign made alone, piece by piece', async () => {
    const r = await call('POST', '/advertising/campaigns/create', { name: 'Down alone', type: 'SP', marketplace: 'IT', dailyBudgetEur: 5, biddingStrategy: 'autoForSales' })
    expect(r.body.externalCampaignId).toMatch(/^AMZ-/); expect(amz.campaigns).toMatchObject([{ biddingStrategy: DOWN }])
  })
  it('an AI goal', async () => {
    const goal = await inside(() => db().adProductGoal.create({ data: { name: 'Down goal', aiTarget: 'SALES', budgetMode: 'SHARED', totalBudgetCents: 2000, marketplace: 'IT', products: [{ ...PRODUCT, budgetCents: 2000 }] as never } }))
    const r = await call('POST', `/advertising/ai-goals/${goal.id}/materialize`, { startAt: 'low' })
    expect(r.status).toBe(200); expect(amz.campaigns.length).toBeGreaterThan(0)
    expect(new Set(amz.campaigns.map((c) => c.biddingStrategy))).toEqual(new Set([DOWN]))
    expect(Math.max(...amz.bids)).toBe(0.02)
    expect(await start('Down goal')).toMatchObject({ maker: 'ai-goal', bids: 'low', state: 'arrived' })
  })
  it('a copy of campaigns that bid up and down: the plan says so, the copies do not, nor when an edit asks for it', async () => {
    await inside(async () => {
      const c = await db().campaign.create({ data: { name: 'Alfa | IT | Exact', type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'IT', dailyBudget: '8.00', startDate: new Date(), externalCampaignId: 'EXT-alfa', biddingStrategy: 'AUTO_FOR_SALES', targetingType: 'MANUAL', dynamicBidding: { placementBidding: [{ placement: 'PLACEMENT_TOP', percentage: 30 }] } } as never })
      const g = await db().adGroup.create({ data: { campaignId: c.id, name: 'Alfa group', externalAdGroupId: 'EXT-alfa-g', defaultBidCents: 40 } })
      await db().adTarget.create({ data: { adGroupId: g.id, kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: 'alfa jacket', bidCents: 45, externalTargetId: 'EXT-alfa-k' } })
    })
    const source = await inside(() => db().campaign.findFirstOrThrow({ where: { name: 'Alfa | IT | Exact' }, select: { id: true } }))
    const body = { source: { campaignIds: [source.id], marketplace: 'IT' }, sourceProductToken: 'Alfa', productToken: 'Beta', asins: [PRODUCT.asin], marketplace: 'IT', launchMode: 'live' }
    const plan = (await call('POST', '/advertising/blueprints/plan-preview', body)).body
    expect(plan).toMatchObject({ otherBidding: ['Alfa | IT | Exact'], plan: { campaigns: [{ biddingStrategy: 'LEGACY_FOR_SALES' }] } })
    const edits = { campaignBidding: [{ id: plan.plan.campaigns[0].id, biddingStrategy: 'AUTO_FOR_SALES' }] }
    expect((await call('POST', '/advertising/blueprints/plan-preview', { ...body, edits })).body.edited.campaigns).toMatchObject([{ biddingStrategy: 'LEGACY_FOR_SALES' }])
    const run = await call('POST', '/advertising/blueprints/replicate', { ...body, edits, setId: 'set-1', dryRun: false })
    expect(run.body).toMatchObject({ status: 'RUNNING', plan: { allowed: true } })
    await vi.waitFor(async () => expect((await call('GET', `/advertising/blueprint-applications/${run.body.applicationId}`)).body.done).toBe(true), { timeout: 20_000, interval: 200 })
    expect(amz.campaigns).toMatchObject([{ name: 'Beta | IT | Exact', biddingStrategy: DOWN }])
    expect(amz.strategies.filter((s) => s !== DOWN)).toEqual([])
    expect(await start('Beta')).toMatchObject({ maker: 'replicate', asked: 1, arrived: 1, by: { you: true }, bids: 'full', setId: 'set-1' })
  }, 40_000)
  it('a file of changes cannot make a campaign', async () => {
    const { buildPreview } = await import('../services/advertising/bulksheet/preview.js')
    const job = await inside(() => db().importJob.create({ data: { jobName: 'x', source: 'upload', fileKind: 'xlsx', targetEntity: 'adsBulksheet', status: 'PENDING_PREVIEW', onError: 'skip' } as never }))
    await inside(() => db().importJobRow.create({ data: { jobId: job.id, rowIndex: 2, status: 'PENDING', parsedValues: { entity: 'Campaign', operation: 'Create', rowKey: '', baseline: '', values: { 'Campaign name': 'From a file', 'Daily budget': '9', 'Bidding strategy': 'Dynamic bids - up and down', State: 'enabled' } } } as never }))
    const plan = await inside(() => buildPreview(db() as never, job.id))
    expect(plan).toMatchObject({ counts: { create: 0 }, rows: [{ status: expect.stringMatching(/^UN(SUPPORTED|RESOLVED)$/) }] })
    const { applyPlan } = await import('../services/advertising/bulksheet/apply.js')
    expect(await inside(() => applyPlan(db() as never, job.id, plan.rows, { actor: 'user:u-1', manual: true, applyImmediately: true, strict: false, conflicts: 'skip' } as never))).toMatchObject({ applied: 0, skipped: 1 })
    expect(amz.campaigns).toEqual([])
  })
})

describe('how it starts is the person’s own choice', () => {
  const campaigns = (tag: string) => inside(() => db().campaign.findMany({ where: { name: { startsWith: tag } }, select: { status: true, bidsSuppressedAt: true, bidsSuppressedFloorCents: true, bidsSuppressedBy: true, liveBidWritesEnabled: true, adGroups: { select: { defaultBidCents: true, suppressedFromBidCents: true, targets: { where: { kind: 'KEYWORD' }, select: { bidCents: true, suppressedFromBidCents: true } } } } } }))
  it('very low: every bid at two cents, the planned bids kept, on, and Nexus may write', async () => {
    await call('POST', '/advertising/campaign-builder/sp-super-wizard/launch', three('Low set', { maker: 'quick', startAt: 'low' }))
    expect(Math.max(...amz.bids)).toBe(0.02); expect(amz.campaigns.map((c) => c.state)).toEqual(['enabled', 'enabled'])
    const made = await campaigns('Low set')
    expect(made).toHaveLength(2)
    for (const c of made) expect(c).toMatchObject({ status: 'ENABLED', bidsSuppressedFloorCents: 2, bidsSuppressedBy: 'user:u-1', liveBidWritesEnabled: true })
    expect(made.flatMap((c) => c.adGroups.flatMap((g) => g.targets))).toEqual([{ bidCents: 2, suppressedFromBidCents: 40 }])
    expect(await start('Low set')).toMatchObject({ maker: 'quick', startAt: 'low', bids: 'low', dailyBudgetCents: 1300, currency: 'EUR', asked: 2, arrived: 2, mine: true })
  })
  it('full: the bids as asked. A request that names no start starts as it always did', async () => {
    await call('POST', '/advertising/campaign-builder/single/launch', single('Full one', { startAt: 'full' }))
    await call('POST', '/advertising/campaign-builder/single/launch', single('Old page'))
    expect(amz.bids).toEqual([0.4, 0.5, 0.4, 0.5])
    expect(await campaigns('Full one')).toMatchObject([{ status: 'ENABLED', bidsSuppressedAt: null }])
    expect(await start('Old page')).toMatchObject({ maker: 'single', startAt: 'full', bids: 'full' })
  })
  it('paused: the campaign is paused at Amazon and here, its bids are the planned ones', async () => {
    await call('POST', '/advertising/campaign-builder/single/launch', single('Paused one', { startAt: 'paused' }))
    await call('POST', '/advertising/campaign-builder/sp-super-wizard/launch', three('Paused set', { maker: 'guided', startAt: 'paused' }))
    expect(amz.campaigns.map((c) => c.state)).toEqual(['paused', 'paused', 'paused'])
    expect((await campaigns('Paused')).map((c) => [String(c.status), c.bidsSuppressedAt])).toEqual([['PAUSED', null], ['PAUSED', null], ['PAUSED', null]])
    expect(await start('Paused set')).toMatchObject({ bids: 'paused', startAt: 'paused' })
  })
})

describe('one press, one campaign', () => {
  it('Amazon: the same key twice answers the same campaign and makes one', async () => {
    const key = 'press-amazon-1', body = single('Once', { startAt: 'low' })
    const [a, b] = [await call('POST', '/advertising/campaign-builder/single/launch', body, key), await call('POST', '/advertising/campaign-builder/single/launch', body, key)]
    expect(a.body.campaignId).toBeTruthy(); expect(b.body.campaignId).toBe(a.body.campaignId); expect(amz.campaigns).toHaveLength(1)
    expect((await starts()).filter((s) => s.name === 'Once')).toHaveLength(1)
  })
  it('eBay: the same key twice makes one campaign; without a key it would be two', async () => {
    const key = 'press-ebay-1', body = { goal: 'catch_all', name: 'eBay once', marketplace: 'EBAY_IT', items: [{ listingId: '1001', ratePct: 7 }] }
    const [a, b] = [await call('POST', '/ebay-ads/builder/launch', body, key), await call('POST', '/ebay-ads/builder/launch', body, key)]
    expect(a.status).toBe(200); expect(b.body).toEqual(a.body); expect(ebay.made).toEqual(['eBay once'])
  })
  it('eBay says which listing it refused and that the last day is not set, in the answer and in the record', async () => {
    ebay.endDate = 'eBay is busy'
    const { body } = await call('POST', '/ebay-ads/builder/launch', { goal: 'clearance', name: 'eBay part', marketplace: 'EBAY_DE', endDate: '2030-01-01', items: [{ listingId: '1001' }, { listingId: '1002' }] })
    expect(body).toMatchObject({ ok: true, endDateError: 'eBay is busy', startId: expect.any(String) })
    const one: AdsStartDetail = (await call('GET', `/advertising/makers/starts/${body.startId}`)).body
    expect(one).toMatchObject({ maker: 'ebay-general', channel: 'ebay', market: 'DE', name: 'eBay part', state: 'none', problems: ['Last day 2030-01-01: eBay is busy', '1002: not a fixed price'] })
  })
})

describe('what was started before', () => {
  it('one start whole: its campaigns, the bids that wait and the budget a day', async () => {
    const { body } = await call('POST', '/advertising/campaign-builder/sp-super-wizard/launch', three('Whole', { maker: 'super-wizard', startAt: 'low' }))
    const one: AdsStartDetail = (await call('GET', `/advertising/makers/starts/${body.startId}`)).body
    expect(one).toMatchObject({ id: body.startId, by: { you: true }, live: 2, state: 'arrived', problems: [], parts: [] })
    expect(one.campaigns).toMatchObject([
      { name: 'Whole - SP - Auto', low: true, bidNowCents: 2, plannedBidCents: { from: 35, to: 35 }, dailyBudgetCents: 600 },
      { name: 'Whole - SP - Research', low: true, bidNowCents: 2, plannedBidCents: { from: 40, to: 40 }, dailyBudgetCents: 700 },
    ])
  })
  it('a look before the start and a refused start keep nothing', async () => {
    const was = (await starts()).length
    expect((await call('POST', '/advertising/campaign-builder/sp-super-wizard/launch', three('Only a look', { dryRun: true }))).body.dryRun).toBe(true)
    expect((await call('POST', '/advertising/campaign-builder/sp-super-wizard/launch', three('No product', { products: [] }))).status).toBe(400)
    expect(await starts()).toHaveLength(was); expect(amz.campaigns).toEqual([])
  })
  it('a campaign made piece by piece keeps its parts, and the page says what became of them', async () => {
    const { body } = await call('POST', '/advertising/campaigns/create', { name: 'Pieces', type: 'SP', marketplace: 'IT', dailyBudgetEur: 5, start: { maker: 'sponsored-brands', parts: [{ part: 'Ad group', state: 'waiting' }, { part: 'Banner', state: 'waiting' }] } })
    expect(await start('Pieces')).toMatchObject({ maker: 'sponsored-brands', state: 'part' })
    const parts = [{ part: 'Campaign', state: 'made', why: null }, { part: 'Ad group', state: 'made', why: null }, { part: 'Banner', state: 'refused', why: 'the picture is too small' }]
    expect((await call('PATCH', `/advertising/makers/starts/${body.startId}/parts`, { parts })).body).toEqual({ ok: true })
    expect((await call('GET', `/advertising/makers/starts/${body.startId}`)).body).toMatchObject({ parts, problems: ['Banner: the picture is too small'], state: 'part' })
    await call('PATCH', `/advertising/makers/starts/${body.startId}/parts`, { parts: parts.map((p) => ({ ...p, state: 'made', why: null })) })
    expect(await start('Pieces')).toMatchObject({ state: 'arrived' })
    expect((await call('PATCH', '/advertising/makers/starts/nobody/parts', { parts })).status).toBe(404)
  })
  it('a look before it says what would be refused and builds nothing: the name, the banner', async () => {
    const was = (await starts()).length, look = (o: object) => call('POST', '/advertising/campaigns/create', { name: 'Pieces', type: 'SP', marketplace: 'IT', dailyBudgetEur: 5, dryRun: true, start: { maker: 'sponsored-brands' }, ...o })
    expect((await look({})).body).toMatchObject({ mode: 'dry-run', checks: { refusals: ['IT already has a campaign named "Pieces"'] } })
    expect((await look({ name: 'Free one' })).body).toMatchObject({ checks: { refusals: [], warnings: [] }, letters: [{ wouldSend: { body: { name: 'Free one', biddingStrategy: 'legacyForSales' } } }] })
    const banner = (await look({ name: 'Banner one', type: 'SB', start: { maker: 'sponsored-brands', creative: { creativeType: 'manualCollection', headline: 'x'.repeat(33), asins: ['B0A'], brandName: 'Alfa', logoAssetId: 'l' } } })).body
    expect(banner.checks.refusals).toEqual(expect.arrayContaining([expect.stringMatching(/at least 3 products/), expect.stringMatching(/32 characters/), expect.stringMatching(/does not know your brand there/)]))
    expect(await starts()).toHaveLength(was); expect(amz.campaigns).toEqual([])
  })
  it('while a launch runs, its key says how far it is; a silent one is called stopped, never running for ever', async () => {
    const { beginStart, moveStart } = await import('../services/advertising/makers/starts.js')
    const id = await inside(() => beginStart({ maker: 'guided', name: 'Runs now', market: 'IT', startAt: 'low', actor: 'user:u-1', asked: 4, key: 'k-runs' }))
    await inside(() => moveStart(id, { done: 1, total: 4, campaign: 'Runs now - Two' }))
    expect((await call('GET', '/advertising/makers/starts/key/k-runs')).body).toEqual({ progress: { startId: id, done: 1, total: 4, campaign: 'Runs now - Two' } })
    expect((await call('GET', '/advertising/makers/starts/key/k-nobody')).body).toEqual({ progress: null })
    expect(await start('Runs now')).toMatchObject({ state: 'building', asked: 4, mine: false })
    await inside(() => db().adBlueprintApplication.update({ where: { id: id! }, data: { progress: { done: 1, total: 4, campaign: null, at: '2020-01-01T00:00:00Z' } } }))
    expect(await start('Runs now')).toMatchObject({ state: 'stopped' })
    // It is no copy: it neither stands among the copies nor holds the next copy of a product with this name.
    expect(await inside(() => db().adBlueprintApplication.count({ where: { productToken: 'Runs now', status: 'RUNNING' } }))).toBe(0)
  })
  it('the list of the copies stays the copies’', async () => {
    const names = (await call('GET', '/advertising/blueprint-applications')).body.items.map((r: { productToken: string }) => r.productToken)
    expect(names).toEqual(['Beta'])
  })
  it('another business sees no start, no draft and no campaign of this one', async () => {
    const id = (await starts())[0]!.id
    here = 'other'
    expect(await starts()).toEqual([])
    expect((await call('GET', `/advertising/makers/starts/${id}`)).status).toBe(404)
    expect((await call('PATCH', `/advertising/makers/starts/${id}/parts`, { parts: [{ part: 'x', state: 'made' }] })).status).toBe(404)
  })
})

describe('a person’s drafts', () => {
  const D = '/advertising/makers/drafts'
  const draft = (title: string, more: object = {}) => ({ maker: 'guided', title, market: 'IT', step: 'Budget, step 3 of 5', body: { words: ['a', 'b'] }, ...more })
  it('is kept, goes on, is read whole, and is taken away twice without a word', async () => {
    const a: AdsMakerDraft = (await call('POST', D, draft('Alfa gloves'))).body
    expect(a).toMatchObject({ maker: 'guided', title: 'Alfa gloves', market: 'IT', step: 'Budget, step 3 of 5' }); expect(a).not.toHaveProperty('body')
    const b = (await call('POST', D, draft('Alfa gloves 2', { id: a.id, body: { words: ['c'] } }))).body
    expect(b.id).toBe(a.id)
    expect((await call('GET', D)).body.items).toMatchObject([{ id: a.id, title: 'Alfa gloves 2' }])
    expect((await call('GET', `${D}/${a.id}`)).body.body).toEqual({ words: ['c'] })
    // The form of a campaign that is half made says which start it can finish.
    await call('POST', D, draft('Alfa gloves 2', { id: a.id, body: { made: { startId: 's-1' } } })); expect((await call('GET', D)).body.items[0]).toMatchObject({ id: a.id, startId: 's-1' })
    for (let i = 0; i < 2; i++) expect(await call('DELETE', `${D}/${a.id}`)).toEqual({ status: 200, body: { ok: true } })
    expect((await call('GET', `${D}/${a.id}`)).status).toBe(404)
  })
  it('nobody reads or changes the draft of another person, nor of this person in another business', async () => {
    const { id } = (await call('POST', D, draft('Mine'))).body
    me = 'u-2'
    expect((await call('GET', D)).body.items).toEqual([]); expect((await call('GET', `${D}/${id}`)).status).toBe(404)
    const theirs = (await call('POST', D, draft('Theirs', { id }))).body
    expect(theirs.id).not.toBe(id); await call('DELETE', `${D}/${id}`)
    me = 'u-1'; here = 'other'; expect((await call('GET', D)).body.items).toEqual([])
    here = 'own'; expect((await call('GET', D)).body.items.map((d: AdsMakerDraft) => d.title)).toEqual(['Mine'])
  })
  it('the oldest makes room; a form that is no form, or far too long, is refused with the reason', async () => {
    for (let i = 0; i < 41; i++) await call('POST', D, draft(`No. ${i}`))
    const items: AdsMakerDraft[] = (await call('GET', D)).body.items
    expect(items).toHaveLength(40); expect(items.map((d) => d.title)).not.toContain('Mine'); expect(items[0]!.title).toBe('No. 40')
    expect((await call('POST', D, draft('x', { maker: 'nobody' }))).status).toBe(400)
    const long = await call('POST', D, draft('x', { body: { words: 'y'.repeat(700_000) } }))
    expect(long.status).toBe(413); expect(long.body.error).toMatch(/Your page still has it/)
  })
})

it('who may do what', () => {
  const M = '/api/advertising/makers'
  for (const p of ['drafts', 'drafts/x', 'starts', 'starts/x', 'starts/key/k']) expect(permissionForRoute('GET', `${M}/${p}`), p).toBe('ads.view')
  for (const [m, p] of [['POST', 'drafts'], ['DELETE', 'drafts/x'], ['PATCH', 'starts/x/parts']] as const) expect(permissionForRoute(m, `${M}/${p}`), p).toBe('ads.campaigns.manage')
})
