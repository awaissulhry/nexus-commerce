/**
 * Stock W2-3 — transfer orders between two own warehouses, through the real routes (`/api/stock/transfer-orders`):
 *   - the whole life: create (DRAFT) → ready (held at the source, the listing drops them) → ship (TRANSFER_OUT, no COGS;
 *     the units are in transit on the line, on no location) → a partial receive (TRANSFER_IN at the destination) →
 *     close `return` (the rest back at the source);
 *   - close `lost` books COGS through TRANSIT_LOST and consumes the cost layers; the source's on hand ends where it was;
 *   - cancel from READY releases the holds; cancel after ship is refused;
 *   - a stale version → 409; not enough available → 409, nothing held; Amazon FBA / Shopify / channel-reserved and the
 *     same warehouse at both ends refused; a duplicate line refused; more than in transit refused; list and paging.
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
const loc = { main: '', second: '', fba: '', shop: '', reserved: '' }
let ebayConnection = ''
let app: FastifyInstance

async function call(method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown): Promise<{ status: number; body: Json }> {
  const response = await app.inject({ method, url, ...(payload === undefined ? {} : { payload: payload as never }) })
  return { status: response.statusCode, body: response.json() }
}
const post = (url: string, payload: unknown = {}) => call('POST', url, payload)
const level = (productId: string, locationId = loc.main) =>
  inside(async () => db().stockLevel.findFirst({ where: { productId, locationId }, select: { quantity: true, reserved: true, available: true } }))
const listingQuantity = (listingId: string) => inside(async () => (await db().channelListing.findUniqueOrThrow({ where: { id: listingId }, select: { quantity: true } })).quantity)
const movements = (productId: string) =>
  inside(() => db().stockMovement.findMany({
    where: { productId, reason: { in: ['TRANSFER_OUT', 'TRANSFER_IN', 'TRANSIT_LOST'] } },
    orderBy: { createdAt: 'asc' },
    select: { reason: true, change: true, locationId: true, cogsCents: true, referenceType: true, fromLocationId: true, toLocationId: true },
  }))
const openHolds = (productId: string) =>
  inside(() => db().stockReservation.findMany({ where: { stockLevel: { productId }, releasedAt: null, consumedAt: null }, select: { reason: true, quantity: true } }))
const layerUnits = async (productId: string) =>
  (await inside(() => db().stockCostLayer.findMany({ where: { productId }, select: { unitsRemaining: true } }))).reduce((sum, l) => sum + l.unitsRemaining, 0)
const events = (transferId: string) =>
  inside(async () => (await db().eventOutbox.findMany({ where: { type: 'inventory.transfer_changed' }, orderBy: { createdAt: 'asc' } }) as Json[])
    .filter((e) => JSON.stringify(e).includes(transferId)).length)

/** A product with `onHand` units at the main warehouse, one FIFO cost layer of `onHand` × 4.00, and an eBay listing that follows. */
async function aProduct(onHand: number) {
  return inside(async () => {
    const tag = randomUUID().slice(0, 8)
    const product = await db().product.create({ data: { sku: `TEST-W23-${tag}`, name: 'Test jacket', basePrice: '10.00', totalStock: onHand, costingMethod: 'FIFO' } as never })
    await db().stockLevel.create({ data: { productId: product.id, locationId: loc.main, quantity: onHand, reserved: 0, available: onHand } })
    const { receiveLayer } = await import('../cost-layers.service.js')
    await receiveLayer({ productId: product.id, locationId: loc.main, unitsReceived: onHand, unitCostCents: 400 })
    const listing = await db().channelListing.create({ data: {
      productId: product.id, channel: 'EBAY', channelConnectionId: ebayConnection, channelMarket: 'EBAY_IT', marketplace: 'IT', region: 'IT',
      price: 10, followMasterPrice: true, quantity: onHand, followMasterQuantity: true, stockBuffer: 0, fulfillmentMethod: 'FBM',
      externalListingId: `TEST-W23-EBAY-${tag}`, listingStatus: 'ACTIVE', isPublished: true,
    } as never })
    return { productId: product.id, listingId: listing.id }
  })
}

