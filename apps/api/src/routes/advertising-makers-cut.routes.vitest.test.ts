/**
 * A start at Amazon whose server ended in the middle: the wizard's, one campaign alone, an AI goal. The real routes, the key of a press
 * and the record on PGlite; Amazon is a stand-in that keeps what it was asked for, one name once, and that can stop answering for
 * ever. "Later" is some minutes after: nothing runs any more. Every name is made up.
 *
 *   words    nobody reads "nothing was built" while a campaign is live, and the look before a new press says what stands
 *   goes on  the same press, a new press for the same campaigns, or "Finish it" makes only what is missing
 *   once     what is at Amazon is never made a second time, also when Nexus has no row of it; when Amazon cannot be read, nothing is sent
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { seedAdsFixture } from '../test-support/ads-fixtures.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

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
vi.mock('../services/advertising/ads-cache.js', () => ({ cached: async (_k: string, _t: number, work: () => Promise<unknown>) => work(), peekCached: async () => undefined, putCached: () => undefined, flushAdsCache: async () => undefined }))

/** What Amazon has. `hang`: "resource name" that it makes and never answers for. */
const amz = vi.hoisted(() => ({ n: 0, made: [] as string[], has: [] as Array<{ campaignId: string; name: string; budget: number }>, hang: null as string | null, blind: false }))
vi.mock('../services/advertising/ads-api-client.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../services/advertising/ads-api-client.js')>()
  const create = (resource: string, idField: string) => async (_ctx: unknown, a: { name?: string; keywordText?: string; sku?: string; dailyBudget?: number; dryRun?: boolean }) => {
    if (a.dryRun) return { ok: true, mode: 'dry-run', externalId: null, rawResponse: {}, error: null }
    const what = `${resource} ${a.name ?? a.keywordText ?? a.sku ?? ''}`.trim(), id = `AMZ-${++amz.n}`
    if (resource === 'campaigns' && amz.has.some((c) => c.name === a.name)) return { ok: false, mode: 'live', externalId: null, rawResponse: {}, error: 'A campaign with this name exists already.' }
    amz.made.push(what); if (resource === 'campaigns') amz.has.push({ campaignId: id, name: a.name!, budget: a.dailyBudget! })
    if (amz.hang === what) await new Promise(() => undefined)
    const raw = { [resource]: { success: [{ index: 0, [idField]: id }], error: [] } }
    return { ok: true, mode: 'live', externalId: real.v3CreateResult(raw, resource, idField).externalId, rawResponse: raw, error: null }
  }
  const clauses = (adGroupId: string) => ['QUERY_HIGH_REL_MATCHES', 'QUERY_BROAD_REL_MATCHES', 'ASIN_SUBSTITUTE_RELATED', 'ASIN_ACCESSORY_RELATED'].map((type) => ({ targetId: `AUTO-${adGroupId}-${type}`, adGroupId, expressionType: 'AUTO', state: 'ENABLED', expression: [{ type }] }))
  return {
    ...real,
    createCampaign: create('campaigns', 'campaignId'), createAdGroup: create('adGroups', 'adGroupId'), createKeyword: create('keywords', 'keywordId'), createTarget: create('targetingClauses', 'targetId'), createProductAd: create('productAds', 'adId'),
    createNegativeKeyword: async () => ({ ok: true, mode: 'live', externalId: `AMZ-NK-${++amz.n}`, rawResponse: {} }), createNegativeProductTarget: async () => ({ ok: true, mode: 'live', externalId: `AMZ-NT-${++amz.n}`, rawResponse: {} }),
    listTargets: async (_ctx: unknown, o: { adGroupIds?: string[] }) => (o.adGroupIds ?? []).flatMap(clauses), updateTarget: async () => ({ ok: true, mode: 'live', rawResponse: {}, error: null }),
    listCampaignsV3: async (_ctx: unknown, o?: { campaignIds?: string[] }) => { if (amz.blind) throw new Error('503'); return amz.has.filter((c) => !o?.campaignIds || o.campaignIds.includes(c.campaignId)).map((c) => ({ campaignId: c.campaignId, name: c.name, state: 'ENABLED', budget: { budget: c.budget }, dynamicBidding: { strategy: 'LEGACY_FOR_SALES', placementBidding: [] } })) },
    updateCampaign: async () => ({ ok: true, mode: 'live', rawResponse: {}, error: null }), listAdGroupsV3: async () => [], listKeywords: async () => [], listProductAds: async () => [], listNegativeKeywords: async () => [], listNegativeTargets: async () => [],
  }
})
vi.mock('../services/advertising/ai-goal-suggest.service.js', async (importOriginal) => ({ ...(await importOriginal<object>()), resolveGoalBids: async () => ({}) }))

