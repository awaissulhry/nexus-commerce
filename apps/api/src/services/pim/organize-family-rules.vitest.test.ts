/**
 * Organize and "Suggested groups" change families under the same rules as the product studio.
 *
 * 🔴 WHAT THIS GUARDS. They wrote `parentId` by themselves: a product with a second listing (alias) could be moved away from
 * it, a parent could be put under another parent, a product in the bin could be used, half a group stayed when one child
 * failed, and Undo put a product back over a newer move of a person.
 *
 * PGlite behind the real routes. Every SKU and name is invented.
 */
import Fastify from 'fastify'
import { afterAll, aroundEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const fixture = vi.hoisted(() => ({ database: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  fixture.database = await formulaDatabase()
  return { default: fixture.database.client }
})
vi.mock('../../lib/queue.js', () => ({ addJobSafely: vi.fn(), outboundSyncQueue: null, readCacheQueue: null, searchIndexQueue: null, redis: null }))
vi.mock('../outbound-enqueue.js', () => ({ fireOutboundJobs: vi.fn(async () => undefined) }))
import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import catalogOrganizeRoutes from '../../routes/catalog-organize.routes.js'
import amazonRoutes from '../../routes/amazon.routes.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
// As the workspace hook does for every request: the routes, and what the test itself reads and writes, run in one business.
aroundEach((run) => withWorkspace(business, run))
const app = Fastify()
const post = async (url: string, payload?: object) => { const res = await app.inject({ method: 'POST', url, ...(payload ? { payload } : {}) }); return { status: res.statusCode, body: res.json() } }
const publish = (productId: string, toParentId: string, attributes: Record<string, string> = {}) => post('/api/catalog/organize/publish', { changes: [{ productId, toParentId, attributes }] })
const apply = (groups: object[]) => post('/api/amazon/pim/apply-groups', { groups })
const parentOf = async (id: string) => (await prisma.product.findUniqueOrThrow({ where: { id } })).parentId
const make = (id: string, data: Record<string, unknown> = {}) => prisma.product.create({ data: { id, sku: id, name: id, basePrice: 10, ...data } as never })

beforeAll(async () => {
  await app.register(catalogOrganizeRoutes, { prefix: '/api/catalog' })
  await app.register(amazonRoutes, { prefix: '/api/amazon' })
  await app.ready()
}, 60_000)
beforeEach(async () => {
  await prisma.productReadCache.deleteMany(); await prisma.outboundSyncQueue.deleteMany(); await prisma.channelListing.deleteMany(); await prisma.productListingAlias.deleteMany()
  await prisma.product.deleteMany({ where: { parentId: { not: null } } }); await prisma.product.deleteMany(); await prisma.channelConnection.deleteMany()
  await prisma.channelConnection.create({ data: { id: 'account', channelType: 'EBAY', isActive: true } })
  await make('family', { isParent: true, variationAxes: ['Color'] }); await make('other', { isParent: true })
  await make('loose'); await make('loose-two')
  await make('size', { parentId: 'other' })
  await make('second-listing')
  await prisma.productListingAlias.create({ data: { productId: 'second-listing', status: 'ACTIVE', label: 'Second listing', channel: 'EBAY', marketplace: 'IT', channelConnectionId: 'account' } as never })
})
afterAll(async () => { await app.close(); await fixture.database.close() })

describe('Organize › Publish', () => {
  it('🔴 refuses a product with a second listing, by name, and changes nothing', async () => {
    const { body } = await publish('second-listing', 'family')
    expect(body).toMatchObject({ published: 0, errors: [{ sku: 'second-listing', error: expect.stringContaining('listing aliases') }] })
    expect(await parentOf('second-listing')).toBeNull()
  })
  it('🔴 never puts a parent under a parent, nor a product in the bin, nor anything under a size', async () => {
    // A family whose flag was never set is a parent all the same: it has sizes.
    await make('hidden-parent'); await make('hidden-size', { parentId: 'hidden-parent' }); await make('binned', { deletedAt: new Date() })
    expect((await publish('hidden-parent', 'family')).body.errors[0].error).toContain('is a parent')
    expect((await publish('binned', 'family')).body.errors[0].error).toContain('no longer available')
    expect((await publish('loose', 'size')).body.errors[0].error).toContain('not a top-level parent')
    expect([await parentOf('hidden-parent'), await parentOf('binned'), await parentOf('loose')]).toEqual([null, null, null])
  })
  it('attaches a loose product, moves a size, and makes a loose target a parent', async () => {
    expect((await publish('loose', 'family', { Color: 'Red' })).body).toMatchObject({ published: 1, errors: [] })
    expect((await publish('size', 'loose-two')).body).toMatchObject({ published: 1, errors: [] })
    expect([await parentOf('loose'), await parentOf('size')]).toEqual(['family', 'loose-two'])
    expect(await prisma.product.findUniqueOrThrow({ where: { id: 'loose-two' } })).toMatchObject({ isParent: true })
    expect(((await prisma.product.findUniqueOrThrow({ where: { id: 'loose' } })).categoryAttributes as any).variations).toEqual({ Color: 'Red' })
  })
  it('🔴 Undo puts it back, but never over a newer move', async () => {
    const first = (await publish('size', 'family')).body.sessionId
    expect((await post(`/api/catalog/organize/undo/${first}`)).body).toMatchObject({ undone: 1, errors: [] })
    expect(await parentOf('size')).toBe('other')
    const second = (await publish('loose', 'family')).body.sessionId
    await publish('loose', 'other')
    expect((await post(`/api/catalog/organize/undo/${second}`)).body).toMatchObject({ undone: 0, errors: [{ error: expect.stringContaining('moved to another place') }] })
    expect(await parentOf('loose')).toBe('other')
  })
})

describe('Suggested groups', () => {
  const group = (masterSku: string, ids: string[], axes = ['Color']) => ({ masterSku, masterName: 'New family', variationAxes: axes, children: ids.map((productId, i) => ({ productId, attributes: { Color: `c${i}` } })) })
  it('🔴 one child that may not move refuses the whole group: no parent is made, nothing moves', async () => {
    for (const bad of ['family', 'second-listing', 'size']) {
      const { body } = await apply([group('NEW-FAMILY', ['loose', bad])])
      expect(body, bad).toMatchObject({ mastersCreated: 0, childrenLinked: 0, errors: [expect.stringMatching(/^NEW-FAMILY: /)] })
      expect(await prisma.product.count({ where: { sku: 'NEW-FAMILY' } })).toBe(0)
      expect(await parentOf('loose')).toBeNull()
    }
    expect([await parentOf('family'), await parentOf('second-listing'), await parentOf('size')]).toEqual([null, null, 'other'])
  })
  it('🔴 a family that exists is not rewritten with other variations', async () => {
    const { body } = await apply([group('family', ['loose'], ['Size'])])
    expect(body.errors[0]).toContain('is a family with other variations (Color)')
    expect((await prisma.product.findUniqueOrThrow({ where: { id: 'family' } })).variationAxes).toEqual(['Color'])
  })
  it('makes the parent and links the loose products', async () => {
    expect((await apply([group('NEW-FAMILY', ['loose', 'loose-two'])])).body).toEqual({ mastersCreated: 1, childrenLinked: 2, errors: [] })
    const parent = await prisma.product.findFirstOrThrow({ where: { sku: 'NEW-FAMILY' }, include: { children: true } })
    expect(parent.children.map((c) => c.id).sort()).toEqual(['loose', 'loose-two'])
  })
  it('🔴 suggests loose products only: no parent, no size, nothing from the bin', async () => {
    await make('t1', { name: 'Coat (Red, S)' }); await make('t2', { name: 'Coat (Red, M)' })
    await make('t3', { name: 'Coat (Red, L)', isParent: true }); await make('t4', { name: 'Coat (Red, XL)', deletedAt: new Date() }); await make('t5', { name: 'Coat (Red, XXL)', parentId: 'other' })
    const res = await app.inject({ method: 'GET', url: '/api/amazon/pim/detect-groups' })
    expect(res.json().groups.flatMap((g: { members: Array<{ sku: string }> }) => g.members.map((m) => m.sku)).sort()).toEqual(['t1', 't2'])
  })
})
