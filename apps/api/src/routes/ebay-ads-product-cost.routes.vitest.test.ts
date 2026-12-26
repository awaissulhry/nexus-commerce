/** The cost of a listing with sizes, through the real route on PGlite: it fills the sizes that have none, and a cost that somebody knows stays. Every name is made up. */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
const businesses = { own: LEGACY_WORKSPACE_ID, other: 'ws-cost-other' }
let here: keyof typeof businesses = 'own', app: FastifyInstance
const context = () => ({ workspaceId: businesses[here], actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }), inside = <T>(work: () => Promise<T>) => withWorkspace(context(), work), db = () => database.client as any // eslint-disable-line @typescript-eslint/no-explicit-any
const save = async (itemId: string, costEur: number) => { const r = await app.inject({ method: 'POST', url: '/api/ebay-ads/products/cost', payload: { itemId, marketplace: 'IT', costEur } }); return { status: r.statusCode, body: JSON.parse(r.body) } }
const costs = () => inside(async () => Object.fromEntries((await db().product.findMany({ orderBy: { sku: 'asc' }, select: { sku: true, costPrice: true } })).map((p: { sku: string; costPrice: unknown }) => [p.sku, p.costPrice === null ? null : Number(p.costPrice)])))

beforeAll(async () => {
  database = await formulaDatabase()
  await database.db.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, CURRENT_TIMESTAMP)`, [businesses.other])
  app = Fastify(); app.addHook('onRequest', (_request, _reply, done) => { withWorkspace(context(), () => done()) })
  await app.register((await import('./ebay-ads.routes.js')).default, { prefix: '/api' }); await app.ready()
}, 300_000)
beforeEach(() => inside(async () => {
  await db().ebayListingIndex.deleteMany({}); await db().product.deleteMany({})
  for (const [sku, costPrice] of [['S', '10.00'], ['M', '12.50'], ['L', null], ['ALONE', '7.00']] as const) await db().product.create({ data: { id: sku, sku, name: `Lamp ${sku}`, basePrice: '40.00', costPrice } })
  for (const [itemId, productIds] of [['sizes', ['S', 'M', 'L']], ['known', ['S', 'M']], ['alone', ['ALONE']], ['nobody', []]] as const) await db().ebayListingIndex.create({ data: { itemId, marketplace: 'IT', productIds: [...productIds], title: itemId } })
}))
afterAll(async () => { await app?.close(); await database?.close() }, 60_000)

it('fills only the size without a cost, and says which ones keep their own', async () => { expect(await save('sizes', 99)).toMatchObject({ status: 200, body: { ok: true, updatedProducts: ['L'], keptProducts: ['M', 'S'] } }); expect(await costs()).toEqual({ S: 10, M: 12.5, L: 99, ALONE: 7 }) })
it('when every size has a cost nothing is written, and it says where to change one', async () => { const r = await save('known', 99); expect(r.status).toBe(409); expect(r.body.error).toMatch(/one by one/); expect(await costs()).toEqual({ S: 10, M: 12.5, L: null, ALONE: 7 }) })
it('a listing of one product takes the new cost', async () => { expect((await save('alone', 8)).status).toBe(200); expect((await costs()).ALONE).toBe(8) })
it('a wrong number, a listing without a product, one of another business', async () => { expect([(await save('sizes', 0)).status, (await save('nobody', 5)).status, (await save('gone', 5)).status]).toEqual([400, 400, 404]); here = 'other'; expect((await save('sizes', 5)).status).toBe(404); here = 'own'; expect((await costs()).L).toBeNull() })
