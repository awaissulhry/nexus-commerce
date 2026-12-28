/**
 * Outbound v2 (ov2/api-label-buy-guard) — Buy label buys exactly the rate the person picked, at no more than the price
 * they saw, or nothing. Through the real route plugin and the real command receipts (Idempotency-Key), on real SQL
 * (PGlite, production schema). Sendcloud and Amazon Buy Shipping are plain mocks: nothing leaves the machine.
 *
 *   picked      POST /fulfillment/shipments/:id/print-label { source, carrier, serviceName, priceCents, currencyCode }:
 *               the server re-quotes; a higher price → 409 PRICE_CHANGED { now }, a service no longer offered →
 *               409 RATE_GONE, a rate of another source than the parcel's carrier → 409 SOURCE_MISMATCH; the carrier
 *               is never called then and no claim is left behind
 *   service     PATCH /fulfillment/shipments/:id/service while a purchase holds the claim → 409 LABEL_IN_PROGRESS
 *   no body     the old behaviour (Sendcloud: the service map; Amazon: the cheapest)
 *   money moved the label was bought / voided at the carrier but the row changed meanwhile → 409
 *               LABEL_BOUGHT_STATE_CHANGED / VOIDED_STATE_CHANGED, never SHIPMENT_STATE ("nothing happened")
 *   replay      the same Idempotency-Key twice → one purchase, the first answer replayed (print-label and split)
 *
 * Trap (LEDGER fix-stack-rates): plain mock factories, the mocked modules preloaded in beforeAll.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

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

type Method = { id: number; name: string; carrier: string; price: number; minWeightKg: number; maxWeightKg: number }
type Eligible = { shippingServiceName: string; carrierName: string; shippingServiceId: string; shippingServiceOfferId: string; rate: { currencyCode: string; amount: number } }
const carrier = vi.hoisted(() => ({
  methods: [] as Method[],
  parcels: [] as Array<Record<string, any>>,
  voided: [] as unknown[],
  eligibility: [] as Eligible[],
  /** What the channel/market service map would pick (the old Sendcloud choice). */
  serviceMap: null as number | null,
  buys: [] as Array<{ offerId: string }>,
  /** Runs inside the carrier call, after the charge would have happened (a writer that moves the row meanwhile). */
  during: null as null | (() => Promise<void>),
  next: 8000,
}))

vi.mock('../sendcloud/index.js', () => {
  class SendcloudError extends Error {
    constructor(message: string, readonly status: number, readonly code: string | null, readonly body?: unknown) {
      super(message)
      this.name = 'SendcloudError'
    }
  }
  return {
    SendcloudError,
    resolveCredentials: async () => ({ publicKey: 'test', secretKey: 'test' }),
    resolveServiceMap: async () => carrier.serviceMap,
    getSendcloudMode: () => ({ dryRun: true, env: 'test' }),
    listShippingMethods: async () => carrier.methods,
    findParcelsByReference: async () => [],
    createParcel: async (_creds: unknown, input: Record<string, any>) => {
      carrier.parcels.push(input)
      if (carrier.during) await carrier.during()
      const n = ++carrier.next
      const method = carrier.methods.find((m) => input.shipment && String(m.id) === String(input.shipment.id))
      return {
        id: n, tracking_number: `TEST-SC-${n}`, tracking_url: null, label: { normal_printer: [`https://label.example.test/${n}.pdf`] },
        shipment: method ? { id: method.id, name: method.name } : { id: 3001, name: 'Test Standard' }, status: { id: 1000 }, carrier: { code: 'brt' },
      }
    },
    voidParcel: async (_creds: unknown, parcelId: number) => {
      carrier.voided.push(parcelId)
      if (carrier.during) await carrier.during()
      return { ok: true }
    },
  }
})
vi.mock('../amazon-pushback/buy-shipping.js', () => ({
  getEligibleShippingServices: async () => carrier.eligibility,
  createShipment: async (_details: unknown, service: { shippingServiceId: string; shippingServiceOfferId: string }) => {
    const offerId = service.shippingServiceOfferId
    carrier.buys.push({ offerId })
    if (carrier.during) await carrier.during()
    const bought = carrier.eligibility.find((s) => s.shippingServiceOfferId === offerId)
    return {
      amazonShipmentId: 'TEST-AMZ-SHIP-9', shippingServiceId: bought?.shippingServiceId ?? 'TEST-SVC', carrierName: bought?.carrierName ?? 'DPD',
      trackingId: 'TEST-BS-TRACK-9', labelData: 'JVBERi0xLjQ=', labelFormat: 'PDF', rate: bought?.rate ?? { currencyCode: 'EUR', amount: 5.5 }, status: 'Purchased', dryRun: true,
    }
  },
  cancelBuyShippingShipment: async () => {
    if (carrier.during) await carrier.during()
    return { ok: true }
  },
}))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const ADDRESS = { AddressLine1: 'Via Test 1', City: 'Testville', PostalCode: '00100', CountryCode: 'IT' }
const METHODS: Method[] = [
  { id: 3001, name: 'Test Standard', carrier: 'brt', price: 4.9, minWeightKg: 0, maxWeightKg: 30 },
  { id: 3002, name: 'Test Express', carrier: 'gls', price: 12.5, minWeightKg: 0, maxWeightKg: 30 },
]
const DPD: Eligible = { shippingServiceName: 'TEST GROUND', carrierName: 'DPD', shippingServiceId: 'TEST-SVC-DPD', shippingServiceOfferId: 'TEST-OFFER-DPD-1', rate: { currencyCode: 'EUR', amount: 5.5 } }
const UPS: Eligible = { shippingServiceName: 'TEST STANDARD', carrierName: 'UPS', shippingServiceId: 'TEST-SVC-UPS', shippingServiceOfferId: 'TEST-OFFER-UPS-1', rate: { currencyCode: 'EUR', amount: 6.49 } }

