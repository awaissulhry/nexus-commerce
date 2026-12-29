/**
 * Bid page — GET /api/advertising/bids/clashes on a real PostgreSQL (PGlite), business profiles ON: which keywords two
 * different automatic writers changed within 24 hours, who came first, and what does not count (a person, one writer twice,
 * more than a day between, a write that never landed, another business). Values are made up (public repo).
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { FIELDS } from '@nexus/shared/permissions'
import { formulaDatabase } from '../test-support/formula-database.js'
import { withWorkspace } from '../lib/workspace-context.js'
import type { ResolvedPermissions } from '../lib/auth/rbac.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))

const A = 'clash_alpha', B = 'clash_beta'
const business = (workspaceId: string) => ({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] })
const HOUR = 3_600_000
const NOW = Date.now()
let app: FastifyInstance
let permissions: ResolvedPermissions = { isOwner: true, permissions: new Set() }

beforeAll(async () => {
  database = await formulaDatabase()
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
  for (const w of [A, B]) await database.db.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, CURRENT_TIMESTAMP)`, [w])
  const seed = async (prefix: string) => {
    const c = database.client as any
    const camp = async (id: string, marketplace: string) => {
      await c.campaign.create({ data: { id: `${prefix}${id}`, name: `Campaign ${id}`, type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace, externalCampaignId: `EXT-${prefix}${id}`, dailyBudget: '20.00', startDate: new Date('2026-01-01T00:00:00Z') } })
      await c.adGroup.create({ data: { id: `${prefix}g-${id}`, campaignId: `${prefix}${id}`, name: `Group ${id}`, externalAdGroupId: `EXT-${prefix}g-${id}` } })
    }
    await camp('it', 'IT'); await camp('de', 'DE')
    const target = (id: string, camp: string) => c.adTarget.create({ data: { id: `${prefix}${id}`, adGroupId: `${prefix}g-${camp}`, kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: `word ${id}`, bidCents: 40, externalTargetId: `EXT-${prefix}${id}` } })
    for (const [id, m] of [['two', 'it'], ['far', 'it'], ['same', 'it'], ['person', 'it'], ['failed', 'it'], ['german', 'de']] as const) await target(id, m)
    await c.automationRule.create({ data: { id: `${prefix}r-down`, name: 'Too expensive', domain: 'advertising', trigger: 'SCHEDULE', actions: [{ type: 'bid_down', pct: 10 }] } })
    await c.automationRule.create({ data: { id: `${prefix}r-up`, name: 'Sells well', domain: 'advertising', trigger: 'SCHEDULE', actions: [{ type: 'bid_up', pct: 10 }] } })
    const log = (id: string, actor: string, from: number, to: number, hoursAgo: number, status = 'SUCCESS') => c.advertisingActionLog.create({ data: { userId: actor, actionType: 'AD_BID_UPDATE', entityType: 'AD_TARGET', entityId: `${prefix}${id}`, payloadBefore: { bidCents: from }, payloadAfter: { bidCents: to }, amazonResponseStatus: status, createdAt: new Date(NOW - hoursAgo * HOUR) } })
    const down = `automation:${prefix}r-down`, up = `automation:automation:${prefix}r-up`
    // An older pair and a newer one: the newest counts, and it is one keyword.
    await log('two', down, 60, 50, 100); await log('two', up, 50, 55, 90); await log('two', down, 55, 48, 20); await log('two', up, 48, 52, 5)
    await log('far', down, 60, 50, 60); await log('far', up, 50, 55, 30)
    await log('same', down, 60, 50, 30); await log('same', down, 50, 45, 10)
    await log('person', 'user:one', 60, 50, 12); await log('person', down, 50, 45, 10)
    await log('failed', down, 60, 50, 12); await log('failed', up, 50, 55, 10, 'FAILED')
    await log('german', down, 60, 50, 12); await log('german', 'automation:bid-brain', 50, 55, 10)
  }
  await withWorkspace(business(A), () => seed(''))
  await withWorkspace(business(B), () => seed('b-'))
  const { default: routes } = await import('./advertising-bids.routes.js')
  app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => { (request as any).__rbacResolved = permissions; withWorkspace(business(A), async () => { done() }) })
  await app.register(routes, { prefix: '/api' })
}, 120_000)
afterAll(async () => { vi.unstubAllEnvs(); await app?.close(); await database?.close() })

const ask = async (query = '') => { const r = await app.inject(`/api/advertising/bids/clashes${query}`); return { status: r.statusCode, body: r.json() } }

describe('GET /api/advertising/bids/clashes', () => {
  it('each keyword once, with its newest pair: who came first and who came then, by name', async () => {
    const { body } = await ask()
    expect(body.total).toBe(2)
    expect(body.rows.map((r: { targetId: string }) => r.targetId)).toEqual(['two', 'german'])
    expect(body.rows[0]).toMatchObject({ text: 'word two', match: 'EXACT', market: 'IT', campaign: { id: 'it', name: 'Campaign it' }, first: { by: { kind: 'RULE', name: 'Too expensive', id: 'r-down' }, from: 55, to: 48 }, then: { by: { kind: 'RULE', name: 'Sells well', id: 'r-up' }, from: 48, to: 52 } })
    expect(body.rows[1].then.by).toMatchObject({ kind: 'BRAIN', name: 'Brain' })
  })
  it('the scope: one market, several markets, a campaign', async () => {
    expect((await ask('?market=DE')).body.rows.map((r: { targetId: string }) => r.targetId)).toEqual(['german'])
    expect((await ask('?markets=IT,DE')).body.total).toBe(2)
    expect((await ask('?campaignIds=it')).body.total).toBe(1)
    expect((await ask('?markets=FR')).body).toMatchObject({ rows: [], total: 0 })
  })
  it('the week of the rules and the Brain: up, down, by day, inside the same scope; a failed change is none', async () => {
    // two: 2 down, 2 up · far: down, up · same: 2 down · person: 1 down (the person's own is not counted) · failed: 1 down · german: 1 down, the Brain 1 up.
    const { week } = (await ask()).body
    expect([week.up, week.down, week.byDay.length, week.byDay.reduce((a: number, b: number) => a + b, 0)]).toEqual([4, 8, 7, 12])
    expect((await ask('?markets=DE')).body.week).toMatchObject({ up: 1, down: 1 })
    expect((await ask('?campaignIds=it&market=IT')).body.week).toMatchObject({ up: 3, down: 7 })
  })
  it('another business: its campaign is not found, its keywords never show', async () => {
    expect((await ask('?campaignIds=b-it')).status).toBe(404)
    expect(JSON.stringify((await ask()).body)).not.toContain('b-')
  })
  it('without ad spend: who and when, never the bids', async () => {
    permissions = { isOwner: false, permissions: new Set([FIELDS.adsView ?? 'ads.view']) }
    try {
      const { body } = await ask()
      expect(body.rows[0].first).not.toHaveProperty('from')
      expect(body.rows[0].then).not.toHaveProperty('to')
      expect(body.rows[0].then).toHaveProperty('at')
    } finally { permissions = { isOwner: true, permissions: new Set() } }
  })
})

describe('the days behind the pictures', () => {
  const day = (hoursAgo: number) => new Date(NOW - hoursAgo * HOUR).toISOString().slice(0, 10)
  it('one keyword: 14 days, the bid as it stood and its clicks', async () => {
    await withWorkspace(business(A), () => (database.client as any).amazonAdsDailyPerformance.create({ data: { profileId: 'P', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', entityType: 'AD_TARGET', entityId: 'EXT-two', localEntityId: 'two', date: new Date(`${day(48)}T00:00:00Z`), clicks: 7, costMicros: 3_000_000n, sales7dCents: 1200, impressions: 90, currencyCode: 'EUR', reportedAt: new Date(NOW) } }))
    const r = await app.inject('/api/advertising/bids/two/days')
    const { days } = r.json() as { days: Array<{ day: string; bidCents: number; clicks: number }> }
    expect(days).toHaveLength(14)
    expect(days[0].bidCents).toBe(60)
    expect(days.at(-1)).toMatchObject({ day: day(0), bidCents: 40 })
    expect(days.find((d) => d.day === day(48))?.clicks).toBe(7)
    expect((await app.inject('/api/advertising/bids/b-two/days')).statusCode).toBe(404)
  })
  it('one rule: its changes by day, and the ACoS of the keywords it changed (none without a sale)', async () => {
    const { default: rules } = await import('./advertising-bid-rules.routes.js')
    const own = Fastify()
    own.addHook('onRequest', (request, _reply, done) => { (request as any).__rbacResolved = permissions; withWorkspace(business(A), async () => { done() }) })
    await own.register(rules, { prefix: '/api' })
    const body = (await own.inject('/api/advertising/bid-rules/r-down/days?days=28')).json()
    expect(body.days).toHaveLength(28)
    expect(body.keywords).toBe(6)
    expect(body.days.reduce((n: number, d: { changes: number }) => n + d.changes, 0)).toBe(8)
    expect(body.days.find((d: { day: string }) => d.day === day(48))).toMatchObject({ acosPct: 25 })
    expect(body.days.filter((d: { acosPct: number | null }) => d.acosPct !== null)).toHaveLength(1)
    expect((await own.inject('/api/advertising/bid-rules/r-down/days?market=DE')).json().keywords).toBe(1)
    expect((await own.inject('/api/advertising/bid-rules/b-r-down/days')).statusCode).toBe(404)
    await own.close()
    const { permissionForRoute } = await import('../lib/auth/permissions-manifest.js')
    expect(permissionForRoute('GET', '/api/advertising/bid-rules/r-down/days')).toBe('ads.view')
    expect(permissionForRoute('GET', '/api/advertising/bids/two/days')).toBe('ads.view')
  })
})