const context = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, inside = <T>(work: () => Promise<T>) => withWorkspace(context, work), db = () => database.client
let app: FastifyInstance, press = 0
const call = async (method: 'GET' | 'POST', url: string, payload?: object, key = `cut-${++press}`) => { const r = await app.inject({ method, url: `/api${url}`, ...(payload ? { payload } : {}), headers: { 'idempotency-key': key } }); return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null } }
const L = '/advertising/campaign-builder/sp-super-wizard/launch', ONE = '/advertising/campaign-builder/single/launch'
const PRODUCT = { sku: 'TEST-CUT-1', asin: 'B0TESTCUT1' }, word = (n: number) => ({ text: `test jacket ${n}`, matchType: 'EXACT', bidEur: 0.5 })
const two = (tag: string, more: object = {}) => ({
  market: 'IT', productGroupName: tag, products: [PRODUCT], startAt: 'low', maker: 'super-wizard',
  campaigns: [{ id: 'a', name: `${tag} - Research`, kind: 'keyword', bidEur: 0.4, budgetEur: 6, keywords: [word(1), word(2)] }, { id: 'b', name: `${tag} - Exact`, kind: 'keyword', bidEur: 0.45, budgetEur: 7, keywords: [word(3), word(4)] }], ...more,
})
const single = (name: string) => ({ market: 'IT', name, products: [PRODUCT], budgetEur: 5, defaultBidEur: 0.4, startAt: 'full', keywords: [word(1), word(2)] })
const start = async (name: string) => (await call('GET', '/advertising/makers/starts')).body.items.find((s: { name: string }) => s.name === name) as { id: string; state: string; finish: boolean; asked: number; arrived: number } | undefined
const later = () => inside(async () => {
  await db().commandReceipt.deleteMany({})
  await db().$executeRawUnsafe(`UPDATE "AdBlueprintApplication" SET "progress" = jsonb_set("progress", '{at}', '"2020-01-01T00:00:00Z"') WHERE "status" = 'STARTING'`)
})
/** Sends it, and its server ends while Amazon makes `what`. */
const cutOff = async (what: string, url: string, body: object, key: string) => { amz.hang = what; void call('POST', url, body, key); for (let i = 0; i < 1000 && !amz.made.includes(what); i++) await new Promise((d) => setTimeout(d, 10)); expect(amz.made).toContain(what); await new Promise((d) => setTimeout(d, 50)); amz.hang = null }
const times = (what: string) => amz.made.filter((m) => m === what).length
const inNexus = (tag: string) => inside(async () => (await db().campaign.findMany({ where: { name: { startsWith: tag } }, orderBy: { createdAt: 'asc' }, select: { name: true, externalCampaignId: true, dailyBudget: true, bidsSuppressedAt: true, adGroups: { select: { externalAdGroupId: true, productAds: { select: { sku: true } }, targets: { select: { expressionValue: true } } } } } })).map((c) => ({ name: c.name, there: !!c.externalCampaignId, budget: Number(c.dailyBudget), low: !!c.bidsSuppressedAt, groups: c.adGroups.length, ads: c.adGroups.flatMap((g) => g.productAds).length, words: c.adGroups.flatMap((g) => g.targets).length })))

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    await seedAdsFixture(db()); await db().product.create({ data: { sku: PRODUCT.sku, name: 'Test jacket', basePrice: '99.00', amazonAsin: PRODUCT.asin } })
    await db().marketplace.create({ data: { channel: 'AMAZON', code: 'IT', name: 'Amazon IT', region: 'EU', currency: 'EUR', language: 'it' } })
  })
  const [{ default: ads }, { default: ai }, { default: makers }, { registerCommandIdempotency }] = await Promise.all([import('./advertising.routes.js'), import('./advertising-ai.routes.js'), import('./advertising-makers.routes.js'), import('../lib/command-idempotency.js')])
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { (request as unknown as { authUser: object }).authUser = { id: 'u-1' }; withWorkspace(context, done) })
  registerCommandIdempotency(app)
  for (const routes of [ads, ai, makers]) await app.register(routes, { prefix: '/api' })
  await app.ready()
}, 300_000)
afterAll(async () => { vi.unstubAllEnvs(); await app?.close(); await database?.close() }, 60_000)
beforeEach(() => { vi.stubEnv('NEXUS_AMAZON_ADS_MODE', 'live'); Object.assign(amz, { made: [], has: [], hang: null, blind: false }) })

