/**
 * "Delete" of a product on the old pages goes to the bin, never past it.
 *
 * 🔴 WHAT THIS GUARDS. `/products/drafts` deleted every product with the status Draft for good, with its sizes and listing
 * rows, although "Draft" is a word of Nexus only and such a product can be live on a channel. `DELETE /api/catalog/products/:id`
 * (the old FBA page under the word "listings", and the old listing wizard) did the same with a whole family.
 *
 * A disposable PostgreSQL (PGlite) behind the real routes. Every id, name and SKU is invented.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client, prisma: state.db.client }
})
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []) }
  return { addJobSafely: vi.fn(async () => null), outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue, queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() }, redis: { connection: null } }
})
vi.mock('../services/listing-wizard/submission.service.js', () => ({ SubmissionService: class {} }))
vi.mock('../services/listing-wizard/channel-publish.service.js', () => ({ ChannelPublishService: class {} }))

import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

const A = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const scoped = <T>(work: () => Promise<T>) => withWorkspace(A, work)
let app: FastifyInstance

const call = async (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) => {
  const res = await app.inject({ method, url: `/api${url}`, ...(payload ? { payload } : {}) })
  return { status: res.statusCode, body: res.json() }
}
const product = (sku: string, data: Record<string, unknown> = {}) => scoped(async () => (await prisma.product.create({ data: { sku, name: `Name of ${sku}`, basePrice: 10, status: 'DRAFT', ...data } as never })).id)
const live = (productId: string) => scoped(() => prisma.channelListing.create({ data: { productId, channel: 'EBAY', marketplace: 'IT', region: 'IT', channelMarket: 'EBAY_IT', listingStatus: 'ACTIVE', isPublished: true, externalListingId: `11${productId.slice(-4)}` } as never }))
const where = (id: string) => scoped(async () => { const row = await prisma.product.findUnique({ where: { id }, select: { deletedAt: true } }); return !row ? 'gone' : row.deletedAt ? 'bin' : 'here' })

beforeAll(async () => {
  await scoped(() => prisma.userProfile.create({ data: { id: 'person-one', email: 'one@example.com', displayName: 'Person One' } as never }))
  app = Fastify()
  app.addHook('onRequest', async (request) => { request.authUser = { id: 'person-one', roleKeys: [], permissionsVersion: 1 } as never })
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(A, done) })
  await app.register((await import('./listing-wizard.routes.js')).default, { prefix: '/api' })
  await app.register((await import('./products-deleted.routes.js')).default, { prefix: '/api' })
  await app.register(async (scope) => { await (await import('./catalog.routes.js')).catalogRoutes(scope) }, { prefix: '/api/catalog' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await state.db?.close() }, 60_000)
beforeEach(() => scoped(async () => {
  await prisma.listingWizard.deleteMany({}); await prisma.channelListing.deleteMany({}); await prisma.productImage.deleteMany({})
  await prisma.product.deleteMany({ where: { parentId: { not: null } } }); await prisma.product.deleteMany({}); await state.db.db.exec('TRUNCATE "AuditLog"')
}))

describe('Drafts › Delete', () => {
  it('🔴 a draft goes to the bin with its sizes, listing rows and photos, and comes back', async () => {
    const main = await product('D-MAIN', { isParent: true })
    const size = await product('D-MAIN-S', { parentId: main, status: 'ACTIVE' })
    await live(size)
    await scoped(() => prisma.productImage.create({ data: { productId: main, url: 'https://example.com/a.jpg', type: 'MAIN' } as never }))

    const { status, body } = await call('POST', '/listing-wizard/drafts/bulk-delete', { productIds: [main] })
    expect(status).toBe(200)
    expect(body).toMatchObject({ success: true, productsDeleted: 1, sizesDeleted: 1, productsSkipped: 0, deletedProductIds: [main] })
    expect([await where(main), await where(size)]).toEqual(['bin', 'bin'])
    expect(await scoped(() => prisma.channelListing.count())).toBe(1)
    expect(await scoped(() => prisma.auditLog.count({ where: { action: 'soft-delete', userId: 'person-one' } }))).toBe(2)

    expect((await call('POST', '/products/bulk-restore', { productIds: body.deletedProductIds, withSizes: true })).body).toMatchObject({ changed: 2 })
    expect([await where(main), await where(size)]).toEqual(['here', 'here'])
  })

  it('a product that is no draft stays, and the answer says so', async () => {
    const active = await product('D-ACTIVE', { status: 'ACTIVE' })
    expect((await call('POST', '/listing-wizard/drafts/bulk-delete', { productIds: [active] })).body).toMatchObject({ productsDeleted: 0, productsSkipped: 1, deletedProductIds: [] })
    expect(await where(active)).toBe('here')
  })

  it('a draft in the bin, and its open wizard, are in no list and in no count', async () => {
    const kept = await product('D-KEPT'); const gone = await product('D-GONE')
    await scoped(() => prisma.listingWizard.create({ data: { productId: gone, status: 'DRAFT', channels: [], channelsHash: 'x', state: {}, channelStates: {}, currentStep: 2 } as never }))
    await call('POST', '/listing-wizard/drafts/bulk-delete', { productIds: [gone] })
    const list = (await call('GET', '/listing-wizard/drafts?include=all')).body
    expect(list.drafts.map((d: { productId: string }) => d.productId)).toEqual([kept])
    expect((await call('GET', '/listing-wizard/drafts/summary')).body).toMatchObject({ total: 1, wizards: 0, productDrafts: 1 })
  })
})

describe('DELETE /api/catalog/products/:id (old FBA page, old wizard)', () => {
  it('🔴 moves the family to the bin, keeps its listings and photos, and says a missing product is missing', async () => {
    const main = await product('F-MAIN', { isParent: true, status: 'ACTIVE' })
    const size = await product('F-MAIN-S', { parentId: main, status: 'ACTIVE' })
    await live(size)
    expect(await call('DELETE', `/catalog/products/${main}`)).toMatchObject({ status: 200, body: { success: true, data: { id: main, changed: 2 } } })
    expect([await where(main), await where(size)]).toEqual(['bin', 'bin'])
    expect(await scoped(() => prisma.channelListing.count())).toBe(1)
    expect((await call('DELETE', '/catalog/products/nobody')).status).toBe(404)
  })

  it('a size in the bin is no size of the family any more', async () => {
    const main = await product('F-TWO', { isParent: true, status: 'ACTIVE' })
    const s = await product('F-TWO-S', { parentId: main }); await product('F-TWO-M', { parentId: main })
    await call('DELETE', `/catalog/products/${s}`)
    expect((await call('GET', `/catalog/products/${main}`)).body.data.variations.map((v: { sku: string }) => v.sku)).toEqual(['F-TWO-M'])
  })
})
