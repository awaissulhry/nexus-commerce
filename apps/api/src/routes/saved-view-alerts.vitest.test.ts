/** An alert of a saved view belongs to the signed-in person; the old ones of all people are read only. */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Alert = { id: string; savedViewId: string; userId: string; name: string; isActive: boolean; threshold: number; lastCount: number; baselineCount: number }
const db = vi.hoisted(() => ({ views: [] as Array<{ id: string; userId: string; name: string; filters: unknown }>, alerts: [] as Alert[], evaluated: [] as string[] }))
const fits = (row: Record<string, any>, where: Record<string, any>) => Object.entries(where).every(([key, want]) => (want && typeof want === 'object' && 'in' in want ? want.in.includes(row[key]) : row[key] === want))
vi.mock('../db.js', () => ({ default: {
  savedView: { findFirst: async ({ where }: any) => db.views.find((v) => fits(v, where)) ?? null },
  savedViewAlert: {
    findFirst: async ({ where }: any) => db.alerts.find((a) => fits(a, where)) ?? null,
    findMany: async ({ where }: any) => db.alerts.filter((a) => fits(a, where)),
    create: async ({ data }: any) => { const row = { id: `a${db.alerts.length + 1}`, isActive: true, ...data }; db.alerts.push(row); return row },
    update: async ({ where, data }: any) => Object.assign(db.alerts.find((a) => a.id === where.id)!, data),
    deleteMany: async ({ where }: any) => { const before = db.alerts.length; db.alerts = db.alerts.filter((a) => !fits(a, where)); return { count: before - db.alerts.length } },
  },
  product: { count: async () => 4 },
} }))
vi.mock('../services/saved-views/build-where.service.js', () => ({ buildProductWhereFromSavedView: async () => ({}) }))
vi.mock('../services/saved-view-alerts/evaluator.service.js', () => ({ COUNT_RULE: 2, evaluateAlert: async (_ctx: unknown, alert: Alert) => { db.evaluated.push(alert.id); return { count: 4, matched: false, fired: false } } }))
import routes from './saved-view-alerts.routes.js'

let app: FastifyInstance
beforeAll(async () => {
  app = Fastify()
  app.addHook('preHandler', async (request) => { const id = request.headers['x-test-user'] as string | undefined; if (id) (request as { authUser?: { id: string } }).authUser = { id } })
  await app.register(routes)
})
afterAll(async () => { await app.close(); vi.unstubAllEnvs() })
beforeEach(() => {
  vi.stubEnv('NEXUS_RBAC_MODE', 'enforce')
  db.views = [{ id: 'mine', userId: 'alice', name: 'My view', filters: {} }, { id: 'old', userId: 'default-user', name: 'Old view', filters: {} }]
  db.alerts = [{ id: 'old-alert', savedViewId: 'old', userId: 'default-user', name: 'Old', isActive: true, threshold: 3, lastCount: 2, baselineCount: 1 }]
  db.evaluated = []
})
const send = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, body?: object, user = 'alice') => app.inject({ method, url, ...(body ? { payload: body } : {}), headers: user ? { 'x-test-user': user } : {} })

describe('alerts of saved views', () => {
  it('🔴 belong to the person who makes them: nobody else sees or changes them', async () => {
    const made = (await send('POST', '/saved-views/mine/alerts', { comparison: 'GT', threshold: 5 })).json()
    expect(made).toMatchObject({ userId: 'alice', name: 'My view', baselineCount: 4, countRule: 2 })
    expect((await send('GET', '/saved-views/mine/alerts')).json().alerts).toMatchObject([{ id: made.id, owned: true }])
    expect((await send('GET', '/saved-views/mine/alerts', undefined, 'bob')).statusCode).toBe(404)
    for (const [method, url] of [['PATCH', ''], ['DELETE', ''], ['POST', '/evaluate'], ['POST', '/rebaseline']] as const) expect((await send(method, `/saved-view-alerts/${made.id}${url}`, method === 'PATCH' ? { isActive: false } : undefined, 'bob')).statusCode).toBe(404)
    expect((await send('PATCH', `/saved-view-alerts/${made.id}`, { isActive: false })).json().isActive).toBe(false)
    expect([(await send('DELETE', `/saved-view-alerts/${made.id}`)).statusCode, db.alerts.length]).toEqual([200, 1])
  })
  it('🔴 the old ones of all people: everybody sees them, nobody changes them, and an own one stands beside them', async () => {
    expect((await send('GET', '/saved-views/old/alerts', undefined, 'bob')).json().alerts).toMatchObject([{ id: 'old-alert', owned: false }])
    for (const [method, url] of [['PATCH', ''], ['DELETE', ''], ['POST', '/evaluate'], ['POST', '/rebaseline']] as const) {
      const answer = await send(method, `/saved-view-alerts/old-alert${url}`, method === 'PATCH' ? { isActive: false } : undefined)
      expect([answer.statusCode, answer.json().error]).toEqual([403, 'This is an old alert that all people share. Make your own.'])
    }
    expect([db.alerts[0], db.evaluated]).toEqual([expect.objectContaining({ isActive: true, baselineCount: 1 }), []])
    await send('POST', '/saved-views/old/alerts', { comparison: 'LT', threshold: 1 }, 'bob')
    expect((await send('GET', '/saved-views/old/alerts')).json().alerts.map((a: Alert) => a.id)).toEqual(['old-alert'])
    expect((await send('GET', '/saved-views/old/alerts', undefined, 'bob')).json().alerts).toHaveLength(2)
  })
  it('nobody is signed in: 401', async () => { expect((await send('GET', '/saved-views/mine/alerts', undefined, '')).statusCode).toBe(401) })
})
