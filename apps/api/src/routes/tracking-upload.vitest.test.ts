/**
 * MCP full control 07 O9 — the tracking upload to the channel has one writer (services/fulfillment/tracking-upload),
 * and it is no longer reached only from a Sendcloud SHIPPED webhook.
 *
 *   1. The webhook path is unchanged: a signed SHIPPED scan writes exactly the row it wrote before (snapshot written by
 *      the code before the change), and a repeated scan writes no second one.
 *   2. RED before O9: a MANUAL-carrier shipment never reached the channel — no route set its tracking number (the label
 *      step's hint promised one), and marking it shipped (one, bulk, or the Orders page's legacy bulk) queued nothing.
 *      Now: PATCH /fulfillment/shipments/:id/tracking sets it, and marking it shipped queues one upload.
 *   3. One upload per shipment: marking it shipped again queues no second one.
 *   4. An order Amazon ships never gets an upload from Nexus (FBA, MCF; fail closed), nor does a channel the upload job
 *      cannot serve (WooCommerce, manual orders). Etsy is served since O17 (order-ops.tools.vitest.test.ts).
 *
 * Real SQL (PGlite with the production schema) and the real route plugins.
 */
import { createHmac } from 'node:crypto'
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

const SECRET = 'test-webhook-secret'
const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const ids: Record<string, string> = {}
const uploadsOf = (shipmentId: string) => inside(() => database.client.trackingMessageLog.findMany({
  where: { shipmentId }, select: { channel: true, marketplace: true, status: true, requestPayload: true },
}))

