/**
 * Outbound T5 — the Ship queue's tabs on the server, through the real route plugin on real SQL (PGlite, production
 * schema and policies): GET /fulfillment/outbound/pending-orders?tab=ready|waiting|held|snoozed with counts.tabs and
 * per-order stockState; POST /fulfillment/outbound/orders/hold|release|snooze|wake by order id. No `tab` keeps the
 * legacy answer (fulfillment-read-parity holds it byte for byte). Invented ids, names and dates only.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({
  default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }),
}))
vi.mock('../lib/queue.js', () => {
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
vi.mock('../services/advertising/ads-cache.js', () => ({
  cached: async (_key: string, _ttl: number, work: () => Promise<unknown>) => work(),
  peekCached: async () => undefined,
  putCached: () => undefined,
  flushAdsCache: async () => undefined,
}))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const NOW = new Date(Date.UTC(2026, 3, 10, 12))
const hours = (h: number) => new Date(NOW.getTime() + h * 3_600_000)
const USER = 'test-user-1'

/**
 * Stock: p1 has ONE unit free at the own warehouse (plus 5 at FBA and 5 at a Shopify location, which never count);
 * p2 has 2 units, both held by order t-c. Orders (ship-by order): t-a (p1), t-b (p1, later), t-c (2×p2, holds both),
 * t-d (p2, nothing free), t-e (a line with no product), t-f (p3, snoozed), t-g (shipment ON_HOLD),
 * t-h (shipment DRAFT), t-i (EBAY, p3 in stock).
 */
