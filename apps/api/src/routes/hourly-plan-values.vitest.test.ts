/**
 * An hourly bid plan keeps what a person gave it, byte for byte, whatever is saved beside it (2026-12-24):
 *   · opened and saved without a change, its stored row and its campaigns' rows are the same bytes;
 *   · a value set on one campaign's own row used to be wiped when hours were added, a template was used, an old version was
 *     taken back or a campaign joined: those saves took the values from the plan's row, which did not know it;
 *   · a value for the whole plan reaches every campaign's row, the only place the engine reads, also for a later one.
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
  await app.register((await import('./advertising-hourly-plans.routes.js')).default, { prefix: '/api' })
  await app.ready()
  await inside(async () => {
    for (const id of ['hv-a', 'hv-b', 'hv-c', 'hv-d']) {
      await db().campaign.create({ data: { id, name: `HV ${id}`, type: 'SP', adProduct: 'SPONSORED_PRODUCTS', dailyBudget: '10.00', startDate: new Date('2026-01-01T00:00:00Z'), marketplace: 'IT', externalCampaignId: `TEST-${id}`, status: 'ENABLED' } })
    }
    await db().rankTarget.create({ data: { key: 'own-top', name: 'Own top', biasPct: 50, maxCpcCents: 150 } })
    await db().rankTarget.create({ data: { key: 'rest-of-search', name: 'Rest of search', biasPct: 0 } })
  })
}, 180_000)
afterAll(async () => {
  await app?.close()
  await database?.close()
}, 30_000)

const WEEK = [
  // As old saves left them: overlapping rows, a row without days, days out of order. Nothing of it may move by itself.
  { days: [5, 1, 2], startHour: 18, endHour: 22, targetKey: 'own-top' },
  { days: [1], startHour: 17, endHour: 20, targetKey: 'rest-of-search' },
  { days: [], startHour: 0, endHour: 5, targetKey: 'pause' },
]
const rows = (id: string) => inside(async () => {
  const text = async (sql: string) => JSON.stringify(await db().$queryRawUnsafe(sql, id))
  return {
    plan: await text('SELECT name, marketplace, timezone, windows::text AS windows, "defaultTargetKey", "targetOverrides"::text AS own, "portfolioId", enabled FROM "RankScheduleGroup" WHERE id = $1'),
    campaigns: await text('SELECT "campaignId", name, timezone, windows::text AS windows, "defaultTargetKey", "targetOverrides"::text AS own, enabled FROM "AdSchedule" WHERE "groupId" = $1 ORDER BY "campaignId"'),
  }
})
const own = (campaignId: string) => inside(async () => (await db().adSchedule.findFirst({ where: { campaignId }, select: { targetOverrides: true } }))?.targetOverrides)
const rowId = (campaignId: string) => inside(async () => (await db().adSchedule.findFirst({ where: { campaignId }, select: { id: true } })).id as string)

describe('an hourly plan and the values a person gave it', () => {
  let plan = ''
  beforeAll(async () => {
    await inside(() => db().rankTarget.create({ data: { key: 'pause', name: 'Min bid', pause: true } }))
    const made = await send('POST', '/rank-schedule-groups', { name: 'Values', campaignIds: ['hv-a', 'hv-b'], windows: WEEK, defaultTargetKey: 'rest-of-search', timezone: 'Europe/London', enabled: true, targetOverrides: { 'hv-b': { 'own-top': { maxCpcCents: 120, biasPct: 80 } } } })
    expect(made.status).toBe(200)
    plan = made.body.id
  })

  it('opened and saved without a change: the same bytes', async () => {
    const before = await rows(plan)
    const res = await app.inject({ method: 'GET', url: `/api/advertising/rank-schedule-groups/${plan}` })
    const g = res.json() as Record<string, any>
    const saved = await send('PATCH', `/rank-schedule-groups/${plan}`, { name: g.name, campaignIds: g.campaignIds, windows: g.windows, defaultTargetKey: g.defaultTargetKey, targetOverrides: g.values, timezone: g.timezone, portfolioId: g.portfolioId, marketplace: g.marketplace })
    expect(saved.status).toBe(200)
    expect(await rows(plan)).toEqual(before)
  })

  it('hours added, a template, an old version and a campaign more leave a campaign’s own value alone', async () => {
    const night = { pause: { floorBidCents: 10, biasPct: 0 } }
    expect((await send('PATCH', `/schedules/${await rowId('hv-a')}`, { targetOverrides: night })).status).toBe(200)
    // The plan is read with it, and so is what each campaign would take along into another plan.
    expect((await app.inject({ method: 'GET', url: `/api/advertising/rank-schedule-groups/${plan}` })).json().values).toMatchObject({ 'hv-a': night })
    expect((await app.inject({ method: 'GET', url: '/api/advertising/rank-schedule-groups/memberships' })).json().own).toEqual({ 'hv-a': night, 'hv-b': { 'own-top': { maxCpcCents: 120, biasPct: 80 } } })

    expect((await send('POST', `/rank-schedule-groups/${plan}/merge-windows`, { windows: [{ days: [6], startHour: 9, endHour: 11, targetKey: 'own-top' }] })).status).toBe(200)
    expect(await own('hv-a')).toEqual(night)

    const template = await send('POST', '/rank-templates', { name: 'Quiet', windows: [{ days: [0], startHour: 1, endHour: 5, targetKey: 'pause' }], defaultTargetKey: null })
    expect((await send('POST', '/rank-schedule-groups/apply-template', { templateId: template.body.id, groupIds: [plan] })).body).toMatchObject({ applied: 1, failed: [] })
    expect(await own('hv-a')).toEqual(night)

    const versions = (await app.inject({ method: 'GET', url: `/api/advertising/rank-schedule-groups/${plan}/versions` })).json() as { items: Array<{ id: string }> }
    expect((await send('POST', `/rank-schedule-groups/${plan}/restore-version`, { versionId: versions.items.at(-1)!.id })).status).toBe(200)
    expect(await own('hv-a')).toEqual(night)

    expect((await send('POST', `/rank-schedule-groups/${plan}/campaigns`, { campaignIds: ['hv-c'] })).body).toMatchObject({ added: 1, members: 3 })
    expect([await own('hv-a'), await own('hv-b'), await own('hv-c')]).toEqual([night, { 'own-top': { maxCpcCents: 120, biasPct: 80 } }, {}])
  })

  it('a value for the whole plan reaches every campaign, also one that joins later', async () => {
    const made = await send('POST', '/rank-schedule-groups', { name: 'Whole', campaignIds: ['hv-a', 'hv-b'], windows: WEEK, defaultTargetKey: null, targetOverrides: { '*': { 'own-top': { biasPct: 70 } }, 'hv-b': { 'own-top': { maxCpcCents: 90 } } } })
    expect(made.status).toBe(200)
    expect(await own('hv-a')).toEqual({ 'own-top': { biasPct: 70 } })
    expect(await own('hv-b')).toEqual({ 'own-top': { biasPct: 70, maxCpcCents: 90 } })
    expect((await send('POST', `/rank-schedule-groups/${made.body.id}/campaigns`, { campaignIds: ['hv-d'] })).body).toMatchObject({ added: 1 })
    expect(await own('hv-d')).toEqual({ 'own-top': { biasPct: 70 } })
    // Saved again as it is stored: the same bytes.
    const before = await rows(made.body.id)
    const g = (await app.inject({ method: 'GET', url: `/api/advertising/rank-schedule-groups/${made.body.id}` })).json() as Record<string, any>
    await send('PATCH', `/rank-schedule-groups/${made.body.id}`, { name: g.name, campaignIds: g.campaignIds, windows: g.windows, defaultTargetKey: g.defaultTargetKey, targetOverrides: g.values, timezone: g.timezone, portfolioId: g.portfolioId, marketplace: g.marketplace })
    expect(await rows(made.body.id)).toEqual(before)
  })
})
