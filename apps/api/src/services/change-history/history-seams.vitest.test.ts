/**
 * Change history, where it meets the other pages (25 December 2026): a price that a sale wrote, stock that left with a held order,
 * a typed cost, a shared price, and the name of a size after its family got a new one. Over HTTP on a real database engine (PGlite,
 * production schema and policies); the queue is a fake and no channel is called. Every id and name is invented.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any, rights: new Set<string>() }))
vi.mock('@nexus/database', async (importOriginal) => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { ...await importOriginal<any>(), default: state.db.client, prisma: state.db.client }
})
vi.mock('../../lib/queue.js', async () => (await import('../../test-support/fake-queue-module.js')).fakeQueueModule())
vi.mock('../../lib/auth/viewer.js', () => ({ viewerOf: async () => ({ can: (r: string) => state.rights.has(r), seesMoney: state.rights.has('financials.view'), userId: 'person-1' }) }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

const A = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const scoped = <T>(work: () => Promise<T>) => withWorkspace(A, work)
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000)
let app: FastifyInstance
let size = '', place = '', order = ''
const call = async (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: Record<string, unknown>) => {
  const res = await app.inject({ method, url: `/api${url}`, ...(payload ? { payload } : {}) })
  return { status: res.statusCode, body: res.json() }
}
const rows = async (kind: string): Promise<any[]> => (await call('GET', `/change-history?kind=${kind}&pageSize=200`)).body.rows
const costNow = () => scoped(async () => { const { costPrice } = await prisma.product.findUniqueOrThrow({ where: { id: size } }); return costPrice === null ? null : Number(costPrice) })

beforeAll(async () => {
  await scoped(async () => {
    await prisma.userProfile.create({ data: { id: 'person-1', email: 'one@example.test', displayName: 'Alex' } as never })
    const family = (await prisma.product.create({ data: { sku: 'HS-FAM', name: 'New family name', basePrice: 122, isParent: true } })).id
    size = (await prisma.product.create({ data: { sku: 'HS-FAM-M', name: 'Old family name', basePrice: 122, costPrice: 40, parentId: family, variantAttributes: { size: 'M' } } as never })).id
    place = (await prisma.stockLocation.create({ data: { code: 'HS-MAIN', name: 'Main store', type: 'WAREHOUSE' } as never })).id
    await prisma.stockLevel.create({ data: { productId: size, locationId: place, quantity: 4, available: 4 } as never })
    await prisma.channelListing.create({ data: { productId: size, channel: 'SHOPIFY', marketplace: 'GLOBAL', region: 'GLOBAL', channelMarket: 'SHOPIFY_GLOBAL', price: 97.6, priceOverride: 97.6, followMasterPrice: false } as never })
    order = (await prisma.order.create({ data: { channel: 'SHOPIFY', channelOrderId: 'HS-1482', status: 'SHIPPED', totalPrice: 122, customerName: 'Test Buyer', customerEmail: 'hs@example.test', shippingAddress: {} } as never })).id
  })
  app = Fastify()
  // The rights stand on the request too, as the rights gate of the server puts them there (rbac): a cost asks them again when it is written.
  app.addHook('onRequest', (request, _reply, done) => { Object.assign(request, { __rbacResolved: { isOwner: false, permissions: state.rights } }); withWorkspace(A, done) })
  await app.register((await import('../../routes/change-history.routes.js')).default, { prefix: '/api' })
  await app.register((await import('../../routes/product-costs.routes.js')).default, { prefix: '/api' })
}, 600_000)
afterAll(async () => { await app?.close(); await state.db?.close() }, 60_000)
beforeEach(() => { state.rights = new Set(['audit.view', 'products.view', 'products.edit', 'products.price.edit', 'pricing.edit', 'pricing.costs.edit', 'financials.view', 'inventory.adjust']) })

describe('what the history says about the other pages', () => {
  it('🔴 a price that a sale wrote has no Undo: the sale price would stay for ever', async () => {
    await scoped(() => prisma.priceChangeEvent.create({ data: { productId: size, sku: 'HS-FAM-M', channel: 'SHOPIFY', marketplace: 'GLOBAL', oldPrice: 122, newPrice: 97.6, currency: 'EUR', source: 'MANUAL_OVERRIDE', reason: 'A sale of the test', actor: 'sale:test-sale', changedAt: ago(30) } }))
    const [row] = await rows('prices')
    expect(row.undo).toMatchObject({ can: false, words: 'End the sale in Pricing' })
    const pressed = await call('POST', `/change-history/${row.id}/undo`, { yes: true })
    expect(pressed).toMatchObject({ status: 409, body: { error: 'End the sale in Pricing' } })
    expect(Number((await scoped(() => prisma.channelListing.findFirstOrThrow({ where: { productId: size } }))).price)).toBe(97.6)
  })

  it('🔴 stock that left with a held order stands there with its order; a step that moved nothing does not', async () => {
    await scoped(() => prisma.stockMovement.createMany({ data: [
      { productId: size, locationId: place, change: 0, balanceAfter: 5, quantityBefore: 5, reason: 'RESERVATION_CREATED', orderId: order, createdAt: ago(20) },
      { productId: size, locationId: place, change: -1, balanceAfter: 4, quantityBefore: 5, reason: 'RESERVATION_CONSUMED', orderId: order, createdAt: ago(10) },
      { productId: size, locationId: place, change: 0, balanceAfter: 4, quantityBefore: 4, reason: 'RESERVATION_CONSUMED', orderId: order, createdAt: ago(9) },
    ] as never }))
    const stock = await rows('stock')
    expect(stock).toHaveLength(1)
    expect(stock[0]).toMatchObject({ changes: [{ label: 'Stock', from: '5', to: '4' }], undo: { can: false, words: 'Stock follows the order' } })
    expect(JSON.stringify(stock[0].who)).toContain('HS-1482')
  })

  it('🔴 a typed cost: who, from what, to what, under Prices, and Undo puts the old one back', async () => {
    expect((await call('PATCH', '/products/costs', { updates: [{ productId: size, costPrice: 54.8 }, { productId: 'nobody', costPrice: 1 }] })).body).toEqual({ updated: 1, skipped: 1 })
    const cost = async () => (await rows('prices')).find((r) => r.changes[0]?.label === 'Cost')
    const row = await cost()
    expect(row).toMatchObject({ kind: 'prices', who: { name: 'You' }, changes: [{ label: 'Cost', from: '40', to: '54.8' }], undo: { can: true, asks: true } })
    // The same cost again changes nothing, so it is no change.
    await call('PATCH', '/products/costs', { updates: [{ productId: size, costPrice: 54.8 }] })
    expect((await rows('prices')).filter((r) => r.changes[0]?.label === 'Cost')).toHaveLength(1)
    state.rights.delete('pricing.costs.edit')
    expect((await cost()).undo).toMatchObject({ can: false })
    state.rights.add('pricing.costs.edit')
    const pressed = await call('POST', `/change-history/${row.id}/undo`, { yes: true })
    expect([pressed.status, pressed.body.error ?? null]).toEqual([200, null])
    expect(await costNow()).toBe(40)
  })

  it('🔴 a cost that something else changed since is not written over', async () => {
    await call('PATCH', '/products/costs', { updates: [{ productId: size, costPrice: 60 }] })
    await scoped(() => prisma.product.update({ where: { id: size }, data: { costPrice: 71 } }))
    const row = (await rows('prices')).find((r) => r.changes[0]?.to === '60')
    expect(row.undo).toMatchObject({ can: false, words: 'Another cost is set now' })
    expect((await call('POST', `/change-history/${row.id}/undo`, { yes: true })).status).toBe(409)
    expect(await costNow()).toBe(71)
  })

  it('a shared price and a cost of a delivery stand under Prices, and say where to change them', async () => {
    await scoped(() => prisma.auditLog.createMany({ data: [
      { entityType: 'Product', entityId: size, action: 'update', before: { basePrice: 122 }, after: { basePrice: 130 }, metadata: { field: 'basePrice' } },
      { entityType: 'Product', entityId: size, action: 'cost', before: { costCents: 4000 }, after: { costCents: 5480 }, metadata: { source: 'purchase-order' } },
      { entityType: 'Product', entityId: size, action: 'update', before: { field: 'brand', value: 'A' }, after: { field: 'brand', value: 'B' }, metadata: { source: 'bulk-patch', layer: 'master' } },
    ] as never }))
    const prices = await rows('prices')
    expect(prices.find((r) => r.changes[0]?.to === '130')).toMatchObject({ changes: [{ label: 'Price' }], undo: { can: false, words: 'Change it in Pricing' } })
    expect(prices.find((r) => r.changes[0]?.to === '54.80')).toMatchObject({ changes: [{ label: 'Cost', from: '40.00' }], undo: { can: false, words: 'Change it in Purchase orders' } })
    expect((await rows('texts')).map((r) => r.changes[0].label)).toEqual(['Brand'])
  })

  it('🔴 a size has the name of its family, not the one it was made with', async () => {
    const all = [...await rows('prices'), ...await rows('stock')]
    expect(all.length).toBeGreaterThan(3)
    for (const row of all) expect(row).toMatchObject({ title: 'New family name', detail: expect.stringContaining('HS-FAM-M') })
  })
})
