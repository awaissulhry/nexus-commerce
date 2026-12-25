/**
 * Part shipments (PR A, docs/fulfillment-redesign/outbound/part-ship-edit-address/plan.md) on real SQL (PGlite with the
 * production schema) and the real route plugin. Every channel door is a spy: nothing reaches a marketplace.
 *   · each parcel confirms only its own lines: Amazon <Item> AmazonOrderItemCode + Quantity, eBay lineItems + quantity,
 *     Shopify line ids + quantity; a whole parcel keeps today's whole-order call; a parcel line the channel cannot name
 *     goes to DEAD_LETTER with nothing sent; the second parcel is accepted (SUCCESS, never DEAD_LETTER);
 *   · Etsy hears the tracking once, with the LAST parcel (Owner Q1 = A);
 *   · "Ship what we have": the root with the units in stock, a held child "Waiting for stock" with the rest; the held
 *     parcel's stock check reads what is left to ship; a second click is refused;
 *   · Nexus moves the order PARTIALLY_SHIPPED → SHIPPED; the order stays on the On hold tab meanwhile; one parcel: no write;
 *   · the label (Sendcloud parcel_items, weight, declared value), the rate shop's Buy Shipping itemList and the customs
 *     preflight read the parcel's items.
 * Fake ids only.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { parcelLines } from './parcel-lines.js'
import { planPartShipment } from './part-shipment.service.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({
  default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }),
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
// Every channel door, as spies (the builders stay real).
const channel = vi.hoisted(() => ({
  amazon: [] as any[], ebay: [] as any[], shopify: [] as any[], etsy: [] as any[], sendcloud: [] as any[], buyShipping: [] as any[],
}))
vi.mock('../amazon-pushback/index.js', async (original) => ({ ...(await original<object>()), submitShippingConfirmation: vi.fn(async (input: any) => { channel.amazon.push(input); return { feedId: 'TEST-FEED', feedDocumentId: 'TEST-DOC', dryRun: true } }) }))
vi.mock('../ebay-pushback/index.js', async (original) => ({ ...(await original<object>()), submitShippingFulfillment: vi.fn(async (input: any) => { channel.ebay.push(input); return { fulfillmentId: 'TEST-FUL', ebayOrderId: input.ebayOrderId, status: 'CREATED', dryRun: true } }) }))
vi.mock('../shopify/order-actions.service.js', async (original) => ({
  ...(await original<object>()),
  shopifyOrderAccount: vi.fn(async () => 'test-shop'),
  fulfilShopifyOrder: vi.fn(async (input: any) => { channel.shopify.push(input); return { fulfillmentId: 'gid://shopify/Fulfillment/1', alreadyThere: false } }),
}))
vi.mock('../etsy/write-client.js', async (original) => ({
  ...(await original<object>()),
  etsyWriter: vi.fn(async () => ({ shopId: 'test-shop-1', send: vi.fn(async (req: any) => { channel.etsy.push(req); return { receipt_shipping_id: 1 } }) })),
}))
vi.mock('../sendcloud/index.js', async (original) => {
  const real = await original<any>()
  return {
    ...real,
    resolveCredentials: vi.fn(async () => ({ publicKey: 'test', secretKey: 'test' })),
    resolveServiceMap: vi.fn(async () => null),
    listShippingMethods: vi.fn(async () => []),
    createParcel: vi.fn(async (creds: any, input: any) => { channel.sendcloud.push(input); return real.createParcel(creds, input) }),
  }
})
vi.mock('../amazon-pushback/buy-shipping.js', async (original) => ({
  ...(await original<object>()),
  getEligibleShippingServices: vi.fn(async (input: any) => { channel.buyShipping.push(input); return [] }),
}))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const ADDRESS = { AddressLine1: 'Via Prova 1', City: 'Testville', PostalCode: '47838', CountryCode: 'IT' }
let seq = 0

/** An order with lines (sku, qty, productId?, channel line metadata), PROCESSING. */
async function anOrder(channelName: string, lines: Array<{ qty: number; productId?: string | null; ext?: string; meta?: Record<string, unknown> }>, data: Record<string, unknown> = {}) {
  seq += 1
  const id = `test-order-ps-${seq}`
  await inside(() => database.client.order.create({ data: {
    id, channel: channelName, channelOrderId: `TEST-PS-${seq}`, marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '100.00',
    customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: ADDRESS, fulfillmentMethod: 'MFN', purchaseDate: new Date('2026-12-01T10:00:00Z'),
    items: { create: lines.map((l, n) => ({
      id: `${id}-L${n}`, sku: `TEST-SKU-PS-${seq}-${n}`, productId: l.productId ?? null, quantity: l.qty, price: '10.00', externalLineItemId: l.ext ?? null,
      ...(channelName === 'AMAZON' && l.meta ? { amazonMetadata: l.meta } : {}), ...(channelName === 'EBAY' && l.meta ? { ebayMetadata: l.meta } : {}),
    })) },
    ...data,
  } as never }))
  return id
}
/** A shipped parcel of the order carrying (orderItemId, qty). A later one is a part of the first (Shipment_one_root_per_order). */
async function aParcel(orderId: string, items: Array<[string, number]>, data: Record<string, unknown> = {}) {
  seq += 1
  const id = `test-ship-ps-${seq}`
  const first = await inside(() => database.client.shipment.findFirst({ where: { orderId, splitFromShipmentId: null, status: { not: 'CANCELLED' }, deletedAt: null }, select: { id: true } }))
  await inside(() => database.client.shipment.create({ data: {
    id, orderId, splitFromShipmentId: first?.id ?? null, carrierCode: 'SENDCLOUD', status: 'SHIPPED', shippedAt: new Date(Date.now() - 3_600_000 + seq * 1000), trackingNumber: `TEST-TRK-${seq}`,
    items: { create: items.map(([orderItemId, quantity]) => ({ orderItemId, quantity, sku: 'TEST-SKU', productId: null })) },
    ...data,
  } as never }))
  return id
}
const queueUpload = (shipmentId: string, channelName: string) => inside(() => database.client.trackingMessageLog.create({ data: {
  shipmentId, channel: channelName, status: 'PENDING', requestPayload: {}, attemptCount: 0, maxAttempts: 8,
} as never }))
const uploadRow = (id: string) => inside(() => database.client.trackingMessageLog.findUnique({ where: { id } }))
const sweep = async () => inside(async () => (await import('../../jobs/tracking-pushback.job.js')).runTrackingPushbackSweep())

