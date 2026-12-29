/**
 * A person's own quick picks of the bar "Where" need no more than seeing the ads: their own rows, nobody else's, no other
 * surface. The real routes on PGlite with the production schema. Every name is made up.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { permissionForRoute } from '../lib/auth/permissions-manifest.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const URL = '/api/advertising/places/picks', GERMANY = { channels: null, markets: ['DE'], places: null }
let app: FastifyInstance, me = 'u-1'
const call = async (method: 'GET' | 'POST' | 'DELETE', url = URL, payload?: object) => { const r = await app.inject({ method, url, ...(payload ? { payload } : {}) }); return { status: r.statusCode, body: r.json() as Record<string, any> } }
const names = async () => (await call('GET')).body.items.map((p: { name: string }) => p.name)

beforeAll(async () => {
  database = await formulaDatabase()
  const { default: routes } = await import('./advertising-place-picks.routes.js')
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { (request as unknown as { authUser: object }).authUser = { id: me }; withWorkspace(business, done) })
  await app.register(routes, { prefix: '/api' }); await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() })
beforeEach(async () => { me = 'u-1'; await withWorkspace(business, () => database.client.savedView.deleteMany({})) })

describe('a person’s own quick picks', () => {
  it('ads.view is enough to read, to keep and to take away one; the other saved views ask what they asked', () => {
    for (const [m, p] of [['GET', URL], ['POST', URL], ['DELETE', `${URL}/x1`]] as const) expect(permissionForRoute(m, p), m).toBe('ads.view')
    expect(permissionForRoute('POST', '/api/saved-views')).toBe('products.edit')
    expect(permissionForRoute('POST', '/api/advertising/places')).toBe('ads.campaigns.manage')
  })

  it('keeps one, lists it, takes it away; the same name twice is refused', async () => {
    const { body } = await call('POST', URL, { name: ' Germany ', choice: GERMANY })
    expect(body).toMatchObject({ id: expect.any(String), name: 'Germany', choice: GERMANY })
    expect((await call('GET')).body.items).toEqual([body])
    expect((await call('POST', URL, { name: 'Germany', choice: GERMANY })).status).toBe(409)
    expect(await call('DELETE', `${URL}/${body.id}`)).toEqual({ status: 200, body: { ok: true } })
    expect(await names()).toEqual([])
  })

  it('a pick kept before under the general saved views is still there', async () => {
    await withWorkspace(business, () => database.client.savedView.create({ data: { userId: 'u-1', surface: 'ads-where', name: 'Old', filters: { v: 1, ...GERMANY } } as never }))
    expect((await call('GET')).body.items).toMatchObject([{ name: 'Old', choice: GERMANY }])
  })

  it('nobody sees or removes the pick of another person, nor a view of another page', async () => {
    const mine = (await call('POST', URL, { name: 'Mine', choice: GERMANY })).body.id
    const view = await withWorkspace(business, () => database.client.savedView.create({ data: { userId: 'u-1', surface: 'products', name: 'Sheet', filters: {} } as never }))
    expect((await call('DELETE', `${URL}/${view.id}`)).status).toBe(404)
    me = 'u-2'
    expect(await names()).toEqual([]); expect((await call('DELETE', `${URL}/${mine}`)).status).toBe(404)
    me = 'u-1'; expect(await names()).toEqual(['Mine'])
    expect(await withWorkspace(business, () => database.client.savedView.count({ where: { id: view.id } }))).toBe(1)
  })

  it('what is no pick is refused with the reason', async () => {
    for (const [body, why] of [[{ name: '', choice: GERMANY }, /needs a name/], [{ name: 'x' }, /choice/], [{ name: 'x', choice: { ...GERMANY, markets: ['Italy'] } }, /two letters/], [{ name: 'x', choice: { ...GERMANY, channels: [] } }, /channels/]] as const) {
      const r = await call('POST', URL, body); expect(r.status).toBe(400); expect(r.body.error).toMatch(why)
    }
  })
})