async function seed() {
  const db = database.client
  await inside(async () => {
    await db.warehouse.create({ data: { id: 'test-wh-1', code: 'TEST-WH', name: 'Test warehouse', isDefault: true, addressLine1: 'Via Magazzino 1', city: 'Testville', postalCode: '00000', country: 'IT' } as never })
    const wh = (await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-LOC-WH', name: 'Own warehouse' } })).id
    const fba = (await db.stockLocation.create({ data: { type: 'AMAZON_FBA', code: 'TEST-LOC-FBA', name: 'Amazon FBA' } })).id
    const shop = (await db.stockLocation.create({ data: { type: 'SHOPIFY_LOCATION', code: 'TEST-LOC-SHOP', name: 'Shopify location' } })).id
    for (const id of ['test-p1', 'test-p2', 'test-p3']) {
      await db.product.create({ data: { id, sku: id.toUpperCase(), name: id, basePrice: '10.00', totalStock: 0 } as never })
    }
    const level = (id: string, locationId: string, productId: string, quantity: number, reserved = 0) =>
      db.stockLevel.create({ data: { id, locationId, productId, quantity, reserved, available: quantity - reserved } })
    await level('test-sl-p1-wh', wh, 'test-p1', 1)
    await level('test-sl-p1-fba', fba, 'test-p1', 5)
    await level('test-sl-p1-shop', shop, 'test-p1', 5)
    await level('test-sl-p2-wh', wh, 'test-p2', 2, 2)
    await level('test-sl-p3-wh', wh, 'test-p3', 10)

    const orders: Array<[string, Record<string, unknown>, Array<[string | null, number]>]> = [
      ['t-a', { channel: 'SHOPIFY', shipByDate: hours(2) }, [['test-p1', 1]]],
      ['t-b', { channel: 'SHOPIFY', shipByDate: hours(30) }, [['test-p1', 1]]],
      ['t-c', { channel: 'SHOPIFY', shipByDate: hours(-3) }, [['test-p2', 2]]],
      ['t-d', { channel: 'SHOPIFY', shipByDate: hours(-1) }, [['test-p2', 1]]],
      ['t-e', { channel: 'SHOPIFY', shipByDate: hours(5) }, [[null, 1]]],
      ['t-f', { channel: 'SHOPIFY', shipByDate: hours(3), shipSnoozedUntil: hours(4), shipSnoozedBy: 'test-user-0' }, [['test-p3', 1]]],
      ['t-g', { channel: 'SHOPIFY', shipByDate: hours(6) }, [['test-p3', 1]]],
      ['t-h', { channel: 'SHOPIFY', shipByDate: hours(7) }, [['test-p3', 1]]],
      ['t-i', { channel: 'EBAY', shipByDate: hours(8) }, [['test-p3', 1]]],
    ]
    for (const [id, data, lines] of orders) {
      await db.order.create({ data: {
        id, channelOrderId: `TEST-${id.toUpperCase()}`, marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '10.00',
        customerName: `Buyer ${id}`, customerEmail: `${id}@example.test`, purchaseDate: hours(-48), shippingAddress: { countryCode: 'IT' }, ...data,
        items: { create: lines.map(([productId, quantity], n) => ({ id: `item-${id}-${n}`, sku: `TEST-SKU-${id}-${n}`, productId, quantity, price: '10.00' })) },
      } as never })
    }
    await db.stockReservation.create({ data: { stockLevelId: 'test-sl-p2-wh', orderId: 't-c', quantity: 2, reason: 'PENDING_ORDER', kind: 'HARD', expiresAt: hours(100) } })
    await db.shipment.create({ data: { id: 'test-ship-g', orderId: 't-g', warehouseId: 'test-wh-1', carrierCode: 'MANUAL', status: 'ON_HOLD', heldAt: hours(-1), heldReason: 'Address check' } as never })
    await db.shipment.create({ data: { id: 'test-ship-h', orderId: 't-h', warehouseId: 'test-wh-1', carrierCode: 'MANUAL', status: 'DRAFT' } as never })
  })
}

describe('Outbound T5 — Ship queue tabs on the server', () => {
  let app: FastifyInstance
  let signedIn = true
  const get = async (url: string) => {
    const response = await app.inject({ method: 'GET', url: `/api${url}` })
    return { status: response.statusCode, body: JSON.parse(response.body) }
  }
  const post = async (url: string, payload: unknown) => {
    const response = await app.inject({ method: 'POST', url: `/api${url}`, payload: payload as any })
    return { status: response.statusCode, body: JSON.parse(response.body) }
  }
  const ids = (body: any) => body.items.map((o: any) => o.id)
  const shipmentStatus = (id: string) => inside(async () => (await database.client.shipment.findUnique({ where: { id } }))?.status)

  beforeAll(async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
    database = await formulaDatabase()
    await seed()
    app = Fastify()
    app.addHook('preHandler', (request, _reply, done) => {
      if (signedIn) (request as any).authUser = { id: USER }
      withWorkspace(business, done)
    })
    const { default: fulfillmentRoutes } = await import('./fulfillment.routes.js')
    await app.register(fulfillmentRoutes, { prefix: '/api' })
    await app.ready()
  }, 180_000)

  afterAll(async () => {
    vi.useRealTimers()
    await app?.close()
    await database?.close()
  })

  it('ready: covered by own holds or warehouse stock, in ship-by order; FBA and Shopify stock never count', async () => {
    const { status, body } = await get('/fulfillment/outbound/pending-orders?tab=ready')
    expect(status).toBe(200)
    expect(body.tab).toBe('ready')
    expect(ids(body)).toEqual(['t-c', 't-a', 't-i'])
    expect(body.items.every((o: any) => o.stockState === 'READY' && o.shortUnits === 0)).toBe(true)
    expect(body.counts.tabs).toEqual({ ready: 3, waiting: 3, unpaid: 0, held: 1, snoozed: 1 })
    expect(body.total).toBe(3)
  })

  it('waiting: two orders competing for one unit — the later ship-by is short; no free unit; an unlinked line', async () => {
    const { body } = await get('/fulfillment/outbound/pending-orders?tab=waiting')
    expect(ids(body)).toEqual(['t-d', 't-e', 't-b'])
    const by = Object.fromEntries(body.items.map((o: any) => [o.id, o]))
    expect(by['t-b']).toMatchObject({ stockState: 'SHORT', shortUnits: 1, shortLines: [{ productId: 'test-p1', need: 1, have: 0, reason: 'SHORT' }] })
    expect(by['t-d']).toMatchObject({ stockState: 'SHORT', shortUnits: 1 })
    expect(by['t-e']).toMatchObject({ stockState: 'SHORT', shortLines: [{ productId: null, reason: 'UNLINKED' }] })
    // Urgency / channel counts are for the chosen tab.
    expect(body.counts).toMatchObject({ overdue: 1, today: 1, tomorrow: 1, byChannel: { SHOPIFY: 3 } })
  })

  it('held: orders whose shipment is ON_HOLD, with the hold; snoozed: until the time passes', async () => {
    const held = (await get('/fulfillment/outbound/pending-orders?tab=held')).body
    expect(ids(held)).toEqual(['t-g'])
    expect(held.items[0].hold).toMatchObject({ shipmentId: 'test-ship-g', reason: 'Address check' })
    // The held parcel's warehouse code (the On hold rate line: "carrier · TEST-WH").
    expect(held.items[0].hold.warehouseCode).toBe('TEST-WH')
    expect((await get('/fulfillment/outbound/pending-orders?tab=hold')).body.tab).toBe('held')
    const snoozed = (await get('/fulfillment/outbound/pending-orders?tab=snoozed')).body
    expect(ids(snoozed)).toEqual(['t-f'])
    expect(snoozed.items[0]).toMatchObject({ snoozedBy: 'test-user-0', stockState: 'READY' })
  })

  it('filters apply to the tab and to counts.tabs; an unknown tab is ready', async () => {
    const { body } = await get('/fulfillment/outbound/pending-orders?tab=nonsense&channel=EBAY')
    expect(body.tab).toBe('ready')
    expect(ids(body)).toEqual(['t-i'])
    expect(body.counts.tabs).toEqual({ ready: 1, waiting: 0, unpaid: 0, held: 0, snoozed: 0 })
  })

  it('Outbound v2 — every line carries title · variant · photo, every order its tags; amazonMetadata never leaves', async () => {
    await inside(async () => {
      await database.client.product.update({ where: { id: 'test-p1' }, data: { name: 'Test jacket', variantAttributes: { Size: 'M', Color: 'Black' } } as never })
      await database.client.productImage.create({ data: { productId: 'test-p1', url: 'https://img.example.test/p1.jpg', type: 'MAIN', isPrimary: true } as never })
      await database.client.order.update({ where: { id: 't-a' }, data: { amazonMetadata: { IsBusinessOrder: true } } as never })
    })
    const { body } = await get('/fulfillment/outbound/pending-orders?tab=ready')
    const a = body.items.find((o: any) => o.id === 't-a')
    expect(a.items[0]).toMatchObject({ productId: 'test-p1', title: 'Test jacket', variant: 'Black · M', thumbnailUrl: 'https://img.example.test/p1.jpg' })
    expect(a).toMatchObject({ fulfilment: 'Shopify', isBusinessOrder: true })
    expect(body.items.find((o: any) => o.id === 't-i')).toMatchObject({ fulfilment: 'Own warehouse', isBusinessOrder: false })
    expect(body.items.every((o: any) => !('amazonMetadata' in o))).toBe(true)
    const waiting = await get('/fulfillment/outbound/pending-orders?tab=waiting')
    const unlinked = waiting.body.items.find((o: any) => o.id === 't-e')
    expect(unlinked.items[0]).toMatchObject({ productId: null, title: null, variant: null, thumbnailUrl: null })
  })

  it('no tab: the legacy answer — every order without a live shipment, no tab fields', async () => {
    const { body } = await get('/fulfillment/outbound/pending-orders')
    expect(ids(body).sort()).toEqual(['t-a', 't-b', 't-c', 't-d', 't-e', 't-f', 't-i'])
    expect(body.tab).toBeUndefined()
    expect(body.counts.tabs).toBeUndefined()
    expect(body.items[0].stockState).toBeUndefined()
    expect(Object.keys(body)).toEqual(['items', 'total', 'page', 'pageSize', 'totalPages', 'counts'])
  })

  it('snooze moves an order to Snoozed and frees its unit for the next order; wake puts it back', async () => {
    const snooze = await post('/fulfillment/outbound/orders/snooze', { orderIds: ['t-a', 't-g', 'test-missing'], until: hours(5).toISOString() })
    expect(snooze.status).toBe(200)
    expect(snooze.body).toEqual({ snoozed: 2, until: hours(5).toISOString(), skipped: [{ orderId: 'test-missing', reason: 'NOT_FOUND' }] })
    const row = await inside(() => database.client.order.findUnique({ where: { id: 't-a' }, select: { shipSnoozedUntil: true, shipSnoozedBy: true } }))
    expect(row).toEqual({ shipSnoozedUntil: hours(5), shipSnoozedBy: USER })
    let ready = (await get('/fulfillment/outbound/pending-orders?tab=ready')).body
    expect(ids(ready)).toEqual(['t-c', 't-i', 't-b']) // t-b now gets p1's unit
    expect(ids((await get('/fulfillment/outbound/pending-orders?tab=snoozed')).body)).toEqual(['t-a', 't-f'])

    const wake = await post('/fulfillment/outbound/orders/wake', { orderIds: ['t-a', 't-g', 't-b'] })
    expect(wake.body).toEqual({ woken: 2, skipped: [{ orderId: 't-b', reason: 'NOT_SNOOZED' }] })
    ready = (await get('/fulfillment/outbound/pending-orders?tab=ready')).body
    expect(ids(ready)).toEqual(['t-c', 't-a', 't-i'])
  })

  it('snooze refuses a past time, more than 30 days, a missing list; every action needs a signed-in user', async () => {
    expect((await post('/fulfillment/outbound/orders/snooze', { orderIds: ['t-a'], until: hours(-1).toISOString() })).status).toBe(400)
    expect((await post('/fulfillment/outbound/orders/snooze', { orderIds: ['t-a'], until: hours(24 * 31).toISOString() })).status).toBe(400)
    expect((await post('/fulfillment/outbound/orders/snooze', { until: hours(1).toISOString() })).status).toBe(400)
    signedIn = false
    try {
      for (const path of ['snooze', 'wake', 'hold', 'release']) {
        expect((await post(`/fulfillment/outbound/orders/${path}`, { orderIds: ['t-a'], until: hours(1).toISOString() })).status).toBe(403)
      }
    } finally { signedIn = true }
  })

  it('hold by order id moves the live shipment through the state table; an order with no shipment is skipped', async () => {
    const hold = await post('/fulfillment/outbound/orders/hold', { orderIds: ['t-h', 't-a', 't-g'], reason: 'Fraud check' })
    expect(hold.status).toBe(200)
    expect(hold.body).toEqual({
      held: 1, shipments: 1,
      skipped: [
        { orderId: 't-a', reason: 'NO_SHIPMENT', detail: 'It has no shipment yet and is not late: choose until when it waits.' },
        { orderId: 't-g', reason: 'ALREADY_HELD' },
      ],
    })
    expect(await shipmentStatus('test-ship-h')).toBe('ON_HOLD')
    const held = (await get('/fulfillment/outbound/pending-orders?tab=held')).body
    expect(ids(held)).toEqual(['t-g', 't-h'])
    expect(held.counts.tabs.held).toBe(2)

    const release = await post('/fulfillment/outbound/orders/release', { orderIds: ['t-h', 't-g', 't-a'] })
    expect(release.body).toEqual({ released: 2, shipments: 2, undo: ['t-h', 't-g'], skipped: [{ orderId: 't-a', reason: 'NO_SHIPMENT', detail: 'The order has no shipment.' }] })
    expect(await shipmentStatus('test-ship-g')).toBe('DRAFT')
    expect(ids((await get('/fulfillment/outbound/pending-orders?tab=held')).body)).toEqual([])
  })

  it('🔴 On hold holds both kinds: a held parcel, and an order without one that a person holds; the strip counts the same; Release ends both', async () => {
    // t-d is late and has no parcel; t-h has its parcel.
    expect((await post('/fulfillment/outbound/orders/hold', { orderIds: ['t-d', 't-h'], reason: 'Wait for the address' })).body).toEqual({ held: 2, shipments: 1, skipped: [] })
    const held = (await get('/fulfillment/outbound/pending-orders?tab=held')).body
    expect(held.items.map((o: any) => [o.id, o.hold?.shipmentId ?? null, o.hold?.reason ?? null, o.wait?.kind ?? null, o.wait?.reason ?? null])).toEqual([
      ['t-d', null, null, 'UNTIL_RELEASED', 'Wait for the address'], ['t-h', 'test-ship-h', 'Wait for the address', null, null],
    ])
    expect((await get('/fulfillment/outbound/pending-orders?tab=held&search=TEST-T-D')).body.items.map((o: any) => o.id)).toEqual(['t-d'])
    expect((await get('/fulfillment/outbound/pending-orders?tab=held&urgency=OVERDUE')).body).toMatchObject({ total: 1, counts: { overdue: 1, today: 1, byChannel: { SHOPIFY: 2 } } })
    const { outboundPipeline } = await import('../services/fulfillment/outbound-overview.service.js')
    const { nodes, queue } = await inside(() => outboundPipeline(NOW))
    expect([nodes.onHold, queue.held, queue.snoozed, held.counts.tabs.held, held.counts.tabs.snoozed]).toEqual([{ orders: 2, parcels: 0 }, 2, 1, 2, 1])
    expect((await post('/fulfillment/outbound/orders/release', { orderIds: ['t-d', 't-h'] })).body).toEqual({ released: 2, shipments: 1, skipped: [], undo: ['t-d', 't-h'] })
    expect(ids((await get('/fulfillment/outbound/pending-orders?tab=held')).body)).toEqual([])
    expect(ids((await get('/fulfillment/outbound/pending-orders?tab=waiting')).body)).toContain('t-d')
  })

  it('🔴 two businesses: one neither sees, holds nor releases an order of the other; the counts are its own', async () => {
    const before = process.env.NEXUS_WORKSPACES_ENABLED
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    try {
      const other = 'test-queue-other'
      await database.db.exec(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ('${other}', 'Second business', 'active', 'test', '${other}', now())`)
      const { holdOrders, releaseOrders } = await import('../services/fulfillment/ship-queue-actions.service.js')
      const { shipQueueTab } = await import('../services/fulfillment/shipment-read.service.js')
      const there = <T>(work: () => Promise<T>) => withWorkspace({ ...business, workspaceId: other }, work)
      const missing = [{ orderId: 't-d', reason: 'NOT_FOUND' }]
      expect((await there(() => holdOrders({ orderIds: ['t-d'], reason: 'x' }, USER))).body).toEqual({ held: 0, shipments: 0, skipped: missing })
      expect((await inside(() => holdOrders({ orderIds: ['t-d'], reason: 'Wait for stock' }, USER))).body).toMatchObject({ held: 1 })
      expect((await there(() => releaseOrders({ orderIds: ['t-d'] }, USER))).body).toMatchObject({ released: 0, skipped: missing })
      expect(await there(() => shipQueueTab({}, 'held'))).toMatchObject({ total: 0, items: [], counts: { tabs: { held: 0, snoozed: 0 } } })
      expect(ids(await inside(() => shipQueueTab({}, 'held')))).toEqual(['t-d'])
      expect((await inside(() => releaseOrders({ orderIds: ['t-d'] }, USER))).body).toMatchObject({ released: 1, undo: ['t-d'] })
    } finally {
      if (before === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
      else process.env.NEXUS_WORKSPACES_ENABLED = before
    }
  })

  it('🔴 an order that is itself "On hold": the tile and the list behind it say the same, and Release lets it go on', async () => {
    await inside(async () => {
      await database.client.order.create({ data: {
        id: 't-k', channelOrderId: 'TEST-T-K', channel: 'SHOPIFY', marketplace: 'IT', status: 'ON_HOLD', currencyCode: 'EUR', totalPrice: '10.00', customerName: 'Buyer t-k', customerEmail: 't-k@example.test',
        purchaseDate: hours(-48), shipByDate: hours(9), shippingAddress: { countryCode: 'IT' }, items: { create: [{ id: 'item-t-k-0', sku: 'TEST-SKU-T-K', productId: 'test-p3', quantity: 1, price: '10.00' }] },
      } as never })
      await database.client.shipment.create({ data: { id: 'test-ship-k', orderId: 't-k', warehouseId: 'test-wh-1', carrierCode: 'MANUAL', status: 'ON_HOLD', heldAt: hours(-1), heldReason: 'Size to be confirmed' } as never })
    })
    const held = (await get('/fulfillment/outbound/pending-orders?tab=held')).body
    expect(ids(held)).toEqual(['t-k'])
    // The strip counted one held parcel whose list was empty.
    const { outboundPipeline } = await import('../services/fulfillment/outbound-overview.service.js')
    const { nodes, queue } = await inside(() => outboundPipeline(NOW))
    expect([nodes.onHold, queue.held, held.total]).toEqual([{ orders: 1, parcels: 0 }, 1, 1])

    expect((await post('/fulfillment/outbound/orders/release', { orderIds: ['t-k'] })).body).toEqual({ released: 1, shipments: 1, skipped: [] })
    expect(await inside(async () => (await database.client.order.findUnique({ where: { id: 't-k' } }))?.status)).toBe('PROCESSING')
    expect(ids((await get('/fulfillment/outbound/pending-orders?tab=held')).body)).toEqual([])
  })
})