beforeAll(async () => { database = await formulaDatabase() }, 180_000)
afterAll(async () => { await database?.close() }, 30_000)
beforeEach(() => {
  for (const key of Object.keys(channel) as Array<keyof typeof channel>) channel[key].length = 0
  vi.unstubAllEnvs()
})

describe('parcel lines (pure)', () => {
  const order = [{ id: 'a', quantity: 2 }, { id: 'b', quantity: 1 }]
  it('no items or every line in full = the whole order; a part = its own lines at its quantity; an unknown line is counted', () => {
    expect(parcelLines(order, [])).toEqual({ whole: true, lines: order, unmapped: 0 })
    expect(parcelLines(order, [{ orderItemId: 'a', quantity: 2 }, { orderItemId: 'b', quantity: 1 }]).whole).toBe(true)
    expect(parcelLines(order, [{ orderItemId: 'a', quantity: 1 }])).toEqual({ whole: false, lines: [{ id: 'a', quantity: 1 }], unmapped: 0 })
    expect(parcelLines(order, [{ orderItemId: 'a', quantity: 2 }, { orderItemId: 'b', quantity: 1 }, { orderItemId: null, quantity: 1 }]).unmapped).toBe(1)
  })
  it('the plan: lines of a short product share its covered units in line order; an unlinked line waits; the rest ships', () => {
    const plan = planPartShipment(
      [{ id: 'l1', productId: 'p1', sku: 'S1', quantity: 2 }, { id: 'l2', productId: 'p1', sku: 'S1b', quantity: 1 }, { id: 'l3', productId: null, sku: 'S3', quantity: 1 }, { id: 'l4', productId: 'p4', sku: 'S4', quantity: 3 }],
      [{ sku: 'S1', productId: 'p1', need: 3, have: 1, reason: 'SHORT' }, { sku: 'S3', productId: null, need: 1, have: 0, reason: 'UNLINKED' }],
    )
    expect(plan.now).toEqual([{ orderItemId: 'l1', productId: 'p1', sku: 'S1', quantity: 1 }, { orderItemId: 'l4', productId: 'p4', sku: 'S4', quantity: 3 }])
    expect(plan.rest).toEqual([
      { orderItemId: 'l1', productId: 'p1', sku: 'S1', quantity: 1 },
      { orderItemId: 'l2', productId: 'p1', sku: 'S1b', quantity: 1 },
      { orderItemId: 'l3', productId: null, sku: 'S3', quantity: 1 },
    ])
  })
})