let app: FastifyInstance
let n = 0
type Json = any

async function shipment(carrierCode: string, data: Record<string, unknown> = {}) {
  const key = `guard-${++n}`
  const channel = carrierCode === 'AMAZON_BUY_SHIPPING' ? 'AMAZON' : 'EBAY'
  return inside(async () => {
    const order = await database.client.order.create({
      data: {
        id: `test-order-${key}`, channel, channelOrderId: `TEST-${key}`, marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR',
        totalPrice: '20.00', customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: ADDRESS, purchaseDate: new Date('2026-04-01T10:00:00Z'),
        ...(channel === 'AMAZON' ? { fulfillmentMethod: 'FBM' } : {}),
        items: { create: [{ id: `test-item-${key}`, sku: `TEST-SKU-${key}`, quantity: 2, price: '10.00' }] },
      } as never,
    })
    const row = await database.client.shipment.create({
      data: {
        orderId: order.id, warehouseId: 'test-wh', carrierCode, status: 'PACKED', weightGrams: 900,
        items: { create: [{ orderItemId: `test-item-${key}`, sku: `TEST-SKU-${key}`, quantity: 2 }] },
        ...data,
      } as never,
    })
    return row.id
  })
}
const read = (id: string) => inside(() => database.client.shipment.findUnique({ where: { id } })) as Promise<Json>
async function post(url: string, payload?: unknown, key?: string): Promise<{ status: number; body: Json }> {
  const response = await app.inject({
    method: 'POST', url: `/api${url}`,
    ...(payload === undefined ? {} : { payload: payload as object }),
    headers: key ? { 'idempotency-key': key } : {},
  })
  return { status: response.statusCode, body: response.body ? response.json() : null }
}
const patchService = async (id: string, payload: Record<string, unknown>) => {
  const response = await app.inject({ method: 'PATCH', url: `/api/fulfillment/shipments/${id}/service`, payload })
  return { status: response.statusCode, body: response.body ? response.json() : null } as { status: number; body: Json }
}
const buy = (id: string, payload?: unknown, key?: string) => post(`/fulfillment/shipments/${id}/print-label`, payload, key)
const sendcloudPick = (overrides: Record<string, unknown> = {}) => ({ source: 'SENDCLOUD', carrier: 'gls', serviceName: 'Test Express', priceCents: 1250, currencyCode: 'EUR', ...overrides })
const amazonPick = (overrides: Record<string, unknown> = {}) => ({ source: 'AMAZON_BUY_SHIPPING', carrier: 'DPD', serviceName: 'TEST GROUND', priceCents: 550, currencyCode: 'EUR', ...overrides })
/** Another writer moves the row while the carrier call runs (e.g. the reconcile cleared the claim, a scan shipped it). */
const meanwhile = (id: string, data: Record<string, unknown>) => async () => {
  await inside(() => database.client.shipment.updateMany({ where: { id }, data: data as never }))
}

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(() => database.client.warehouse.create({ data: { id: 'test-wh', code: 'TEST-WH', name: 'Test warehouse', isDefault: true, addressLine1: 'Via Magazzino 1', city: 'Testville', postalCode: '00100', country: 'IT' } as never }))
  // Preload the mocked carriers (a later `await import()` under concurrency can come back real otherwise).
  await import('../sendcloud/index.js')
  await import('../amazon-pushback/buy-shipping.js')
  const { registerCommandIdempotency } = await import('../../lib/command-idempotency.js')
  app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => {
    ;(request as unknown as { authUser: { id: string } }).authUser = { id: 'test-user-guard' }
    withWorkspace(business, done)
  })
  registerCommandIdempotency(app)
  await app.register((await import('../../routes/fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => {
  await app?.close()
  await database?.close()
}, 30_000)
beforeEach(() => {
  Object.assign(carrier, { methods: METHODS.map((m) => ({ ...m })), parcels: [], voided: [], eligibility: [DPD, UPS].map((s) => ({ ...s, rate: { ...s.rate } })), buys: [], during: null, serviceMap: null })
})

describe('Buy label buys the picked rate at the price seen, or nothing', () => {
  it('Sendcloud: buys the picked method (not the service map); 200 answers the bought shipment', async () => {
    const id = await shipment('SENDCLOUD')
    const answer = await buy(id, sendcloudPick())
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    expect(carrier.parcels).toHaveLength(1)
    expect(carrier.parcels[0].shipment).toEqual({ id: 3002 })
    expect(answer.body).toMatchObject({ id, status: 'LABEL_PRINTED', serviceName: 'Test Express', costCents: 1250, currencyCode: 'EUR', trackingNumber: expect.stringMatching(/^TEST-SC-/) })
  })

  it('🔴 a parcel in the trash: no label is bought for it, and it is not packed; back from the trash it can go', async () => {
    // Its page stays open in a tab, or in the history of the browser, and the order has another parcel by then: that would be a second paid label.
    const id = await shipment('SENDCLOUD', { deletedAt: new Date() })
    const bought = await buy(id, sendcloudPick())
    expect([bought.status, bought.body.code], JSON.stringify(bought.body)).toEqual([409, 'SHIPMENT_IN_TRASH'])
    expect(carrier.parcels, 'nothing was asked at the carrier').toHaveLength(0)
    const packed = await post(`/fulfillment/shipments/${id}/pack`, { weightGrams: 500 })
    expect([packed.status, packed.body.code]).toEqual([409, 'SHIPMENT_IN_TRASH'])
    expect((await read(id)).weightGrams).toBe(900)
    await inside(() => database.client.shipment.update({ where: { id }, data: { deletedAt: null } }))
    expect((await buy(id, sendcloudPick())).status).toBe(200)
  })
  it('Sendcloud: the picked method wins over the service map (map → 3001, pick → 3002: the create call gets 3002)', async () => {
    const id = await shipment('SENDCLOUD')
    carrier.serviceMap = 3001
    const answer = await buy(id, sendcloudPick())
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    expect(carrier.parcels.map((p) => p.shipment)).toEqual([{ id: 3002 }])
    expect(answer.body).toMatchObject({ serviceName: 'Test Express', costCents: 1250 })
    // Without a pick the service map still decides (old behaviour).
    const old = await shipment('SENDCLOUD')
    expect((await buy(old)).status).toBe(200)
    expect(carrier.parcels[1].shipment).toEqual({ id: 3001 })
  })

  it('Sendcloud: a cheaper price now still buys (never more than seen)', async () => {
    const id = await shipment('SENDCLOUD')
    carrier.methods[1].price = 11
    const answer = await buy(id, sendcloudPick())
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    expect(answer.body).toMatchObject({ serviceName: 'Test Express', costCents: 1100 })
  })

  it('Sendcloud: the price went up → 409 PRICE_CHANGED with the new price; nothing bought, no claim left', async () => {
    const id = await shipment('SENDCLOUD')
    const answer = await buy(id, sendcloudPick({ priceCents: 1000 }))
    expect(answer.status).toBe(409)
    expect(answer.body).toMatchObject({ code: 'PRICE_CHANGED', now: { priceCents: 1250, serviceName: 'Test Express' } })
    expect(carrier.parcels).toHaveLength(0)
    expect(await read(id)).toMatchObject({ status: 'PACKED', labelAttemptId: null, labelUrl: null })
  })

  it('Sendcloud: the service is no longer offered → 409 RATE_GONE; nothing bought', async () => {
    const id = await shipment('SENDCLOUD')
    const answer = await buy(id, sendcloudPick({ serviceName: 'Test Overnight' }))
    expect(answer.status).toBe(409)
    expect(answer.body).toMatchObject({ code: 'RATE_GONE' })
    expect(carrier.parcels).toHaveLength(0)
    expect(await read(id)).toMatchObject({ status: 'PACKED', labelAttemptId: null })
  })

  it('a picked rate of another source than the parcel\'s carrier → 409 SOURCE_MISMATCH (never RATE_GONE); a malformed pick → 400; nothing bought', async () => {
    const id = await shipment('SENDCLOUD')
    const other = await buy(id, amazonPick())
    expect(other.status).toBe(409)
    expect(other.body).toMatchObject({ code: 'SOURCE_MISMATCH', carrier: 'SENDCLOUD', picked: 'AMAZON_BUY_SHIPPING' })
    expect(other.body.error).not.toMatch(/not offered/)
    expect(await read(id)).toMatchObject({ status: 'PACKED', labelAttemptId: null })
    // The other way round too: an Amazon parcel, a Sendcloud pick.
    const amz = await shipment('AMAZON_BUY_SHIPPING')
    expect((await buy(amz, sendcloudPick())).body).toMatchObject({ code: 'SOURCE_MISMATCH', carrier: 'AMAZON_BUY_SHIPPING', picked: 'SENDCLOUD' })
    expect(carrier.buys).toHaveLength(0)
    // No claim was left: the service change (what the web does next) still saves.
    expect((await patchService(id, { carrierCode: 'AMAZON_BUY_SHIPPING' })).status).toBe(200)
    const bad = await buy(id, sendcloudPick({ priceCents: 'cheap' }))
    expect(bad.status).toBe(400)
    expect(bad.body).toMatchObject({ code: 'RATE_INVALID' })
    expect(carrier.parcels).toHaveLength(0)
  })

  it('Amazon: the price went up → 409 PRICE_CHANGED; createShipment is never called; the claim is released', async () => {
    const id = await shipment('AMAZON_BUY_SHIPPING')
    const answer = await buy(id, amazonPick({ priceCents: 450 }))
    expect(answer.status).toBe(409)
    expect(answer.body).toMatchObject({ code: 'PRICE_CHANGED', now: { priceCents: 550, serviceName: 'TEST GROUND' } })
    expect(carrier.buys).toHaveLength(0)
    expect(await read(id)).toMatchObject({ status: 'PACKED', labelAttemptId: null })
  })

  it('Amazon: the service is gone → 409 RATE_GONE; nothing bought', async () => {
    const id = await shipment('AMAZON_BUY_SHIPPING')
    const answer = await buy(id, amazonPick({ serviceName: 'TEST NEXT DAY' }))
    expect(answer.status).toBe(409)
    expect(answer.body).toMatchObject({ code: 'RATE_GONE' })
    expect(carrier.buys).toHaveLength(0)
    expect(await read(id)).toMatchObject({ status: 'PACKED', labelAttemptId: null })
  })

  it('Amazon: never buys a service other than the picked one (saved offer id stale, UPS listed first → buys DPD)', async () => {
    const id = await shipment('AMAZON_BUY_SHIPPING', { serviceCode: 'TEST-OFFER-DPD-OLD', serviceName: 'TEST GROUND' })
    carrier.eligibility = [UPS, { ...DPD, shippingServiceOfferId: 'TEST-OFFER-DPD-2' }]
    const answer = await buy(id, amazonPick())
    expect(carrier.buys).toEqual([{ offerId: 'TEST-OFFER-DPD-2' }])
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    expect(answer.body).toMatchObject({ serviceCode: 'TEST-SVC-DPD', serviceName: 'TEST GROUND' })
  })

  it('Amazon: the offer id changed between quote and buy → still buys the picked service with the fresh offer', async () => {
    const id = await shipment('AMAZON_BUY_SHIPPING', { serviceCode: 'TEST-OFFER-DPD-OLD', serviceName: 'TEST GROUND' })
    carrier.eligibility = [UPS, { ...DPD, shippingServiceOfferId: 'TEST-OFFER-DPD-2' }]
    const answer = await buy(id, amazonPick())
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    expect(carrier.buys).toEqual([{ offerId: 'TEST-OFFER-DPD-2' }])
    // The 200 names the service bought (not the carrier) and Amazon's stable service id.
    expect(answer.body).toMatchObject({
      status: 'LABEL_PRINTED', serviceName: 'TEST GROUND', serviceCode: 'TEST-SVC-DPD', trackingCarrier: 'DPD',
      costCents: 550, currencyCode: 'EUR', trackingNumber: 'TEST-BS-TRACK-9',
    })
  })

  it('Amazon: a body pick wins over the saved service (saved UPS, body picks DPD → buys DPD, never UPS)', async () => {
    const id = await shipment('AMAZON_BUY_SHIPPING', { serviceCode: 'TEST-SVC-UPS', serviceName: 'TEST STANDARD' })
    const answer = await buy(id, amazonPick())
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    expect(carrier.buys).toEqual([{ offerId: 'TEST-OFFER-DPD-1' }])
    expect(answer.body).toMatchObject({ serviceName: 'TEST GROUND', serviceCode: 'TEST-SVC-DPD' })
  })

  it('Amazon: a body pick is priced on its own service, not the saved one (saved UPS, DPD went up → PRICE_CHANGED about DPD)', async () => {
    const id = await shipment('AMAZON_BUY_SHIPPING', { serviceCode: 'TEST-SVC-UPS', serviceName: 'TEST STANDARD' })
    const answer = await buy(id, amazonPick({ priceCents: 500 }))
    expect(answer.status).toBe(409)
    expect(answer.body).toMatchObject({ code: 'PRICE_CHANGED', now: { priceCents: 550, serviceName: 'TEST GROUND', carrier: 'DPD' } })
    expect(carrier.buys).toHaveLength(0)
  })

  it('the rates read gives each rate its currencyCode (Sendcloud EUR, Amazon from its quote)', async () => {
    vi.stubEnv('NEXUS_ENABLE_AMAZON_BUY_SHIPPING', 'true') // read only; Buy Shipping is the mock here
    try {
      carrier.eligibility = [{ ...UPS, rate: { currencyCode: 'GBP', amount: 6.49 } }]
      const sc = await inside(async () => (await app.inject({ method: 'GET', url: `/api/fulfillment/shipments/${await shipment('SENDCLOUD')}/rates` })).json())
      expect(sc.rates.length).toBeGreaterThan(0)
      expect(sc.rates.every((r: Json) => r.currencyCode === 'EUR')).toBe(true)
      const amz = (await app.inject({ method: 'GET', url: `/api/fulfillment/shipments/${await shipment('AMAZON_BUY_SHIPPING')}/rates` })).json()
      expect(amz.rates.find((r: Json) => r.source === 'AMAZON_BUY_SHIPPING')).toMatchObject({ serviceName: 'TEST STANDARD', currencyCode: 'GBP' })
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('no body (or {}): the old behaviour — Sendcloud by the service map, Amazon the cheapest', async () => {
    const sc = await shipment('SENDCLOUD')
    expect((await buy(sc)).status).toBe(200)
    expect(carrier.parcels[0].shipment).toBeUndefined()
    const amz = await shipment('AMAZON_BUY_SHIPPING')
    carrier.eligibility = [UPS, DPD]
    expect((await buy(amz, {})).status).toBe(200)
    expect(carrier.buys).toEqual([{ offerId: 'TEST-OFFER-DPD-1' }])
  })
})

describe('the carrier and service never change under a label being bought (N1)', () => {
  it('PATCH /service while a purchase holds the claim → 409 LABEL_IN_PROGRESS; carrier and service unchanged', async () => {
    const id = await shipment('SENDCLOUD', { serviceName: 'Test Express', labelAttemptId: 'test-attempt-1', labelAttemptAt: new Date() })
    const answer = await patchService(id, { carrierCode: 'AMAZON_BUY_SHIPPING', serviceName: 'TEST GROUND' })
    expect(answer.status).toBe(409)
    expect(answer.body).toMatchObject({ code: 'LABEL_IN_PROGRESS' })
    expect(await read(id)).toMatchObject({ carrierCode: 'SENDCLOUD', serviceName: 'Test Express', labelAttemptId: 'test-attempt-1' })
  })

  it('a pick during a real Sendcloud purchase is refused; the label is recorded on the carrier that bought it', async () => {
    const id = await shipment('SENDCLOUD')
    let during: { status: number; body: Json } | null = null
    carrier.during = async () => { during = await patchService(id, { carrierCode: 'AMAZON_BUY_SHIPPING', serviceName: 'TEST GROUND' }) }
    const answer = await buy(id, sendcloudPick())
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    expect(during).toMatchObject({ status: 409, body: { code: 'LABEL_IN_PROGRESS' } })
    expect(await read(id)).toMatchObject({ status: 'LABEL_PRINTED', carrierCode: 'SENDCLOUD', serviceName: 'Test Express' })
  })

  it('no purchase running: the service change still saves', async () => {
    const id = await shipment('SENDCLOUD')
    const answer = await patchService(id, { carrierCode: 'AMAZON_BUY_SHIPPING', serviceName: 'TEST GROUND' })
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    expect(await read(id)).toMatchObject({ carrierCode: 'AMAZON_BUY_SHIPPING', serviceName: 'TEST GROUND' })
  })
})

describe('when money already moved, the answer says so', () => {
  it('Sendcloud label bought, then the shipment changed → 409 LABEL_BOUGHT_STATE_CHANGED (not SHIPMENT_STATE)', async () => {
    const id = await shipment('SENDCLOUD')
    carrier.during = meanwhile(id, { labelAttemptId: null, labelAttemptAt: null })
    const answer = await buy(id, sendcloudPick())
    expect(answer.status).toBe(409)
    expect(answer.body).toMatchObject({ code: 'LABEL_BOUGHT_STATE_CHANGED', labelBought: true, carrier: 'SENDCLOUD', carrierShipmentId: expect.any(String) })
    expect(carrier.parcels).toHaveLength(1)
  })

  it('Amazon label bought, then the shipment changed → 409 LABEL_BOUGHT_STATE_CHANGED', async () => {
    const id = await shipment('AMAZON_BUY_SHIPPING')
    carrier.during = meanwhile(id, { labelAttemptId: null, labelAttemptAt: null })
    const answer = await buy(id)
    expect(answer.status).toBe(409)
    expect(answer.body).toMatchObject({ code: 'LABEL_BOUGHT_STATE_CHANGED', labelBought: true, carrier: 'AMAZON_BUY_SHIPPING', carrierShipmentId: 'TEST-AMZ-SHIP-9' })
  })

  it('voided at the carrier, then the row changed → 409 VOIDED_STATE_CHANGED (not SHIPMENT_STATE)', async () => {
    const id = await shipment('SENDCLOUD', { status: 'LABEL_PRINTED', sendcloudParcelId: '5555', carrierShipmentId: '5555', labelUrl: 'https://label.example.test/5555.pdf', trackingNumber: 'TEST-SC-5555' })
    carrier.during = meanwhile(id, { status: 'SHIPPED' })
    const answer = await post(`/fulfillment/shipments/${id}/void-label`)
    expect(carrier.voided).toEqual([5555])
    expect(answer.status).toBe(409)
    expect(answer.body).toMatchObject({ code: 'VOIDED_STATE_CHANGED', voided: true, carrier: 'SENDCLOUD' })
  })

  it('a refusal where nothing happened stays SHIPMENT_STATE (void of a parcel that is not LABEL_PRINTED)', async () => {
    const id = await shipment('SENDCLOUD')
    const answer = await post(`/fulfillment/shipments/${id}/void-label`)
    expect(answer.status).toBe(409)
    expect(answer.body).toMatchObject({ code: 'SHIPMENT_STATE' })
    expect(carrier.voided).toHaveLength(0)
  })
})

describe('a paid label that could not be recorded holds the shipment (ov2/api-label-not-recorded)', () => {
  const audits = (id: string, action: string) =>
    inside(() => database.client.auditLog.findMany({ where: { entityType: 'Shipment', entityId: id, action } })) as Promise<Json[]>

  it('Amazon: the reconcile cleared the claim during the buy → 409 (held: true), ON_HOLD with a reason naming the label, audit row with its ids', async () => {
    const id = await shipment('AMAZON_BUY_SHIPPING')
    carrier.during = meanwhile(id, { labelAttemptId: null, labelAttemptAt: null })
    const answer = await buy(id)
    expect(answer.status).toBe(409)
    expect(answer.body).toMatchObject({ code: 'LABEL_BOUGHT_STATE_CHANGED', labelBought: true, carrierShipmentId: 'TEST-AMZ-SHIP-9', held: true })
    const row = await read(id)
    expect(row).toMatchObject({ status: 'ON_HOLD', labelUrl: null, labelAttemptId: null })
    expect(row.heldAt).toBeTruthy()
    expect(row.heldReason).toBe('Label bought at the carrier but not recorded: Amazon Buy Shipping (DPD), Amazon shipment TEST-AMZ-SHIP-9, tracking TEST-BS-TRACK-9, €5.50. Void it at the carrier or record it before buying again.')
    expect(answer.body.error).toBe('A label was bought at the carrier (Amazon Buy Shipping (DPD), Amazon shipment TEST-AMZ-SHIP-9, tracking TEST-BS-TRACK-9, €5.50) but not recorded. The shipment is now on hold: void it at the carrier or record it before buying again.')
    const [audit] = await audits(id, 'label-bought-not-recorded')
    expect(audit?.metadata).toMatchObject({ carrier: 'AMAZON_BUY_SHIPPING', carrierShipmentId: 'TEST-AMZ-SHIP-9', trackingNumber: 'TEST-BS-TRACK-9', costCents: 550, currencyCode: 'EUR', held: true })
  })

  it('Sendcloud: the same — ON_HOLD naming the parcel, tracking and price; audit row with the parcel id', async () => {
    const id = await shipment('SENDCLOUD')
    carrier.during = meanwhile(id, { labelAttemptId: null, labelAttemptAt: null })
    const answer = await buy(id, sendcloudPick())
    expect(answer.status).toBe(409)
    expect(answer.body).toMatchObject({ code: 'LABEL_BOUGHT_STATE_CHANGED', held: true })
    const parcelId = answer.body.carrierShipmentId
    const row = await read(id)
    expect(row.status).toBe('ON_HOLD')
    expect(row.heldReason).toBe(`Label bought at the carrier but not recorded: Sendcloud (brt), Sendcloud parcel ${parcelId}, tracking TEST-SC-${parcelId}, about €12.50 (estimate). Void it at the carrier or record it before buying again.`)
    expect(answer.body.error).toBe(`A label was bought at the carrier (Sendcloud (brt), Sendcloud parcel ${parcelId}, tracking TEST-SC-${parcelId}, about €12.50 (estimate)) but not recorded. The shipment is now on hold: void it at the carrier or record it before buying again.`)
    const [audit] = await audits(id, 'label-bought-not-recorded')
    expect(audit?.metadata).toMatchObject({ carrier: 'SENDCLOUD', carrierShipmentId: parcelId, trackingNumber: `TEST-SC-${parcelId}`, costCents: 1250, held: true })
  })

  it('🔴 who may not see what things cost reads the same words without the price: the label may be paid, and which one it is', async () => {
    const { filterFinancialPayload } = await import('../../lib/auth/field-filter.js')
    const says = async (carrierCode: 'AMAZON_BUY_SHIPPING' | 'SENDCLOUD') => {
      const id = await shipment(carrierCode)
      carrier.during = meanwhile(id, { labelAttemptId: null, labelAttemptAt: null })
      const answer = await buy(id, carrierCode === 'SENDCLOUD' ? sendcloudPick() : undefined)
      const all = { reason: (await read(id)).heldReason, error: answer.body.error }
      const seen = (...rights: string[]) => filterFinancialPayload(all, { isOwner: false, permissions: new Set(['orders.fulfill', ...rights]) }, '/api/orders/:id')
      expect(seen('financials.costs.view')).toEqual(all)
      return { parcel: answer.body.carrierShipmentId, without: seen() }
    }
    expect((await says('AMAZON_BUY_SHIPPING')).without).toEqual({
      reason: 'Label bought at the carrier but not recorded: Amazon Buy Shipping (DPD), Amazon shipment TEST-AMZ-SHIP-9, tracking TEST-BS-TRACK-9. Void it at the carrier or record it before buying again.',
      error: 'A label was bought at the carrier (Amazon Buy Shipping (DPD), Amazon shipment TEST-AMZ-SHIP-9, tracking TEST-BS-TRACK-9) but not recorded. The shipment is now on hold: void it at the carrier or record it before buying again.',
    })
    const { parcel, without } = await says('SENDCLOUD')
    expect(without).toEqual({
      reason: `Label bought at the carrier but not recorded: Sendcloud (brt), Sendcloud parcel ${parcel}, tracking TEST-SC-${parcel}. Void it at the carrier or record it before buying again.`,
      error: `A label was bought at the carrier (Sendcloud (brt), Sendcloud parcel ${parcel}, tracking TEST-SC-${parcel}) but not recorded. The shipment is now on hold: void it at the carrier or record it before buying again.`,
    })
  })

  it('after that 409 a second buy (a new Idempotency-Key, and no key) is refused; the carrier is never called again', async () => {
    const amz = await shipment('AMAZON_BUY_SHIPPING')
    carrier.during = meanwhile(amz, { labelAttemptId: null, labelAttemptAt: null })
    expect((await buy(amz, undefined, 'test-key-unrecorded-1')).body).toMatchObject({ code: 'LABEL_BOUGHT_STATE_CHANGED' })
    carrier.during = null
    expect(carrier.buys).toHaveLength(1)
    const newKey = await buy(amz, undefined, 'test-key-unrecorded-2')
    const noKey = await buy(amz)
    expect(newKey).toMatchObject({ status: 409, body: { code: 'SHIPMENT_STATE' } })
    expect(noKey).toMatchObject({ status: 409, body: { code: 'SHIPMENT_STATE' } })
    expect(carrier.buys).toHaveLength(1)

    const sc = await shipment('SENDCLOUD')
    carrier.during = meanwhile(sc, { labelAttemptId: null, labelAttemptAt: null })
    expect((await buy(sc, sendcloudPick(), 'test-key-unrecorded-3')).body).toMatchObject({ code: 'LABEL_BOUGHT_STATE_CHANGED' })
    carrier.during = null
    expect((await buy(sc, sendcloudPick(), 'test-key-unrecorded-4')).body).toMatchObject({ code: 'SHIPMENT_STATE' })
    expect((await buy(sc, sendcloudPick())).body).toMatchObject({ code: 'SHIPMENT_STATE' })
    expect(carrier.parcels).toHaveLength(1)
  })

  it('a hold that cannot apply (the shipment was cancelled meanwhile) still answers the 409 (held: false) and keeps the audit row', async () => {
    const id = await shipment('AMAZON_BUY_SHIPPING')
    carrier.during = meanwhile(id, { labelAttemptId: null, labelAttemptAt: null, status: 'CANCELLED' })
    const answer = await buy(id)
    expect(answer.status).toBe(409)
    expect(answer.body).toMatchObject({ code: 'LABEL_BOUGHT_STATE_CHANGED', held: false })
    expect(answer.body.error).toBe('A label was bought at the carrier (Amazon Buy Shipping (DPD), Amazon shipment TEST-AMZ-SHIP-9, tracking TEST-BS-TRACK-9, €5.50) but not recorded. It could NOT be put on hold, so another label could still be bought: void it at the carrier now.')
    expect((await read(id)).status).toBe('CANCELLED')
    const [audit] = await audits(id, 'label-bought-not-recorded')
    expect(audit?.metadata).toMatchObject({ carrierShipmentId: 'TEST-AMZ-SHIP-9', trackingNumber: 'TEST-BS-TRACK-9', held: false })
  })

  it('the reconcile already recorded THIS parcel (by its attempt id) → 200 with the label; no hold, no alarm', async () => {
    const id = await shipment('SENDCLOUD')
    carrier.during = async () => {
      const parcelId = String(carrier.next + 1) // the parcel this create call answers
      await meanwhile(id, { labelAttemptId: null, labelAttemptAt: null, status: 'LABEL_PRINTED', sendcloudParcelId: parcelId, carrierShipmentId: parcelId, trackingNumber: `TEST-SC-${parcelId}`, labelUrl: `https://label.example.test/${parcelId}.pdf` })()
    }
    const answer = await buy(id, sendcloudPick())
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    expect(answer.body).toMatchObject({ id, status: 'LABEL_PRINTED', sendcloudParcelId: String(carrier.next), heldReason: null })
    expect(await audits(id, 'label-bought-not-recorded')).toHaveLength(0)
    expect(carrier.parcels).toHaveLength(1)
  })

  it('another purchase holds a claim meanwhile → not held (held: false), the words say a purchase is running; audit kept', async () => {
    const id = await shipment('AMAZON_BUY_SHIPPING')
    carrier.during = meanwhile(id, { labelAttemptId: 'test-other-attempt', labelAttemptAt: new Date() })
    const answer = await buy(id)
    expect(answer.status).toBe(409)
    expect(answer.body).toMatchObject({ code: 'LABEL_BOUGHT_STATE_CHANGED', held: false })
    expect(answer.body.error).toBe('A label was bought at the carrier (Amazon Buy Shipping (DPD), Amazon shipment TEST-AMZ-SHIP-9, tracking TEST-BS-TRACK-9, €5.50) but not recorded. It could NOT be put on hold (another label purchase is running for this parcel; check it before buying again), so another label could still be bought: void it at the carrier now.')
    expect(await read(id)).toMatchObject({ status: 'PACKED', labelAttemptId: 'test-other-attempt', heldReason: null })
    const [audit] = await audits(id, 'label-bought-not-recorded')
    expect(audit?.metadata).toMatchObject({ held: false, holdRefusal: { code: 'LABEL_IN_PROGRESS' } })
  })

  it('a hold that replaces an earlier reason keeps it in the audit row (previousHeldReason)', async () => {
    const id = await shipment('AMAZON_BUY_SHIPPING')
    carrier.during = meanwhile(id, { labelAttemptId: null, labelAttemptAt: null, status: 'ON_HOLD', heldAt: new Date(), heldReason: 'Test address check' })
    const answer = await buy(id)
    expect(answer.body).toMatchObject({ code: 'LABEL_BOUGHT_STATE_CHANGED', held: true })
    expect((await read(id)).heldReason).toMatch(/^Label bought at the carrier but not recorded: /)
    const [audit] = await audits(id, 'label-bought-not-recorded')
    expect(audit?.metadata).toMatchObject({ held: true, previousHeldReason: 'Test address check' })
  })

  it("Amazon answered no carrier ('Unknown') and no rate (0) → \"Amazon Buy Shipping\" and \"price unknown\", never 'Unknown' or €0.00", async () => {
    const id = await shipment('AMAZON_BUY_SHIPPING')
    carrier.eligibility = [{ ...DPD, carrierName: 'Unknown', rate: { currencyCode: 'EUR', amount: 0 } }]
    carrier.during = meanwhile(id, { labelAttemptId: null, labelAttemptAt: null })
    const answer = await buy(id)
    expect(answer.body).toMatchObject({ code: 'LABEL_BOUGHT_STATE_CHANGED', held: true })
    expect((await read(id)).heldReason).toBe('Label bought at the carrier but not recorded: Amazon Buy Shipping, Amazon shipment TEST-AMZ-SHIP-9, tracking TEST-BS-TRACK-9, price unknown. Void it at the carrier or record it before buying again.')
  })

  it('VOIDED_STATE_CHANGED: the void label still shown on the moved shipment → an audit row keeps its ids and says so', async () => {
    const id = await shipment('SENDCLOUD', { status: 'LABEL_PRINTED', sendcloudParcelId: '7777', carrierShipmentId: '7777', labelUrl: 'https://label.example.test/7777.pdf', trackingNumber: 'TEST-SC-7777' })
    carrier.during = meanwhile(id, { status: 'SHIPPED' })
    const answer = await post(`/fulfillment/shipments/${id}/void-label`)
    expect(answer.body).toMatchObject({ code: 'VOIDED_STATE_CHANGED', voided: true })
    const [audit] = await audits(id, 'void-label-not-recorded')
    expect(audit).toMatchObject({
      userId: 'test-user-guard',
      before: { status: 'LABEL_PRINTED', sendcloudParcelId: '7777', carrierShipmentId: '7777', trackingNumber: 'TEST-SC-7777' },
      after: { status: 'SHIPPED' },
      metadata: { carrier: 'SENDCLOUD', voidedAtCarrier: true, labelStillShown: true },
    })
  })

  // Lead NEXT B (printed-transit merge): the trace is written INSIDE recordLabelVoided, so every path through it keeps it.
  it('VOIDED_STATE_CHANGED through bulk-void-label (recordLabelVoided, bulk) → the same audit row, marked bulk; no void-label row', async () => {
    const id = await shipment('SENDCLOUD', { status: 'LABEL_PRINTED', sendcloudParcelId: '7778', carrierShipmentId: '7778', labelUrl: 'https://label.example.test/7778.pdf', trackingNumber: 'TEST-SC-7778' })
    carrier.during = meanwhile(id, { status: 'SHIPPED' })
    const answer = await post('/fulfillment/shipments/bulk-void-label', { shipmentIds: [id] })
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    expect(answer.body).toMatchObject({ voided: 0, failed: 1 })
    const [audit] = await audits(id, 'void-label-not-recorded')
    expect(audit).toMatchObject({
      before: { status: 'LABEL_PRINTED', sendcloudParcelId: '7778', carrierShipmentId: '7778', trackingNumber: 'TEST-SC-7778' },
      after: { status: 'SHIPPED' },
      metadata: { carrier: 'SENDCLOUD', voidedAtCarrier: true, labelStillShown: true, bulk: true },
    })
    expect(await audits(id, 'void-label')).toHaveLength(0)
    expect(await read(id)).toMatchObject({ status: 'SHIPPED', sendcloudParcelId: '7778' })
  })

  it('VOIDED_STATE_CHANGED on Amazon Buy Shipping → the audit row names the carrier and keeps the Amazon shipment id', async () => {
    const id = await shipment('AMAZON_BUY_SHIPPING', { status: 'LABEL_PRINTED', carrierShipmentId: 'TEST-AMZ-SHIP-77', labelUrl: 'https://label.example.test/a77.pdf', trackingNumber: 'TEST-BS-77' })
    carrier.during = meanwhile(id, { status: 'SHIPPED' })
    const answer = await post(`/fulfillment/shipments/${id}/void-label`)
    expect(answer.body).toMatchObject({ code: 'VOIDED_STATE_CHANGED', voided: true })
    const [audit] = await audits(id, 'void-label-not-recorded')
    expect(audit).toMatchObject({
      before: { carrierShipmentId: 'TEST-AMZ-SHIP-77', trackingNumber: 'TEST-BS-77' },
      after: { status: 'SHIPPED' },
      metadata: { carrier: 'AMAZON_BUY_SHIPPING', voidedAtCarrier: true, labelStillShown: true },
    })
  })
})

describe('Idempotency-Key: a resend never buys twice', () => {
  it('print-label: the same key twice → one purchase, the first answer replayed', async () => {
    const id = await shipment('SENDCLOUD')
    const first = await buy(id, sendcloudPick(), 'test-key-buy-1')
    const second = await buy(id, sendcloudPick(), 'test-key-buy-1')
    expect(first.status, JSON.stringify(first.body)).toBe(200)
    expect(second).toEqual(first)
    expect(carrier.parcels).toHaveLength(1)
  })

  it('money moved (LABEL_BOUGHT_STATE_CHANGED): the same key resent replays that 409, never buys again', async () => {
    const id = await shipment('SENDCLOUD')
    carrier.during = meanwhile(id, { labelAttemptId: null, labelAttemptAt: null })
    const first = await buy(id, sendcloudPick(), 'test-key-moved-1')
    expect(first.status).toBe(409)
    expect(first.body).toMatchObject({ code: 'LABEL_BOUGHT_STATE_CHANGED' })
    carrier.during = null
    const second = await buy(id, sendcloudPick(), 'test-key-moved-1')
    expect(second).toEqual(first)
    expect(carrier.parcels).toHaveLength(1)
  })

  it('money moved (VOIDED_STATE_CHANGED): the same key resent replays that 409, never voids again', async () => {
    const id = await shipment('SENDCLOUD', { status: 'LABEL_PRINTED', sendcloudParcelId: '6666', carrierShipmentId: '6666', labelUrl: 'https://label.example.test/6666.pdf' })
    carrier.during = meanwhile(id, { status: 'SHIPPED' })
    const first = await post(`/fulfillment/shipments/${id}/void-label`, {}, 'test-key-voided-1')
    expect(first.body).toMatchObject({ code: 'VOIDED_STATE_CHANGED' })
    carrier.during = null
    await inside(() => database.client.shipment.updateMany({ where: { id }, data: { status: 'LABEL_PRINTED' } as never }))
    const second = await post(`/fulfillment/shipments/${id}/void-label`, {}, 'test-key-voided-1')
    expect(second).toEqual(first)
    expect(carrier.voided).toEqual([6666])
  })

  it('a refusal where nothing happened still releases the key (a resend runs again)', async () => {
    const id = await shipment('SENDCLOUD')
    const first = await buy(id, sendcloudPick({ priceCents: 1000 }), 'test-key-refused-1')
    expect(first.body).toMatchObject({ code: 'PRICE_CHANGED' })
    carrier.methods[1].price = 10
    const second = await buy(id, sendcloudPick({ priceCents: 1000 }), 'test-key-refused-1')
    expect(second.status, JSON.stringify(second.body)).toBe(200)
    expect(carrier.parcels).toHaveLength(1)
  })

  it('split: the same key twice → one new parcel, the first answer replayed', async () => {
    const id = await shipment('SENDCLOUD')
    const items = await inside(() => database.client.shipmentItem.findMany({ where: { shipmentId: id } }))
    const payload = { items: [{ shipmentItemId: items[0].id, quantity: 1 }] }
    const first = await post(`/fulfillment/shipments/${id}/split`, payload, 'test-key-split-1')
    const second = await post(`/fulfillment/shipments/${id}/split`, payload, 'test-key-split-1')
    expect(first.status, JSON.stringify(first.body)).toBe(200)
    expect(second).toEqual(first)
    const row = await read(id)
    expect(await inside(() => database.client.shipment.count({ where: { orderId: row.orderId } }))).toBe(2)
  })

  it('both routes are keyed (COMMAND_SCOPES)', async () => {
    const { COMMAND_SCOPE_ROUTES } = await import('../../lib/command-idempotency.js')
    expect(COMMAND_SCOPE_ROUTES).toEqual(expect.arrayContaining(['/api/fulfillment/shipments/:id/print-label', '/api/fulfillment/shipments/:id/split']))
  })
})
