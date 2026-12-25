/**
 * Stock W2-1 — non-sellable holds (QUARANTINE / DAMAGED / QC_HOLD) on the existing hold model, through the real routes
 * (`POST /api/stock/holds`, `/holds/:id/release`, `/holds/:id/write-off`):
 *   - a hold keeps the units on hand, takes them out of available, and the following listing drops them in the same
 *     transaction (read straight after the call: nothing runs after the commit here, the queue is mocked);
 *   - a partial release frees N units and keeps the rest held (same reason), the listing follows;
 *   - a write-off of held units books COGS through WRITE_OFF and consumes the cost layers; the rest stays held;
 *   - Amazon FBA and Shopify locations are refused; write-off only from a non-sellable hold; bad input.
 *
 * Real SQL (PGlite with the production schema); the real route plugin in a Fastify app.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return {
    default: new Proxy({}, {
      get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property),
    }),
  }
})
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
vi.mock('../product-read-cache.service.js', () => ({ productReadCacheService: { refresh: vi.fn(async () => undefined), refreshMany: vi.fn(async () => undefined), refreshInTransaction: vi.fn(async () => undefined) } }))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client

type Json = any
const loc = { main: '', fba: '', shop: '' }
let ebayConnection = ''
let app: FastifyInstance

async function post(url: string, payload: unknown = {}): Promise<{ status: number; body: Json }> {
  const response = await app.inject({ method: 'POST', url, payload: payload as never })
  return { status: response.statusCode, body: response.json() }
}
const level = (productId: string) => inside(async () => db().stockLevel.findFirstOrThrow({ where: { productId, locationId: loc.main }, select: { quantity: true, reserved: true, available: true } }))
const listingQuantity = (listingId: string) => inside(async () => (await db().channelListing.findUniqueOrThrow({ where: { id: listingId }, select: { quantity: true } })).quantity)
const holdOf = (id: string) => inside(async () => db().stockReservation.findUniqueOrThrow({ where: { id } }))

/** A product with `onHand` units at the main warehouse, one FIFO cost layer of `onHand` × 4.00, and an eBay listing that follows. */
async function aProduct(onHand: number) {
  return inside(async () => {
    const tag = randomUUID().slice(0, 8)
    const product = await db().product.create({ data: { sku: `TEST-W21-${tag}`, name: 'Test jacket', basePrice: '10.00', totalStock: onHand, costingMethod: 'FIFO' } as never })
    await db().stockLevel.create({ data: { productId: product.id, locationId: loc.main, quantity: onHand, reserved: 0, available: onHand } })
    const { receiveLayer } = await import('../cost-layers.service.js')
    await receiveLayer({ productId: product.id, locationId: loc.main, unitsReceived: onHand, unitCostCents: 400 })
    const listing = await db().channelListing.create({ data: {
      productId: product.id, channel: 'EBAY', channelConnectionId: ebayConnection, channelMarket: 'EBAY_IT', marketplace: 'IT', region: 'IT',
      price: 10, followMasterPrice: true, quantity: onHand, followMasterQuantity: true, stockBuffer: 0, fulfillmentMethod: 'FBM',
      externalListingId: `TEST-W21-EBAY-${tag}`, listingStatus: 'ACTIVE', isPublished: true,
    } as never })
    return { productId: product.id, listingId: listing.id }
  })
}

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const warehouse = await db().warehouse.create({ data: { code: 'TEST-W21-WH', name: 'Main', isDefault: true } as never })
    loc.main = (await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-W21-MAIN', name: 'Main warehouse', warehouseId: warehouse.id } })).id
    loc.fba = (await db().stockLocation.create({ data: { type: 'AMAZON_FBA', code: 'TEST-W21-FBA', name: 'Amazon FBA' } })).id
    loc.shop = (await db().stockLocation.create({ data: { type: 'SHOPIFY_LOCATION', code: 'TEST-W21-SHOP', name: 'Shopify shop' } })).id
    ebayConnection = (await db().channelConnection.create({ data: { channelType: 'EBAY', accountLabel: 'TEST-W21-EBAY', isActive: true } })).id
  })
  app = Fastify()
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(business, done) })
  await app.register((await import('../../routes/stock-holds.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
})

describe('Stock W2-1 — non-sellable holds', () => {
  it('a QUARANTINE hold: on hand stays, available drops, the listing drops in the same transaction', async () => {
    const p = await aProduct(10)
    const held = await post('/api/stock/holds', { productId: p.productId, locationId: loc.main, quantity: 3, reason: 'QUARANTINE', note: 'TEST water damage?' })
    expect(held.status, JSON.stringify(held.body)).toBe(201)
    expect(held.body).toMatchObject({ ok: true, reservation: { quantity: 3, reason: 'QUARANTINE', kind: 'HARD', releasedAt: null, consumedAt: null } })
    expect(await level(p.productId)).toEqual({ quantity: 10, reserved: 3, available: 7 })
    expect(await listingQuantity(p.listingId)).toBe(7)
    // Never swept: the expiry is far away (the sweep releases PENDING_ORDER only).
    expect(new Date(held.body.reservation.expiresAt).getTime()).toBeGreaterThan(Date.now() + 300 * 24 * 3600_000)
    const created = await inside(() => db().stockMovement.findFirstOrThrow({ where: { reservationId: held.body.reservation.id, reason: 'RESERVATION_CREATED' } }))
    expect(created).toMatchObject({ change: 0, notes: 'Reserved 3 for QUARANTINE · TEST water damage?' })
  })

  it('a partial release frees N units; the rest stays held with the same reason; the listing follows', async () => {
    const p = await aProduct(10)
    const held = await post('/api/stock/holds', { productId: p.productId, locationId: loc.main, quantity: 3, reason: 'QC_HOLD' })
    const id = held.body.reservation.id as string
    expect(await post(`/api/stock/holds/${id}/release`, { quantity: 4 })).toMatchObject({ status: 400, body: { code: 'BAD_QUANTITY' } })

    const part = await post(`/api/stock/holds/${id}/release`, { quantity: 1, note: 'TEST passed QC' })
    expect(part.status, JSON.stringify(part.body)).toBe(200)
    expect(part.body).toMatchObject({ ok: true, releasedUnits: 1, released: { id }, remaining: { quantity: 2, reason: 'QC_HOLD', kind: 'HARD', releasedAt: null } })
    expect((await holdOf(id)).releasedAt).not.toBeNull()
    expect(await level(p.productId)).toEqual({ quantity: 10, reserved: 2, available: 8 })
    expect(await listingQuantity(p.listingId)).toBe(8)
    // A settled hold answers 409, and the rest is released whole without a quantity.
    expect(await post(`/api/stock/holds/${id}/release`, { quantity: 1 })).toMatchObject({ status: 409, body: { code: 'ALREADY_SETTLED' } })
    const rest = await post(`/api/stock/holds/${part.body.remaining.id}/release`)
    expect(rest).toMatchObject({ status: 200, body: { releasedUnits: 2, remaining: null } })
    expect(await level(p.productId)).toEqual({ quantity: 10, reserved: 0, available: 10 })
    expect(await listingQuantity(p.listingId)).toBe(10)
  })

  it('a write-off of held units books COGS through WRITE_OFF and consumes the cost layers; the rest stays held', async () => {
    const p = await aProduct(10)
    const held = await post('/api/stock/holds', { productId: p.productId, locationId: loc.main, quantity: 3, reason: 'DAMAGED' })
    const id = held.body.reservation.id as string
    const out = await post(`/api/stock/holds/${id}/write-off`, { quantity: 2, note: 'TEST torn' })
    expect(out.status, JSON.stringify(out.body)).toBe(200)
    expect(out.body).toMatchObject({ ok: true, writtenOffUnits: 2, writtenOff: { id, quantity: 2 }, remaining: { quantity: 1, reason: 'DAMAGED' } })
    expect((await holdOf(id)).consumedAt).not.toBeNull()
    expect(await level(p.productId)).toEqual({ quantity: 8, reserved: 1, available: 7 })
    expect(await listingQuantity(p.listingId)).toBe(7)
    const writeOffs = await inside(() => db().stockMovement.findMany({ where: { productId: p.productId, reason: 'WRITE_OFF' }, select: { change: true, cogsCents: true, locationId: true, notes: true, reservationId: true } }))
    expect(writeOffs).toEqual([{ change: -2, cogsCents: 800, locationId: loc.main, notes: 'Held units written off · TEST torn', reservationId: id }])
    const layers = await inside(() => db().stockCostLayer.findMany({ where: { productId: p.productId }, select: { unitsRemaining: true } }))
    expect(layers).toEqual([{ unitsRemaining: 8 }])
    // Once settled, a second write-off of the same hold writes nothing.
    expect(await post(`/api/stock/holds/${id}/write-off`, { quantity: 1 })).toMatchObject({ status: 409, body: { code: 'ALREADY_SETTLED' } })
    // No quantity: all of the hold.
    expect(await post(`/api/stock/holds/${out.body.remaining.id}/write-off`)).toMatchObject({ status: 200, body: { writtenOffUnits: 1, remaining: null } })
    expect(await level(p.productId)).toEqual({ quantity: 7, reserved: 0, available: 7 })
  })

  it('Amazon FBA and Shopify locations are refused; nothing is written', async () => {
    const p = await aProduct(5)
    for (const locationId of [loc.fba, loc.shop]) {
      const out = await post('/api/stock/holds', { productId: p.productId, locationId, quantity: 1, reason: 'QUARANTINE' })
      expect(out).toMatchObject({ status: 409, body: { ok: false, code: 'PROTECTED_LOCATION' } })
    }
    expect(await inside(() => db().stockReservation.count({ where: { stockLevel: { productId: p.productId } } }))).toBe(0)
    expect(await level(p.productId)).toEqual({ quantity: 5, reserved: 0, available: 5 })
  })

  it('write-off only from a non-sellable hold; more than available; bad reason and input', async () => {
    const p = await aProduct(5)
    const manual = await post('/api/stock/holds', { productId: p.productId, locationId: loc.main, quantity: 2, reason: 'MANUAL_HOLD' })
    expect(manual.status).toBe(201)
    expect(await post(`/api/stock/holds/${manual.body.reservation.id}/write-off`)).toMatchObject({ status: 409, body: { code: 'NOT_NON_SELLABLE' } })
    expect(await level(p.productId)).toEqual({ quantity: 5, reserved: 2, available: 3 })
    expect(await post('/api/stock/holds', { productId: p.productId, locationId: loc.main, quantity: 4, reason: 'DAMAGED' }))
      .toMatchObject({ status: 409, body: { code: 'INSUFFICIENT_AVAILABLE', need: 4, have: 3 } })
    expect(await post('/api/stock/holds', { productId: p.productId, locationId: loc.main, quantity: 1, reason: 'OPEN_ORDER' })).toMatchObject({ status: 400, body: { code: 'BAD_REASON' } })
    expect(await post('/api/stock/holds', { productId: p.productId, locationId: loc.main, quantity: 1.5, reason: 'DAMAGED' })).toMatchObject({ status: 400, body: { code: 'BAD_QUANTITY' } })
    expect(await post('/api/stock/holds', { locationId: loc.main, quantity: 1, reason: 'DAMAGED' })).toMatchObject({ status: 400, body: { code: 'MISSING_FIELDS' } })
    expect(await post('/api/stock/holds/nope/write-off')).toMatchObject({ status: 404, body: { code: 'NOT_FOUND' } })
  })

  it('a hold by hand or for a promotion stays until a person releases it: without an end it is not over after a day', async () => {
    const p = await aProduct(5)
    for (const reason of ['MANUAL_HOLD', 'PROMOTION']) {
      const held = await post('/api/stock/holds', { productId: p.productId, locationId: loc.main, quantity: 1, reason })
      expect(held.status, JSON.stringify(held.body)).toBe(201)
      expect(new Date(held.body.reservation.expiresAt).getTime()).toBeGreaterThan(Date.now() + 300 * 24 * 3600_000)
    }
    // An end the person typed is kept.
    const { placeHold } = await import('./stock-hold.service.js')
    const short = await inside(() => placeHold({ productId: p.productId, locationId: loc.main, quantity: 1, reason: 'MANUAL_HOLD', ttlMs: 3600_000, actor: 'test' }))
    expect(short.expiresAt.getTime()).toBeLessThan(Date.now() + 2 * 3600_000)
  })

  it('a hold for an order: found by the number on the order, kept until the order ships (the sweep never takes it after a day)', async () => {
    const { placeHold } = await import('./stock-hold.service.js')
    const { sweepExpiredReservations } = await import('../stock-level.service.js')
    const p = await aProduct(6)
    const order = (over: object) => inside(() => db().order.create({ data: { channel: 'EBAY', marketplace: 'IT', status: 'PENDING', totalPrice: '10', customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: {}, purchaseDate: new Date(), ...over } as never }))
    const open = await order({ channelOrderId: 'TEST-W21-100' })
    const shop = await order({ channel: 'SHOPIFY', channelOrderId: '9900000099', shopifyMetadata: { name: '#1599' } })
    await order({ channelOrderId: 'TEST-W21-101', status: 'SHIPPED' })
    const hold = (orderId: string) => inside(() => placeHold({ productId: p.productId, locationId: loc.main, quantity: 1, reason: 'PENDING_ORDER', orderId, actor: 'test' }))

    for (const [typed, id] of [['test-w21-100', open.id], ['#1599', shop.id], ['1599', shop.id], [open.id, open.id]] as const) expect((await hold(typed)).orderId, typed).toBe(id)
    await expect(hold('TEST-NOBODY')).rejects.toMatchObject({ code: 'ORDER_NOT_FOUND', status: 404 })
    await expect(hold('TEST-W21-101')).rejects.toMatchObject({ code: 'ORDER_CLOSED', status: 409 })
    expect(await level(p.productId)).toEqual({ quantity: 6, reserved: 4, available: 2 })

    const later = Date.now() + 26 * 3600_000
    vi.useFakeTimers({ now: later, toFake: ['Date'] })
    // The hold of one hour that the test before made by hand has ended by now, and it alone goes (since 2026-12-25); an order's never does.
    try { expect(await inside(() => sweepExpiredReservations())).toBe(1) } finally { vi.useRealTimers() }
    expect(await level(p.productId)).toEqual({ quantity: 6, reserved: 4, available: 2 })
  })

  it('every hold command honours an Idempotency-Key (COMMAND_SCOPES)', async () => {
    const { COMMAND_SCOPE_ROUTES } = await import('../../lib/command-idempotency.js')
    expect(COMMAND_SCOPE_ROUTES).toEqual(expect.arrayContaining(['/api/stock/holds', '/api/stock/holds/:id/release', '/api/stock/holds/:id/write-off']))
  })
})
