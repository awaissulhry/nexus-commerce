/**
 * A field that a write route does not know is written down, by its name, at every route of the list; and the answer stays what it was.
 * The real routes; a database is only there for the writes that go through. Every name is made up.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { TAKES } from '../services/advertising/known-fields.js'
import { logger } from '../utils/logger.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
let app: FastifyInstance
const call = async (method: string, path: string, payload: object) => { const r = await app.inject({ method: method as 'POST', url: `/api${path.replace(/:\w+/g, 'kf-c')}`, payload }); return { status: r.statusCode, body: r.json() as Record<string, unknown> } }

beforeAll(async () => {
  database = await formulaDatabase()
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { (request as { __rbacResolved?: unknown }).__rbacResolved = { isOwner: true, permissions: new Set() }; withWorkspace(business, done) })
  for (const file of ['advertising', 'advertising-intel', 'advertising-money-pages', 'advertising-today', 'advertising-settings', 'ebay-ads']) await app.register((await import(`./${file}.routes.ts`)).default as never, { prefix: '/api' })
  await app.ready()
  await inside(() => database.client.campaign.create({ data: { id: 'kf-c', name: 'Blue lamps, exact', type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'DE', status: 'ENABLED', dailyBudget: 5, startDate: new Date('2026-03-01') } as never }))
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() })
const told = () => vi.mocked(logger.warn).mock.calls.filter(([m]) => String(m).startsWith('[ads-unknown-field]')).map((c) => c[1])

it('🔴 every route of the list writes the name down, and never the value', async () => {
  const warn = vi.spyOn(logger, 'warn').mockImplementation(() => logger as never); vi.spyOn(logger, 'error').mockImplementation(() => logger as never)
  const missing: string[] = []
  for (const route of Object.keys(TAKES)) {
    warn.mockClear(); const [method, path] = route.split(' ') as [string, string], a = await call(method, path, { notAField: 'secret-7' })
    if (JSON.stringify(told()) !== JSON.stringify([{ route, field: 'notAField' }])) missing.push(`${route} ${JSON.stringify(told())}`)
    expect(a.body.error).not.toBe('unknown_field')
  }
  expect(missing).toEqual([]); expect(JSON.stringify(warn.mock.calls)).not.toContain('secret-7')
  vi.restoreAllMocks()
})
it('🔴 the lock of the budget under a wrong name: the answer is the same as before, and the log has the name', async () => {
  const pinned = async () => (await inside(() => database.client.campaign.findUniqueOrThrow({ where: { id: 'kf-c' } })) as unknown as { pinBudget: boolean }).pinBudget, warn = vi.spyOn(logger, 'warn').mockImplementation(() => logger as never)
  expect((await call('PATCH', '/advertising/campaigns/:id/guardrails', { pinBudget: true })).status).toBe(200); expect(await pinned()).toBe(false)
  expect(told()).toEqual([{ route: 'PATCH /advertising/campaigns/:id/guardrails', field: 'pinBudget' }])
  warn.mockClear(); expect((await call('PATCH', '/advertising/campaigns/:id/pins', { pinBudget: true })).status).toBe(200); expect(await pinned()).toBe(true); expect(told()).toEqual([])
  vi.restoreAllMocks()
})