describe('each parcel confirms only its own lines', () => {
  it('Amazon: a part parcel sends <Item> with the order item id and its quantity; a whole parcel stays item-less; parcel 2 is accepted too', async () => {
    const orderId = await anOrder('AMAZON', [{ qty: 2, ext: 'TEST-AOI-1', meta: { OrderItemId: 'TEST-AOI-1' } }, { qty: 1, ext: 'TEST-AOI-2' }])
    const first = await aParcel(orderId, [[`${orderId}-L0`, 1]])
    const second = await aParcel(orderId, [[`${orderId}-L0`, 1], [`${orderId}-L1`, 1]])
    const rows = [await queueUpload(first, 'AMAZON'), await queueUpload(second, 'AMAZON')]
    await sweep()
    expect(channel.amazon.map((input) => input.items)).toEqual([
      [{ amazonOrderItemId: 'TEST-AOI-1', quantity: 1 }],
      [{ amazonOrderItemId: 'TEST-AOI-1', quantity: 1 }, { amazonOrderItemId: 'TEST-AOI-2', quantity: 1 }],
    ])
    for (const row of rows) expect((await uploadRow(row.id))?.status).toBe('SUCCESS')
    const { __test } = await import('../amazon-pushback/index.js')
    expect(__test.buildFeedXml(channel.amazon[0], 'TEST-MERCHANT')).toMatch(/<Item>\s*<AmazonOrderItemCode>TEST-AOI-1<\/AmazonOrderItemCode>\s*<Quantity>1<\/Quantity>\s*<\/Item>/)

    const whole = await anOrder('AMAZON', [{ qty: 2, ext: 'TEST-AOI-3' }])
    await queueUpload(await aParcel(whole, [[`${whole}-L0`, 2]]), 'AMAZON')
    await sweep()
    expect(channel.amazon[2].items).toBeUndefined()
  })

  it('eBay: each parcel sends its own lineItems and quantities; the second parcel is accepted, never DEAD_LETTER', async () => {
    await inside(() => database.client.channelConnection.create({ data: { id: 'test-ebay-conn', channelType: 'EBAY', displayName: 'Test eBay', isActive: true } as never })).catch(() => undefined)
    const orderId = await anOrder('EBAY', [{ qty: 2, ext: 'TEST-LI-1', meta: { lineItemId: 'TEST-LI-1' } }, { qty: 1, ext: 'TEST-LI-2' }], { channelConnectionId: 'test-ebay-conn' })
    const rows = [
      await queueUpload(await aParcel(orderId, [[`${orderId}-L0`, 2]]), 'EBAY'),
      await queueUpload(await aParcel(orderId, [[`${orderId}-L1`, 1]]), 'EBAY'),
    ]
    await sweep()
    expect(channel.ebay.map((input) => input.lineItems)).toEqual([[{ lineItemId: 'TEST-LI-1', quantity: 2 }], [{ lineItemId: 'TEST-LI-2', quantity: 1 }]])
    for (const row of rows) expect((await uploadRow(row.id))?.status).toBe('SUCCESS')
  })

  it('Shopify: a part parcel passes its line ids and quantities; a whole parcel passes none (every open fulfillment order)', async () => {
    vi.stubEnv('NEXUS_ENABLE_SHOPIFY_SHIP_CONFIRM', 'true')
    const orderId = await anOrder('SHOPIFY', [{ qty: 2, ext: '9001' }, { qty: 1, ext: '9002' }])
    await queueUpload(await aParcel(orderId, [[`${orderId}-L0`, 1]]), 'SHOPIFY')
    const whole = await anOrder('SHOPIFY', [{ qty: 1, ext: '9003' }])
    await queueUpload(await aParcel(whole, [[`${whole}-L0`, 1]]), 'SHOPIFY')
    await sweep()
    expect(channel.shopify.map((input) => input.lines)).toEqual([[{ lineItemId: '9001', quantity: 1 }], undefined])
  })

  it('a part parcel whose line the channel cannot name: nothing sent, DEAD_LETTER with the reason', async () => {
    const orderId = await anOrder('EBAY', [{ qty: 2 }, { qty: 1 }]) // no eBay line ids
    const row = await queueUpload(await aParcel(orderId, [[`${orderId}-L0`, 1]]), 'EBAY')
    await sweep()
    expect(channel.ebay).toHaveLength(0)
    // The Tracking to channels row says what is wrong and what to do (plan label-address item 5).
    expect(await uploadRow(row.id)).toMatchObject({
      status: 'DEAD_LETTER', lastErrorCode: 'PARCEL_LINES_UNKNOWN',
      lastError: "This parcel's item has no eBay line id, so eBay cannot be told which item shipped. Ship the rest, or mark it sent on eBay by hand.",
    })
  })
})

