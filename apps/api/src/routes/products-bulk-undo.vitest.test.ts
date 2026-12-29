/**
 * The products grid's quick changes and their Undo (2026-12-24), on real SQL (PGlite) through the real routes: `bulk-status`
 * and `bulk-tag` say exactly what they changed, so an Undo puts back exactly that; the copy of a family keeps its axes and
 * each size's values. Ids invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../lib/queue.js', () => ({ addJobSafely: async () => null, outboundSyncQueue: null, readCacheQueue: null, searchIndexQueue: null, readinessQueue: null, redis: { connection: null } }))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
let app: FastifyInstance
const post = async (path: string, payload: Record<string, unknown>) => {
  const res = await app.inject({ method: 'POST', url: `/api/products/${path}`, payload })
  return { status: res.statusCode, body: res.json() as any }
}
const db = () => database.client as any
const statuses = () => inside(async () => Object.fromEntries((await db().product.findMany({ where: { id: { in: ['u-1', 'u-1a', 'u-1b'] } }, select: { id: true, status: true } })).map((p: any) => [p.id, p.status])))
const tagged = () => inside(async () => (await db().productTag.findMany({ select: { productId: true } })).map((t: any) => t.productId).sort())

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const product = (id: string, data: Record<string, unknown> = {}) => db().product.create({ data: { id, sku: id.toUpperCase(), name: id, basePrice: '10.00', status: 'ACTIVE', ...data } })
    await product('u-1', { isParent: true, variationTheme: 'Colour,Size', variationAxes: ['Colour', 'Size'] })
    await product('u-1a', { parentId: 'u-1', categoryAttributes: { material: 'Mesh', variations: { size: 'M', color: 'Black' } }, variantAttributes: { Taglia: 'XS' } })
    await product('u-1b', { parentId: 'u-1', status: 'INACTIVE', variantAttributes: { Colour: 'Red', Size: 'L' } })
    await db().tag.create({ data: { id: 'u-tag', name: 'Best' } })
    await db().productTag.create({ data: { productId: 'u-1b', tagId: 'u-tag' } })
  })
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { (request as any).authUser = { id: 'test-user' }; withWorkspace(business, done) })
  const { default: routes } = await import('./products-catalog.routes.js')
  await app.register(routes, { prefix: '/api' })
  await app.ready()
}, 240_000)
afterAll(async () => { await app?.close(); await database?.close() })

describe('a status set in the cell', () => {
  it('names what each product had, so Undo puts the family back as it was', async () => {
    const { body } = await post('bulk-status', { productIds: ['u-1'], status: 'INACTIVE', includeChildren: true })
    expect(body.updated).toBe(2)
    expect(body.changes).toEqual([{ id: 'u-1', from: 'ACTIVE' }, { id: 'u-1a', from: 'ACTIVE' }]) // u-1b was inactive already
    expect(await statuses()).toEqual({ 'u-1': 'INACTIVE', 'u-1a': 'INACTIVE', 'u-1b': 'INACTIVE' })
    await post('bulk-status', { productIds: body.changes.map((c: any) => c.id), status: 'ACTIVE', includeChildren: false })
    expect(await statuses()).toEqual({ 'u-1': 'ACTIVE', 'u-1a': 'ACTIVE', 'u-1b': 'INACTIVE' })
  })
  it('names nothing when nothing changed', async () => {
    expect((await post('bulk-status', { productIds: ['u-1a'], status: 'ACTIVE' })).body).toMatchObject({ updated: 0, changes: [] })
  })
})

describe('a tag set in the cell', () => {
  it('names the products that did not have it; Undo leaves the one that did', async () => {
    const { body } = await post('bulk-tag', { productIds: ['u-1'], tagIds: ['u-tag'], mode: 'add', includeChildren: true })
    expect(body.changes.map((c: any) => c.productId).sort()).toEqual(['u-1', 'u-1a'])
    expect(await tagged()).toEqual(['u-1', 'u-1a', 'u-1b'])
    await post('bulk-tag', { productIds: body.changes.map((c: any) => c.productId), tagIds: ['u-tag'], mode: 'remove', includeChildren: false })
    expect(await tagged()).toEqual(['u-1b'])
  })
  it('taken off: names the products that had it', async () => {
    const { body } = await post('bulk-tag', { productIds: ['u-1'], tagIds: ['u-tag'], mode: 'remove', includeChildren: true })
    expect(body.changes).toEqual([{ productId: 'u-1b', tagId: 'u-tag' }])
    expect(await tagged()).toEqual([])
  })
})

describe('the copy of a family', () => {
  it('keeps the axes and each size’s own values, all in the one store', async () => {
    const { body } = await post('bulk-duplicate', { productIds: ['u-1'], includeChildren: true })
    expect(body.created).toBe(3)
    const copies: any[] = await inside(() => db().product.findMany({ where: { id: { in: body.products.map((p: any) => p.id) } }, orderBy: { sku: 'asc' } }))
    expect(copies[0]).toMatchObject({ parentId: null, status: 'DRAFT', variationTheme: 'Colour,Size', variationAxes: ['Colour', 'Size'] })
    expect(copies[1]).toMatchObject({ parentId: copies[0].id, variantAttributes: null })
    // The stale size of the retired bag (XS) does not come along; the other attributes do.
    expect(copies[1].categoryAttributes).toEqual({ material: 'Mesh', variations: { size: 'M', color: 'Black' } })
    // This source still had its values in the retired bag only: the copy has them where every reader looks first.
    expect(copies[2]).toMatchObject({ parentId: copies[0].id, categoryAttributes: { variations: { Colour: 'Red', Size: 'L' } }, variantAttributes: null })
  })
  it('🔴 a family ticked together with its sizes: one new family; the old one is as it was', async () => {
    const before = await inside(() => db().product.count({ where: { parentId: 'u-1' } }))
    for (const includeChildren of [true, false]) {
      const { body } = await post('bulk-duplicate', { productIds: ['u-1a', 'u-1', 'u-1b'], includeChildren })
      expect(body).toMatchObject({ created: 3, withoutFamily: 0 })
      const copies: any[] = await inside(() => db().product.findMany({ where: { id: { in: body.products.map((p: any) => p.id) } } })), main = copies.find((p) => p.parentId === null)
      expect(copies.filter((p) => p.parentId === main.id).map((p) => p.sku.split('-COPY-')[0]).sort()).toEqual(['U-1A', 'U-1B'])
    }
    expect(await inside(() => db().product.count({ where: { parentId: 'u-1' } }))).toBe(before)
  })
  it('🔴 one size alone: a copy without a family, and the answer says so; it keeps its own colour and size', async () => {
    const { body } = await post('bulk-duplicate', { productIds: ['u-1a'], includeChildren: true })
    expect(body).toMatchObject({ created: 1, withoutFamily: 1 })
    expect(await inside(() => db().product.findUnique({ where: { id: body.products[0].id } }))).toMatchObject({ parentId: null, isParent: false, name: 'u-1a (copy)', categoryAttributes: { variations: { size: 'M', color: 'Black' } } })
  })
  it('🔴 a family of 60 sizes is copied whole; more than 200 products are refused in words, and nothing is written', async () => {
    await inside(async () => {
      await db().product.create({ data: { id: 'big', sku: 'BIG', name: 'big', basePrice: '10.00', isParent: true } })
      await db().product.createMany({ data: Array.from({ length: 60 }, (_, i) => ({ id: `big-${i}`, sku: `BIG-${i}`, name: `big ${i}`, basePrice: '10.00', parentId: 'big' })) })
    })
    expect((await post('bulk-duplicate', { productIds: ['big'], includeChildren: true })).body.created).toBe(61)
    await inside(() => db().product.createMany({ data: Array.from({ length: 140 }, (_, i) => ({ id: `big-x${i}`, sku: `BIG-X${i}`, name: `big x${i}`, basePrice: '10.00', parentId: 'big' })) }))
    const count = await inside(() => db().product.count())
    expect(await post('bulk-duplicate', { productIds: ['big'], includeChildren: true })).toEqual({ status: 400, body: { error: 'That is 201 products with all sizes. Nexus copies up to 200 at once: take fewer.' } })
    expect(await inside(() => db().product.count())).toBe(count)
  })
})