describe('07 O9 — tracking uploads', () => {
  let app: FastifyInstance
  const call = (method: 'POST' | 'PATCH', url: string, payload: unknown = {}) => app.inject({ method, url: `/api${url}`, payload: payload as object })

  beforeAll(async () => {
    vi.stubEnv('NEXUS_SENDCLOUD_WEBHOOK_SECRET', SECRET)
    database = await formulaDatabase()
    await inside(async () => {
      const order = async (key: string, data: Record<string, unknown> = {}) => (await database.client.order.create({
        data: {
          channel: 'EBAY', channelOrderId: `TEST-O9-${key}`, marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '10.00',
          customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: { city: 'Testville' }, fulfillmentMethod: 'MFN', ...data,
        } as never,
      })).id
      const shipment = async (orderId: string, data: Record<string, unknown>) => (await database.client.shipment.create({ data: { orderId, status: 'LABEL_PRINTED', ...data } as never })).id
      ids.webhook = await shipment(await order('WEBHOOK', { id: 'test-o9-order-webhook' }), { id: 'test-o9-shipment-webhook', carrierCode: 'SENDCLOUD', sendcloudParcelId: '424242', trackingNumber: 'TEST-SC-TRACK' })
      ids.manual = await shipment(await order('MANUAL'), { carrierCode: 'MANUAL' })
      ids.manualBulk = await shipment(await order('MANUAL-BULK'), { carrierCode: 'MANUAL', trackingNumber: 'TEST-MANUAL-BULK' })
      ids.legacyOrder = await order('LEGACY', { status: 'PENDING' })
      ids.legacy = await shipment(ids.legacyOrder, { carrierCode: 'MANUAL', trackingNumber: 'TEST-MANUAL-LEGACY' })
      ids.noTracking = await shipment(await order('NO-TRACKING'), { carrierCode: 'MANUAL' })
      ids.fba = await shipment(await order('FBA', { channel: 'AMAZON', fulfillmentMethod: 'FBA' }), { carrierCode: 'MANUAL', trackingNumber: 'TEST-FBA-TRACK' })
      ids.woo = await shipment(await order('WOO', { channel: 'WOOCOMMERCE', fulfillmentMethod: null }), { carrierCode: 'MANUAL', trackingNumber: 'TEST-WOO-TRACK' })
      ids.earlyShipped = await shipment(await order('EARLY-SHIPPED'), { status: 'SHIPPED', shippedAt: new Date('2026-04-01T08:00:00Z'), carrierCode: 'SENDCLOUD', sendcloudParcelId: '515151', trackingNumber: 'TEST-SC-EARLY' })
      ids.firstTransit = await shipment(await order('FIRST-TRANSIT'), { carrierCode: 'SENDCLOUD', sendcloudParcelId: '616161', trackingNumber: 'TEST-SC-TRANSIT' })
      ids.t4Scan = await shipment(await order('T4-SCAN'), { carrierCode: 'SENDCLOUD', sendcloudParcelId: '717171', trackingNumber: 'TEST-SC-T4' })
      ids.t8Amazon = await shipment(await order('T8-AMAZON', { channel: 'AMAZON' }), { carrierCode: 'MANUAL' })
      ids.t8Other = await shipment(await order('T8-OTHER', { channel: 'ETSY' }), { carrierCode: 'MANUAL' })
      ids.t8Legacy = await shipment(await order('T8-LEGACY'), { carrierCode: 'MANUAL' })
      ids.t8Sent = await shipment(await order('T8-SENT'), { carrierCode: 'MANUAL' })
      await database.client.trackingMessageLog.create({ data: { shipmentId: ids.t8Sent, channel: 'EBAY', marketplace: 'IT', status: 'SUCCESS', requestPayload: {} } as never })
      // K5 review — a MANUAL shipment before any label (PACKED), and a PENDING order with no shipment at all.
      ids.manualPacked = await shipment(await order('K5-PACKED'), { carrierCode: 'MANUAL', status: 'PACKED', trackingNumber: 'TEST-K5-PACKED' })
      ids.sendcloudPacked = await shipment(await order('K5-SC-PACKED'), { carrierCode: 'SENDCLOUD', status: 'PACKED' })
      ids.noShipmentOrder = await order('K5-NO-SHIPMENT', { status: 'PENDING' })
      ids.processingOrder = await order('K5-PROCESSING', { status: 'PROCESSING' })
    })
    app = Fastify()
    app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(business, done) })
    const { default: fulfillmentRoutes } = await import('./fulfillment.routes.js')
    const { sendcloudWebhookRoutes } = await import('./sendcloud-webhooks.routes.js')
    const { ordersRoutes } = await import('./orders.routes.js')
    await app.register(fulfillmentRoutes, { prefix: '/api' })
    await app.register(sendcloudWebhookRoutes)
    await app.register(ordersRoutes)
    await app.ready()
  }, 180_000)

  afterAll(async () => {
    vi.unstubAllEnvs()
    await app?.close()
    await database?.close()
  })

  it('the webhook path is unchanged: a SHIPPED scan writes its one upload; a repeat writes none', async () => {
    const scan = async (timestamp: number) => {
      const body = JSON.stringify({ action: 'parcel_status_changed', timestamp, parcel: { id: 424242, tracking_number: 'TEST-SC-TRACK', tracking_url: 'https://track.example.test/1', status: { id: 3, message: 'Picked up' }, carrier: { code: 'brt' } } })
      return app.inject({ method: 'POST', url: '/api/webhooks/sendcloud', payload: body, headers: { 'content-type': 'application/json', 'sendcloud-signature': createHmac('sha256', SECRET).update(body).digest('hex') } })
    }
    expect((await scan(1775000000)).statusCode).toBe(200)
    expect((await scan(1775000600)).statusCode).toBe(200)
    expect(await uploadsOf(ids.webhook)).toMatchSnapshot()
  })

  const scanOf = (parcelId: number, statusId: number, timestamp: number) => {
    const body = JSON.stringify({ action: 'parcel_status_changed', timestamp, parcel: { id: parcelId, tracking_number: `TEST-SC-${parcelId}`, status: { id: statusId, message: 'Test scan' }, carrier: { code: 'brt' } } })
    return app.inject({ method: 'POST', url: '/api/webhooks/sendcloud', payload: body, headers: { 'content-type': 'application/json', 'sendcloud-signature': createHmac('sha256', SECRET).update(body).digest('hex') } })
  }

  it('T9 N4: a shipment marked shipped before the carrier\'s first scan still gets its upload, once', async () => {
    expect((await scanOf(515151, 3, 1775100000)).statusCode).toBe(200)
    expect((await scanOf(515151, 4, 1775103600)).statusCode).toBe(200)
    expect(await uploadsOf(ids.earlyShipped)).toEqual([
      { channel: 'EBAY', marketplace: 'IT', status: 'PENDING', requestPayload: expect.objectContaining({ trackingNumber: 'TEST-SC-515151', shippedAt: '2026-04-01T08:00:00.000Z', shipmentId: ids.earlyShipped }) },
    ])
  })

  it('T9 N4: a first scan that is already IN_TRANSIT queues the upload; later scans, even after it failed, add none', async () => {
    expect((await scanOf(616161, 4, 1775200000)).statusCode).toBe(200)
    expect(await uploadsOf(ids.firstTransit)).toEqual([expect.objectContaining({ status: 'PENDING', requestPayload: expect.objectContaining({ trackingNumber: 'TEST-SC-616161' }) })])
    await inside(() => database.client.trackingMessageLog.updateMany({ where: { shipmentId: ids.firstTransit }, data: { status: 'FAILED' } }))
    expect((await scanOf(616161, 11, 1775300000)).statusCode).toBe(200)
    expect(await uploadsOf(ids.firstTransit)).toEqual([expect.objectContaining({ status: 'FAILED' })])
  })

  it('a MANUAL shipment: its tracking number is set, and marking it shipped queues one upload; again, none more', async () => {
    const set = await call('PATCH', `/fulfillment/shipments/${ids.manual}/tracking`, { trackingNumber: ' TEST-MANUAL-1 ', carrierName: 'GLS' })
    expect(set.statusCode, set.body).toBe(200)
    expect(set.json()).toMatchObject({ trackingNumber: 'TEST-MANUAL-1' })
    expect((await call('POST', `/fulfillment/shipments/${ids.manual}/mark-shipped`)).statusCode).toBe(200)
    expect((await call('POST', `/fulfillment/shipments/${ids.manual}/mark-shipped`)).statusCode).toBe(200)
    expect(await uploadsOf(ids.manual)).toEqual([
      { channel: 'EBAY', marketplace: 'IT', status: 'PENDING', requestPayload: expect.objectContaining({ trackingNumber: 'TEST-MANUAL-1', carrierCode: 'MANUAL', shipmentId: ids.manual }) },
    ])
  })

  it('the bulk mark-shipped and the Orders page\'s legacy bulk queue the MANUAL uploads too', async () => {
    expect((await call('POST', '/fulfillment/shipments/bulk-mark-shipped', { shipmentIds: [ids.manualBulk] })).statusCode).toBe(200)
    expect(await uploadsOf(ids.manualBulk)).toEqual([expect.objectContaining({ status: 'PENDING', requestPayload: expect.objectContaining({ trackingNumber: 'TEST-MANUAL-BULK' }) })])
    expect((await call('POST', '/orders/bulk-mark-shipped', { orderIds: [ids.legacyOrder] })).statusCode).toBe(200)
    expect(await uploadsOf(ids.legacy)).toEqual([expect.objectContaining({ status: 'PENDING', requestPayload: expect.objectContaining({ trackingNumber: 'TEST-MANUAL-LEGACY' }) })])
  })

  it('K5: a MANUAL shipment before its label (PACKED, tracked) is marked shipped through the state table and queues one upload; a Sendcloud one without a label is refused 409', async () => {
    const one = await call('POST', `/fulfillment/shipments/${ids.manualPacked}/mark-shipped`)
    expect(one.statusCode, one.body).toBe(200)
    expect(one.json()).toMatchObject({ status: 'SHIPPED' })
    expect((await call('POST', `/fulfillment/shipments/${ids.manualPacked}/mark-shipped`)).statusCode).toBe(200)
    expect(await uploadsOf(ids.manualPacked)).toEqual([expect.objectContaining({ status: 'PENDING', requestPayload: expect.objectContaining({ trackingNumber: 'TEST-K5-PACKED' }) })])
    const sc = await call('POST', `/fulfillment/shipments/${ids.sendcloudPacked}/mark-shipped`)
    expect(sc.statusCode).toBe(409)
    expect(sc.json()).toMatchObject({ code: 'SHIPMENT_STATE', from: 'PACKED' })
  })

  // Until 2026-12-24 a PROCESSING order was passed over without a word. PROCESSING is Amazon's "Unshipped" and eBay's paid order:
  // the very orders that are to ship. Outbound's queue ships both states too, through the same writer.
  it('K5: the Orders bulk on an order that is to ship and has no shipment creates a MANUAL shipment and ships it; Order.status stays (D2)', async () => {
    const r = await call('POST', '/orders/bulk-mark-shipped', { orderIds: [ids.noShipmentOrder, ids.processingOrder] })
    expect(r.statusCode, r.body).toBe(200)
    expect(r.json()).toMatchObject({ ok: true, updated: 2, shipped: 2, refused: [] })
    const made = await inside(() => database.client.shipment.findMany({ where: { orderId: { in: [ids.noShipmentOrder, ids.processingOrder] } }, orderBy: { createdAt: 'asc' }, select: { orderId: true, carrierCode: true, status: true, shippedAt: true } }))
    expect(made).toEqual([ids.noShipmentOrder, ids.processingOrder].map((orderId) => ({ orderId, carrierCode: 'MANUAL', status: 'SHIPPED', shippedAt: expect.any(Date) })))
    const order = await inside(() => database.client.order.findUniqueOrThrow({ where: { id: ids.noShipmentOrder }, select: { status: true, shippedAt: true } }))
    expect(order).toEqual({ status: 'PENDING', shippedAt: expect.any(Date) })
    expect((await call('POST', '/orders/bulk-mark-shipped', { orderIds: [ids.noShipmentOrder] })).json()).toMatchObject({ updated: 0, shipped: 0, refused: [{ orderId: ids.noShipmentOrder, reason: 'Every parcel of this order has left already.' }] })
  })

  it('no upload without a tracking number, for an order Amazon ships, or for a channel the job cannot serve', async () => {
    for (const id of [ids.noTracking, ids.fba, ids.woo]) {
      expect((await call('POST', `/fulfillment/shipments/${id}/mark-shipped`)).statusCode).toBe(200)
      expect(await uploadsOf(id)).toEqual([])
    }
  })

  it('the tracking number is refused for a shipment that is not MANUAL, or whose message to the channel is on its way', async () => {
    expect((await call('PATCH', `/fulfillment/shipments/${ids.webhook}/tracking`, { trackingNumber: 'X1' })).statusCode).toBe(400)
    expect((await call('PATCH', `/fulfillment/shipments/${ids.manual}/tracking`, { trackingNumber: 'X1' })).json()).toMatchObject({ code: 'TRACKING_ALREADY_QUEUED' })
    expect((await call('PATCH', `/fulfillment/shipments/${ids.noTracking}/tracking`, { trackingNumber: '' })).statusCode).toBe(400)
    expect((await call('PATCH', '/fulfillment/shipments/test-shipment-none/tracking', { trackingNumber: 'X1' })).statusCode).toBe(404)
  })

  it('the tracking link is a web address: the buyer\'s mail, the shop and the Track button open it', async () => {
    for (const trackingUrl of ['track.test/1', 'file:///track/1', 'other:1']) {
      const r = await call('PATCH', `/fulfillment/shipments/${ids.noTracking}/tracking`, { trackingNumber: 'X1', trackingUrl })
      expect([r.statusCode, r.json().code]).toEqual([400, 'TRACKING_LINK_NOT_VALID'])
    }
    expect(await inside(() => database.client.shipment.findUniqueOrThrow({ where: { id: ids.noTracking }, select: { trackingNumber: true, trackingUrl: true } }))).toEqual({ trackingNumber: null, trackingUrl: null })
  })

  it('T4: the webhook keeps the newest scan on the shipment (lastTrackingCode / lastTrackingAt); an older replay leaves it', async () => {
    const last = () => inside(() => database.client.shipment.findUniqueOrThrow({ where: { id: ids.t4Scan }, select: { lastTrackingCode: true, lastTrackingAt: true } }))
    expect(await last()).toEqual({ lastTrackingCode: null, lastTrackingAt: null })
    expect((await scanOf(717171, 80, 1775400000)).statusCode).toBe(200)
    expect(await last()).toEqual({ lastTrackingCode: 'EXCEPTION', lastTrackingAt: new Date(1775400000 * 1000) })
    expect((await scanOf(717171, 4, 1775300000)).statusCode).toBe(200)
    expect(await last()).toEqual({ lastTrackingCode: 'EXCEPTION', lastTrackingAt: new Date(1775400000 * 1000) })
    expect((await scanOf(717171, 11, 1775500000)).statusCode).toBe(200)
    expect(await last()).toEqual({ lastTrackingCode: 'DELIVERED', lastTrackingAt: new Date(1775500000 * 1000) })
  })

  // ── T8 (N2, G9, G23) — the real carrier ─────────────────────────────────────────────────────────────────────
  const shipmentOf = (id: string) => inside(() => database.client.shipment.findUniqueOrThrow({ where: { id }, select: { trackingCarrier: true, serviceName: true, trackingUrl: true, trackingNumber: true } }))

  it('T8: the Sendcloud webhook records the real carrier (carrier.code brt → BRT)', async () => {
    expect(await shipmentOf(ids.webhook)).toMatchObject({ trackingCarrier: 'BRT' })
  })

  it('T8: PATCH tracking takes a carrier key valid for the order\'s channel, and fills the tracking page', async () => {
    const set = await call('PATCH', `/fulfillment/shipments/${ids.t8Amazon}/tracking`, { trackingNumber: 'TEST-T8-1', carrier: 'NOT_A_CARRIER' })
    expect(set.statusCode).toBe(400)
    expect(set.json()).toMatchObject({ code: 'CARRIER_NOT_VALID_FOR_CHANNEL' })
    const ok = await call('PATCH', `/fulfillment/shipments/${ids.t8Amazon}/tracking`, { trackingNumber: 'TEST-T8-1', carrier: 'POSTE_ITALIANE' })
    expect(ok.statusCode, ok.body).toBe(200)
    expect(await shipmentOf(ids.t8Amazon)).toEqual({ trackingCarrier: 'POSTE_ITALIANE', serviceName: 'Poste Italiane', trackingNumber: 'TEST-T8-1', trackingUrl: 'https://www.poste.it/cerca/index.html#/risultati-spedizioni/TEST-T8-1' })
  })

  it('T8: carrier OTHER needs carrierOther (free text, stored as the carrier\'s name)', async () => {
    const missing = await call('PATCH', `/fulfillment/shipments/${ids.t8Other}/tracking`, { trackingNumber: 'TEST-T8-2', carrier: 'OTHER' })
    expect(missing.statusCode).toBe(400)
    expect(missing.json()).toMatchObject({ code: 'CARRIER_NOT_VALID_FOR_CHANNEL' })
    expect((await call('PATCH', `/fulfillment/shipments/${ids.t8Other}/tracking`, { trackingNumber: 'TEST-T8-2', carrier: 'OTHER', carrierOther: 'Fercam' })).statusCode).toBe(200)
    expect(await shipmentOf(ids.t8Other)).toMatchObject({ trackingCarrier: 'Fercam', serviceName: 'Fercam', trackingUrl: null })
  })

  it('T8: the old body (carrierName) still works and maps to a key when the registry knows it', async () => {
    expect((await call('PATCH', `/fulfillment/shipments/${ids.t8Legacy}/tracking`, { trackingNumber: 'TEST-T8-3', carrierName: 'GLS' })).statusCode).toBe(200)
    expect(await shipmentOf(ids.t8Legacy)).toMatchObject({ trackingCarrier: 'GLS', serviceName: 'GLS' })
  })

  it('T8: refused once the channel has the tracking (409 TRACKING_ALREADY_SENT)', async () => {
    const res = await call('PATCH', `/fulfillment/shipments/${ids.t8Sent}/tracking`, { trackingNumber: 'TEST-T8-4', carrier: 'BRT' })
    expect(res.statusCode).toBe(409)
    expect(res.json()).toMatchObject({ code: 'TRACKING_ALREADY_SENT' })
  })

  it('T8: GET carriers/tracking-options lists each channel\'s names, OTHER last; a missing channel is refused', async () => {
    const amazon = await app.inject({ method: 'GET', url: '/api/fulfillment/carriers/tracking-options?channel=amazon' })
    expect(amazon.statusCode).toBe(200)
    const body = amazon.json() as { channel: string; carriers: Array<{ key: string; channelName: string }> }
    expect(body.channel).toBe('AMAZON')
    expect(body.carriers).toContainEqual(expect.objectContaining({ key: 'BRT', channelName: 'BRT' }))
    expect(body.carriers.at(-1)).toMatchObject({ key: 'OTHER' })
    const ebay = (await app.inject({ method: 'GET', url: '/api/fulfillment/carriers/tracking-options?channel=EBAY' })).json() as typeof body
    expect(ebay.carriers).toContainEqual(expect.objectContaining({ key: 'POSTE_ITALIANE', channelName: 'PosteItaliane' }))
    expect((await app.inject({ method: 'GET', url: '/api/fulfillment/carriers/tracking-options' })).statusCode).toBe(400)
  })
})
