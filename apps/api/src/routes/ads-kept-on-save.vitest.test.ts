/**
 * What a person set stays when the ads pages save something beside it (2026-12-24). Three saves used to lose a setting
 * without a word:
 *   · a new hourly plan with a used name took over the plan that had it: its hours, baseline, campaigns and on/off;
 *   · a new lowest budget from the Allocation Map deleted the campaign's highest;
 *   · next month's budget started the month without Auto Pacing and without Stop Over Spend.
 *
 * On a real PostgreSQL (PGlite) with the real advertising routes; nothing here reaches a channel. Every id is made up.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() },
    getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}),
    getRedisRuntimeStatus: () => ({ configured: true, status: 'ready' }),
    resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(),
    redis: { connection: null },
  }
})
vi.mock('../services/advertising/ads-cache.js', () => ({
  cached: async (_key: string, _ttl: number, work: () => Promise<unknown>) => work(),
  peekCached: async () => undefined,
  putCached: () => undefined,
  flushAdsCache: async () => undefined,
}))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client as any
let app: FastifyInstance
const send = async (method: 'POST' | 'PATCH', url: string, payload: object) => {
  const res = await app.inject({ method, url: `/api/advertising${url}`, payload })
  return { status: res.statusCode, body: res.json() as Record<string, any> }
}

beforeAll(async () => {
  database = await formulaDatabase()
  const { default: advertisingRoutes } = await import('./advertising.routes.js')
  app = Fastify()
  app.addHook('preHandler', (_request, _reply, done) => withWorkspace(business, done))
  await app.register(advertisingRoutes, { prefix: '/api' })
  await app.ready()
  await inside(async () => {
    for (const id of ['keep-a', 'keep-b', 'keep-c']) {
      await db().campaign.create({ data: { id, name: `KEEP ${id}`, type: 'SP', adProduct: 'SPONSORED_PRODUCTS', dailyBudget: '10.00', startDate: new Date('2026-01-01T00:00:00Z'), marketplace: 'IT', externalCampaignId: `TEST-${id}`, status: 'ENABLED' } })
    }
    await db().rankTarget.create({ data: { key: 'own-top', name: 'Own top', biasPct: 50 } })
    await db().rankTarget.create({ data: { key: 'rest-of-search', name: 'Rest of search', biasPct: 0 } })
  })
}, 180_000)
afterAll(async () => {
  await app?.close()
  await database?.close()
}, 30_000)

describe('a new hourly plan with a used name', () => {
  const WEEK = [{ days: [1, 2, 3, 4, 5], startHour: 18, endHour: 22, targetKey: 'own-top' }]
  const NIGHT = [{ days: [0], startHour: 1, endHour: 5, targetKey: 'own-top' }]
  const stored = (id: string) => inside(async () => ({
    plan: await db().rankScheduleGroup.findUnique({ where: { id }, select: { name: true, windows: true, defaultTargetKey: true, enabled: true } }),
    members: (await db().adSchedule.findMany({ where: { groupId: id }, orderBy: { campaignId: 'asc' }, select: { campaignId: true } })).map((m: { campaignId: string }) => m.campaignId),
  }))

  it('is refused with the reason, and the plan that has the name keeps everything', async () => {
    const first = await send('POST', '/rank-schedule-groups', { name: 'Evenings', campaignIds: ['keep-a', 'keep-b'], windows: WEEK, defaultTargetKey: 'rest-of-search', enabled: true })
    expect(first.status).toBe(200)
    const before = await stored(first.body.id)

    const second = await send('POST', '/rank-schedule-groups', { name: ' Evenings ', campaignIds: ['keep-c'], windows: NIGHT, defaultTargetKey: 'own-top', enabled: false })
    expect(second.status).toBe(409)
    expect(second.body.error).toContain('The name "Evenings" is already used by another hourly plan.')
    expect(await stored(first.body.id)).toEqual(before)
    expect(await inside(() => db().rankScheduleGroup.count({ where: { name: 'Evenings' } }))).toBe(1)
    expect(await inside(() => db().adSchedule.count({ where: { campaignId: 'keep-c' } }))).toBe(0)

    // The plan itself, by its id, is saved as before; so is a new plan with a name of its own.
    const same = await send('PATCH', `/rank-schedule-groups/${first.body.id}`, { name: 'Evenings', campaignIds: ['keep-a'], windows: NIGHT, defaultTargetKey: 'own-top' })
    expect(same).toMatchObject({ status: 200, body: { id: first.body.id, members: 1, enabled: true } })
    expect((await send('POST', '/rank-schedule-groups', { name: 'Nights', campaignIds: ['keep-c'], windows: NIGHT, defaultTargetKey: 'own-top' })).status).toBe(200)
  })
})

describe('a budget limit staged on the Allocation Map', () => {
  const MONTH = '2026-01'
  const bounds = () => inside(() => db().campaign.findUnique({ where: { id: 'keep-a' }, select: { minBudgetCents: true, maxBudgetCents: true } }))
  const commit = (limit: object) => send('POST', '/budget-manager/scenario/commit', { month: MONTH, changes: [{ entityType: 'campaign', entityId: 'keep-a', campaignId: 'keep-a', marketplace: 'IT', kind: 'limit', ...limit }] })
  beforeEach(() => inside(() => db().campaign.update({ where: { id: 'keep-a' }, data: { minBudgetCents: 500, maxBudgetCents: 12_000 } })))

  it('a new lowest budget keeps the highest, and the other way round', async () => {
    expect((await commit({ minCents: 600 })).body).toMatchObject({ ok: true, applied: 1 })
    expect(await bounds()).toEqual({ minBudgetCents: 600, maxBudgetCents: 12_000 })
    expect((await commit({ maxCents: 9_000 })).body).toMatchObject({ ok: true, applied: 1 })
    expect(await bounds()).toEqual({ minBudgetCents: 600, maxBudgetCents: 9_000 })
  })

  it('a new lowest budget above the kept highest is refused with the reason', async () => {
    const res = await commit({ minCents: 20_000 })
    expect(res.body).toMatchObject({ ok: false, applied: 0, results: [{ ok: false, error: expect.stringContaining('above the maximum') }] })
    expect(await bounds()).toEqual({ minBudgetCents: 500, maxBudgetCents: 12_000 })
  })

  it('a side sent as null is still cleared (the Budget Manager’s own drawer sends both)', async () => {
    expect((await commit({ minCents: 600, maxCents: null })).body).toMatchObject({ ok: true })
    expect(await bounds()).toEqual({ minBudgetCents: 600, maxBudgetCents: null })
  })
})

describe('next month’s budget', () => {
  const THIS = '2026-05'
  const NEXT = '2026-06'
  const plan = (month: string, marketplace = 'IT') => inside(() => db().adBudgetPlan.findFirst({ where: { marketplace, month }, select: { monthlyBudgetCents: true, autoPacing: true, stopOverSpend: true } }))
  beforeEach(() => inside(async () => {
    await db().adBudgetPlan.deleteMany({})
    await db().adBudgetPlan.create({ data: { marketplace: 'IT', month: THIS, monthlyBudgetCents: 100_000, autoPacing: true, stopOverSpend: true } })
  }))
  const save = (body: object = {}) => send('POST', '/budget-manager/plans', { marketplace: 'IT', month: NEXT, monthlyBudgetCents: 80_000, switchesFromMonth: THIS, ...body })

  it('a new plan starts with this month’s Auto Pacing and Stop Over Spend, and the answer says so', async () => {
    expect((await save()).body).toMatchObject({ month: NEXT, autoPacing: true, stopOverSpend: true })
    expect(await plan(NEXT)).toEqual({ monthlyBudgetCents: 80_000, autoPacing: true, stopOverSpend: true })
  })

  it('a plan that is there already keeps its own two switches', async () => {
    await inside(() => db().adBudgetPlan.create({ data: { marketplace: 'IT', month: NEXT, monthlyBudgetCents: 50_000, autoPacing: false, stopOverSpend: true } }))
    await save()
    expect(await plan(NEXT)).toEqual({ monthlyBudgetCents: 80_000, autoPacing: false, stopOverSpend: true })
  })

  it('a market without a plan this month starts with both off, and a switch that is said is what counts', async () => {
    await save({ marketplace: 'DE' })
    expect(await plan(NEXT, 'DE')).toEqual({ monthlyBudgetCents: 80_000, autoPacing: false, stopOverSpend: false })
    await save({ stopOverSpend: false })
    expect(await plan(NEXT)).toEqual({ monthlyBudgetCents: 80_000, autoPacing: true, stopOverSpend: false })
  })

  it('a save that names no month to follow (the settings window, Claude) starts as before', async () => {
    await save({ switchesFromMonth: undefined })
    expect(await plan(NEXT)).toEqual({ monthlyBudgetCents: 80_000, autoPacing: false, stopOverSpend: false })
  })
})