describe('Etsy: the tracking once, with the last parcel', () => {
  it('parcel 1 waits while parcel 2 is held; the last parcel sends once; parcel 1 is then done with it', async () => {
    vi.stubEnv('NEXUS_ENABLE_ETSY_SHIP_CONFIRM', 'true')
    await inside(() => database.client.channelConnection.create({ data: { id: 'test-etsy-conn', channelType: 'ETSY', displayName: 'Test Etsy', isActive: true } as never })).catch(() => undefined)
    const orderId = await anOrder('ETSY', [{ qty: 1, ext: 'TX-1' }, { qty: 1, ext: 'TX-2' }], { channelConnectionId: 'test-etsy-conn' })
    const first = await aParcel(orderId, [[`${orderId}-L0`, 1]])
    const second = await aParcel(orderId, [[`${orderId}-L1`, 1]], { status: 'ON_HOLD', shippedAt: null, trackingNumber: null, heldReason: 'Waiting for stock' })
    const row1 = await queueUpload(first, 'ETSY')
    await sweep()
    expect(channel.etsy).toHaveLength(0)
    expect(await uploadRow(row1.id)).toMatchObject({ status: 'PENDING', attemptCount: 0, lastErrorCode: 'WAITING_FOR_LAST_PARCEL' })

    // The held parcel ships: its upload sends; parcel 1's row (due again) is done once that succeeded.
    await inside(() => database.client.shipment.update({ where: { id: second }, data: { status: 'SHIPPED', shippedAt: new Date(), trackingNumber: 'TEST-TRK-LAST' } as never }))
    const row2 = await queueUpload(second, 'ETSY')
    await inside(() => database.client.trackingMessageLog.update({ where: { id: row1.id }, data: { nextAttemptAt: new Date(Date.now() - 1000) } }))
    await sweep()
    await inside(() => database.client.trackingMessageLog.update({ where: { id: row1.id }, data: { nextAttemptAt: new Date(Date.now() - 1000) } }))
    await sweep()
    expect(channel.etsy.map((req) => req.form.tracking_code)).toEqual(['TEST-TRK-LAST'])
    expect((await uploadRow(row2.id))?.status).toBe('SUCCESS')
    expect(await uploadRow(row1.id)).toMatchObject({ status: 'SUCCESS', responsePayload: { sentWithLastParcel: true, shipmentId: second } })
  })
})

