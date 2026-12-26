/**
 * The two reads of the page "New rule": who may ask, what is refused, and that money leaves the answer (and does not order
 * it) for a person who may not see it. What the answers hold: rule-maker/rule-maker-postgres.vitest.test.ts.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { permissionForRoute } from '../lib/auth/permissions-manifest.js'
import type { ResolvedPermissions } from '../lib/auth/rbac.js'

const line = (name: string, next: number, extra: object = {}) => ({ id: name, name, campaign: 'Test', market: 'IT', part: 0, nowCents: 40, nextCents: next, reads: { ACOS: 41, Clicks: 12, 'ros:Spend': 5 }, ...extra })
const tryRule = vi.fn(async (_input: unknown) => ({ ok: true, kind: 'bid', fits: 3, spendCents: 900, salesCents: 100, rows: [line('b keyword', 10), line('a keyword', 38), line('c keyword', 0, { stays: 'noAnswer' })] }) as unknown)
vi.mock('../services/advertising/rule-maker/try.js', () => ({ tryRule: (input: unknown) => tryRule(input) }))
vi.mock('../services/advertising/rule-maker/places.js', () => ({
  ruleMakerPlaces: async ({ groups }: { groups: boolean }) => ({ campaigns: [{ id: 'c', name: 'Test', topBidCents: 90, dailyBudget: 12, spendCents: 5, salesCents: 6 }], adGroups: groups ? [{ id: 'g' }] : [], portfolios: [], products: [], protectedWords: 2, readsUntil: { sp: '2026-03-01', other: '2026-02-22' } }),
}))

let app: FastifyInstance
let permissions: ResolvedPermissions = { isOwner: true, permissions: new Set() }
beforeAll(async () => {
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { request.__rbacResolved = permissions; done() })
  await app.register((await import('./advertising-rule-maker.routes.js')).default, { prefix: '/api' })
})
afterAll(async () => { await app.close(); vi.unstubAllEnvs() })
const ask = (payload: object) => app.inject({ method: 'POST', url: '/api/advertising/rule-maker/try', payload })
const RULE = { actions: [{ type: 'bid', campaigns: [] }], conditions: [], scopeMarketplace: null }

describe('the reads of the page "New rule"', () => {
  it('are reads: whoever may see the ads may ask, and nothing else opens with them', () => {
    expect(permissionForRoute('GET', '/api/advertising/rule-maker/places')).toBe(FEATURES.adsView)
    expect(permissionForRoute('POST', '/api/advertising/rule-maker/try')).toBe(FEATURES.adsView)
    expect(permissionForRoute('POST', '/api/advertising/rule-maker/places')).not.toBe(FEATURES.adsView)
    expect(permissionForRoute('POST', '/api/advertising/automation-rules')).not.toBe(FEATURES.adsView)
  })

  it('are never kept by a browser or a proxy; the ad groups come only when they are asked for', async () => {
    const r = await app.inject({ url: '/api/advertising/rule-maker/places' })
    expect(r.headers['cache-control']).toBe('no-store')
    expect(r.json().adGroups).toEqual([])
    expect((await app.inject({ url: '/api/advertising/rule-maker/places?groups=1' })).json().adGroups).toHaveLength(1)
  })

  it('what is no rule is refused with the reason; what the engine cannot test comes back in its words', async () => {
    expect((await ask({ conditions: [] })).statusCode).toBe(400)
    tryRule.mockResolvedValueOnce({ ok: false, error: 'A check has no number behind it.', metrics: ['Moon phase'] })
    const r = await ask(RULE)
    expect([r.statusCode, r.json()]).toEqual([400, { ok: false, error: 'A check has no number behind it.', metrics: ['Moon phase'] }])
  })

  it('money leaves both answers for a person who may not see it, and the lines are not ordered by it', async () => {
    expect((await ask(RULE)).json().rows.map((r: { name: string }) => r.name)).toEqual(['b keyword', 'a keyword', 'c keyword'])
    permissions = { isOwner: false, permissions: new Set([FEATURES.adsView]) }
    try {
      const out = (await ask(RULE)).json()
      expect(out.rows.map((r: { name: string }) => r.name)).toEqual(['a keyword', 'b keyword', 'c keyword'])
      expect(out.rows[0]).toEqual({ id: 'a keyword', name: 'a keyword', campaign: 'Test', market: 'IT', part: 0, reads: { Clicks: 12 } })
      expect(out).not.toHaveProperty('spendCents')
      expect((await app.inject({ url: '/api/advertising/rule-maker/places' })).json().campaigns).toEqual([{ id: 'c', name: 'Test' }])
      permissions = { isOwner: false, permissions: new Set([FEATURES.adsView, FIELDS.financialsAdspendView]) }
      expect((await ask(RULE)).json().rows[0]).toMatchObject({ name: 'b keyword', nextCents: 10, reads: { ACOS: 41 } })
    } finally { permissions = { isOwner: true, permissions: new Set() } }
  })
})
