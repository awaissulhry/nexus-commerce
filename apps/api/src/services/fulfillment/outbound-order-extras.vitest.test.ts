/**
 * Outbound v2 (ov2/api-order-modal-fields) — the order popup's extras, on real SQL (PGlite, production schema and policies),
 * through the service and through GET /api/fulfillment/outbound/orders/:id. Invented ids, names and addresses only.
 *
 *   tags A–Z · fiscal invoice or null · Shopify note (eBay: none; blank: none) · repeat buyer by e-mail, case ignored, not
 *   deleted, not itself (no e-mail → null) · picker/packer + activity userName: display name, never an e-mail, else null · line title,
 *   variant, photo (unlinked line → nulls) · order tags (FBM, Business, Prime) · the raw keys the drawer read stay
 *   · 7 queries whatever the size · route: keys present, unknown id 404
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
const counter = vi.hoisted(() => ({ on: false, n: 0 }))
vi.mock('../../db.js', () => ({
  default: new Proxy({}, {
    get: (_target, property) => {
      const model = Reflect.get(database.client, property)
      if (!counter.on || typeof property !== 'string' || property.startsWith('$') || typeof model !== 'object' || !model) return model
      return new Proxy(model, {
        get: (m, key) => {
          const value = Reflect.get(m, key)
          if (typeof value !== 'function') return value
          return (...args: unknown[]) => { counter.n++; return value.apply(m, args) }
        },
      })
    },
  }),
}))
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() },
    getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}),
    getRedisRuntimeStatus: () => ({ configured: false, status: 'disabled' }),
    resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(),
    redis: { connection: null },
  }
})
vi.mock('../advertising/ads-cache.js', () => ({
  cached: async (_key: string, _ttl: number, work: () => Promise<unknown>) => work(),
  peekCached: async () => undefined,
  putCached: () => undefined,
  flushAdsCache: async () => undefined,
}))

import { outboundOrderExtras, shopifyBuyerNote } from './outbound-order-extras.service.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)

const loaded = (id: string) => inside(() => database.client.order.findUniqueOrThrow({ where: { id }, include: { items: true, shipments: true } }))

beforeAll(async () => {
  database = await formulaDatabase()
  const db = database.client
  await inside(async () => {
    await db.warehouse.create({ data: { id: 'test-wh-1', code: 'TEST-WH', name: 'Test warehouse', isDefault: true, addressLine1: 'Via Prova 1', city: 'Testville', postalCode: '00000', country: 'IT' } as never })
    await db.product.create({ data: { id: 'test-p1', sku: 'TEST-JACKET-L', name: 'Test jacket', basePrice: '10.00', totalStock: 0, categoryAttributes: { variations: { size: 'L' } }, variantAttributes: { colour: 'Black', taglia: 'XS' } } as never })
    await db.productImage.create({ data: { productId: 'test-p1', url: 'https://img.example.test/p1.jpg', type: 'MAIN', isPrimary: true } as never })
    const order = (id: string, data: Record<string, unknown>, lines: Array<string | null> = ['test-p1']) => db.order.create({ data: {
      id, channel: 'SHOPIFY', channelOrderId: `TEST-${id.toUpperCase()}`, marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '10.00',
      customerName: `Buyer ${id}`, customerEmail: `${id}@example.test`, purchaseDate: new Date('2026-12-08T10:00:00Z'), shippingAddress: { countryCode: 'IT' }, ...data,
      items: { create: lines.map((productId, n) => ({ id: `item-${id}-${n}`, sku: `TEST-SKU-${id}-${n}`, productId, quantity: 1, price: '10.00' })) },
    } as never })
    await order('t-main', { customerEmail: 'Repeat.Buyer@Example.test', shopifyMetadata: { note: '  Please leave at the back door  ', id: 1 } }, ['test-p1', null])
    await order('t-same-1', { customerEmail: 'repeat.buyer@example.test' })
    await order('t-same-2', { customerEmail: 'REPEAT.BUYER@EXAMPLE.TEST', channel: 'EBAY' })
    await order('t-same-deleted', { customerEmail: 'repeat.buyer@example.test', deletedAt: new Date('2026-12-08T12:00:00Z') })
    await order('t-amazon', { channel: 'AMAZON', fulfillmentMethod: 'MFN', isPrime: true, amazonMetadata: { IsBusinessOrder: true }, customerEmail: '' })
    await order('t-ebay', { channel: 'EBAY', shopifyMetadata: null })
    for (const [id, name] of [['test-tag-z', 'Zeta'], ['test-tag-a', 'Alpha']]) {
      await db.tag.create({ data: { id, name, color: 'blue' } as never })
      await db.orderTag.create({ data: { orderId: 't-main', tagId: id } })
    }
    await db.fiscalInvoice.create({ data: { orderId: 't-main', fiscalYear: 2026, sequenceNumber: 7, invoiceNumber: 'TEST-2026/7', sdiStatus: 'SENT', issuedAt: new Date('2026-12-08T11:00:00Z') } as never })
    await db.userProfile.create({ data: { id: 'test-u-picker', email: 'picker@example.test', displayName: 'Pia Picker' } as never })
    await db.userProfile.create({ data: { id: 'test-u-packer', email: 'packer@example.test', displayName: ' ' } as never })
    await db.shipment.create({ data: { id: 'test-ship-1', orderId: 't-main', warehouseId: 'test-wh-1', carrierCode: 'MANUAL', status: 'PACKED', pickedBy: 'test-u-picker', packedBy: 'test-u-packer' } as never })
    await db.shipment.create({ data: { id: 'test-ship-2', orderId: 't-main', splitFromShipmentId: 'test-ship-1', warehouseId: 'test-wh-1', carrierCode: 'MANUAL', status: 'DRAFT', pickedBy: 'test-u-gone' } as never })
  })
}, 180_000)

afterAll(async () => {
  await database?.close()
}, 30_000)

describe('Outbound v2 — the order popup extras', () => {
  it('tags A–Z, fiscal invoice, the Shopify note, repeat buyer (case ignored, not deleted, not itself), FBM own-warehouse tags', async () => {
    const extras = await inside(async () => outboundOrderExtras(await loaded('t-main')))
    expect(extras.order).toEqual({
      fulfilment: 'Shopify', isBusinessOrder: false, isPrime: false,
      tags: [{ id: 'test-tag-a', name: 'Alpha', color: 'blue' }, { id: 'test-tag-z', name: 'Zeta', color: 'blue' }],
      fiscalInvoice: { id: expect.any(String), invoiceNumber: 'TEST-2026/7', issuedAt: new Date('2026-12-08T11:00:00Z'), sdiStatus: 'SENT' },
      buyerNote: { text: 'Please leave at the back door', source: 'SHOPIFY_NOTE' },
      repeatBuyer: { otherOrders: 2 },
    })
  })

  it('lines: title, variant, photo; an unlinked line is nulls', async () => {
    const extras = await inside(async () => outboundOrderExtras(await loaded('t-main')))
    expect(extras.item('test-p1')).toEqual({ title: 'Test jacket', variant: 'Black · L', thumbnailUrl: 'https://img.example.test/p1.jpg' })
    expect(extras.item(null)).toEqual({ title: null, variant: null, thumbnailUrl: null })
  })

  it('picker and packer: display name; none (never the e-mail), an unknown id or no id → null', async () => {
    const extras = await inside(async () => outboundOrderExtras(await loaded('t-main')))
    expect(extras.shipment({ pickedBy: 'test-u-picker', packedBy: 'test-u-packer' })).toEqual({ pickedByName: 'Pia Picker', packedByName: null })
    expect(extras.shipment({ pickedBy: 'test-u-gone', packedBy: null })).toEqual({ pickedByName: null, packedByName: null })
  })

  it('Amazon business Prime order: FBM, Business, Prime; no e-mail → no repeat count; no tags, no invoice, no note', async () => {
    const extras = await inside(async () => outboundOrderExtras(await loaded('t-amazon')))
    expect(extras.order).toEqual({ fulfilment: 'FBM', isBusinessOrder: true, isPrime: true, tags: [], fiscalInvoice: null, buyerNote: null, repeatBuyer: null })
  })

  it('buyer note: Shopify only; blank or missing is none', () => {
    expect(shopifyBuyerNote('EBAY', { note: 'Hello' })).toBeNull()
    expect(shopifyBuyerNote('SHOPIFY', { note: '   ' })).toBeNull()
    expect(shopifyBuyerNote('SHOPIFY', null)).toBeNull()
    expect(shopifyBuyerNote('SHOPIFY', { note: 'Gift wrap' })).toEqual({ text: 'Gift wrap', source: 'SHOPIFY_NOTE' })
  })

  it('activity rows: the actor\'s display name, never the e-mail; no user (Nexus, a rule) or an unknown id → null', async () => {
    const extras = await inside(async () => outboundOrderExtras(await loaded('t-main'), { actorIds: ['test-u-picker', 'test-u-packer', 'test-u-gone', null] }))
    expect(extras.activity({ id: 'a1', userId: 'test-u-picker' })).toEqual({ id: 'a1', userId: 'test-u-picker', userName: 'Pia Picker' })
    // No display name: never the e-mail (privacy ruling).
    expect(extras.activity({ id: 'a2', userId: 'test-u-packer' })).toMatchObject({ userName: null })
    expect(extras.activity({ id: 'a3', userId: 'test-u-gone' })).toMatchObject({ userName: null })
    expect(extras.activity({ id: 'a4', userId: null })).toMatchObject({ userName: null })
  })

  it('7 queries, whatever the number of lines and parcels', async () => {
    const order = await loaded('t-main')
    counter.n = 0
    counter.on = true
    try {
      await inside(() => outboundOrderExtras(order))
    } finally {
      counter.on = false
    }
    expect(counter.n).toBe(7)
  })
})

describe('the Orders list', () => {
  it('🔴 the first line has the same variant words: the store first, the legacy bag for the axis it lacks', async () => {
    const { listOrders } = await import('../orders/order-read.service.js')
    const { orders } = await inside(() => listOrders({ search: 'TEST-T-SAME-1' })) as any
    expect(orders.map((o: any) => o.firstItem.variant)).toEqual(['Black · L'])
  })
})

describe('GET /api/fulfillment/outbound/orders/:id', () => {
  let app: FastifyInstance
  beforeAll(async () => {
    app = Fastify()
    app.addHook('preHandler', (request, _reply, done) => {
      ;(request as any).authUser = { id: 'test-user-1' }
      withWorkspace(business, done)
    })
    const { default: fulfillmentRoutes } = await import('../../routes/fulfillment.routes.js')
    await app.register(fulfillmentRoutes, { prefix: '/api' })
    await app.ready()
  }, 180_000)
  afterAll(async () => { await app?.close() })

  it('answers the extras next to the keys it always had', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/fulfillment/outbound/orders/t-main' })
    expect(response.statusCode, response.body).toBe(200)
    const body = response.json()
    expect(body).toMatchObject({
      id: 't-main', channel: 'SHOPIFY', totalPrice: 10,
      fulfilment: 'Shopify', isBusinessOrder: false, isPrime: false,
      tags: [{ name: 'Alpha' }, { name: 'Zeta' }], fiscalInvoice: { invoiceNumber: 'TEST-2026/7' },
      buyerNote: { text: 'Please leave at the back door', source: 'SHOPIFY_NOTE' }, repeatBuyer: { otherOrders: 2 },
      shipTo: expect.anything(), returns: [], orderActivity: [],
    })
    expect(body.items).toEqual([
      expect.objectContaining({ id: 'item-t-main-0', price: 10, title: 'Test jacket', variant: 'Black · L', thumbnailUrl: 'https://img.example.test/p1.jpg', product: expect.objectContaining({ sku: 'TEST-JACKET-L' }) }),
      expect.objectContaining({ id: 'item-t-main-1', title: null, variant: null, thumbnailUrl: null, product: null }),
    ])
    const byId = Object.fromEntries(body.shipments.map((s: any) => [s.id, s]))
    expect(byId['test-ship-1']).toMatchObject({ pickedByName: 'Pia Picker', packedByName: null, activity: [] })
    expect(byId['test-ship-2']).toMatchObject({ pickedByName: null, packedByName: null })
  })

  it('🔴 a parcel in the trash is not a parcel of the order: no "Buy label" for it', async () => {
    await inside(() => database.client.shipment.create({ data: { id: 'test-ship-gone', orderId: 't-main', warehouseId: 'test-wh-1', carrierCode: 'SENDCLOUD', status: 'DRAFT', deletedAt: new Date() } as never }))
    const body = (await app.inject({ method: 'GET', url: '/api/fulfillment/outbound/orders/t-main' })).json()
    expect(body.shipments.map((s: { id: string }) => s.id)).toEqual(['test-ship-1', 'test-ship-2'])
  })

  it('activity[] and orderActivity[] rows carry userName (display name, never an e-mail; Nexus or an unknown id → null)', async () => {
    await inside(async () => {
      const db = database.client
      await db.shipment.create({ data: { id: 'test-ship-3', orderId: 't-ebay', warehouseId: 'test-wh-1', carrierCode: 'MANUAL', status: 'DRAFT' } as never })
      await db.auditLog.create({ data: { entityType: 'Shipment', entityId: 'test-ship-3', action: 'pack', userId: 'test-u-picker', createdAt: new Date('2026-12-09T10:00:00Z') } as never })
      await db.auditLog.create({ data: { entityType: 'Shipment', entityId: 'test-ship-3', action: 'hold', userId: null, createdAt: new Date('2026-12-09T09:00:00Z') } as never })
      await db.auditLog.create({ data: { entityType: 'Order', entityId: 't-ebay', action: 'ship-to-edit', userId: 'test-u-packer', createdAt: new Date('2026-12-09T08:00:00Z') } as never })
      await db.auditLog.create({ data: { entityType: 'Order', entityId: 't-ebay', action: 'ship-to-revert', userId: 'test-u-gone', createdAt: new Date('2026-12-09T07:00:00Z') } as never })
    })
    const body = (await app.inject({ method: 'GET', url: '/api/fulfillment/outbound/orders/t-ebay' })).json()
    const ship = body.shipments.find((x: any) => x.id === 'test-ship-3')
    expect(ship.activity.map((a: any) => [a.action, a.userId, a.userName])).toEqual([['pack', 'test-u-picker', 'Pia Picker'], ['hold', null, null]])
    expect(body.orderActivity.map((a: any) => [a.action, a.userName])).toEqual([['ship-to-edit', null], ['ship-to-revert', null]])
  })

  it('an eBay order says no note; an unknown id is 404', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/fulfillment/outbound/orders/t-ebay' })).json()).toMatchObject({ buyerNote: null, repeatBuyer: { otherOrders: 0 } })
    expect((await app.inject({ method: 'GET', url: '/api/fulfillment/outbound/orders/test-none' })).statusCode).toBe(404)
  })
})

describe('POST /api/orders/:id/notes (keyed; the author is the signed-in person)', () => {
  let app: FastifyInstance
  beforeAll(async () => {
    app = Fastify()
    app.addHook('onRequest', (request, _reply, done) => {
      ;(request as any).authUser = { id: 'test-u-picker', email: 'picker@example.test' }
      withWorkspace(business, done)
    })
    const { registerCommandIdempotency } = await import('../../lib/command-idempotency.js')
    registerCommandIdempotency(app)
    const { ordersRoutes } = await import('../../routes/orders.routes.js')
    await app.register(ordersRoutes)
    await app.ready()
  }, 180_000)
  afterAll(async () => { await app?.close() })

  it('the same Idempotency-Key twice → one note, the first answer replayed; the author is the signed-in person, not the body', async () => {
    const send = () => app.inject({ method: 'POST', url: '/api/orders/t-same-1/notes', headers: { 'idempotency-key': 'test-note-key-1' }, payload: { body: ' Call before ', authorEmail: 'not-me@example.test', authorUserId: 'test-u-packer' } })
    const first = await send()
    const again = await send()
    expect(first.statusCode, first.body).toBe(200)
    expect(again.statusCode).toBe(200)
    expect(again.json().id).toBe(first.json().id)
    expect(first.json()).toMatchObject({ body: 'Call before', authorUserId: 'test-u-picker', authorEmail: 'picker@example.test' })
    expect(await inside(() => database.client.orderNote.count({ where: { orderId: 't-same-1' } }))).toBe(1)
    // A new key is a new note.
    const other = await app.inject({ method: 'POST', url: '/api/orders/t-same-1/notes', headers: { 'idempotency-key': 'test-note-key-2' }, payload: { body: 'Second' } })
    expect(other.json().id).not.toBe(first.json().id)
    expect(await inside(() => database.client.orderNote.count({ where: { orderId: 't-same-1' } }))).toBe(2)
  })
})

describe('POST /api/orders/:id/notes by an API key or by nobody', () => {
  const build = async (who: 'key' | 'key2' | 'nobody') => {
    const app = Fastify()
    app.addHook('onRequest', (request, _reply, done) => {
      const keyId = who === 'key' ? 'test-key-1' : who === 'key2' ? 'test-key-2' : null
      if (keyId) (request as any).apiKey = { id: keyId, label: 'test integration', scopes: [] }
      withWorkspace(keyId ? { ...business, apiKeyId: keyId } : business, done)
    })
    const { registerCommandIdempotency } = await import('../../lib/command-idempotency.js')
    registerCommandIdempotency(app)
    const { ordersRoutes } = await import('../../routes/orders.routes.js')
    await app.register(ordersRoutes)
    await app.ready()
    return app
  }

  it('an API-key caller adds the note with no author (the screen shows "Nexus"); the body cannot name one', async () => {
    const app = await build('key')
    try {
      const res = await app.inject({ method: 'POST', url: '/api/orders/t-same-1/notes', headers: { 'idempotency-key': 'test-note-key-api-1' }, payload: { body: 'From the integration', authorUserId: 'test-u-packer', authorEmail: 'not-me@example.test' } })
      expect(res.statusCode, res.body).toBe(200)
      expect(res.json()).toMatchObject({ body: 'From the integration', authorUserId: null, authorEmail: null })
    } finally { await app.close() }
  }, 180_000)

  it('two API keys of one business sending the same Idempotency-Key: the second never gets the first one\'s stored note', async () => {
    const one = await build('key'); const two = await build('key2')
    try {
      const send = (app: FastifyInstance) => app.inject({ method: 'POST', url: '/api/orders/t-same-1/notes', headers: { 'idempotency-key': 'test-note-key-shared' }, payload: { body: 'Same words' } })
      const first = await send(one)
      expect(first.statusCode, first.body).toBe(200)
      const second = await send(two)
      expect(second.statusCode).not.toBe(200)
      expect(second.body).not.toContain(first.json().id)
    } finally { await one.close(); await two.close() }
  }, 180_000)

  it('GET notes: authorName = the display name, else null (blank name, API key) — never an e-mail', async () => {
    const app = await build('key')
    try {
      await inside(() => database.client.orderNote.create({ data: { orderId: 't-same-1', body: 'By the packer', authorUserId: 'test-u-packer', authorEmail: 'packer@example.test' } as never }))
      const res = await app.inject({ method: 'GET', url: '/api/orders/t-same-1/notes' })
      expect(res.statusCode, res.body).toBe(200)
      const notes = res.json().notes as Array<{ body: string; authorName: string | null }>
      expect(notes.find((n) => n.body === 'Call before')?.authorName).toBe('Pia Picker')
      expect(notes.find((n) => n.body === 'By the packer')?.authorName).toBeNull()
      expect(notes.find((n) => n.body === 'From the integration')?.authorName).toBeNull()
      expect(JSON.stringify(notes.map((n) => n.authorName))).not.toContain('@')
    } finally { await app.close() }
  }, 180_000)

  it('no signed-in user and no API key → 403 forbidden, no note', async () => {
    const app = await build('nobody')
    try {
      const before = await inside(() => database.client.orderNote.count({ where: { orderId: 't-same-1' } }))
      const res = await app.inject({ method: 'POST', url: '/api/orders/t-same-1/notes', headers: { 'idempotency-key': 'test-note-key-none-1' }, payload: { body: 'Nobody' } })
      expect(res.statusCode).toBe(403)
      expect(res.json()).toMatchObject({ code: 'forbidden' })
      expect(await inside(() => database.client.orderNote.count({ where: { orderId: 't-same-1' } }))).toBe(before)
    } finally { await app.close() }
  }, 180_000)
})

describe('Outbound v2 B7 — the order page\'s PATCH / DELETE / Trash writes, keyed, through the real routes', () => {
  let app: FastifyInstance
  const note = () => inside(() => database.client.orderNote.findUnique({ where: { id: 'test-note-b7' } }))
  const line = () => inside(() => database.client.orderItem.findUniqueOrThrow({ where: { id: 'item-t-b7-0' } }))
  const deletedAt = async () => (await inside(() => database.client.order.findUniqueOrThrow({ where: { id: 't-b7' } }))).deletedAt
  beforeAll(async () => {
    await inside(async () => {
      await database.client.order.create({ data: {
        id: 't-b7', channel: 'SHOPIFY', channelOrderId: 'TEST-T-B7', marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '10.00',
        customerName: 'Buyer b7', customerEmail: '', purchaseDate: new Date('2026-12-08T10:00:00Z'), shippingAddress: { countryCode: 'IT' },
        items: { create: [{ id: 'item-t-b7-0', sku: 'TEST-SKU-B7', productId: 'test-p1', quantity: 1, price: '10.00' }] },
      } as never })
      await database.client.orderNote.create({ data: { id: 'test-note-b7', orderId: 't-b7', body: 'Pin me', pinned: false } as never })
    })
    app = Fastify()
    app.addHook('onRequest', (request, _reply, done) => {
      ;(request as any).authUser = { id: 'test-u-picker', email: 'picker@example.test', roleKeys: ['OWNER'], permissionsVersion: 0 }
      withWorkspace(business, done)
    })
    const { registerCommandIdempotency } = await import('../../lib/command-idempotency.js')
    registerCommandIdempotency(app)
    const { ordersRoutes } = await import('../../routes/orders.routes.js')
    await app.register(ordersRoutes)
    const { default: ordersReviewsRoutes } = await import('../../routes/orders-reviews.routes.js')
    await app.register(ordersReviewsRoutes, { prefix: '/api' })
    await app.ready()
  }, 180_000)
  afterAll(async () => { await app?.close() })

  const receipts = () => inside(() => database.client.commandReceipt.count())

  it('a refusal releases the key: Issue invoice without the business identity (400) and a held review request (404) keep no receipt', async () => {
    const before = await receipts()
    const invoice = await app.inject({ method: 'POST', url: '/api/orders/bulk-issue-invoices', payload: { orderIds: ['t-b7'] }, headers: { 'idempotency-key': 'test-invoice-key-1' } })
    expect(invoice.statusCode, invoice.body).toBe(400)
    const review = await app.inject({ method: 'POST', url: '/api/orders/test-none/request-review', payload: {}, headers: { 'idempotency-key': 'test-review-key-1' } })
    expect(review.statusCode, review.body).toBe(404)
    expect(review.json()).toMatchObject({ held: true })
    expect(await receipts()).toBe(before)
  })

  it('VAT: the same key twice writes once (a change made between them stays); another key writes again; no key writes every time', async () => {
    const vat = (rate: number, key?: string) => app.inject({ method: 'PATCH', url: '/api/orders/t-b7/items/item-t-b7-0/vat', payload: { rate }, headers: key ? { 'idempotency-key': key } : {} })
    const first = await vat(10, 'test-vat-key-1')
    expect(first.statusCode, first.body).toBe(200)
    expect(first.json()).toEqual({ id: 'item-t-b7-0', itVatRatePct: 10, itVatNature: null })
    await inside(() => database.client.orderItem.update({ where: { id: 'item-t-b7-0' }, data: { itVatRatePct: 22 } }))
    const resend = await vat(10, 'test-vat-key-1')
    expect(resend.json()).toEqual(first.json())
    expect(Number((await line()).itVatRatePct)).toBe(22)
    expect((await vat(10, 'test-vat-key-2')).statusCode).toBe(200)
    expect(Number((await line()).itVatRatePct)).toBe(10)
    await inside(() => database.client.orderItem.update({ where: { id: 'item-t-b7-0' }, data: { itVatRatePct: 22 } }))
    expect((await vat(10)).statusCode).toBe(200)
    expect(Number((await line()).itVatRatePct)).toBe(10)
  })

  it('note Pin: the same key twice writes once; note Delete: the same key twice answers the first { ok: true }, never a 404', async () => {
    const pin = (key: string) => app.inject({ method: 'PATCH', url: '/api/orders/t-b7/notes/test-note-b7', payload: { pinned: true }, headers: { 'idempotency-key': key } })
    const first = await pin('test-pin-key-1')
    expect(first.statusCode, first.body).toBe(200)
    expect(first.json()).toMatchObject({ id: 'test-note-b7', pinned: true })
    await inside(() => database.client.orderNote.update({ where: { id: 'test-note-b7' }, data: { pinned: false } }))
    expect((await pin('test-pin-key-1')).json()).toEqual(first.json())
    expect((await note())?.pinned).toBe(false)
    expect((await pin('test-pin-key-2')).statusCode).toBe(200)
    expect((await note())?.pinned).toBe(true)

    const remove = (key?: string) => app.inject({ method: 'DELETE', url: '/api/orders/t-b7/notes/test-note-b7', headers: key ? { 'idempotency-key': key } : {} })
    const deleted = await remove('test-delete-key-1')
    expect(deleted.statusCode, deleted.body).toBe(200)
    expect(deleted.json()).toEqual({ ok: true })
    expect(await note()).toBeNull()
    const again = await remove('test-delete-key-1')
    expect(again.statusCode).toBe(200)
    expect(again.json()).toEqual({ ok: true })
    // Without a key, as before: the note is gone, so the route answers 404.
    expect((await remove()).statusCode).toBe(404)
  })

  it('Move to Trash and Restore: the same key twice flips once and replays the counts; no key runs as before', async () => {
    const flip = (path: 'bulk-soft-delete' | 'bulk-restore', key?: string) => app.inject({ method: 'POST', url: `/api/orders/${path}`, payload: { ids: ['t-b7'] }, headers: key ? { 'idempotency-key': key } : {} })
    const trashed = await flip('bulk-soft-delete', 'test-trash-key-1')
    expect(trashed.statusCode, trashed.body).toBe(200)
    expect(trashed.json()).toMatchObject({ ok: true, changed: 1, skipped: 0 })
    expect(await deletedAt()).not.toBeNull()
    await inside(() => database.client.order.update({ where: { id: 't-b7' }, data: { deletedAt: null } }))
    expect((await flip('bulk-soft-delete', 'test-trash-key-1')).json()).toEqual(trashed.json())
    expect(await deletedAt()).toBeNull()
    expect((await flip('bulk-soft-delete')).json()).toMatchObject({ changed: 1 })
    expect(await deletedAt()).not.toBeNull()

    const restored = await flip('bulk-restore', 'test-restore-key-1')
    expect(restored.json()).toMatchObject({ ok: true, changed: 1 })
    await inside(() => database.client.order.update({ where: { id: 't-b7' }, data: { deletedAt: new Date() } }))
    expect((await flip('bulk-restore', 'test-restore-key-1')).json()).toEqual(restored.json())
    expect(await deletedAt()).not.toBeNull()
    expect((await flip('bulk-restore')).json()).toMatchObject({ changed: 1 })
    expect(await deletedAt()).toBeNull()
  })
})

describe('Outbound v2 B7 — every keyed order route exists as registered (method and URL)', () => {
  it('the route plugins register every B7 scope of COMMAND_SCOPE_ROUTES and every METHOD_COMMAND_SCOPE_ROUTES entry', async () => {
    const app = Fastify()
    try {
      const { ordersRoutes } = await import('../../routes/orders.routes.js')
      const { default: ordersReviewsRoutes } = await import('../../routes/orders-reviews.routes.js')
      const { default: fulfillmentRoutes } = await import('../../routes/fulfillment.routes.js')
      await app.register(ordersRoutes)
      await app.register(ordersReviewsRoutes, { prefix: '/api' })
      await app.register(fulfillmentRoutes, { prefix: '/api' })
      // The FBA automation's PUT routes (visual pass B5c) are in METHOD_COMMAND_SCOPE_ROUTES too.
      const { default: fbaAutomationRoutes } = await import('../../routes/fba-automation.routes.js')
      await app.register(fbaAutomationRoutes, { prefix: '/api' })
      // ISR v2 and FBA v3: every other file with a keyed PUT, PATCH or DELETE, registered as index.ts does.
      for (const plugin of [
        await import('../../routes/fba-market-settings.routes.js'),
        await import('../../routes/fba-case-packs.routes.js'),
        await import('../../routes/fba-box-sizes.routes.js'),
        await import('../../routes/fba-proof.routes.js'),
        await import('../../routes/fba-claims.routes.js'),
        await import('../../routes/fba-packing.routes.js'),
        await import('../../routes/replenishment-events.routes.js'),
        await import('../../routes/replenishment-scenarios.routes.js'),
        await import('../../routes/stock.routes.js'),
        await import('../../routes/supply-alerts.routes.js'),
      ]) await app.register(plugin.default, { prefix: '/api' })
      await app.ready()
      const { COMMAND_SCOPE_ROUTES, METHOD_COMMAND_SCOPE_ROUTES } = await import('../../lib/command-idempotency.js')
      const b7Posts = ['/api/orders/:id/request-review', '/api/orders/:id/fattura-pa/dispatch', '/api/orders/bulk-issue-invoices',
        '/api/orders/bulk-soft-delete', '/api/orders/bulk-restore', '/api/fulfillment/shipments/bulk-mark-shipped']
      for (const url of b7Posts) {
        expect(COMMAND_SCOPE_ROUTES, url).toContain(url)
        expect(app.hasRoute({ method: 'POST', url }), `POST ${url}`).toBe(true)
      }
      expect(METHOD_COMMAND_SCOPE_ROUTES.length).toBeGreaterThan(0)
      for (const entry of METHOD_COMMAND_SCOPE_ROUTES) {
        const [method, url] = entry.split(' ') as ['PATCH' | 'DELETE', string]
        expect(app.hasRoute({ method, url }), entry).toBe(true)
      }
    } finally { await app.close() }
  }, 180_000)
})
