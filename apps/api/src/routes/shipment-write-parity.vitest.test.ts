/**
 * MCP full control 07 O8 — the shipment writes Claude's shipping tools use move out of the routes into
 * services/fulfillment/shipment.service.ts (and the return label into services/returns/return-label.service.ts) with
 * NO change to what the routes do and answer. The snapshots in __snapshots__/shipment-write-parity.vitest.test.ts.snap
 * were written by the route code BEFORE the move: create (one, bulk), print label (MANUAL, Sendcloud, Amazon Buy
 * Shipping, refusals), hold, release, service, void label, and the return label — with the rows they leave.
 *
 * Real SQL (PGlite with the production schema) and the real route plugins; the carriers are mocked (nothing leaves the
 * machine) and answer the same every run. Ids and times the database makes are masked.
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
const carrier = vi.hoisted(() => ({ parcels: [] as unknown[], voided: [] as unknown[], next: 7000 }))
vi.mock('../services/sendcloud/index.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  resolveCredentials: vi.fn(async () => ({ publicKey: 'test', secretKey: 'test' })),
  resolveServiceMap: vi.fn(async () => null),
  getSendcloudMode: vi.fn(() => ({ dryRun: true, env: 'test' })),
  createParcel: vi.fn(async (_creds: unknown, input: Record<string, unknown>) => {
    carrier.parcels.push(input)
    const n = ++carrier.next
    return {
      id: n, tracking_number: `TEST-SC-${n}`, tracking_url: `https://track.example.test/${n}`,
      label: { normal_printer: [`https://label.example.test/${n}.pdf`] }, shipment: { id: 2001, name: 'Test Standard' }, status: { id: 1000 },
    }
  }),
  // T3 (D6) — the method prices the label's cost estimate reads (Sendcloud's parcel answer carries no price).
  listShippingMethods: vi.fn(async () => [
    { id: 2001, name: 'Test Standard', carrier: 'TEST', price: 4.9, minWeightKg: 0, maxWeightKg: 30 },
    { id: 2002, name: 'Test Express', carrier: 'TEST', price: 12.5, minWeightKg: 0, maxWeightKg: 30 },
  ]),
  voidParcel: vi.fn(async (_creds: unknown, parcelId: number) => {
    carrier.voided.push(parcelId)
    return { ok: true }
  }),
}))
vi.mock('../services/amazon-pushback/buy-shipping.js', () => ({
  getEligibleShippingServices: vi.fn(async () => [
    { shippingServiceName: 'TEST GROUND', carrierName: 'DPD', shippingServiceId: 'TEST-SVC', shippingServiceOfferId: 'TEST-OFFER-1', rate: { currencyCode: 'EUR', amount: 5.5 } },
  ]),
  createShipment: vi.fn(async () => ({
    amazonShipmentId: 'TEST-AMZ-SHIP-1', shippingServiceId: 'TEST-SVC', carrierName: 'DPD', trackingId: 'TEST-BS-TRACK-1',
    labelData: 'JVBERi0xLjQ=', labelFormat: 'PDF', rate: { currencyCode: 'EUR', amount: 5.5 }, dryRun: true,
  })),
  // T12 — the void of a Buy Shipping label (its account routing is pinned in buy-shipping.vitest.test.ts).
  cancelBuyShippingShipment: vi.fn(async () => ({ ok: true })),
}))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const MADE = new Set(['id', 'external_reference', 'createdAt', 'updatedAt', 'labelPrintedAt', 'heldAt', 'returnLabelGeneratedAt', 'workspaceId', 'occurredAt', 'shipmentId', 'orderItemId'])
const stable = (value: unknown) => JSON.parse(JSON.stringify(value, (key, v) => (MADE.has(key) ? '<made>' : v)))
const ADDRESS = { AddressLine1: 'Via Test 1', City: 'Testville', PostalCode: '00100', CountryCode: 'IT' }

describe('07 O8 — shipment writes: the routes answer exactly as before the move', () => {
  let app: FastifyInstance
  const post = async (url: string, payload: unknown = {}, method: 'POST' | 'PATCH' = 'POST') => {
    const response = await app.inject({ method, url: `/api${url}`, payload: payload as object })
    return { status: response.statusCode, body: stable(JSON.parse(response.body || '{}')) }
  }
  const shipmentOf = async (orderId: string) => stable(await inside(() => database.client.shipment.findMany({
    where: { orderId }, select: { id: true, status: true, carrierCode: true, serviceCode: true, serviceName: true, trackingNumber: true, labelUrl: true, sendcloudParcelId: true, costCents: true, costSource: true, heldReason: true },
  })))
  const ids: Record<string, string> = {}
  let signedIn: string | null = 'test-user-picker'

  beforeAll(async () => {
    database = await formulaDatabase()
    await inside(async () => {
      ids.warehouse = (await database.client.warehouse.create({ data: { id: 'test-wh', code: 'TEST-WH', name: 'Test warehouse', isDefault: true, addressLine1: 'Via Magazzino 1', city: 'Testville', postalCode: '00100', country: 'IT' } as never })).id
      const order = async (key: string, data: Record<string, unknown> = {}) => (await database.client.order.create({
        data: {
          id: `test-order-${key}`, channel: 'EBAY', channelOrderId: `TEST-${key}`, marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR',
          totalPrice: '20.00', customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: ADDRESS, purchaseDate: new Date('2026-04-01T10:00:00Z'),
          items: { create: [{ id: `test-item-${key}`, sku: `TEST-SKU-${key}`, quantity: 1, price: '20.00' }] }, ...data,
        } as never,
      })).id
      for (const key of ['single', 'bulk1', 'bulk2', 'manual', 'sendcloud', 'hold', 'service']) ids[key] = await order(key)
      ids.amazon = await order('amazon', { channel: 'AMAZON', fulfillmentMethod: 'FBM' })
      ids.returned = await order('returned', { status: 'DELIVERED' })
      ids.ret = (await database.client.return.create({ data: { id: 'test-return-1', orderId: ids.returned, channel: 'EBAY', rmaNumber: 'TEST-RMA-1' } as never })).id
    })
    app = Fastify()
    app.addHook('preHandler', (request, _reply, done) => {
      // T3 — the signed-in user (pick/pack attribute it); `signedIn = null` makes an anonymous request.
      if (signedIn) (request as unknown as { authUser: { id: string } }).authUser = { id: signedIn }
      withWorkspace(business, done)
    })
    const { default: fulfillmentRoutes } = await import('./fulfillment.routes.js')
    const { default: returnsRoutes } = await import('./returns.routes.js')
    await app.register(fulfillmentRoutes, { prefix: '/api' })
    await app.register(returnsRoutes, { prefix: '/api' })
    await app.ready()
  }, 180_000)

  afterAll(async () => {
    await app?.close()
    await database?.close()
  })

  it('create one, bulk create, and their refusals', async () => {
    expect([
      await post('/fulfillment/shipments', {}),
      await post('/fulfillment/shipments', { orderId: 'test-order-none' }),
      await post('/fulfillment/shipments', { orderId: ids.single, carrierCode: 'MANUAL' }),
      await post('/fulfillment/shipments/bulk-create', {}),
      await post('/fulfillment/shipments/bulk-create', { orderIds: [ids.bulk1, ids.bulk2, ids.single, 'test-order-none'], warehouseId: ids.warehouse }),
      await shipmentOf(ids.bulk1),
    ]).toMatchSnapshot()
  })

  it('print label: MANUAL, Sendcloud, Amazon Buy Shipping, a wrong channel, unknown', async () => {
    const make = (orderId: string, carrierCode: string) =>
      inside(() => database.client.shipment.create({ data: { orderId, warehouseId: ids.warehouse, carrierCode, status: 'DRAFT', weightGrams: 1200 } as never }))
    const manual = await make(ids.manual, 'MANUAL')
    const sendcloud = await make(ids.sendcloud, 'SENDCLOUD')
    const amazon = await make(ids.amazon, 'AMAZON_BUY_SHIPPING')
    const wrong = await make(ids.hold, 'AMAZON_BUY_SHIPPING')
    carrier.parcels.length = 0
    ids.labelled = sendcloud.id
    ids.wrong = wrong.id
    expect([
      await post(`/fulfillment/shipments/${manual.id}/print-label`),
      await post(`/fulfillment/shipments/${sendcloud.id}/print-label`),
      await post(`/fulfillment/shipments/${amazon.id}/print-label`),
      await post(`/fulfillment/shipments/${wrong.id}/print-label`),
      await post('/fulfillment/shipments/test-shipment-none/print-label'),
      stable(carrier.parcels),
      await shipmentOf(ids.sendcloud),
      await shipmentOf(ids.amazon),
    ]).toMatchSnapshot()
  })

  it('hold, release, service, void label', async () => {
    const draft = await inside(() => database.client.shipment.create({ data: { orderId: ids.service, carrierCode: 'SENDCLOUD', status: 'DRAFT' } as never }))
    carrier.voided.length = 0
    expect([
      await post(`/fulfillment/shipments/${draft.id}/hold`, { reason: '  Check the address  ' }),
      await post(`/fulfillment/shipments/${draft.id}/hold`, {}),
      await post(`/fulfillment/shipments/${draft.id}/release`),
      await post(`/fulfillment/shipments/${draft.id}/release`),
      await post(`/fulfillment/shipments/${ids.labelled}/hold`, {}),
      await post(`/fulfillment/shipments/${draft.id}/service`, { carrierCode: 'SENDCLOUD', serviceCode: '2001', serviceName: 'Test Standard' }, 'PATCH'),
      await post(`/fulfillment/shipments/${ids.labelled}/service`, { serviceCode: '2002' }, 'PATCH'),
      await post(`/fulfillment/shipments/${draft.id}/void-label`),
      await post(`/fulfillment/shipments/${ids.labelled}/void-label`),
      carrier.voided,
      await shipmentOf(ids.sendcloud),
      await post('/fulfillment/shipments/test-shipment-none/hold', {}),
    ]).toMatchSnapshot()
  })

  it('return label: generated once; a second time refused; unknown', async () => {
    carrier.parcels.length = 0
    expect([
      await post(`/fulfillment/returns/${ids.ret}/generate-label`),
      await post(`/fulfillment/returns/${ids.ret}/generate-label`),
      await post('/fulfillment/returns/test-return-none/generate-label'),
      stable(carrier.parcels),
    ]).toMatchSnapshot()
  })

  // Outbound T1 — one state table at every writer: a second print never buys a second label (N5); Picked never undoes
  // a shipped parcel (G14).
  it('T1: print-label twice buys one label; picked on SHIPPED is refused', async () => {
    const make = (status: string) =>
      inside(() => database.client.shipment.create({ data: { orderId: ids.service, warehouseId: ids.warehouse, carrierCode: 'SENDCLOUD', status, weightGrams: 900 } as never }))
    const twice = await make('PACKED')
    carrier.parcels.length = 0
    const first = await post(`/fulfillment/shipments/${twice.id}/print-label`)
    const second = await post(`/fulfillment/shipments/${twice.id}/print-label`)
    expect(first.status).toBe(200)
    expect(second.status).toBe(409)
    expect(second.body).toMatchObject({ code: 'SHIPMENT_STATE', from: 'LABEL_PRINTED', to: 'LABEL_PRINTED' })
    expect(carrier.parcels).toHaveLength(1)

    const shipped = await make('SHIPPED')
    const refused = await post(`/fulfillment/pick-list/${shipped.id}/picked`, { pickedBy: 'tester' })
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({ success: false, code: 'SHIPMENT_STATE', from: 'SHIPPED', to: 'PICKED' })
    const after = await inside(() => database.client.shipment.findUnique({ where: { id: shipped.id }, select: { status: true, pickedAt: true } }))
    expect(after).toEqual({ status: 'SHIPPED', pickedAt: null })

    const draft = await make('DRAFT')
    const picked = await post(`/fulfillment/pick-list/${draft.id}/picked`, { pickedBy: 'tester' })
    expect(picked.status).toBe(200)
    expect(picked.body.shipment).toMatchObject({ status: 'PICKED', pickedBy: 'test-user-picker' })
    expect((await post('/fulfillment/pick-list/test-shipment-none/picked', {})).status).toBe(404)
  })
  // Outbound T3 (S3) — who picked and packed is the signed-in user, never a body value; no user, no write.
  it('T3: picked and pack record the signed-in user; the body value is ignored; anonymous is refused', async () => {
    const make = (status: string) =>
      inside(() => database.client.shipment.create({ data: { orderId: ids.service, warehouseId: ids.warehouse, carrierCode: 'SENDCLOUD', status } as never }))
    const row = (id: string) => inside(() => database.client.shipment.findUnique({ where: { id }, select: { status: true, pickedBy: true, packedBy: true, pickedAt: true, packedAt: true } }))
    const draft = await make('DRAFT')
    signedIn = null
    try {
      expect((await post(`/fulfillment/pick-list/${draft.id}/picked`, { pickedBy: 'someone-else' })).status).toBe(403)
      expect((await post(`/fulfillment/shipments/${draft.id}/pack`, { packedBy: 'someone-else', weightGrams: 800 })).status).toBe(403)
      expect(await row(draft.id)).toEqual({ status: 'DRAFT', pickedBy: null, packedBy: null, pickedAt: null, packedAt: null })
    } finally {
      signedIn = 'test-user-picker'
    }
    const picked = await post(`/fulfillment/pick-list/${draft.id}/picked`, { pickedBy: 'someone-else' })
    expect(picked.status).toBe(200)
    expect(picked.body.shipment).toMatchObject({ status: 'PICKED', pickedBy: 'test-user-picker' })
    signedIn = 'test-user-packer'
    try {
      const packed = await post(`/fulfillment/shipments/${draft.id}/pack`, { packedBy: 'someone-else', weightGrams: 800 })
      expect(packed.status).toBe(200)
      expect(packed.body).toMatchObject({ status: 'PACKED', packedBy: 'test-user-packer', pickedBy: 'test-user-picker', weightGrams: 800 })
    } finally {
      signedIn = 'test-user-picker'
    }
  })

  // Outbound T3 (S3 / D6) — every label writer says where its cost came from.
  it('T3: costSource per label writer — Buy Shipping quote, Sendcloud estimate, MANUAL none; void clears the estimate', async () => {
    const amazon = await inside(() => database.client.shipment.findFirst({ where: { orderId: ids.amazon }, select: { costCents: true, currencyCode: true, costSource: true } }))
    expect(amazon).toEqual({ costCents: 550, currencyCode: 'EUR', costSource: 'BUY_SHIPPING_QUOTE' })
    const manual = await inside(() => database.client.shipment.findFirst({ where: { orderId: ids.manual }, select: { costCents: true, costSource: true } }))
    expect(manual).toEqual({ costCents: null, costSource: null })

    const sendcloud = await inside(() => database.client.shipment.create({ data: { orderId: ids.service, warehouseId: ids.warehouse, carrierCode: 'SENDCLOUD', status: 'PACKED', weightGrams: 900 } as never }))
    const printed = await post(`/fulfillment/shipments/${sendcloud.id}/print-label`)
    expect(printed.status).toBe(200)
    expect(printed.body).toMatchObject({ status: 'LABEL_PRINTED', costCents: 490, currencyCode: 'EUR', costSource: 'SENDCLOUD_ESTIMATE' })
    const voided = await post(`/fulfillment/shipments/${sendcloud.id}/void-label`)
    expect(voided.status).toBe(200)
    expect(voided.body).toMatchObject({ costCents: null, costSource: null, sendcloudParcelId: null })
  })

  // Outbound T12 (G17, N6) — a label is voided on the carrier and account that printed it; a refusal or a lost answer
  // changes nothing locally; only LABEL_PRINTED; the signed-in user is the actor.
  describe('T12: void any label on the account that printed it', () => {
    let n = 0
    const LABEL_FIELDS = { status: true, sendcloudParcelId: true, carrierShipmentId: true, trackingNumber: true, trackingUrl: true, trackingCarrier: true, labelUrl: true, labelPrintedAt: true, costCents: true, costSource: true, labelAttemptId: true }
    const row = (id: string) => inside(() => database.client.shipment.findUnique({ where: { id }, select: LABEL_FIELDS }))
    const labelled = async (carrierCode: string, data: Record<string, unknown> = {}, orderData: Record<string, unknown> = {}) => {
      const key = `t12-${++n}`
      const order = await inside(() => database.client.order.create({
        data: {
          id: `test-order-${key}`, channel: 'EBAY', channelOrderId: `TEST-${key}`, marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR',
          totalPrice: '20.00', customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: ADDRESS, purchaseDate: new Date('2026-04-01T10:00:00Z'), ...orderData,
        } as never,
      }))
      return inside(() => database.client.shipment.create({
        data: {
          orderId: order.id, warehouseId: ids.warehouse, carrierCode, status: 'LABEL_PRINTED', weightGrams: 900, trackingNumber: `TEST-TRK-${key}`,
          trackingUrl: 'https://track.example.test/x', trackingCarrier: 'BRT', labelUrl: 'https://label.example.test/x.pdf', labelPrintedAt: new Date('2026-04-02T10:00:00Z'),
          costCents: 490, costSource: carrierCode === 'AMAZON_BUY_SHIPPING' ? 'BUY_SHIPPING_QUOTE' : carrierCode === 'SENDCLOUD' ? 'SENDCLOUD_ESTIMATE' : null, ...data,
        } as never,
      }))
    }
    const amazonOrder = (key: string) => ({ channel: 'AMAZON', fulfillmentMethod: 'FBM', channelOrderId: `TEST-AMZ-${key}` })
    const mocks = async () => ({
      sendcloud: vi.mocked(await import('../services/sendcloud/index.js')),
      amazon: vi.mocked(await import('../services/amazon-pushback/buy-shipping.js')),
    })
    const auditOf = (id: string, action: string) => vi.waitFor(async () => {
      const found = await inside(() => database.client.auditLog.findFirst({ where: { entityId: id, action }, select: { userId: true, before: true, metadata: true } }))
      if (!found) throw new Error(`no ${action} audit row yet`)
      return found
    })
    const CLEARED = { sendcloudParcelId: null, carrierShipmentId: null, trackingNumber: null, trackingUrl: null, trackingCarrier: null, labelUrl: null, labelPrintedAt: null, costCents: null, costSource: null, labelAttemptId: null }

    it('Sendcloud: the parcel is cancelled with the warehouse account; label fields, cost and claim cleared; audit names the user', async () => {
      const { sendcloud } = await mocks()
      const s = await labelled('SENDCLOUD', { sendcloudParcelId: '7101', carrierShipmentId: '7101' })
      vi.mocked(sendcloud.resolveCredentials).mockClear()
      carrier.voided.length = 0
      const answer = await post(`/fulfillment/shipments/${s.id}/void-label`)
      expect(answer.status).toBe(200)
      expect(carrier.voided).toEqual([7101])
      expect(sendcloud.resolveCredentials).toHaveBeenCalledWith(ids.warehouse)
      expect(await row(s.id)).toEqual({ status: 'PACKED', ...CLEARED })
      const audit = await auditOf(s.id, 'void-label')
      expect(audit).toMatchObject({ userId: 'test-user-picker', before: { carrierCode: 'SENDCLOUD', sendcloudParcelId: '7101' } })
    })

    it('Buy Shipping: cancelShipment with carrierShipmentId and the order id (its account); back to PACKED', async () => {
      const { amazon } = await mocks()
      const s = await labelled('AMAZON_BUY_SHIPPING', { carrierShipmentId: 'TEST-AMZ-SHIP-9' }, amazonOrder('9'))
      amazon.cancelBuyShippingShipment.mockClear()
      const answer = await post(`/fulfillment/shipments/${s.id}/void-label`)
      expect(answer.status).toBe(200)
      expect(amazon.cancelBuyShippingShipment).toHaveBeenCalledTimes(1)
      expect(amazon.cancelBuyShippingShipment).toHaveBeenCalledWith('TEST-AMZ-SHIP-9', 'TEST-AMZ-9')
      expect(await row(s.id)).toEqual({ status: 'PACKED', ...CLEARED })
      expect(await auditOf(s.id, 'void-label')).toMatchObject({ userId: 'test-user-picker', before: { carrierCode: 'AMAZON_BUY_SHIPPING', carrierShipmentId: 'TEST-AMZ-SHIP-9' } })
    })

    it('Buy Shipping bought before T11 (no carrierShipmentId): 409 VOID_IN_SELLER_CENTRAL, no call, nothing changed', async () => {
      const { amazon } = await mocks()
      const s = await labelled('AMAZON_BUY_SHIPPING', {}, amazonOrder('old'))
      amazon.cancelBuyShippingShipment.mockClear()
      const before = await row(s.id)
      const answer = await post(`/fulfillment/shipments/${s.id}/void-label`)
      expect(answer.status).toBe(409)
      expect(answer.body).toMatchObject({ code: 'VOID_IN_SELLER_CENTRAL' })
      expect(answer.body.error).toMatch(/Seller Central/)
      expect(amazon.cancelBuyShippingShipment).not.toHaveBeenCalled()
      expect(await row(s.id)).toEqual(before)
    })

    it('MANUAL: no carrier call; label and tracking cleared; no weight → DRAFT', async () => {
      const { amazon } = await mocks()
      const s = await labelled('MANUAL', { weightGrams: null, labelUrl: null, costCents: null })
      amazon.cancelBuyShippingShipment.mockClear()
      carrier.voided.length = 0
      const answer = await post(`/fulfillment/shipments/${s.id}/void-label`)
      expect(answer.status).toBe(200)
      expect(carrier.voided).toEqual([])
      expect(amazon.cancelBuyShippingShipment).not.toHaveBeenCalled()
      expect(await row(s.id)).toEqual({ status: 'DRAFT', ...CLEARED })
    })

    it('a carrier refusal: 502 with the reason, nothing changed locally (Sendcloud 4xx, Buy Shipping definite)', async () => {
      const { sendcloud, amazon } = await mocks()
      const sc = await labelled('SENDCLOUD', { sendcloudParcelId: '7102', carrierShipmentId: '7102' })
      const bs = await labelled('AMAZON_BUY_SHIPPING', { carrierShipmentId: 'TEST-AMZ-SHIP-10' }, amazonOrder('10'))
      const scBefore = await row(sc.id)
      const bsBefore = await row(bs.id)
      sendcloud.voidParcel.mockResolvedValueOnce({ ok: false, reason: 'Parcel is already in transit', httpStatus: 400 } as never)
      amazon.cancelBuyShippingShipment.mockResolvedValueOnce({ ok: false, reason: 'Shipment already picked up', definite: true } as never)
      const a = await post(`/fulfillment/shipments/${sc.id}/void-label`)
      const b = await post(`/fulfillment/shipments/${bs.id}/void-label`)
      expect(a).toMatchObject({ status: 502, body: { code: 'CARRIER_REFUSED', reason: 'Parcel is already in transit' } })
      expect(b).toMatchObject({ status: 502, body: { code: 'CARRIER_REFUSED', reason: 'Shipment already picked up' } })
      expect(await row(sc.id)).toEqual(scBefore)
      expect(await row(bs.id)).toEqual(bsBefore)
      expect(await auditOf(sc.id, 'void-label-failed')).toMatchObject({ userId: 'test-user-picker' })
    })

    it('no answer / timeout / 5xx: the label is kept and the answer says unknown — check the carrier', async () => {
      const { sendcloud, amazon } = await mocks()
      const timeout = await labelled('SENDCLOUD', { sendcloudParcelId: '7103', carrierShipmentId: '7103' })
      const fiveHundred = await labelled('SENDCLOUD', { sendcloudParcelId: '7104', carrierShipmentId: '7104' })
      const bs = await labelled('AMAZON_BUY_SHIPPING', { carrierShipmentId: 'TEST-AMZ-SHIP-11' }, amazonOrder('11'))
      const before = [await row(timeout.id), await row(fiveHundred.id), await row(bs.id)]
      sendcloud.voidParcel.mockRejectedValueOnce(Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }))
      sendcloud.voidParcel.mockResolvedValueOnce({ ok: false, reason: 'HTTP 503', httpStatus: 503 } as never)
      amazon.cancelBuyShippingShipment.mockResolvedValueOnce({ ok: false, reason: 'socket hang up', definite: false } as never)
      for (const s of [timeout, fiveHundred, bs]) {
        const answer = await post(`/fulfillment/shipments/${s.id}/void-label`)
        expect(answer.status).toBe(502)
        expect(answer.body.code).toBe('VOID_STATE_UNKNOWN')
        expect(answer.body.error).toMatch(/unknown.*check it with the carrier/i)
      }
      expect([await row(timeout.id), await row(fiveHundred.id), await row(bs.id)]).toEqual(before)
      expect(await auditOf(timeout.id, 'void-label-unknown')).toMatchObject({ userId: 'test-user-picker' })
    })

    it('only LABEL_PRINTED: a shipped label is refused 409; no carrier call', async () => {
      const s = await labelled('SENDCLOUD', { status: 'SHIPPED', sendcloudParcelId: '7105', carrierShipmentId: '7105' })
      carrier.voided.length = 0
      const answer = await post(`/fulfillment/shipments/${s.id}/void-label`)
      expect(answer.status).toBe(409)
      expect(answer.body).toMatchObject({ code: 'SHIPMENT_STATE', from: 'SHIPPED' })
      expect(carrier.voided).toEqual([])
      expect((await row(s.id))?.status).toBe('SHIPPED')
    })

    it('no signed-in user: 403 (single and bulk), no carrier call, nothing changed', async () => {
      const s = await labelled('SENDCLOUD', { sendcloudParcelId: '7106', carrierShipmentId: '7106' })
      const before = await row(s.id)
      carrier.voided.length = 0
      signedIn = null
      try {
        expect((await post(`/fulfillment/shipments/${s.id}/void-label`)).status).toBe(403)
        expect((await post('/fulfillment/shipments/bulk-void-label', { shipmentIds: [s.id] })).status).toBe(403)
      } finally {
        signedIn = 'test-user-picker'
      }
      expect(carrier.voided).toEqual([])
      expect(await row(s.id)).toEqual(before)
    })

    it('bulk void: the same path per carrier; unlabelled skipped; pre-T11 Buy Shipping fails with its reason', async () => {
      const { amazon } = await mocks()
      const sc = await labelled('SENDCLOUD', { sendcloudParcelId: '7107', carrierShipmentId: '7107' })
      const bs = await labelled('AMAZON_BUY_SHIPPING', { carrierShipmentId: 'TEST-AMZ-SHIP-12' }, amazonOrder('12'))
      const old = await labelled('AMAZON_BUY_SHIPPING', {}, amazonOrder('12old'))
      const draft = await labelled('MANUAL', { status: 'DRAFT', labelUrl: null, trackingNumber: null })
      amazon.cancelBuyShippingShipment.mockClear()
      carrier.voided.length = 0
      const answer = await post('/fulfillment/shipments/bulk-void-label', { shipmentIds: [sc.id, bs.id, old.id, draft.id] })
      expect(answer.status).toBe(200)
      expect(answer.body).toMatchObject({ voided: 2, failed: 1, skipped: 1 })
      expect(answer.body.results.filter((r: { ok: boolean }) => !r.ok)).toEqual([{ id: '<made>', ok: false, reason: expect.stringMatching(/Seller Central/) }])
      expect(carrier.voided).toEqual([7107])
      expect(amazon.cancelBuyShippingShipment).toHaveBeenCalledWith('TEST-AMZ-SHIP-12', 'TEST-AMZ-12')
      expect((await row(sc.id))?.status).toBe('PACKED')
      expect((await row(bs.id))?.status).toBe('PACKED')
      expect(await auditOf(bs.id, 'void-label')).toMatchObject({ userId: 'test-user-picker', metadata: { bulk: true } })
    })
  })

  it('T3: the Sendcloud estimate — matched by method id, else name; unknown when unlisted or unpriced', async () => {
    const { sendcloudCostEstimate, sendcloudMethodsForEstimate } = await import('../services/fulfillment/shipment-cost.js')
    const methods = [{ id: 1, name: 'A', price: 4.5 }, { id: 2, name: 'B', price: 0 }]
    expect(sendcloudCostEstimate(methods, { shipment: { id: 1, name: 'zzz' } })).toEqual({ costCents: 450, currencyCode: 'EUR', costSource: 'SENDCLOUD_ESTIMATE' })
    expect(sendcloudCostEstimate(methods, { shipment: { name: 'A' } })).toMatchObject({ costCents: 450 })
    expect(sendcloudCostEstimate(methods, { shipment: { id: 2 } })).toBeNull()
    expect(sendcloudCostEstimate(methods, { shipment: { id: 9, name: 'none' } })).toBeNull()
    expect(sendcloudCostEstimate([], null)).toBeNull()
    expect(await sendcloudMethodsForEstimate(async () => { throw new Error('down') })).toEqual([])
    expect(await sendcloudMethodsForEstimate(() => new Promise(() => {}), 10)).toEqual([])
  })
})