describe('the wizard: the server ends while the second campaign is made', () => {
  it('the same press goes on: the one that Amazon has is taken, and gets its parts; the first one is left as it is', async () => {
    const body = two('Half'); await cutOff('campaigns Half - Exact', L, body, 'half')
    await later(); expect(await start('Half')).toMatchObject({ state: 'stopped', finish: true, asked: 2, arrived: 1 })
    const look = (await call('POST', L, { ...body, dryRun: true })).body.checks
    expect(look.refusals).toEqual([]); expect(look.warnings[0]).toMatch(/ended in the middle.*1 of 2 campaigns stands/)
    const { status, body: b } = await call('POST', L, body, 'half')
    expect([status, b.ok]).toEqual([200, true]); expect(amz.made.filter((m) => m.startsWith('campaigns'))).toEqual(['campaigns Half - Research', 'campaigns Half - Exact']); expect([1, 2, 3, 4].map((n) => times(`keywords test jacket ${n}`))).toEqual([1, 1, 1, 1])
    expect(await inNexus('Half')).toEqual([{ name: 'Half - Research', there: true, budget: 6, low: true, groups: 1, ads: 1, words: 2 }, { name: 'Half - Exact', there: true, budget: 7, low: true, groups: 1, ads: 1, words: 2 }])
    expect(await start('Half')).toMatchObject({ state: 'arrived', finish: false, asked: 2, arrived: 2 })
  })
  it('"Finish it" does the same from the list, once', async () => {
    await cutOff('keywords test jacket 1', L, two('Mid'), 'mid'); await later()
    const s = (await start('Mid'))!, finish = `/advertising/makers/starts/${s.id}/finish`, both = await Promise.all([call('POST', finish), call('POST', finish)])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]); expect(amz.has.map((c) => c.name)).toEqual(['Mid - Research', 'Mid - Exact'])
    expect((await inNexus('Mid')).map((c) => [c.groups, c.ads, c.words])).toEqual([[1, 1, 2], [1, 1, 2]])
    expect(await call('POST', finish)).toMatchObject({ status: 409, body: { error: 'Nothing is missing here.' } })
  })
  it('Amazon cannot be read: nothing is sent, nobody reads that nothing was built, and it can go on later', async () => {
    await cutOff('campaigns Blind - Exact', L, two('Blind'), 'blind'); await later(); amz.blind = true; const before = amz.made.length
    expect(await call('POST', L, two('Blind'), 'blind')).toMatchObject({ status: 502, body: { sure: false, startId: expect.any(String), error: expect.stringContaining('Amazon cannot be read now') } }); expect(amz.made).toHaveLength(before)
    amz.blind = false; expect((await call('POST', L, two('Blind'), 'blind')).body.ok).toBe(true); expect(amz.has).toHaveLength(2)
  })
  it('while it still runs, a second press for the same campaigns hears so', async () => {
    await cutOff('campaigns Now - Exact', L, two('Now'), 'now')
    expect(await call('POST', L, two('Now'))).toMatchObject({ status: 409, body: { sure: false, error: expect.stringContaining('being made right now') } }); expect(amz.has).toHaveLength(2)
  })
  it('🔴 it goes on only when the hold on the name of the campaign it was making is over: it is never finished without that campaign', async () => {
    const after = (minutes: number) => database.db.exec(`UPDATE "CommandReceipt" SET "expiresAt" = "expiresAt" - interval '${minutes} minutes' WHERE "scope" = 'ads-create-claim'; UPDATE "AdBlueprintApplication" SET "progress" = jsonb_set("progress", '{at}', to_jsonb(to_char((("progress"->>'at')::timestamptz - interval '${minutes} minutes') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))) WHERE "status" = 'STARTING'`)
    await cutOff('campaigns Held - Exact', L, two('Held'), 'held')
    await after(4); expect(await start('Held')).toMatchObject({ state: 'building' }); expect(await call('POST', L, two('Held'))).toMatchObject({ status: 409, body: { sure: false, error: expect.stringContaining('being made right now') } })
    await after(3); expect(await start('Held')).toMatchObject({ state: 'stopped', finish: true }); expect(await call('POST', L, two('Held'))).toMatchObject({ status: 200, body: { ok: true } })
    expect((await inNexus('Held')).map((x) => [x.name, x.there, x.words])).toEqual([['Held - Research', true, 2], ['Held - Exact', true, 2]]); expect(amz.has).toHaveLength(2)
  }, 90_000)
  it('bids that a person raised since stay as they are', async () => {
    await cutOff('campaigns Up - Exact', L, two('Up'), 'up'); await inside(() => db().campaign.updateMany({ where: { name: 'Up - Research' }, data: { bidsSuppressedAt: null } })); await later()
    expect((await call('POST', L, two('Up'), 'up')).body.ok).toBe(true); expect((await inNexus('Up')).map((c) => c.low)).toEqual([false, true])
  })
})
it('one campaign alone: its parts are finished in the same campaign', async () => {
  await cutOff('keywords test jacket 1', ONE, single('Alone'), 'alone'); await later(); expect(await start('Alone')).toMatchObject({ state: 'stopped', finish: true })
  expect((await call('POST', ONE, single('Alone'), 'alone')).body).toMatchObject({ ok: true }); expect(amz.has).toHaveLength(1)
  expect(await inNexus('Alone')).toEqual([{ name: 'Alone', there: true, budget: 5, low: false, groups: 1, ads: 1, words: 2 }])
})
describe('an AI goal: the server ends after its first campaign', () => {
  const goalOf = (name: string) => inside(() => db().adProductGoal.create({ data: { name, aiTarget: 'SALES', budgetMode: 'SHARED', totalBudgetCents: 2000, marketplace: 'IT', products: [{ ...PRODUCT, budgetCents: 2000 }] as never } }))
  it('it has a record, and the next press finishes the goal: both campaigns once, one plan', async () => {
    const goal = await goalOf('Cut goal'), M = `/advertising/ai-goals/${goal.id}/materialize`; await cutOff('campaigns [AI] Cut goal - Performance', M, { startAt: 'low' }, 'goal'); await later()
    expect(await start('Cut goal')).toMatchObject({ state: 'stopped', finish: true, asked: 2, arrived: 1 })
    expect(await call('POST', M, { startAt: 'low' }, 'goal')).toMatchObject({ status: 200, body: { ok: true, startId: expect.any(String), planId: expect.any(String) } })
    expect(amz.has.map((c) => c.name)).toEqual(['[AI] Cut goal - Auto', '[AI] Cut goal - Performance']); expect(await inside(() => db().autopilotPlan.count({ where: { name: 'Cut goal' } }))).toBe(1)
    expect(await start('Cut goal')).toMatchObject({ state: 'arrived', arrived: 2 }); expect((await call('POST', M, { startAt: 'low' })).status).toBe(409)
  })
  it('one that was refused before anything was made keeps no record, and can be started again', async () => {
    const goal = await goalOf('Taken goal'); await inside(() => db().campaign.create({ data: { name: '[AI] Taken goal - Auto', type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'IT', dailyBudget: '5', startDate: new Date(), externalCampaignId: 'OLD' } as never }))
    expect((await call('POST', `/advertising/ai-goals/${goal.id}/materialize`, { startAt: 'low' })).status).toBe(400); expect(await start('Taken goal')).toBeUndefined()
    expect(await inside(() => db().adProductGoal.findUniqueOrThrow({ where: { id: goal.id }, select: { materializedAt: true } }))).toEqual({ materializedAt: null })
  })
})
