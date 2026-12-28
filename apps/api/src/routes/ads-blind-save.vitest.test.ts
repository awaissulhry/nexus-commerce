/**
 * Settings that are read as one piece and saved as one piece, by a person who may work with the ads and may not see their money. The
 * answer they read is without the amounts; what they send back is, too. The amounts stay as they are stored (lib/auth/keep-hidden.ts).
 *
 * Each save here is what a page does: read as that person, change one thing that they see, send all of it back. For the owner every save
 * stays as it was: what the owner leaves out is gone. On PostgreSQL (PGlite) with the real routes, business profiles ON; made-up values.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { financialFilterHook } from '../lib/auth/field-filter.js'
import type { ResolvedPermissions } from '../lib/auth/rbac.js'
import { withWorkspace } from '../lib/workspace-context.js'
import { installAdsSavesForReader } from '../services/advertising/saves-for-reader.js'
import { formulaDatabase } from '../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return { addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })), outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue, readinessQueue: queue, agentPlanQueue: queue, queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() }, getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}), getRedisRuntimeStatus: () => ({ configured: true, status: 'ready' }), resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(), redis: { connection: null } }
})
vi.mock('../services/advertising/ads-cache.js', () => ({ cached: async (_k: string, _t: number, work: () => Promise<unknown>) => work(), peekCached: async () => undefined, putCached: () => undefined, flushAdsCache: async () => undefined }))

const A = 'ads_blind_save', may = (...money: string[]): ResolvedPermissions => ({ isOwner: false, permissions: new Set<string>([FEATURES.adsView, FEATURES.adsCampaignsManage, FEATURES.adsBudgetsEdit, FEATURES.adsBidsEdit, FEATURES.adsAutomationManage, ...money]) })
const OWNER: ResolvedPermissions = { isOwner: true, permissions: new Set() }, BLIND = may(), SPEND = may(FIELDS.financialsAdspendView)
let app: FastifyInstance, who = OWNER
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: A, actorUserId: null, membershipId: null, roleKeys: [] }, work), db = () => database.client as any
const ask = async (as: ResolvedPermissions, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) => { who = as; const r = await app.inject({ method, url: `/api${url}`, ...(payload ? { payload } : {}) }); return { status: r.statusCode, body: r.json() as any } }
const row = (model: string, id: string) => inside(() => db()[model].findUnique({ where: { id } })) as Promise<any>
/** Reads as `as`, makes the body of a page of it, sends it. The answer they read must be without the amount: else the test says nothing. */
async function roundTrip(as: ResolvedPermissions, url: string, hidden: RegExp, make: (read: any) => object, save: { method?: 'POST' | 'PATCH'; url?: string } = {}) {
  const read = await ask(as, 'GET', url); expect(read.status).toBe(200)
  if (as === BLIND) expect(JSON.stringify(read.body)).not.toMatch(hidden); else expect(JSON.stringify(read.body)).toMatch(hidden)
  const done = await ask(as, save.method ?? 'PATCH', save.url ?? url, make(read.body)); expect([done.status, done.body]).toEqual([200, expect.anything()])
  if (as === BLIND) expect(JSON.stringify(done.body)).not.toMatch(hidden)
}
const OWN = { c1: { 'own-top': { biasPct: 50, maxCpcCents: 91 } }, c2: { 'own-top': { biasPct: 30, bidMode: 'delta', bidDeltaPct: -13 } } }
const plan = async (id: string, values: object = OWN) => inside(async () => {
  const { saveRankScheduleGroup } = await import('../services/advertising/ads-create.service.js')
  const g = await saveRankScheduleGroup({ name: id, campaignIds: ['c1', 'c2'], windows: [{ day: 1, startHour: 8, endHour: 12, targetKey: 'own-top' }], defaultTargetKey: 'rest-of-search', targetOverrides: values } as never)
  return g.id
})
const members = async (id: string) => Object.fromEntries((await inside(() => db().adSchedule.findMany({ where: { groupId: id }, orderBy: { campaignId: 'asc' } })) as any[]).map((m) => [m.campaignId, m.targetOverrides]))
const whole = (g: any, more: object = {}) => ({ name: g.name, campaignIds: g.campaignIds, windows: g.windows, defaultTargetKey: g.defaultTargetKey, targetOverrides: g.values, timezone: g.timezone, portfolioId: g.portfolioId, ...more })