describe('Ship what we have, held parcel, order status', () => {
  let app: FastifyInstance
  const post = async (url: string, payload?: unknown) => {
    const response = await app.inject({ method: 'POST', url: `/api${url}`, ...(payload === undefined ? {} : { payload: payload as any }) })
    return { status: response.statusCode, body: JSON.parse(response.body) }
  }
  const get = async (url: string) => {
    const response = await app.inject({ method: 'GET', url: `/api${url}` })
    return { status: response.statusCode, body: JSON.parse(response.body) }
  }
  const ids: Record<string, string> = {}

  beforeAll(async () => {
    await inside(async () => {
      const db = database.client
      ids.warehouse = (await db.warehouse.create({ data: { code: 'TEST-PS-WH', name: 'Test warehouse', isDefault: true, addressLine1: 'Via Magazzino 1', city: 'Testville', postalCode: '00000', country: 'IT' } as never })).id
      ids.location = (await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-PS-LOC', name: 'Own warehouse', warehouseId: ids.warehouse } as never })).id
      for (const p of ['test-ps-p1', 'test-ps-p2']) await db.product.create({ data: { id: p, sku: p.toUpperCase(), name: p, basePrice: '10.00', totalStock: 0, weightValue: p === 'test-ps-p1' ? '2' : '0.5', weightUnit: 'kg', hsCode: '6201', countryOfOrigin: 'IT' } as never })
      // p1: 1 on hand, held by the order below; p2: 5 free.
      await db.stockLevel.create({ data: { id: 'test-ps-sl-p1', locationId: ids.location, productId: 'test-ps-p1', quantity: 1, reserved: 1, available: 0 } })
      await db.stockLevel.create({ data: { id: 'test-ps-sl-p2', locationId: ids.location, productId: 'test-ps-p2', quantity: 5, reserved: 0, available: 5 } })
    })
    ids.order = await anOrder('SHOPIFY', [{ qty: 3, productId: 'test-ps-p1', ext: '7001' }, { qty: 1, productId: 'test-ps-p2', ext: '7002' }])
    await inside(() => database.client.stockReservation.create({ data: { stockLevelId: 'test-ps-sl-p1', orderId: ids.order, quantity: 1, reason: 'PENDING_ORDER', kind: 'HARD', expiresAt: new Date(Date.now() + 86_400_000) } }))
    app = Fastify()
    app.addHook('preHandler', (request, _reply, done) => { (request as any).authUser = { id: 'test-user-ps' }; withWorkspace(business, done) })
    await app.register((await import('../../routes/fulfillment.routes.js')).default, { prefix: '/api' })
    await app.ready()
  }, 180_000)
  afterAll(async () => { await app?.close() })

  it('the order is short on the Waiting for stock tab; Ship what we have makes the root with what is in stock and a held child with the rest', async () => {
    const waiting = await get('/fulfillment/outbound/pending-orders?tab=waiting')
    const row = waiting.body.items.find((o: any) => o.id === ids.order)
    expect(row.shortLines).toEqual([{ sku: 'TEST-SKU-PS-' + ids.order.split('-').pop() + '-0', productId: 'test-ps-p1', need: 3, have: 1, reason: 'SHORT' }])

    const made = await post(`/fulfillment/outbound/orders/${ids.order}/ship-what-we-have`)
    expect(made.status, JSON.stringify(made.body)).toBe(200)
    ids.root = made.body.shipment.id
    ids.held = made.body.held.id
    const parcels = await inside(() => database.client.shipment.findMany({ where: { orderId: ids.order }, include: { items: true }, orderBy: { createdAt: 'asc' } }))
    expect(parcels.map((p) => ({ id: p.id, status: p.status, split: p.splitFromShipmentId, reason: p.heldReason, items: p.items.map((i) => [i.orderItemId, i.quantity]).sort() }))).toEqual([
      { id: ids.root, status: 'DRAFT', split: null, reason: null, items: [[`${ids.order}-L0`, 1], [`${ids.order}-L1`, 1]] },
      { id: ids.held, status: 'ON_HOLD', split: ids.root, reason: 'Waiting for stock', items: [[`${ids.order}-L0`, 2]] },
    ])
    // A second click: the order has its parcels now — refused, nothing new.
    expect((await post(`/fulfillment/outbound/orders/${ids.order}/ship-what-we-have`)).status).toBe(409)
    expect(await inside(() => database.client.shipment.count({ where: { orderId: ids.order } }))).toBe(2)
  })

  it('the held parcel\'s stock check reads what is LEFT to ship (2, not the order\'s 3), and ignores the hold the root still owns', async () => {
    const held = await get('/fulfillment/outbound/pending-orders?tab=held')
    const row = held.body.items.find((o: any) => o.id === ids.order)
    expect(row.hold).toMatchObject({ shipmentId: ids.held, reason: 'Waiting for stock' })
    expect(row.stockState).toBe('SHORT')
    expect(row.shortLines).toEqual([expect.objectContaining({ productId: 'test-ps-p1', need: 2, have: 0 })])
  })

  it('labels, rate shop and customs read the parcel\'s items, not the order\'s', async () => {
    const { printShipmentLabel } = await import('./shipment.service.js')
    const log = { warn: () => {}, error: () => {}, info: () => {} } as any
    const answer = await inside(() => printShipmentLabel(ids.root, log))
    expect(answer.status ?? 200, JSON.stringify(answer.body ?? answer)).toBe(200)
    const [parcel] = channel.sendcloud
    expect(parcel.parcel_items.map((i: any) => [i.sku, i.quantity])).toEqual([[`TEST-SKU-PS-${ids.order.split('-').pop()}-0`, 1], [`TEST-SKU-PS-${ids.order.split('-').pop()}-1`, 1]])
    expect(parcel.weight).toBe('2.500') // 1 × 2 kg + 1 × 0.5 kg (the order's whole lines would be 6.5)
    expect(parcel.total_order_value).toBe('20.00')

    const preflight = await get(`/fulfillment/shipments/${ids.held}/customs-preflight`)
    expect(preflight.body.lines.map((l: any) => [l.productId, l.quantity])).toEqual([['test-ps-p1', 2]])

    vi.stubEnv('NEXUS_ENABLE_AMAZON_BUY_SHIPPING', '1')
    const amazonOrder = await anOrder('AMAZON', [{ qty: 2, ext: 'TEST-AOI-9', meta: { OrderItemId: 'TEST-AOI-9' } }, { qty: 1, ext: 'TEST-AOI-10', meta: { OrderItemId: 'TEST-AOI-10' } }])
    const amazonParcel = await aParcel(amazonOrder, [[`${amazonOrder}-L0`, 1]], { status: 'DRAFT', shippedAt: null, warehouseId: ids.warehouse })
    const { shipmentRates } = await import('./shipment-read.service.js')
    await inside(() => shipmentRates(amazonParcel, () => {}))
    expect(channel.buyShipping[0].itemList).toEqual([{ orderItemId: 'TEST-AOI-9', quantity: 1 }])
  })

  it('Nexus moves the order PARTIALLY_SHIPPED when the root leaves (still on the On hold tab), SHIPPED when the held parcel leaves', async () => {
    const { shipShipment } = await import('./ship-shipment.service.js')
    await inside(() => database.client.shipment.update({ where: { id: ids.root }, data: { trackingNumber: 'TEST-TRK-ROOT' } as never }))
    expect((await inside(() => shipShipment({ id: ids.root, source: 'outbound' }))).outcome).toBe('shipped')
    expect((await inside(() => database.client.order.findUnique({ where: { id: ids.order } })))?.status).toBe('PARTIALLY_SHIPPED')
    const held = await get('/fulfillment/outbound/pending-orders?tab=held')
    expect(held.body.items.map((o: any) => o.id)).toContain(ids.order)

    expect((await post('/fulfillment/outbound/orders/release', { orderIds: [ids.order] })).body.released).toBe(1)
    await inside(() => database.client.shipment.update({ where: { id: ids.held }, data: { carrierCode: 'MANUAL', trackingNumber: 'TEST-TRK-REST' } as never }))
    expect((await inside(() => shipShipment({ id: ids.held, source: 'outbound' }))).outcome).toBe('shipped')
    expect((await inside(() => database.client.order.findUnique({ where: { id: ids.order } })))?.status).toBe('SHIPPED')
  })

  it('an order of one parcel: Nexus writes no order status (D2, the channel owns it)', async () => {
    const single = await anOrder('SHOPIFY', [{ qty: 1, productId: 'test-ps-p2', ext: '7101' }])
    const parcel = await aParcel(single, [[`${single}-L0`, 1]], { status: 'LABEL_PRINTED', shippedAt: null })
    const { shipShipment } = await import('./ship-shipment.service.js')
    expect((await inside(() => shipShipment({ id: parcel, source: 'outbound' }))).outcome).toBe('shipped')
    expect((await inside(() => database.client.order.findUnique({ where: { id: single } })))?.status).toBe('PROCESSING')
  })
})
