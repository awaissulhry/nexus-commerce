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