beforeAll(async () => {
  database = await formulaDatabase(); vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
  await database.db.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, CURRENT_TIMESTAMP)`, [A])
  await inside(async () => {
    for (const id of ['c1', 'c2', 'c3']) await db().campaign.create({ data: { id, name: `Test ${id}`, type: 'SP', adProduct: 'SPONSORED_PRODUCTS', dailyBudget: '10.00', startDate: new Date('2026-01-01T00:00:00Z'), marketplace: 'IT', externalCampaignId: `X-${id}` } })
    await db().rankTarget.create({ data: { id: 'level', key: 'own-top', name: 'Own top', biasPct: 50, maxCpcCents: 113, lanes: [{ placement: 'PLACEMENT_TOP', biasPct: 40, acosCapPct: 27 }, { placement: 'PLACEMENT_REST_OF_SEARCH', biasPct: 5, acosCapPct: 31 }] } })
    await db().rankTarget.create({ data: { key: 'rest-of-search', name: 'Rest of search', biasPct: 0 } })
  })
  app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => { (request as any).__rbacResolved = who; (request as any).authUser = { id: 'u1', roleKeys: [], permissionsVersion: 1 }; void inside(async () => done()) })
  app.addHook('preSerialization', financialFilterHook); installAdsSavesForReader(app)
  for (const f of ['advertising', 'ebay-ads']) await app.register((await import(/* @vite-ignore */ `./${f}.routes.js`)).default, { prefix: '/api' })
  await app.ready()
}, 300_000)
afterAll(async () => { vi.unstubAllEnvs(); await app?.close(); await database?.close() }, 60_000)

describe('an hourly plan', () => {
  const at = (id: string) => `/advertising/rank-schedule-groups/${id}`, hidden = /maxCpcCents|bidDeltaPct/
  it('its highest click price and its change of the bid stay, in the plan and in the row of each campaign that the engine reads', async () => {
    const id = await plan('hours'); expect(await members(id)).toEqual(OWN)
    await roundTrip(BLIND, at(id), hidden, (g) => whole(g, { windows: [{ day: 2, startHour: 9, endHour: 10, targetKey: 'own-top' }] }))
    expect(await members(id)).toEqual(OWN); expect(await row('rankScheduleGroup', id)).toMatchObject({ targetOverrides: OWN, windows: [{ day: 2, startHour: 9 }] })
  })
  it('also when the page sends no values, as a new one with its id, or the values alone', async () => {
    const id = await plan('hours 2')
    await roundTrip(BLIND, at(id), hidden, (g) => { const { targetOverrides: _none, ...rest } = whole(g); return rest })
    expect(await members(id)).toEqual({ c1: { 'own-top': { maxCpcCents: 91 } }, c2: { 'own-top': { bidDeltaPct: -13 } } })
    const next = await plan('hours 3')
    await roundTrip(BLIND, at(next), hidden, (g) => whole(g, { id: next, targetOverrides: { ...g.values, c1: { 'own-top': { biasPct: 70 } } } }), { method: 'POST', url: '/advertising/rank-schedule-groups' })
    expect(await members(next)).toEqual({ ...OWN, c1: { 'own-top': { biasPct: 70, maxCpcCents: 91 } } })
    await roundTrip(BLIND, at(next), hidden, (g) => ({ targetOverrides: g.values })); expect((await row('rankScheduleGroup', next)).targetOverrides).toEqual({ ...OWN, c1: { 'own-top': { biasPct: 70, maxCpcCents: 91 } } })
  })
  it('a campaign that is taken out takes its values with it; the value of the whole plan stays', async () => {
    const id = await plan('hours 4'); await roundTrip(BLIND, at(id), hidden, (g) => whole(g, { campaignIds: ['c1'], targetOverrides: { c1: g.values.c1 } }))
    expect((await row('rankScheduleGroup', id)).targetOverrides).toEqual({ c1: OWN.c1 })
    const all = await plan('hours 5', { '*': { 'own-top': { biasPct: 20, maxCpcCents: 67 } } }); await roundTrip(BLIND, at(all), hidden, (g) => whole(g, { targetOverrides: { '*': g.values['*'] } }))
    expect(await members(all)).toEqual({ c1: { 'own-top': { biasPct: 20, maxCpcCents: 67 } }, c2: { 'own-top': { biasPct: 20, maxCpcCents: 67 } } })
  })
  it('one campaign of it, and a level of the plans with its places', async () => {
    const id = await plan('hours 6'), own = await inside(() => db().adSchedule.findFirst({ where: { groupId: id, campaignId: 'c1' } })) as any
    await ask(BLIND, 'PATCH', `/advertising/schedules/${own.id}`, { targetOverrides: { 'own-top': { biasPct: 55 } } }); expect((await members(id)).c1).toEqual({ 'own-top': { biasPct: 55, maxCpcCents: 91 } })
    await roundTrip(BLIND, '/advertising/rank-targets', /acosCapPct|maxCpcCents":113/, (a) => { const l = a.items.find((x: any) => x.id === 'level'); return { name: 'Own top now', maxCpcCents: null, lanes: [{ ...l.lanes[1], biasPct: 9 }, l.lanes[0]] } }, { url: '/advertising/rank-targets/level' })
    expect(await row('rankTarget', 'level')).toMatchObject({ name: 'Own top now', maxCpcCents: 113, lanes: [{ placement: 'PLACEMENT_REST_OF_SEARCH', biasPct: 9, acosCapPct: 31 }, { placement: 'PLACEMENT_TOP', biasPct: 40, acosCapPct: 27 }] })
  })
  it.each([['the owner', () => OWNER], ['who sees ad spend', () => SPEND]] as const)('%s takes a value away as before', async (name, of) => {
    const id = await plan(`hours of ${name}`); await roundTrip(of(), at(id), hidden, (g) => whole(g, { targetOverrides: { c2: g.values.c2 } }))
    expect(await members(id)).toEqual({ c1: {}, c2: OWN.c2 })
  })
})

describe('the other settings that are saved as one piece', () => {
  it('a budget schedule: the own budget of each campaign, also when one comes and one goes', async () => {
    await inside(() => db().budgetSchedule.create({ data: { id: 'evening', name: 'Evenings', campaigns: [{ id: 'c1', name: 'One', dailyBudget: 17.31 }, { id: 'c2', name: 'Two', dailyBudget: 23.47 }], windows: [], enabled: false } }))
    await roundTrip(BLIND, '/advertising/budget-schedules/evening', /dailyBudget|17\.31|23\.47/, ({ schedule: s }) => ({ name: 'Late evenings', campaigns: [{ id: 'c3', name: 'Three', dailyBudget: null }, s.campaigns[1]] }))
    expect(await row('budgetSchedule', 'evening')).toMatchObject({ name: 'Late evenings', campaigns: [{ id: 'c3', name: 'Three', dailyBudget: null }, { id: 'c2', name: 'Two', dailyBudget: 23.47 }] })
  })
  it('a rule: the most it may add in a day, and the budget it remembers of a campaign', async () => {
    const actions = [{ type: 'budget', control: 'manual', campaigns: [{ id: 'c1', name: 'One', dailyBudget: 17.31 }], budgetFloor: '3', budgetCeiling: '40' }], conditions = [{ match: 'all', conditions: [{ metric: 'ACOS', op: 'gte', value: '40' }], action: { op: 'decPct', value: '20' } }]
    await inside(() => db().automationRule.create({ data: { id: 'rule', name: 'Test rule', domain: 'advertising', trigger: 'CAMPAIGN_PERFORMANCE_BUDGET', conditions, actions, maxDailyAdSpendCentsEur: 4_321 } }))
    await roundTrip(BLIND, '/advertising/automation-rules/rule', /17\.31|4321/, ({ rule: r }) => ({ name: 'Test rule 2', conditions: r.conditions, actions: [{ ...r.actions[0], budgetCeiling: '50' }], maxDailyAdSpendCentsEur: null }))
    expect(await row('automationRule', 'rule')).toMatchObject({ name: 'Test rule 2', maxDailyAdSpendCentsEur: 4_321, conditions, actions: [{ ...actions[0], budgetCeiling: '50' }] })
    expect((await ask(OWNER, 'PATCH', '/advertising/automation-rules/rule', { maxDailyAdSpendCentsEur: null })).status).toBe(200); expect((await row('automationRule', 'rule')).maxDailyAdSpendCentsEur).toBeNull()
  })
  it('an eBay rule: how far it moves a bid, and an amount in its name', async () => {
    const trigger = { scope: 'CPC_KEYWORD', all: [{ metric: 'clicks', op: 'gte', threshold: 10, windowDays: 30 }] }, action = { type: 'bid_down_keyword', bidDeltaPct: -17 }
    await inside(() => db().ebayAdsRule.create({ data: { id: 'er', name: 'Bids over €2.13 down', trigger, action, cooldownHours: 24 } }))
    await roundTrip(BLIND, '/ebay-ads/automation/rules/er', /bidDeltaPct|2\.13/, (r) => ({ name: r.name, trigger: { ...r.trigger, all: [{ ...r.trigger.all[0], threshold: 12 }] }, action: r.action, scope: null, marketplace: null, cooldownHours: 48 }), { method: 'POST' })
    expect(await row('ebayAdsRule', 'er')).toMatchObject({ name: 'Bids over €2.13 down', action, cooldownHours: 48, trigger: { all: [{ threshold: 12 }] } })
    await ask(BLIND, 'POST', '/ebay-ads/automation/rules/er', { name: 'Only tell me', action: { type: 'alert' } }); expect(await row('ebayAdsRule', 'er')).toMatchObject({ name: 'Only tell me', action: { type: 'alert' } })
  })
  it('the limits of a campaign, at Amazon and at eBay: one that is not sent stays', async () => {
    await inside(async () => { await db().campaign.update({ where: { id: 'c3' }, data: { minBudgetCents: 311, maxBudgetCents: 7_919, minBidCents: 13, maxBidCents: 173 } }); const seller = await db().channelConnection.create({ data: { channelType: 'EBAY', isActive: true, isPrimary: true, externalAccountId: 'SELLER' } }); await db().ebayCampaign.create({ data: { channelConnectionId: seller.id, startDate: new Date('2026-01-01T00:00:00Z'), id: 'e1', externalCampaignId: 'XE1', name: 'Test eBay', marketplace: 'EBAY_IT', status: 'RUNNING', fundingModel: 'COST_PER_CLICK', fundingStrategy: 'FIXED', automationPolicy: { create: { rateCapPct: 11, bidCapCents: 97, bidFloorCents: 7 } } } }) })
    expect((await ask(BLIND, 'PATCH', '/advertising/campaigns/c3/guardrails', { minBudgetCents: 400, maxBidCents: 180, maxWritesPerDay: 5 })).status).toBe(200)
    expect(await row('campaign', 'c3')).toMatchObject({ minBudgetCents: 400, maxBudgetCents: 7_919, minBidCents: 13, maxBidCents: 180 })
    who = BLIND; expect((await app.inject({ method: 'PUT', url: '/api/ebay-ads/campaigns/e1/automation-policy', payload: { protected: true, rateCapPct: 9 } })).statusCode).toBe(200)
    const kept = await inside(() => db().ebayCampaignAutomationPolicy.findFirst({ where: { campaignId: 'e1' } })) as any; expect([kept.protected, Number(kept.rateCapPct), kept.bidCapCents, kept.bidFloorCents]).toEqual([true, 9, 97, 7])
  })
})
