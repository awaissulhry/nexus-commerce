/**
 * "Cut to the highest bid" on Suggestions (POST /advertising/suggestions/enforce-max-bid), on PostgreSQL (PGlite): a question that waits asks
 * for the highest bid that holds for ITS keyword, whether that limit stands in the Ads settings (of the product, the category or the market)
 * or is an older one of the market. Made-up numbers of ../test-support/ads-money-rights.ts.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { withWorkspace } from '../lib/workspace-context.js'
import { fillMoneyWorld, NOW } from '../test-support/ads-money-rights.js'
import { fillMorePages } from '../test-support/ads-money-rights-more.js'
import { formulaDatabase } from '../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>, app: FastifyInstance
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../lib/queue.js', () => { const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []) }; return { addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })), outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue, readinessQueue: queue, agentPlanQueue: null, queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() } } })
const A = 'ads_cut_to_limit', inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: A, actorUserId: null, membershipId: null, roleKeys: [] }, work), db = () => database.client as any
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW }); database = await formulaDatabase(); vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
  await database.db.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, CURRENT_TIMESTAMP)`, [A])
  await inside(async () => { await fillMoneyWorld(db()); await fillMorePages(db()) })
  app = Fastify(); app.addHook('onRequest', (request, _reply, done) => { (request as any).__rbacResolved = { isOwner: true, permissions: new Set() }; void inside(async () => done()) })
  await app.register((await import('./advertising.routes.js')).default, { prefix: '/api' }); await app.ready()
}, 300_000)
afterAll(async () => { vi.useRealTimers(); vi.unstubAllEnvs(); await app?.close(); await database?.close() }, 60_000)

// One question about "warm lamp" (a bid of 37.19, 20% less: 29.75), one of "tea cup", another product (a bid of 41.27, 20% less: 33.02).
beforeEach(() => inside(async () => {
  await db().adsRuleSuggestion.deleteMany({ where: { status: 'pending' } }); await db().adBidPolicy.deleteMany({})
  for (const [id, target] of [['a', 't-words'], ['b', 't-cups']] as const) await db().adsRuleSuggestion.create({ data: { id: `q-${id}`, ruleId: 'r-bid', ruleName: 'Test bids', trigger: 'TARGET_PERFORMANCE', marketplace: 'IT', entityType: 'AD_TARGET', entityId: target, entityName: target, proposedAction: { type: 'bid_apply', op: 'decPct', value: 20 }, proposedKey: `cut:${id}` } })
  await limits(8_123, 7_321)
}))
const limits = (market: number | null, lamp: number | null) => inside(async () => { await db().adsStrategy.update({ where: { id: 'own-it' }, data: { maxBidCents: market } }); await db().adsStrategy.update({ where: { id: 'own-lamp' }, data: { maxBidCents: lamp } }) })
const cut = async (dryRun = false) => (await app.inject({ method: 'POST', url: '/api/advertising/suggestions/enforce-max-bid', payload: { dryRun } })).json() as { clamped: number; perMarket: Record<string, number>; note?: string }
const asks = () => inside(async () => Object.fromEntries((await db().adsRuleSuggestion.findMany({ where: { status: 'pending' }, orderBy: { id: 'asc' } })).map((r: any) => [r.id, r.proposedAction.op === 'setValue' ? r.proposedAction.value : r.proposedAction.op])))

it('a question under every limit stays as it is', async () => { expect(await cut()).toMatchObject({ clamped: 0 }); expect(await asks()).toEqual({ 'q-a': 'decPct', 'q-b': 'decPct' }) })
it('the limit of the market in the Ads settings counts, and first it is only counted', async () => {
  await limits(3_100, null)
  expect(await cut(true)).toMatchObject({ clamped: 1, perMarket: { IT: 1 } }); expect(await asks()).toEqual({ 'q-a': 'decPct', 'q-b': 'decPct' })
  await cut(); expect(await asks()).toEqual({ 'q-a': 'decPct', 'q-b': 31 })
})
it('a product with its own limit is cut to that one, up or down from the market', async () => {
  await limits(8_123, 2_000); await cut(); expect(await asks()).toEqual({ 'q-a': 20, 'q-b': 'decPct' })
  await limits(1_000, 9_000); expect(await cut()).toMatchObject({ clamped: 1, higher: 1 }); expect(await asks()).toEqual({ 'q-a': 20, 'q-b': 10 })
  // Pressed again there is nothing to cut, and the one that may go higher is still named.
  expect(await cut(true)).toMatchObject({ clamped: 0, higher: 1 })
})
it('an older limit of the market holds beside it: the lower one of the two', async () => {
  await inside(() => db().adBidPolicy.create({ data: { grain: 'MARKET', scopeId: 'IT', label: 'Italy', maxBidCents: 2_500, enabled: true } }))
  await cut(); expect(await asks()).toEqual({ 'q-a': 25, 'q-b': 25 })
})
it('no limit at all: nothing is cut, and it says so', async () => { await limits(null, null); expect((await cut()).note).toMatch(/No highest bid is set/) })
