/**
 * The page AI Advertising on a real PostgreSQL (PGlite): the numbers of a goal without the stream's copy of the same days, the step of a
 * goal with its two rules, and the archive with its way back. Made-up names and ids; nothing reaches Amazon.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { AdsGoalsAnswer } from '@nexus/shared/ads-goals'
import { formulaDatabase } from '../test-support/formula-database.js'
import { permissionForRoute } from '../lib/auth/permissions-manifest.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { AMS_DAILY_MARKER } from '../services/ads-core/ams-daily.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
vi.mock('../services/advertising/ads-cache.js', () => ({ cached: async (_key: string, _ttl: number, work: () => Promise<unknown>) => work(), peekCached: async () => undefined, putCached: () => undefined, flushAdsCache: async () => undefined }))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
let app: FastifyInstance, ids: { goal: string; plan: string; alone: string; find: string; block: string }
const call = async <T,>(method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) => { const r = await app.inject({ method, url: `/api/advertising${url}`, ...(payload ? { payload } : {}) }); return { status: r.statusCode, body: r.json() as T } }
const page = async () => (await call<AdsGoalsAnswer>('GET', '/ai-goals/page?from=2026-06-01&to=2026-06-10')).body
const rules = () => inside(async () => (await database.client.automationRule.findMany({ where: { id: { in: [ids.find, ids.block] } }, select: { id: true, enabled: true, dryRun: true, autonomyLevel: true } })).sort((a) => (a.id === ids.find ? -1 : 1)).map((r) => [r.enabled, r.dryRun, r.autonomyLevel]))

beforeAll(async () => {
  database = await formulaDatabase()
  const { default: routes } = await import('./advertising-ai.routes.js'), { archiveProductGoal } = await import('../services/advertising/ai-product-goal.service.js')
  app = Fastify()
  // The owner asks, as the sign-in says it: with business profiles on, a request without a person sees no money.
  app.addHook('preHandler', (request, _reply, done) => { Object.assign(request, { __rbacResolved: { isOwner: true, permissions: new Set() } }); withWorkspace(business, done) })
  await app.register(routes, { prefix: '/api' })
  app.post('/api/advertising/test-archive/:id', async (r) => archiveProductGoal((r.params as { id: string }).id))
  await app.ready()
  ids = await inside(async () => {
    const db = database.client, campaign = (n: string) => db.campaign.create({ data: { name: `TEST lamp ${n}`, type: 'SP', marketplace: 'IT', externalCampaignId: `ext-${n}`, dailyBudget: 5, startDate: new Date('2026-06-01T00:00:00Z') } as never })
    const [a, b] = [await campaign('a'), await campaign('b')], rule = (name: string, over = {}) => db.automationRule.create({ data: { domain: 'advertising', name: `TEST ${name}`, trigger: 'SCHEDULE', enabled: true, dryRun: true, actions: [{ type: 'harvest_and_negate', control: 'manual', sources: [], destinations: [] }], ...over } as never })
    const [find, block] = [await rule('find'), await rule('block', { dryRun: false, autonomyLevel: 'AUTO' })]
    const day = (c: { id: string }, date: string, cents: number, sales: number, run: string | null = null) => db.amazonAdsDailyPerformance.create({ data: { profileId: 'TEST-PROFILE', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', entityType: 'CAMPAIGN', entityId: `${c.id}${run ?? ''}`, localEntityId: c.id, date: new Date(`${date}T00:00:00Z`), currencyCode: 'EUR', costMicros: BigInt(cents * 10_000), sales7dCents: sales, orders7d: 1, clicks: 5, impressions: 50, reportedAt: new Date(), reportRunId: run } as never })
    await day(a, '2026-06-02', 200, 800); await day(b, '2026-06-03', 100, 0); await day(a, '2026-06-02', 999, 999, AMS_DAILY_MARKER); await day(a, '2026-05-25', 50, 100)
    const plan = await db.autopilotPlan.create({ data: { name: 'TEST lamp', marketplace: 'IT', autonomy: 'SUGGEST', campaignIds: [a.id, b.id], linkedRuleIds: [{ module: 'harvest', ruleId: find.id, syncedEnabled: true }, { module: 'negate', ruleId: block.id, syncedEnabled: true }] } as never }), alone = await db.autopilotPlan.create({ data: { name: 'TEST wizard', marketplace: 'IT', autonomy: 'AUTO', campaignIds: [] } as never })
    const goal = await db.adProductGoal.create({ data: { name: 'TEST lamp', aiTarget: 'SALES', budgetMode: 'STRICT', marketplace: 'IT', products: [{ sku: 'TEST-1', budgetCents: 1000 }] as never, campaignIds: [{ id: a.id, role: 'AUTO' }, { id: b.id, role: 'PERF' }] as never, planId: plan.id, materializedAt: new Date('2026-06-01T08:00:00Z') } })
    return { goal: goal.id, plan: plan.id, alone: alone.id, find: find.id, block: block.id }
  })
}, 240_000)
afterAll(async () => { await app?.close(); await database?.close() }, 30_000)

it('🔴 the numbers of a goal, without the copy of the stream; the days before; the plan without a goal', async () => {
  const p = await page(), g = p.goals.find((x) => x.id === ids.goal)!
  expect([g.numbers.spendCents, g.numbers.salesCents, g.numbers.orders, g.budget.nowCents, g.state, g.mode]).toEqual([300, 800, 2, 1000, 'runs', 'ASK'])
  expect([p.totals.map((t) => [t.currency, t.before.spendCents]), p.through, p.plans.map((x) => [x.planId, x.mode])]).toEqual([[['EUR', 50]], '2026-06-03', [[ids.alone, 'AUTO']]])
  expect(g.rules.map((r) => [r.does, r.on, r.alone])).toEqual([['harvest', true, false], ['negate', true, true]])
})
it('🔴 Off stops both rules in the database, also the one on Auto; on again both ask', async () => {
  expect((await call('PATCH', `/ai-goals/${ids.goal}`, { mode: 'OFF' })).status).toBe(200)
  expect(await rules()).toEqual([[false, true, 'PROPOSE'], [false, true, 'PROPOSE']])
  await call('PATCH', `/ai-goals/${ids.goal}`, { mode: 'SUGGEST' })
  expect(await rules()).toEqual([[true, true, 'PROPOSE'], [true, true, 'PROPOSE']])
})
it('the archive and the way back: off, and then on with its rules', async () => {
  await app.inject({ method: 'POST', url: `/api/advertising/test-archive/${ids.goal}` })
  expect([(await page()).goals.length, (await page()).archived, (await page()).plans.map((x) => x.planId)]).toEqual([0, 1, [ids.alone]])
  expect((await call<{ items: Array<{ id: string }> }>('GET', '/ai-goals/archived?markets=IT')).body.items.map((x) => x.id)).toEqual([ids.goal])
  expect((await call('POST', `/ai-goals/${ids.goal}/restore`)).status).toBe(200)
  expect([(await page()).goals[0]!.mode, await rules()]).toEqual(['OFF', [[false, true, 'PROPOSE'], [false, true, 'PROPOSE']]])
  await call('PATCH', `/ai-goals/${ids.goal}`, { mode: 'SUGGEST' })
  expect((await rules()).map((r) => r[0])).toEqual([true, true])
  expect((await call('POST', `/ai-goals/${ids.goal}/restore`)).status).toBe(404)
})
it('a wrong question gets a word, and a person needs the right of campaigns to bring one back', async () => {
  expect((await call('GET', '/ai-goals/page?from=2026-06-10&to=2026-06-01')).status).toBe(400)
  expect([permissionForRoute('GET', '/api/advertising/ai-goals/page'), permissionForRoute('POST', '/api/advertising/ai-goals/g-1/restore')]).toEqual(['ads.view', 'ads.campaigns.manage'])
})
