/**
 * F3 — a deleted thing stays until somebody deletes it for good, can be seen, and comes back as it was.
 *
 * 🔴 WHAT THIS GUARDS. A nightly job deleted every product 30 days after its delete, on by default, with no history row, while
 * the pages promised it could be brought back; no list showed the deleted products; the bin page asked an address the web
 * does not pass on; and its Purge (like Orders › Trash) could delete an order inside its 7 years, or with an invoice in it.
 *
 * A disposable PostgreSQL (PGlite) behind the real routes and services. Every id, name and SKU is invented.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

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

import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { permissionForRoute } from '../lib/auth/permissions-manifest.js'
import { deleteOrdersForGood } from '../services/orders/order-retention.js'

const A = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const scoped = <T>(work: () => Promise<T>) => withWorkspace(A, work)
const DAY = 24 * 3600_000
const ago = (days: number) => new Date(Date.now() - days * DAY)
const ME = 'person-one'
const can = { delete: false }
let papers = 0
let app: FastifyInstance

const call = async (method: 'GET' | 'POST', url: string, payload?: object) => {
  const res = await app.inject({ method, url: `/api${url}`, ...(payload ? { payload } : {}) })
  return { status: res.statusCode, body: res.json() }
}
const product = (sku: string, data: Record<string, unknown> = {}) => scoped(async () => (await prisma.product.create({ data: { sku, name: `Name of ${sku}`, basePrice: 10, ...data } as never })).id)
const order = (id: string, data: Record<string, unknown> = {}) => scoped(async () => (await prisma.order.create({ data: { id, channel: 'SHOPIFY', channelOrderId: `#${id}`, customerName: 'Test buyer', customerEmail: 'buyer@example.com', shippingAddress: {}, totalPrice: 10, ...data } as never })).id)
const isDeleted = (id: string) => scoped(async () => { const row = await prisma.product.findUnique({ where: { id }, select: { deletedAt: true } }); return row ? row.deletedAt !== null : 'gone' })
const history = (entityId: string, action: string) => scoped(() => prisma.auditLog.findMany({ where: { entityId, action } }))

beforeAll(async () => {
  await scoped(() => prisma.userProfile.create({ data: { id: ME, email: 'one@example.com', displayName: 'Person One' } as never }))
  app = Fastify()
  app.addHook('onRequest', async (request) => {
    request.authUser = { id: ME, roleKeys: [], permissionsVersion: 1 } as never
    request.__sessionLoaded = true
    request.__rbacResolved = { isOwner: false, permissions: new Set(can.delete ? ['products.delete'] : []) }
  })
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(A, done) })
  await app.register((await import('./products-catalog.routes.js')).default, { prefix: '/api' })
  await app.register((await import('./products-deleted.routes.js')).default, { prefix: '/api' })
  await app.register((await import('./recycle-bin.routes.js')).default, { prefix: '/api' })
  await app.register(async (scope) => { await (await import('./orders.routes.js')).ordersRoutes(scope) })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await state.db?.close() }, 60_000)
beforeEach(() => scoped(async () => {
  await prisma.creditNote.deleteMany({}); await prisma.refund.deleteMany({}); await prisma.return.deleteMany({}); await prisma.fiscalInvoice.deleteMany({})
  await prisma.orderItem.deleteMany({}); await prisma.order.deleteMany({}); await prisma.channelListing.deleteMany({}); await prisma.productImage.deleteMany({})
  await prisma.product.deleteMany({ where: { parentId: { not: null } } }); await prisma.product.deleteMany({}); await state.db.db.exec('TRUNCATE "AuditLog"'); await prisma.dataRetentionPolicy.deleteMany({})
}))
afterEach(() => { vi.unstubAllEnvs(); can.delete = false })

describe('the deleted products', () => {
  it('🔴 the list: who, when, how many sizes and photos come back, and where it is used', async () => {
    const main = await product('T-MAIN', { isParent: true })
    const s = await product('T-MAIN-S', { parentId: main })
    const m = await product('T-MAIN-M', { parentId: main })
    const early = await product('T-MAIN-L', { parentId: main, deletedAt: ago(20) })
    await scoped(async () => {
      for (const [productId, url, sortOrder] of [[s, 'https://example.com/s.jpg', 0], [main, 'https://example.com/main.jpg', 0], [main, 'https://example.com/two.jpg', 1]] as const) await prisma.productImage.create({ data: { productId, url, sortOrder, type: 'MAIN' } as never })
      await prisma.channelListing.create({ data: { productId: m, channel: 'EBAY', marketplace: 'IT', region: 'IT', channelMarket: 'EBAY_IT', listingStatus: 'ACTIVE', isPublished: true, externalListingId: '110' } as never })
      await prisma.channelListing.create({ data: { productId: m, channel: 'EBAY', marketplace: 'DE', region: 'DE', channelMarket: 'EBAY_DE', listingStatus: 'DRAFT', isPublished: false } as never })
    })
    await order('t-1'); await order('t-2')
    await scoped(() => prisma.orderItem.createMany({ data: [['t-1', s], ['t-1', m], ['t-2', s]].map(([orderId, productId]) => ({ orderId, productId, sku: 'T', quantity: 1, price: 10 })) as never }))
    await product('T-ALIVE')
    expect((await call('POST', '/products/bulk-soft-delete', { productIds: [main], includeChildren: true })).body).toMatchObject({ changed: 3 })

    const { status, body } = await call('GET', '/products/deleted')
    expect(status).toBe(200)
    expect(body).toMatchObject({ total: 1, page: 1 })
    expect(body.rows).toEqual([{
      id: main, sku: 'T-MAIN', name: 'Name of T-MAIN', imageUrl: 'https://example.com/main.jpg', of: null, deletedAt: expect.any(String),
      deletedBy: { id: ME, name: 'Person One', via: null },
      comesBackWith: { sizes: 2, photos: 3, sizesDeletedEarlier: 1 },
      usedIn: { orders: 2, listings: 2, liveListings: 1 },
    }])
    // Search finds it by a size's SKU too; what nobody deleted is never in it.
    expect((await call('GET', '/products/deleted?q=main-s')).body.rows.map((r: any) => r.sku)).toEqual(['T-MAIN'])
    expect((await call('GET', '/products/deleted?q=alive')).body).toMatchObject({ total: 0, rows: [] })
    expect(await isDeleted(early)).toBe(true)
  })

  it('who is not known is said as not known, never a code; a size deleted alone names its main product', async () => {
    const main = await product('T-TWO', { isParent: true })
    const size = await product('T-TWO-S', { parentId: main, deletedAt: ago(1) })
    await scoped(() => prisma.auditLog.create({ data: { entityType: 'Product', entityId: size, action: 'soft-delete', userId: 'nobody-knows' } as never }))
    expect((await call('GET', '/products/deleted')).body.rows).toMatchObject([{ id: size, deletedBy: null, of: { id: main, sku: 'T-TWO' }, comesBackWith: { sizes: 0 } }])
  })

  it('🔴 bring back: the main product with the sizes deleted together with it, never one deleted before; one history row each', async () => {
    const main = await product('T-BACK', { isParent: true })
    const size = await product('T-BACK-S', { parentId: main })
    const early = await product('T-BACK-M', { parentId: main, deletedAt: ago(20) })
    await call('POST', '/products/bulk-soft-delete', { productIds: [main], includeChildren: true })
    const { status, body } = await call('POST', '/products/bulk-restore', { productIds: [main], withSizes: true })
    expect(status).toBe(200)
    expect(body).toMatchObject({ ok: true, changed: 2, skipped: 0, withSizes: 1, withMainProducts: 0, refused: [] })
    expect([await isDeleted(main), await isDeleted(size), await isDeleted(early)]).toEqual([false, false, true])
    expect((await history(size, 'restore')).map((r) => r.userId)).toEqual([ME])
    // The grid's own copy shows them again.
    expect(await scoped(() => prisma.productReadCache.count({ where: { id: { in: [main, size] }, deletedAt: null } }))).toBe(2)
    expect((await call('POST', '/products/bulk-restore', { productIds: [main] })).body).toMatchObject({ changed: 0, skipped: 1 })
  })

  it('🔴 a size that somebody deleted a moment before its family stays deleted: the list says so, and Undo leaves it there', async () => {
    const main = await product('T-MOMENT', { isParent: true })
    const [size, onPurpose] = [await product('T-MOMENT-S', { parentId: main }), await product('T-MOMENT-L', { parentId: main })]
    await call('POST', '/products/bulk-soft-delete', { productIds: [onPurpose] })
    await call('POST', '/products/bulk-soft-delete', { productIds: [main], includeChildren: true })
    expect((await call('GET', '/products/deleted')).body.rows).toMatchObject([{ id: main, comesBackWith: { sizes: 1, sizesDeletedEarlier: 1 } }])
    expect((await call('POST', '/products/bulk-restore', { productIds: [main], withSizes: true })).body).toMatchObject({ changed: 2, withSizes: 1 })
    expect([await isDeleted(main), await isDeleted(size), await isDeleted(onPurpose)]).toEqual([false, false, true])
  })

  it('a size alone brings its main product back with it: without it, it would be in no list', async () => {
    const main = await product('T-ONE', { isParent: true, deletedAt: ago(3) })
    const size = await product('T-ONE-S', { parentId: main, deletedAt: ago(3) })
    const other = await product('T-ONE-M', { parentId: main, deletedAt: ago(3) })
    expect((await call('POST', '/products/bulk-restore', { productIds: [size] })).body).toMatchObject({ changed: 2, withMainProducts: 1, withSizes: 0 })
    expect([await isDeleted(main), await isDeleted(size), await isDeleted(other)]).toEqual([false, false, true])
  })

  it('a product joined with another one is not listed and not brought back; nothing named or too many is refused', async () => {
    const joined = await product('T-OLD~merged-12345678', { deletedAt: ago(1) })
    expect((await call('GET', '/products/deleted')).body.total).toBe(0)
    expect((await call('POST', '/products/bulk-restore', { productIds: [joined] })).body).toMatchObject({ changed: 0, refused: [{ id: joined, reason: expect.stringMatching(/joined with another product/) }] })
    expect(await isDeleted(joined)).toBe(true)
    expect((await call('POST', '/products/bulk-restore', {})).status).toBe(400)
    expect((await call('POST', '/products/bulk-restore', { productIds: Array.from({ length: 201 }, (_, i) => `p${i}`) })).status).toBe(400)
  })

  it('rights: who may delete may bring back; reading needs only the right to see products', () => {
    expect(permissionForRoute('POST', '/api/products/bulk-restore')).toBe(permissionForRoute('POST', '/api/products/bulk-soft-delete'))
    expect(permissionForRoute('GET', '/api/products/deleted')).toBe('products.view')
    expect(permissionForRoute('POST', '/api/admin/recycle-bin/purge')).toBe('admin.purge')
    expect(permissionForRoute('GET', '/api/admin/recycle-bin/summary')).toBe('admin.view')
  })
})

describe('🔴 nothing is deleted for good by itself', () => {
  const run = async () => scoped(async () => (await import('../jobs/purge-soft-deleted-products.job.js')).runPurgeSoftDeletedOnce())
  it.each([undefined, '', '0', 'true'])('the nightly job with its switch at %s: nothing goes', async (value) => {
    if (value !== undefined) vi.stubEnv('NEXUS_ENABLE_SOFT_DELETE_PURGE', value)
    const old = await product('T-JOB', { deletedAt: ago(400) })
    expect(await run()).toMatchObject({ purged: 0 })
    expect(await isDeleted(old)).toBe(true)
  })
  it('switched on by hand, it writes who went, and keeps what may still sell and a main product with a size that stays', async () => {
    vi.stubEnv('NEXUS_ENABLE_SOFT_DELETE_PURGE', '1')
    const old = await product('T-JOB-OLD', { deletedAt: ago(40) })
    const sells = await product('T-JOB-SELLS', { deletedAt: ago(40) })
    await scoped(() => prisma.channelListing.create({ data: { productId: sells, channel: 'EBAY', marketplace: 'IT', region: 'IT', channelMarket: 'EBAY_IT', listingStatus: 'ACTIVE', isPublished: true, externalListingId: '110' } as never }))
    const main = await product('T-JOB-MAIN', { isParent: true, deletedAt: ago(40) })
    const size = await product('T-JOB-MAIN-S', { parentId: main })
    expect(await run()).toMatchObject({ candidates: 3, purged: 1, kept: 2 })
    expect([await isDeleted(old), await isDeleted(sells), await isDeleted(main), await isDeleted(size)]).toEqual(['gone', true, true, false])
    expect(await history(old, 'hard-delete')).toHaveLength(1)
  })
})

describe('"Delete for good" on the recycle bin page', () => {
  it('the page\'s addresses are under /api, the only ones the web passes on', async () => {
    await product('T-SUM', { deletedAt: ago(3) })
    const { status, body } = await call('GET', '/admin/recycle-bin/summary')
    expect(status).toBe(200)
    expect(body.entities.map((e: any) => [e.key, e.count])).toEqual([['product', 1], ['order', 0], ['inboundShipment', 0], ['shipment', 0], ['purchaseOrder', 0]])
  })

  it('🔴 an order stays its 7 years: named with its day, on the bin page and in Orders › Trash alike', async () => {
    const young = await order('t-young', { purchaseDate: ago(2000), deletedAt: ago(40) })
    const old = await order('t-old', { purchaseDate: ago(2600), deletedAt: ago(40) })
    const plan = (await call('POST', '/admin/recycle-bin/purge', { entity: 'order', olderThanDays: 0, dryRun: true })).body
    expect(plan.goes.map((g: any) => g.label)).toEqual(['Order #t-old'])
    expect(plan.stays).toEqual([{ id: young, label: 'Order #t-young', reason: expect.stringMatching(/^Orders must stay at least 7 years\. This one stays until \d{1,2} [A-Z][a-z]{2} \d{4}\.$/) }])
    // Naming it anyway, on either page, does not take it.
    expect((await call('POST', '/admin/recycle-bin/purge', { entity: 'order', ids: [young] })).body).toMatchObject({ purged: 0, stays: [{ id: young }] })
    expect((await call('POST', '/orders/bulk-hard-delete', { ids: [young, old] })).body).toMatchObject({ purged: 1, skipped: 0, kept: [{ id: young, reason: expect.stringMatching(/7 years/) }] })
    expect(await scoped(() => prisma.order.findMany({ select: { id: true } }))).toEqual([{ id: young }])
  })
  /** An order of eight years ago in the trash, with the papers of these days (days ago). */
  const withPapers = async (id: string, invoice: number | null, creditNote: number | null) => {
    await order(id, { purchaseDate: ago(8 * 365), deletedAt: ago(40) })
    await scoped(async () => {
      const paper = invoice === null ? null : await prisma.fiscalInvoice.create({ data: { orderId: id, fiscalYear: 2018, sequenceNumber: ++papers, invoiceNumber: `${papers}/2018`, issuedAt: ago(invoice) } })
      if (creditNote === null) return
      const back = await prisma.return.create({ data: { orderId: id, channel: 'SHOPIFY', status: 'REFUNDED' } as never })
      const refund = await prisma.refund.create({ data: { returnId: back.id, amountCents: 100, currencyCode: 'EUR', kind: 'CASH', channel: 'SHOPIFY' } as never })
      await prisma.creditNote.create({ data: { refundId: refund.id, originalInvoiceId: paper?.id ?? null, fiscalYear: 2019, sequenceNumber: ++papers, creditNoteNumber: `NC-${papers}/2019`, amountCents: 100, issuedAt: ago(creditNote) } })
    })
    return id
  }
  const Y = 365.25
  it('🔴 an order with an invoice or a credit note stays 11 years after the last one, on both pages, and says why', async () => {
    const reason = /^An order with an invoice or a credit note must stay 11 years after the last one\. This one stays until \d{1,2} [A-Z][a-z]{2} \d{4}\.$/
    const ids = [await withPapers('p-invoice', 8 * 365, null), await withPapers('p-note', 12 * Y, 10 * Y), await withPapers('p-note-only', null, 7.5 * Y)]
    const plain = await withPapers('p-none', null, null)
    const plan = (await call('POST', '/admin/recycle-bin/purge', { entity: 'order', olderThanDays: 0, dryRun: true })).body
    expect(plan.goes.map((g: any) => g.id)).toEqual([plain])
    expect(plan.stays.map((s: any) => s.id).sort()).toEqual([...ids].sort())
    for (const one of plan.stays) expect(one.reason).toMatch(reason)
    expect((await call('POST', '/admin/recycle-bin/purge', { entity: 'order', ids })).body).toMatchObject({ purged: 0 })
    const answer = (await call('POST', '/orders/bulk-hard-delete', { ids: [...ids, plain] })).body
    expect(answer).toMatchObject({ purged: 1, skipped: 0 })
    expect(answer.kept).toHaveLength(3)
    for (const one of answer.kept) expect([one.paper, one.reason]).toEqual([true, expect.stringMatching(reason)])
    expect(await scoped(() => Promise.all([prisma.order.count(), prisma.fiscalInvoice.count(), prisma.creditNote.count()]))).toEqual([3, 2, 2])
  })
  it('after 11 years the order goes with its old invoice', async () => {
    const old = await order('p-old', { purchaseDate: ago(12 * Y), deletedAt: ago(40) })
    await scoped(() => prisma.fiscalInvoice.create({ data: { orderId: old, fiscalYear: 2014, sequenceNumber: ++papers, invoiceNumber: `${papers}/2014`, issuedAt: ago(11 * Y + 3) } }))
    expect((await call('POST', '/orders/bulk-hard-delete', { ids: [old] })).body).toMatchObject({ purged: 1, kept: [] })
    expect(await scoped(() => Promise.all([prisma.order.count(), prisma.fiscalInvoice.count()]))).toEqual([0, 0])
  })
  it('🔴 the database holds the paper too, whatever way deletes', async () => {
    const id = await withPapers('p-held', 8 * 365, 7 * 365)
    await expect(scoped(() => prisma.order.delete({ where: { id } }))).rejects.toMatchObject({ code: 'P2003' })
    await expect(scoped(() => prisma.refund.deleteMany({}))).rejects.toMatchObject({ code: 'P2003' })
    await expect(scoped(() => prisma.return.deleteMany({}))).rejects.toMatchObject({ code: 'P2003' })
    // An order that got an invoice a moment ago does not go either, and none that was asked with it.
    const free = await order('p-free', { purchaseDate: ago(8 * 365), deletedAt: ago(40) })
    await expect(scoped(() => prisma.$transaction((tx) => deleteOrdersForGood(tx, [free, id])))).rejects.toThrow('Look again')
    expect(await scoped(() => Promise.all([prisma.order.count(), prisma.fiscalInvoice.count(), prisma.creditNote.count()]))).toEqual([2, 1, 1])
  })
  it('a business that keeps orders longer keeps them longer; a shorter setting never counts', async () => {
    const old = await order('t-long', { purchaseDate: ago(2600), deletedAt: ago(40) })
    await scoped(() => prisma.dataRetentionPolicy.create({ data: { policies: { orders: 3650 } } as never }))
    expect((await call('POST', '/orders/bulk-hard-delete', { ids: [old] })).body).toMatchObject({ purged: 0, kept: [{ id: old }] })
    await scoped(() => prisma.dataRetentionPolicy.updateMany({ data: { policies: { orders: 30 } } }))
    const young = await order('t-short', { purchaseDate: ago(60), deletedAt: ago(40) })
    expect((await call('POST', '/orders/bulk-hard-delete', { ids: [young] })).body).toMatchObject({ purged: 0, kept: [{ id: young }] })
  })

  it('products: the list names them, only the named ones go, each with a history row; one that came back meanwhile stays', async () => {
    const gone = await product('T-GONE', { deletedAt: ago(40) })
    const back = await product('T-CAME-BACK', { deletedAt: ago(40) })
    const fresh = await product('T-FRESH', { deletedAt: ago(2) })
    const plan = (await call('POST', '/admin/recycle-bin/purge', { entity: 'product', olderThanDays: 30, dryRun: true })).body
    expect(plan.goes.map((g: any) => g.detail).sort()).toEqual(['T-CAME-BACK', 'T-GONE'])
    await call('POST', '/products/bulk-restore', { productIds: [back] })
    expect((await call('POST', '/admin/recycle-bin/purge', { entity: 'product', ids: plan.goes.map((g: any) => g.id) })).body).toMatchObject({ purged: 1, stays: [{ id: back }] })
    expect([await isDeleted(gone), await isDeleted(back), await isDeleted(fresh)]).toEqual(['gone', false, true])
    expect((await history(gone, 'hard-delete')).map((r) => r.userId)).toEqual([ME])
  })

  it('a purge that names nothing is refused', async () => {
    await product('T-SAFE', { deletedAt: ago(400) })
    for (const payload of [{ entity: 'product', olderThanDays: 0 }, { entity: 'product', ids: [] }, { entity: 'everything', olderThanDays: 0, dryRun: true }]) expect((await call('POST', '/admin/recycle-bin/purge', payload)).status).toBe(400)
    expect(await scoped(() => prisma.product.count())).toBe(1)
  })

  it('🔴 Products › delete for good: a main product never takes a size with it that nobody deleted', async () => {
    const main = await product('T-HARD', { isParent: true, deletedAt: ago(1) })
    const size = await product('T-HARD-S', { parentId: main })
    expect((await call('POST', '/products/bulk-hard-delete', { productIds: [main] })).status).toBe(403)
    can.delete = true
    expect((await call('POST', '/products/bulk-hard-delete', { productIds: [main] })).body).toMatchObject({ purged: 0, refused: 1, outcomes: [{ productId: main, outcome: 'refused', reasons: [expect.stringMatching(/1 size of this product is not going with it/)] }] })
    expect([await isDeleted(main), await isDeleted(size)]).toEqual([true, false])
  })

  it('🔴 a product whose stock still counts stays: pieces, cost layers, a recall; each with its reason and the way there', async () => {
    can.delete = true
    const names = ['T-SHELF', 'T-AMZ', 'T-LAYER', 'T-RECALL', 'T-EMPTY'] as const, ids = {} as Record<(typeof names)[number], string>
    for (const sku of names) ids[sku] = await product(sku, { deletedAt: ago(1) })
    const layer = (productId: string, unitsRemaining: number) => prisma.stockCostLayer.create({ data: { productId, unitCost: 4, unitsReceived: 9, unitsRemaining } as never })
    try {
      await scoped(async () => {
        const place = (code: string, type: string) => prisma.stockLocation.upsert({ where: { workspace_code: { workspaceId: LEGACY_WORKSPACE_ID, code } }, create: { code, name: code, type } as never, update: {} })
        const home = await place('T-WH-ONE', 'WAREHOUSE'), amazon = await place('T-AMAZON', 'AMAZON_FBA'), mirror = await place('T-SHOPIFY', 'SHOPIFY_LOCATION')
        const level = (productId: string, locationId: string, quantity: number) => prisma.stockLevel.create({ data: { productId, locationId, quantity, reserved: 0, available: quantity } as never })
        // The shelf is named, not its layers: they go together when the count goes to 0.
        await level(ids['T-SHELF'], home.id, 7); await layer(ids['T-SHELF'], 7)
        await level(ids['T-AMZ'], amazon.id, 40)
        await level(ids['T-LAYER'], home.id, 0); await layer(ids['T-LAYER'], 1)
        const lot = await prisma.lot.create({ data: { productId: ids['T-RECALL'], lotNumber: 'L-12', unitsReceived: 5, unitsRemaining: 0 } as never })
        await prisma.lotRecall.create({ data: { lotId: lot.id, reason: 'zip', status: 'CLOSED' } as never })
        // Nothing left anywhere: it goes. The number of a channel's own place is no shelf of ours.
        await level(ids['T-EMPTY'], mirror.id, 3); await layer(ids['T-EMPTY'], 0)
      })
      const { body } = await call('POST', '/products/bulk-hard-delete', { productIds: Object.values(ids) })
      expect(body).toMatchObject({ purged: 1, refused: 4 })
      expect(Object.fromEntries(body.outcomes.filter((o: any) => o.outcome === 'refused').map((o: any) => [o.sku, [o.reasons[0], o.way?.href ?? null]]))).toEqual({
        'T-SHELF': ['7 pieces are still on the shelf (T-WH-ONE). Restore it first, then set its count to 0.', null],
        'T-AMZ': ['40 pieces are still at Amazon. They must be sold or taken back by Amazon first.', null],
        'T-LAYER': ['1 piece is still in the cost layers: it belongs to your stock value. Somebody who may see costs puts that right in Stock › Valuation.', '/fulfillment/stock/valuation'],
        'T-RECALL': ['The lot L-12 was called back. The recall and its orders are kept with the product, so it stays under Deleted.', '/fulfillment/stock/lots?view=recalls&status=all'],
      })
      const bin = (await call('POST', '/admin/recycle-bin/purge', { entity: 'product', ids: [ids['T-LAYER']] })).body
      expect(bin).toMatchObject({ purged: 0, stays: [{ id: ids['T-LAYER'], way: { label: 'Open Valuation' } }] })
      expect(await scoped(() => prisma.stockCostLayer.count({ where: { unitsRemaining: { gt: 0 } } }))).toBe(2)
    } finally { await scoped(async () => { await prisma.lotRecall.deleteMany({}); await prisma.lot.deleteMany({}); await prisma.stockCostLayer.deleteMany({}); await prisma.stockLevel.deleteMany({}); await prisma.product.deleteMany({}) }) }
  })

  it('🔴 a product that stands on a transfer between warehouses stays, with its reason; the others of the same press go; the same on both pages', async () => {
    can.delete = true
    const names = ['T-MOVED', 'T-DRAFT', 'T-FREE', 'T-FAM', 'T-FAM-S'] as const, ids = {} as Record<(typeof names)[number], string>
    const fill = async () => {
      for (const sku of names) ids[sku] = await product(sku, { deletedAt: ago(1), ...(sku === 'T-FAM' ? { isParent: true } : sku === 'T-FAM-S' ? { parentId: ids['T-FAM'] } : {}) })
      await scoped(async () => {
        const [from, to] = await Promise.all(['T-WH-ONE', 'T-WH-TWO'].map((code) => prisma.stockLocation.upsert({ where: { workspace_code: { workspaceId: LEGACY_WORKSPACE_ID, code } }, create: { code, name: code, type: 'WAREHOUSE' } as never, update: {} })))
        for (const [number, status, productIds] of [['TR-1', 'CLOSED', [ids['T-MOVED'], ids['T-FAM-S']]], ['TR-2', 'DRAFT', [ids['T-DRAFT'], ids['T-MOVED']]]] as const) {
          await prisma.stockTransfer.create({ data: { number, status, sourceLocationId: from.id, destinationLocationId: to.id, lines: { create: productIds.map((productId) => ({ productId, quantity: 1 })) } } as never })
        }
      })
    }
    const why = {
      'T-MOVED': 'It was moved between warehouses (TR-1). Your stock history needs it, so it stays under Deleted.',
      'T-DRAFT': 'It stands on the transfer TR-2, which is still a draft. Take it out of the transfer first.',
      'T-FAM-S': 'It was moved between warehouses (TR-1). Your stock history needs it, so it stays under Deleted.',
    }
    const left = async () => Object.fromEntries(await Promise.all(names.map(async (sku) => [sku, await isDeleted(ids[sku])])))
    const empty = () => scoped(async () => { await prisma.stockTransfer.deleteMany({}); await prisma.product.deleteMany({ where: { parentId: { not: null } } }); await prisma.product.deleteMany({}) })
    try {
      await fill()
      const grid = await call('POST', '/products/bulk-hard-delete', { productIds: Object.values(ids) })
      expect(grid).toMatchObject({ status: 200, body: { purged: 1, refused: 4 } })
      const said = Object.fromEntries(grid.body.outcomes.filter((o: any) => o.outcome === 'refused').map((o: any) => [o.sku, o.reasons[0]]))
      expect(said).toEqual({ ...why, 'T-FAM': expect.stringMatching(/^1 size of this product is not going with it/) })
      expect(await left()).toEqual({ 'T-MOVED': true, 'T-DRAFT': true, 'T-FREE': 'gone', 'T-FAM': true, 'T-FAM-S': true })

      await empty(); await fill()
      const bin = await call('POST', '/admin/recycle-bin/purge', { entity: 'product', ids: Object.values(ids) })
      expect(bin).toMatchObject({ status: 200, body: { purged: 1 } })
      expect(Object.fromEntries(bin.body.stays.map((s: any) => [names.find((n) => ids[n] === s.id), s.reason]))).toEqual({ ...why, 'T-FAM': 'A size of this product stays, so its main product stays too.' })
      expect(await left()).toEqual({ 'T-MOVED': true, 'T-DRAFT': true, 'T-FREE': 'gone', 'T-FAM': true, 'T-FAM-S': true })
    } finally { await empty() }
  })
})
