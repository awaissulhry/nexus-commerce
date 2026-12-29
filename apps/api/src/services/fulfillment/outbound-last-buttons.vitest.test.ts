/**
 * Outbound, on real SQL (PGlite with the production schema): one parcel marked delivered, a price before the shipment exists, what a channel
 * was told and answered, and another carrier name. The carrier is a spy; no channel is called. Invented ids only.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { Prisma } from '@prisma/client'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
vi.mock('../outbound-events.service.js', () => ({ publishOutboundEvent: vi.fn() }))
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() },
    getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}),
    getRedisRuntimeStatus: () => ({ configured: false, status: 'disabled' }), resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(), redis: { connection: null },
  }
})
const carrier = vi.hoisted(() => ({ asked: [] as Array<{ weightKg: number; toCountry: string }>, methods: [] as Array<{ id: number; name: string; carrier: string; price: number }> }))
vi.mock('../sendcloud/index.js', async (original) => ({
  ...(await original<object>()), resolveCredentials: vi.fn(async () => ({ publicKey: 'test', secretKey: 'test' })),
  listShippingMethods: vi.fn(async (_creds: unknown, q: { weightKg: number; toCountry: string }) => { carrier.asked.push(q); return carrier.methods }),
}))

const OTHER = 'test-business-two'
const inside = <T>(work: () => Promise<T>, workspaceId = LEGACY_WORKSPACE_ID) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const db = () => database.client as any
const ADDRESS = { AddressLine1: 'Via Prova 1', City: 'Testville', PostalCode: '47838', CountryCode: 'IT', Name: 'Test Buyer' }
let seq = 0
async function order(over: Record<string, unknown> = {}, items: unknown[] = [{ sku: 'TEST-A', quantity: 1, price: '50.00' }]) {
  seq += 1
  return db().order.create({ data: {
    id: `test-lb-o${seq}`, channel: 'EBAY', channelOrderId: `TEST-LB-${seq}`, marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '50.00', customerName: 'Test Buyer', customerEmail: 'buyer@example.test',
    shippingAddress: ADDRESS, purchaseDate: new Date('2026-12-20T10:00:00Z'), items: { create: items }, ...over,
  } })
}
const parcel = (orderId: string, status: string, over: Record<string, unknown> = {}) => db().shipment.create({ data: { orderId, carrierCode: 'SENDCLOUD', status, ...over } })
const log = { warn: () => undefined, error: () => undefined, info: () => undefined } as never

beforeAll(async () => {
  database = await formulaDatabase()
  await database.db.exec(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ('${OTHER}', 'Second business', 'active', 'test', '${OTHER}', now())`)
})
afterAll(async () => { await database?.close?.() })
beforeEach(() => { carrier.asked.length = 0; carrier.methods = [{ id: 11, name: 'Test GLS 0-2 kg', carrier: 'gls', price: 6.2 }, { id: 12, name: 'Test Standard', carrier: 'poste', price: 4.9 }] })

describe('Mark delivered, one parcel', () => {
  const deliver = async (id: string) => (await import('./deliver-parcel.service.js')).deliverParcel(id)
  const orderNow = (id: string) => db().order.findUnique({ where: { id }, select: { status: true, deliveredAt: true, deliveredAtSource: true } })

  it('the order is delivered with its LAST parcel, and then as by the order page\'s own button', () => inside(async () => {
    const o = await order({ status: 'SHIPPED' })
    const [first, second] = [await parcel(o.id, 'IN_TRANSIT'), await parcel(o.id, 'SHIPPED', { splitFromShipmentId: null, status: 'SHIPPED' }).catch(() => null)]
    // One root per order: the second parcel is a split of the first one.
    const child = second ?? await parcel(o.id, 'SHIPPED', { splitFromShipmentId: first.id })
    expect(await deliver(first.id)).toMatchObject({ status: 200, body: { status: 'DELIVERED', orderDelivered: false } })
    expect(await orderNow(o.id), 'one parcel is still on its way: nothing starts for the buyer').toEqual({ status: 'SHIPPED', deliveredAt: null, deliveredAtSource: null })
    expect(await deliver(child.id)).toMatchObject({ status: 200, body: { orderDelivered: true } })
    expect(await orderNow(o.id)).toMatchObject({ status: 'DELIVERED', deliveredAt: expect.any(Date), deliveredAtSource: 'MANUAL' })
    expect(await db().reviewRequest.count({ where: { orderId: o.id } }), 'no request is made by the press').toBe(0)
  }))

  it('twice is once; a parcel that never left is refused; a real date stays, a guessed one gives way', () => inside(async () => {
    const o = await order({ status: 'SHIPPED', deliveredAt: new Date('2026-12-22T09:00:00Z'), deliveredAtSource: 'CARRIER_WEBHOOK' })
    const p = await parcel(o.id, 'IN_TRANSIT')
    const at = (await deliver(p.id)).body.deliveredAt
    expect((await deliver(p.id)).body).toMatchObject({ status: 'DELIVERED', deliveredAt: at })
    expect(await db().auditLog.count({ where: { action: 'mark-delivered', entityId: p.id } })).toBe(1)
    expect(await orderNow(o.id)).toMatchObject({ deliveredAt: new Date('2026-12-22T09:00:00Z'), deliveredAtSource: 'CARRIER_WEBHOOK' })
    const guessed = await order({ status: 'SHIPPED', deliveredAt: new Date('2026-12-22T09:00:00Z'), deliveredAtSource: 'HEURISTIC_FBM_3D' })
    await deliver((await parcel(guessed.id, 'SHIPPED')).id)
    expect(await orderNow(guessed.id)).toMatchObject({ deliveredAtSource: 'MANUAL' })
    const waiting = await parcel((await order()).id, 'LABEL_PRINTED', { labelUrl: 'https://example.test/l.pdf' })
    expect(await deliver(waiting.id)).toMatchObject({ status: 409, body: { code: 'SHIPMENT_STATE' } })
  }))
})

describe('a price before the shipment exists', () => {
  const rate = async (id: string) => (await import('./order-rate.service.js')).orderRate(id, () => undefined)
  const product = (weightValue: string | null) => db().product.create({ data: { sku: `TEST-LB-P${++seq}`, name: 'Test jacket', basePrice: '50.00', weightValue, weightUnit: 'kg' } })

  it('no price without the weight of every product, and then no carrier is asked', () => inside(async () => {
    const known = await product('1.2'), blank = await product(null)
    const o = await order({}, [{ sku: known.sku, productId: known.id, quantity: 1, price: '50.00' }, { sku: blank.sku, productId: blank.id, quantity: 1, price: '5.00' }])
    const answer = await rate(o.id)
    expect(answer).toMatchObject({ status: 409, body: { code: 'WEIGHT_UNKNOWN' } })
    expect((answer.body as { error: string }).error).toContain(blank.sku)
    expect(carrier.asked).toEqual([])
    const { shipQueueTab } = await import('./shipment-read.service.js')
    const rows = [...(await shipQueueTab({}, 'ready')).items, ...(await shipQueueTab({}, 'waiting')).items] as any[]
    expect(rows.find((r) => r.id === o.id), 'the queue row says it before the press').toMatchObject({ noWeightSku: blank.sku })
  }))

  it('the service that a rule names, else the cheapest; nothing is made', () => inside(async () => {
    const p = await product('0.7')
    const o = await order({}, [{ sku: p.sku, productId: p.id, quantity: 2, price: '50.00' }])
    expect(await rate(o.id)).toMatchObject({ status: 200, body: { priceEur: 4.9, serviceName: 'Test Standard', weightGrams: 1400, rule: null } })
    expect(carrier.asked[0]).toEqual({ weightKg: 1.4, toCountry: 'IT' })
    const rule = await db().shippingRule.create({ data: { name: 'GLS for Italy', conditions: { destinationCountry: ['IT'] }, actions: { preferCarrierCode: 'SENDCLOUD', preferServiceCode: 'Test GLS 0-2 kg' }, priority: 10 } })
    expect(await rate(o.id)).toMatchObject({ status: 200, body: { priceEur: 6.2, serviceName: 'Test GLS 0-2 kg', rule: 'GLS for Italy' } })
    expect(await db().shipment.count({ where: { orderId: o.id } })).toBe(0)
    // The same rule on a shipment: its service is a NAME, and the price list of Label to buy must find it too, not the cheapest one.
    const { bulkCreateShipments } = await import('./shipment.service.js')
    const made = (await bulkCreateShipments({ orderIds: [o.id] }, log)).body.shipments[0].shipmentId
    const { shipmentRatesBulk } = await import('./shipment-read.service.js')
    expect((await shipmentRatesBulk([made], () => undefined)).body).toMatchObject({ results: [{ id: made, priceEur: 6.2, serviceName: 'Test GLS 0-2 kg', matched: 'SERVICE' }] })
    expect(await rate(o.id)).toMatchObject({ status: 409, body: { code: 'SHIPMENT_EXISTS' } })
    await db().shippingRule.delete({ where: { id: rule.id } })
  }))
})

describe('Tracking to channels: what was said and answered, another carrier name', () => {
  const service = async () => import('./tracking-upload-answer.service.js')
  async function upload(status: string, over: Record<string, unknown> = {}, ship: Record<string, unknown> = {}, channel = 'EBAY') {
    const o = await order({ channel, status: 'SHIPPED' })
    const s = await parcel(o.id, 'SHIPPED', { carrierCode: 'MANUAL', trackingNumber: 'TESTNR123', trackingCarrier: 'SDA', trackingUrl: null, shippedAt: new Date('2026-12-21T10:00:00Z'), ...ship })
    const row = await db().trackingMessageLog.create({ data: { shipmentId: s.id, channel, marketplace: 'IT', status, attemptCount: 3, requestPayload: { trackingNumber: 'TESTNR123' }, lastAttemptedAt: new Date(), ...over } })
    return { row, shipment: s, order: o }
  }

  it('shows the numbers and states of an answer, and never what it holds of the buyer or a key', () => inside(async () => {
    const { row } = await upload('SUCCESS', { responsePayload: { receipt_shipping_id: 77, status: 'Completed', name: 'Rosa Esempio', first_line: 'Via Segreta 9', buyer_email: 'rosa@example.test', access_token: 'secret-token', shipments: [{ name: 'Rosa Esempio' }] } }, {}, 'ETSY')
    const answer = (await (await service()).readTrackingAnswer(row.id))!
    expect(answer.answer.facts).toEqual([{ label: 'Shipping number at Etsy', value: '77' }, { label: 'State', value: 'Completed' }])
    expect(answer.sent).toMatchObject({ trackingNumber: 'TESTNR123', carrier: expect.any(String) })
    expect(JSON.stringify(answer)).not.toMatch(/Rosa|Segreta|example\.test|secret|Test Buyer/)
    expect(await (await service()).readTrackingAnswer('test-none')).toBeNull()
  }))

  it('another name goes on the parcel and the upload back in the queue; the link of the old carrier goes with it', () => inside(async () => {
    const { trackingUrlFor } = await import('@nexus/shared/tracking-carriers')
    const { row, shipment } = await upload('FAILED', { lastError: 'Carrier not valid' }, { trackingUrl: trackingUrlFor('SDA', 'TESTNR123') })
    const { sendAnotherCarrier } = await service()
    expect(await sendAnotherCarrier(row.id, { carrier: 'NOT-A-CARRIER', seen: 'SDA' }, 'test-person')).toMatchObject({ status: 400 })
    expect(await sendAnotherCarrier(row.id, { carrier: 'BRT', seen: 'GLS' }, 'test-person'), 'an old window').toMatchObject({ status: 409, body: { code: 'CARRIER_CHANGED' } })
    expect((await db().shipment.findUnique({ where: { id: shipment.id } })).trackingCarrier).toBe('SDA')
    expect(await sendAnotherCarrier(row.id, { carrier: 'BRT', seen: 'SDA' }, 'test-person')).toMatchObject({ status: 200, body: { queued: true } })
    expect(await db().shipment.findUnique({ where: { id: shipment.id }, select: { trackingCarrier: true, trackingUrl: true } })).toEqual({ trackingCarrier: 'BRT', trackingUrl: trackingUrlFor('BRT', 'TESTNR123') })
    expect(await db().trackingMessageLog.findUnique({ where: { id: row.id }, select: { status: true, attemptCount: true } })).toEqual({ status: 'PENDING', attemptCount: 0 })
    expect(await sendAnotherCarrier(row.id, { carrier: 'GLS', seen: 'BRT' }, 'test-person'), 'a second press').toMatchObject({ status: 409, body: { code: 'NOT_RETRYABLE' } })
  }))

  it('what the channel has already is not changed, and another business finds nothing', async () => {
    const sent = await inside(() => upload('SUCCESS'))
    const { sendAnotherCarrier, readTrackingAnswer } = await service()
    expect(await inside(() => sendAnotherCarrier(sent.row.id, { carrier: 'BRT' }, 'test-person'))).toMatchObject({ status: 409, body: { code: 'NOT_RETRYABLE' } })
    await inside(async () => {
      expect(await readTrackingAnswer(sent.row.id)).toBeNull()
      expect(await sendAnotherCarrier(sent.row.id, { carrier: 'BRT' }, 'test-person')).toMatchObject({ status: 404 })
      const { deliverParcel } = await import('./deliver-parcel.service.js')
      const { orderRate } = await import('./order-rate.service.js')
      expect(await deliverParcel(sent.shipment.id)).toMatchObject({ status: 404 })
      expect(await orderRate(sent.order.id, () => undefined)).toMatchObject({ status: 404 })
    }, OTHER)
  })
})

it('Shipments of one pick batch: only its parcels, by the code', () => inside(async () => {
  const warehouse = await db().warehouse.create({ data: { code: 'T-LB', name: 'Test', country: 'IT' } })
  const batch = await db().pickBatch.create({ data: { code: 'B-TEST-01', warehouseId: warehouse.id, status: 'PICKED' } })
  const mine = await parcel((await order()).id, 'PICKED', { pickBatchId: batch.id })
  await parcel((await order()).id, 'PICKED')
  const { shipmentsTab } = await import('./shipment-read.service.js')
  expect((await shipmentsTab({ batch: 'B-TEST-01' }, 'label_to_buy')).items.map((s: { id: string }) => s.id)).toEqual([mine.id])
  expect((await shipmentsTab({ batch: 'B-NONE' }, 'label_to_buy')).items).toEqual([])
}))

it('the scans of the pack station go into the history of the order', () => inside(async () => {
  const o = await order(), p = await parcel(o.id, 'PICKED')
  const { packShipment } = await import('./parcel-change.service.js')
  expect((await packShipment(p.id, { weightGrams: 900, scans: ['14:02 TEST-A 1/1', 7, ' '] }, 'test-person')).status).toBe(200)
  const { orderHistory } = await import('../orders/order-history.js')
  expect((await orderHistory(o.id, { chats: false }))!.map((e) => [e.words, e.detail])).toContainEqual(['Packed: what was scanned', '14:02 TEST-A 1/1'])
}))

it('a rule with extras in use: the shipment keeps them, and Amazon is asked for the price WITH the signature', () => inside(async () => {
  const w = await db().warehouse.create({ data: { code: 'T-AM', name: 'Test', country: 'IT', addressLine1: 'Via Prova 2', city: 'Testville', postalCode: '47838', isDefault: true } })
  const o = await order({ channel: 'AMAZON', fulfillmentMethod: 'MFN' })
  const rule = await db().shippingRule.create({ data: { name: 'Signed', conditions: { channel: ['AMAZON'] }, actions: { requireSignature: true, useExtras: true }, priority: 1 } })
  const buyShipping = await import('../amazon-pushback/buy-shipping.js')
  const asked = vi.spyOn(buyShipping, 'getEligibleShippingServices').mockResolvedValue([])
  process.env.NEXUS_ENABLE_AMAZON_BUY_SHIPPING = 'dry'
  try {
    const { bulkCreateShipments } = await import('./shipment.service.js')
    const id = (await bulkCreateShipments({ orderIds: [o.id], warehouseId: w.id }, log)).body.shipments[0].shipmentId
    expect((await db().shipment.findUnique({ where: { id } })).labelExtras).toEqual({ signature: true, rule: 'Signed' })
    const { shipmentRates } = await import('./shipment-read.service.js')
    await shipmentRates(id, () => undefined)
    expect(asked.mock.calls[0][0].shippingServiceOptions).toEqual({ deliveryExperience: 'DeliveryConfirmationWithSignature' })
    await db().shipment.update({ where: { id }, data: { labelExtras: Prisma.DbNull } })
    await shipmentRates(id, () => undefined)
    expect(asked.mock.calls[1][0].shippingServiceOptions, 'without a wish the call is as it always was').toBeUndefined()
  } finally {
    delete process.env.NEXUS_ENABLE_AMAZON_BUY_SHIPPING
    asked.mockRestore()
    await db().shippingRule.delete({ where: { id: rule.id } })
  }
}))

describe('the doors, beside the older ones', () => {
  it('a fixed address is not taken for the id of a shipment, and each door answers for itself', () => inside(async () => {
    const app = (await import('fastify')).default()
    let signedIn: string | null = null
    app.addHook('preHandler', (request, _reply, done) => { if (signedIn) (request as unknown as { authUser: { id: string } }).authUser = { id: signedIn }; withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, done) })
    await app.register((await import('../../routes/fulfillment.routes.js')).default, { prefix: '/api' })
    await app.register((await import('../../routes/tracking-uploads.routes.js')).default, { prefix: '/api' })
    await app.register((await import('../../routes/outbound-parcels.routes.js')).default, { prefix: '/api' })
    await app.ready()
    const call = async (method: 'GET' | 'POST', url: string, payload?: object) => { const r = await app.inject({ method, url: `/api/fulfillment/${url}`, payload }); return { status: r.statusCode, body: r.json() } }
    expect(await call('GET', 'shipments/rules-rerun')).toMatchObject({ status: 200, body: { looked: expect.any(Number), rows: expect.any(Array) } })
    expect(await call('POST', 'shipments/rules-rerun', { items: [] })).toMatchObject({ status: 400, body: { code: 'BAD_REQUEST' } })
    const p = await parcel((await order({ status: 'SHIPPED' })).id, 'IN_TRANSIT')
    expect(await call('POST', `shipments/${p.id}/mark-delivered`, {})).toMatchObject({ status: 200, body: { status: 'DELIVERED', orderDelivered: true } })
    expect((await call('GET', `outbound/orders/${(await order()).id}/rate`)).status, 'a refusal or a price, never "no such address"').not.toBe(500)
    expect((await call('GET', 'outbound/tracking-uploads/no-such-upload/answer')).status).toBe(404)
    const send = async () => (await call('POST', 'outbound/tracking-uploads/no-such-upload/carrier', { carrier: 'BRT', seen: null })).status
    expect(await send(), 'only a signed-in person sends another name').toBe(403)
    signedIn = 'test-person'
    expect(await send()).toBe(404)
    await app.close()
  }))
})