async function aDraft(lines: Array<{ productId: string; quantity: number }>, to = loc.second) {
  const created = await post('/api/stock/transfer-orders', { sourceLocationId: loc.main, destinationLocationId: to, lines, reference: 'TEST-W23 pallet', notes: 'TEST' })
  expect(created.status, JSON.stringify(created.body)).toBe(201)
  return created.body.transfer as Json
}

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const warehouse = await db().warehouse.create({ data: { code: 'TEST-W23-WH', name: 'Main', isDefault: true } as never })
    loc.main = (await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-W23-MAIN', name: 'Main warehouse', warehouseId: warehouse.id } })).id
    loc.second = (await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-W23-SECOND', name: 'Second warehouse' } })).id
    loc.fba = (await db().stockLocation.create({ data: { type: 'AMAZON_FBA', code: 'TEST-W23-FBA', name: 'Amazon FBA' } })).id
    loc.shop = (await db().stockLocation.create({ data: { type: 'SHOPIFY_LOCATION', code: 'TEST-W23-SHOP', name: 'Shopify shop' } })).id
    loc.reserved = (await db().stockLocation.create({ data: { type: 'CHANNEL_RESERVED', code: 'TEST-W23-RES', name: 'Channel reserved' } })).id
    ebayConnection = (await db().channelConnection.create({ data: { channelType: 'EBAY', accountLabel: 'TEST-W23-EBAY', isActive: true } })).id
  })
  app = Fastify()
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(business, done) })
  await app.register((await import('../../routes/stock-transfers.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
})

describe('Stock W2-3 — transfer orders', () => {
  it('create → ready → ship → partial receive → close return: holds, movements, in transit and the listing at every step', async () => {
    const a = await aProduct(10)
    const b = await aProduct(5)
    const draft = await aDraft([{ productId: a.productId, quantity: 4 }, { productId: b.productId, quantity: 2 }])
    expect(draft).toMatchObject({ status: 'DRAFT', version: 1, number: expect.stringMatching(/^TR-\d{6}$/), reference: 'TEST-W23 pallet', inTransit: 0 })
    expect(draft.lines).toHaveLength(2)

    // Edit while DRAFT: notes and lines (lines replace all).
    const edited = await call('PATCH', `/api/stock/transfer-orders/${draft.id}`, { version: 1, notes: 'TEST edited', lines: [{ productId: a.productId, quantity: 5 }, { productId: b.productId, quantity: 2 }] })
    expect(edited.status, JSON.stringify(edited.body)).toBe(200)
    expect(edited.body.transfer).toMatchObject({ version: 2, notes: 'TEST edited' })
    const lineA = (edited.body.transfer.lines as Json[]).find((l) => l.productId === a.productId)
    const lineB = (edited.body.transfer.lines as Json[]).find((l) => l.productId === b.productId)
    expect(lineA.quantity).toBe(5)

    const ready = await post(`/api/stock/transfer-orders/${draft.id}/ready`, { version: 2 })
    expect(ready.status, JSON.stringify(ready.body)).toBe(200)
    expect(ready.body.transfer).toMatchObject({ status: 'READY', version: 3, readyAt: expect.any(String) })
    expect(await level(a.productId)).toEqual({ quantity: 10, reserved: 5, available: 5 })
    expect(await openHolds(a.productId)).toEqual([{ reason: 'TRANSFER', quantity: 5 }])
    expect(await listingQuantity(a.listingId)).toBe(5)
    // A READY transfer is no longer edited.
    expect(await call('PATCH', `/api/stock/transfer-orders/${draft.id}`, { notes: 'x' })).toMatchObject({ status: 409, body: { code: 'WRONG_STATUS' } })

    const shipped = await post(`/api/stock/transfer-orders/${draft.id}/ship`, { version: 3 })
    expect(shipped.status, JSON.stringify(shipped.body)).toBe(200)
    expect(shipped.body.transfer).toMatchObject({ status: 'IN_TRANSIT', version: 4, inTransit: 7, shippedAt: expect.any(String) })
    expect(await level(a.productId)).toEqual({ quantity: 5, reserved: 0, available: 5 })
    expect(await level(a.productId, loc.second)).toBeNull() // in transit lives on the line, never on a location
    expect(await openHolds(a.productId)).toEqual([])
    expect(await listingQuantity(a.listingId)).toBe(5)
    expect(await movements(a.productId)).toEqual([
      { reason: 'TRANSFER_OUT', change: -5, locationId: loc.main, cogsCents: null, referenceType: 'StockTransfer', fromLocationId: loc.main, toLocationId: loc.second },
    ])
    expect(await layerUnits(a.productId)).toBe(10) // a move books no COGS and keeps the layers

    // A cancel after the units left is refused; a receive of more than in transit too.
    expect(await post(`/api/stock/transfer-orders/${draft.id}/cancel`)).toMatchObject({ status: 409, body: { code: 'WRONG_STATUS' } })
    expect(await post(`/api/stock/transfer-orders/${draft.id}/receive`, { lines: [{ lineId: lineA.id, quantity: 6 }] }))
      .toMatchObject({ status: 409, body: { code: 'MORE_THAN_IN_TRANSIT', inTransit: 5, asked: 6 } })

    const part = await post(`/api/stock/transfer-orders/${draft.id}/receive`, { version: 4, lines: [{ lineId: lineA.id, quantity: 3 }, { lineId: lineB.id, quantity: 2 }] })
    expect(part.status, JSON.stringify(part.body)).toBe(200)
    expect(part.body.transfer).toMatchObject({ status: 'PARTLY_RECEIVED', version: 5, inTransit: 2 })
    expect(await level(a.productId, loc.second)).toEqual({ quantity: 3, reserved: 0, available: 3 })
    expect(await listingQuantity(a.listingId)).toBe(8)
    // The rest of line A (2) is still in transit: a second receive of 3 is refused.
    expect(await post(`/api/stock/transfer-orders/${draft.id}/receive`, { lines: [{ lineId: lineA.id, quantity: 3 }] }))
      .toMatchObject({ status: 409, body: { code: 'MORE_THAN_IN_TRANSIT', inTransit: 2 } })

    const closed = await post(`/api/stock/transfer-orders/${draft.id}/close`, { version: 5, mode: 'return' })
    expect(closed.status, JSON.stringify(closed.body)).toBe(200)
    expect(closed.body.transfer).toMatchObject({ status: 'CLOSED', version: 6, inTransit: 0, closedAt: expect.any(String) })
    expect(await level(a.productId)).toEqual({ quantity: 7, reserved: 0, available: 7 })
    expect(await level(a.productId, loc.second)).toEqual({ quantity: 3, reserved: 0, available: 3 })
    expect(await listingQuantity(a.listingId)).toBe(10)
    expect((await movements(a.productId)).map((m) => [m.reason, m.change, m.locationId])).toEqual([
      ['TRANSFER_OUT', -5, loc.main], ['TRANSFER_IN', 3, loc.second], ['TRANSFER_IN', 2, loc.main],
    ])
    expect(await layerUnits(a.productId)).toBe(10)
    const lineAfter = (closed.body.transfer.lines as Json[]).find((l) => l.id === lineA.id)
    expect(lineAfter).toMatchObject({ quantityShipped: 5, quantityReceived: 3, quantityLost: 0, inTransit: 0 })
    // One fact per status change: DRAFT, READY, IN_TRANSIT, PARTLY_RECEIVED, CLOSED.
    expect(await events(draft.id)).toBe(5)
    // Read back, and the list (status and location filters, cursor paging).
    expect(await call('GET', `/api/stock/transfer-orders/${draft.id}`)).toMatchObject({ status: 200, body: { transfer: { id: draft.id, status: 'CLOSED' } } })
    const listed = await call('GET', `/api/stock/transfer-orders?status=CLOSED&locationId=${loc.second}`)
    expect(listed.status).toBe(200)
    expect((listed.body.items as Json[]).map((t) => t.id)).toContain(draft.id)
  })

  it('close lost: the rest is written off as TRANSIT_LOST, books COGS and consumes the cost layers; the source ends where it was', async () => {
    const a = await aProduct(10)
    const t = await aDraft([{ productId: a.productId, quantity: 6 }])
    await post(`/api/stock/transfer-orders/${t.id}/ready`)
    await post(`/api/stock/transfer-orders/${t.id}/ship`)
    await post(`/api/stock/transfer-orders/${t.id}/receive`, { lines: [{ lineId: t.lines[0].id, quantity: 4 }] })
    expect(await level(a.productId)).toEqual({ quantity: 4, reserved: 0, available: 4 })

    const closed = await post(`/api/stock/transfer-orders/${t.id}/close`, { mode: 'lost', note: 'TEST pallet missing' })
    expect(closed.status, JSON.stringify(closed.body)).toBe(200)
    expect(closed.body.transfer).toMatchObject({ status: 'CLOSED', inTransit: 0 })
    expect(closed.body.transfer.lines[0]).toMatchObject({ quantityShipped: 6, quantityReceived: 4, quantityLost: 2 })
    expect(await level(a.productId)).toEqual({ quantity: 4, reserved: 0, available: 4 })
    expect(await level(a.productId, loc.second)).toEqual({ quantity: 4, reserved: 0, available: 4 })
    const lost = (await movements(a.productId)).filter((m) => m.reason === 'TRANSIT_LOST')
    expect(lost).toEqual([{ reason: 'TRANSIT_LOST', change: -2, locationId: loc.main, cogsCents: 800, referenceType: 'StockTransfer', fromLocationId: null, toLocationId: null }])
    expect(await layerUnits(a.productId)).toBe(8)
    // A closed transfer is closed: a second close is refused.
    expect(await post(`/api/stock/transfer-orders/${t.id}/close`, { mode: 'lost' })).toMatchObject({ status: 409, body: { code: 'WRONG_STATUS' } })
  })

  it('cancel from READY releases the holds and gives the listing its units back; cancel from DRAFT holds nothing', async () => {
    const a = await aProduct(8)
    const t = await aDraft([{ productId: a.productId, quantity: 3 }])
    await post(`/api/stock/transfer-orders/${t.id}/ready`)
    expect(await level(a.productId)).toEqual({ quantity: 8, reserved: 3, available: 5 })
    expect(await listingQuantity(a.listingId)).toBe(5)
    const cancelled = await post(`/api/stock/transfer-orders/${t.id}/cancel`, { note: 'TEST changed mind' })
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200)
    expect(cancelled.body.transfer).toMatchObject({ status: 'CANCELLED', cancelledAt: expect.any(String) })
    expect(await level(a.productId)).toEqual({ quantity: 8, reserved: 0, available: 8 })
    expect(await openHolds(a.productId)).toEqual([])
    expect(await listingQuantity(a.listingId)).toBe(8)
    expect(await post(`/api/stock/transfer-orders/${t.id}/ship`)).toMatchObject({ status: 409, body: { code: 'WRONG_STATUS' } })

    const d = await aDraft([{ productId: a.productId, quantity: 1 }])
    expect(await post(`/api/stock/transfer-orders/${d.id}/cancel`)).toMatchObject({ status: 200, body: { transfer: { status: 'CANCELLED' } } })
  })

  it('a stale version is refused with 409 and changes nothing', async () => {
    const a = await aProduct(5)
    const t = await aDraft([{ productId: a.productId, quantity: 2 }])
    await call('PATCH', `/api/stock/transfer-orders/${t.id}`, { version: 1, notes: 'TEST v2' })
    const stale = await post(`/api/stock/transfer-orders/${t.id}/ready`, { version: 1 })
    expect(stale).toMatchObject({ status: 409, body: { code: 'STALE_VERSION', version: 2, status: 'DRAFT' } })
    expect(await level(a.productId)).toEqual({ quantity: 5, reserved: 0, available: 5 })
    expect(await post(`/api/stock/transfer-orders/${t.id}/ready`, { version: 'x' })).toMatchObject({ status: 400, body: { code: 'BAD_INPUT' } })
  })

  it('not enough available at the source: 409 at ready, nothing held, still a draft', async () => {
    const a = await aProduct(5)
    const b = await aProduct(5)
    const t = await aDraft([{ productId: b.productId, quantity: 2 }, { productId: a.productId, quantity: 6 }])
    const refused = await post(`/api/stock/transfer-orders/${t.id}/ready`)
    expect(refused).toMatchObject({ status: 409, body: { code: 'INSUFFICIENT_AVAILABLE', productId: a.productId, need: 6, have: 5 } })
    expect(await level(b.productId)).toEqual({ quantity: 5, reserved: 0, available: 5 })
    expect(await openHolds(b.productId)).toEqual([])
    expect(await call('GET', `/api/stock/transfer-orders/${t.id}`)).toMatchObject({ body: { transfer: { status: 'DRAFT', version: 1 } } })
  })

  it('a hold released on the stock page before the ship: the units must still be available, or the ship is refused', async () => {
    const a = await aProduct(5)
    const t = await aDraft([{ productId: a.productId, quantity: 3 }])
    await post(`/api/stock/transfer-orders/${t.id}/ready`)
    const hold = await inside(() => db().stockReservation.findFirstOrThrow({ where: { stockLevel: { productId: a.productId }, reason: 'TRANSFER', releasedAt: null } }))
    const { releaseReservation, reserveStock } = await import('../stock-level.service.js')
    await inside(() => releaseReservation(hold.id, { actor: 'TEST' }))
    await inside(() => reserveStock({ productId: a.productId, locationId: loc.main, quantity: 4, reason: 'MANUAL_HOLD', actor: 'TEST' }))
    expect(await post(`/api/stock/transfer-orders/${t.id}/ship`)).toMatchObject({ status: 409, body: { code: 'INSUFFICIENT_AVAILABLE', need: 3, have: 1 } })
    expect(await level(a.productId)).toEqual({ quantity: 5, reserved: 4, available: 1 })
    expect(await movements(a.productId)).toEqual([])
  })

  it('own warehouses only: Amazon FBA, Shopify and channel-reserved locations refused at either end, and the same warehouse twice', async () => {
    const a = await aProduct(5)
    const lines = [{ productId: a.productId, quantity: 1 }]
    for (const other of [loc.fba, loc.shop]) {
      expect(await post('/api/stock/transfer-orders', { sourceLocationId: loc.main, destinationLocationId: other, lines })).toMatchObject({ status: 409, body: { code: 'PROTECTED_LOCATION' } })
      expect(await post('/api/stock/transfer-orders', { sourceLocationId: other, destinationLocationId: loc.main, lines })).toMatchObject({ status: 409, body: { code: 'PROTECTED_LOCATION' } })
    }
    expect(await post('/api/stock/transfer-orders', { sourceLocationId: loc.main, destinationLocationId: loc.reserved, lines })).toMatchObject({ status: 409, body: { code: 'NOT_OWN_WAREHOUSE' } })
    expect(await post('/api/stock/transfer-orders', { sourceLocationId: loc.main, destinationLocationId: loc.main, lines })).toMatchObject({ status: 400, body: { code: 'SAME_LOCATION' } })
    const t = await aDraft(lines)
    expect(await call('PATCH', `/api/stock/transfer-orders/${t.id}`, { destinationLocationId: loc.fba })).toMatchObject({ status: 409, body: { code: 'PROTECTED_LOCATION' } })
  })

  it('bad lines: a duplicate product, no lines, a bad quantity, an unknown product; receive of an unknown line', async () => {
    const a = await aProduct(5)
    const base = { sourceLocationId: loc.main, destinationLocationId: loc.second }
    expect(await post('/api/stock/transfer-orders', { ...base, lines: [{ productId: a.productId, quantity: 1 }, { productId: a.productId, quantity: 2 }] }))
      .toMatchObject({ status: 400, body: { code: 'DUPLICATE_LINE', productId: a.productId } })
    expect(await post('/api/stock/transfer-orders', { ...base, lines: [] })).toMatchObject({ status: 400, body: { code: 'NO_LINES' } })
    expect(await post('/api/stock/transfer-orders', { ...base, lines: [{ productId: a.productId, quantity: 0 }] })).toMatchObject({ status: 400, body: { code: 'BAD_QUANTITY' } })
    expect(await post('/api/stock/transfer-orders', { ...base, lines: [{ productId: 'nope', quantity: 1 }] })).toMatchObject({ status: 400, body: { code: 'UNKNOWN_PRODUCT' } })
    const t = await aDraft([{ productId: a.productId, quantity: 1 }])
    expect(await call('PATCH', `/api/stock/transfer-orders/${t.id}`, { lines: [{ productId: a.productId, quantity: 1 }, { productId: a.productId, quantity: 1 }] }))
      .toMatchObject({ status: 400, body: { code: 'DUPLICATE_LINE' } })
    await post(`/api/stock/transfer-orders/${t.id}/ready`)
    await post(`/api/stock/transfer-orders/${t.id}/ship`)
    expect(await post(`/api/stock/transfer-orders/${t.id}/receive`, { lines: [{ lineId: 'nope', quantity: 1 }] })).toMatchObject({ status: 400, body: { code: 'UNKNOWN_LINE' } })
    expect(await post(`/api/stock/transfer-orders/${t.id}/close`, { mode: 'gone' })).toMatchObject({ status: 400, body: { code: 'BAD_MODE' } })
    expect(await post(`/api/stock/transfer-orders/${t.id}/receive`, { lines: [{ lineId: t.lines[0].id, quantity: 1 }] })).toMatchObject({ status: 200, body: { transfer: { status: 'RECEIVED' } } })
    expect(await post(`/api/stock/transfer-orders/${t.id}/close`, { mode: 'return' })).toMatchObject({ status: 409, body: { code: 'WRONG_STATUS' } })
    expect(await call('GET', '/api/stock/transfer-orders/nope')).toMatchObject({ status: 404, body: { code: 'NOT_FOUND' } })
  })

  it('each line names its product (sku, title, variant, photo) on create, list, detail and after receive', async () => {
    const variant = await aProduct(5)
    const plain = await aProduct(5)
    const { sku, parentPhoto } = await inside(async () => {
      const parent = await db().product.create({ data: { sku: `TEST-W23-P-${randomUUID().slice(0, 8)}`, name: 'Test parent jacket', basePrice: '10.00' } as never })
      const child = await db().product.update({ where: { id: variant.productId }, data: { parentId: parent.id, variantAttributes: { Size: 'M', Color: 'Black' } } as never, select: { sku: true } })
      const url = 'https://img.test/w23-parent.jpg'
      await db().productImage.create({ data: { productId: parent.id, url, type: 'MAIN', sortOrder: 0 } as never })
      return { sku: child.sku, parentPhoto: url }
    })
    const plainSku = await inside(async () => (await db().product.findUniqueOrThrow({ where: { id: plain.productId }, select: { sku: true } })).sku)
    const expected = { sku, title: 'Test jacket', variant: 'Black · M', thumbnailUrl: parentPhoto }
    const expectedPlain = { sku: plainSku, title: 'Test jacket', variant: null, thumbnailUrl: null }
    const productOfLine = (transfer: Json, productId: string) => (transfer.lines as Json[]).find((l) => l.productId === productId)?.product

    const draft = await aDraft([{ productId: variant.productId, quantity: 2 }, { productId: plain.productId, quantity: 1 }])
    expect(productOfLine(draft, variant.productId)).toEqual(expected)
    expect(productOfLine(draft, plain.productId)).toEqual(expectedPlain)

    const detail = await call('GET', `/api/stock/transfer-orders/${draft.id}`)
    expect(productOfLine(detail.body.transfer, variant.productId)).toEqual(expected)

    const list = await call('GET', '/api/stock/transfer-orders?status=DRAFT&limit=200')
    const listed = (list.body.items as Json[]).find((t) => t.id === draft.id)
    expect(productOfLine(listed, variant.productId)).toEqual(expected)
    expect(productOfLine(listed, plain.productId)).toEqual(expectedPlain)

    expect((await post(`/api/stock/transfer-orders/${draft.id}/ready`)).status).toBe(200)
    expect((await post(`/api/stock/transfer-orders/${draft.id}/ship`)).status).toBe(200)
    const lineId = (draft.lines as Json[]).find((l) => l.productId === variant.productId).id
    const received = await post(`/api/stock/transfer-orders/${draft.id}/receive`, { lines: [{ lineId, quantity: 2 }] })
    expect(received.status, JSON.stringify(received.body)).toBe(200)
    const line = (received.body.transfer.lines as Json[]).find((l) => l.id === lineId)
    expect(line).toMatchObject({ quantityReceived: 2, inTransit: 0, product: expected })
  })

  it('the list pages newest first with a cursor', async () => {
    const a = await aProduct(5)
    const made = [await aDraft([{ productId: a.productId, quantity: 1 }]), await aDraft([{ productId: a.productId, quantity: 1 }]), await aDraft([{ productId: a.productId, quantity: 1 }])]
    const first = await call('GET', '/api/stock/transfer-orders?status=DRAFT&limit=2')
    expect(first.status).toBe(200)
    expect(first.body.items).toHaveLength(2)
    expect(first.body.nextCursor).toBe(first.body.items[1].id)
    const second = await call('GET', `/api/stock/transfer-orders?status=DRAFT&limit=2&cursor=${first.body.nextCursor}`)
    const seen = [...first.body.items, ...second.body.items].map((t: Json) => t.id)
    expect(new Set(seen).size).toBe(seen.length)
    for (const t of made) expect(seen.includes(t.id) || second.body.nextCursor !== null).toBe(true)
    expect(await call('GET', '/api/stock/transfer-orders?status=NOPE')).toMatchObject({ status: 400, body: { code: 'BAD_INPUT' } })
  })

  it('every transfer command honours an Idempotency-Key (COMMAND_SCOPES)', async () => {
    const { COMMAND_SCOPE_ROUTES } = await import('../../lib/command-idempotency.js')
    expect(COMMAND_SCOPE_ROUTES).toEqual(expect.arrayContaining([
      '/api/stock/transfer-orders', '/api/stock/transfer-orders/:id/ready', '/api/stock/transfer-orders/:id/ship',
      '/api/stock/transfer-orders/:id/receive', '/api/stock/transfer-orders/:id/close', '/api/stock/transfer-orders/:id/cancel',
    ]))
  })
})
