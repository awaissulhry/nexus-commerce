/**
 * Amazon Buy Shipping print-label buys the service the person picked. Amazon issues a new ShippingServiceOfferId on
 * every eligibility call, so the id saved at the pick never matches at purchase; before this fix print-label then
 * bought eligibility[0] without a word. Real SQL (PGlite with the production schema); Amazon is mocked — nothing leaves
 * the machine.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import type { EligibleShippingService } from '../amazon-pushback/buy-shipping.js'
import { pickBuyShippingService } from './buy-shipping-pick.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({
  default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }),
}))
// lib/queue.ts builds its BullMQ queues at import time and dials Redis; this stub keeps the file off Redis.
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

// The rate shop also asks Sendcloud: here it is "not connected", so only the Amazon rates come back.
vi.mock('../sendcloud/index.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../sendcloud/index.js')>()),
  resolveCredentials: vi.fn(async () => { throw new Error('Sendcloud not connected (test)') }),
  listShippingMethods: vi.fn(async () => { throw new Error('Sendcloud not connected (test)') }),
}))

const amazon = vi.hoisted(() => ({
  /** Each eligibility call issues fresh offer ids, as Amazon does. */
  calls: 0,
  services: [] as Array<{ name: string; carrier: string; id: string; eur: number }>,
  buys: [] as string[],
}))
const offers = (): EligibleShippingService[] => {
  const round = ++amazon.calls
  return amazon.services.map((s) => ({
    shippingServiceName: s.name, carrierName: s.carrier, shippingServiceId: s.id,
    shippingServiceOfferId: `TEST-OFFER-${s.id}-${round}`, rate: { currencyCode: 'EUR', amount: s.eur },
  }))
}
vi.mock('../amazon-pushback/buy-shipping.js', () => ({
  getEligibleShippingServices: vi.fn(async () => offers()),
  createShipment: vi.fn(async (_details: unknown, service: { shippingServiceId: string; shippingServiceOfferId: string }) => {
    amazon.buys.push(service.shippingServiceOfferId)
    const id = service.shippingServiceId
    // The service id and the offer id sent together belong to the same current offer.
    expect(service.shippingServiceOfferId).toMatch(new RegExp(`^TEST-OFFER-${id}-\\d+$`))
    const s = amazon.services.find((x) => x.id === id)!
    return {
      amazonShipmentId: `TEST-AMZ-${id}`, shippingServiceId: id, carrierName: s.carrier, trackingId: `TEST-TRACK-${id}`,
      labelData: 'JVBERi0xLjQ=', labelFormat: 'PDF', rate: { currencyCode: 'EUR', amount: s.eur }, status: 'Purchased', dryRun: true,
    }
  }),
}))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const ADDRESS = { AddressLine1: 'Via Test 1', City: 'Testville', PostalCode: '00100', CountryCode: 'IT' }
const log = { warn: () => {}, error: () => {}, info: () => {} } as any

const GROUND = { name: 'TEST GROUND', carrier: 'DPD', id: 'TEST-GROUND', eur: 4.5 }
const EXPRESS = { name: 'TEST EXPRESS', carrier: 'UPS', id: 'TEST-EXPRESS', eur: 9.9 }
const STANDARD = { name: 'TEST STANDARD', carrier: 'GLS', id: 'TEST-STANDARD', eur: 6.2 }

describe('Buy Shipping print-label buys the picked service, never a silent fallback', () => {
  let n = 0
  const shipment = async (data: Record<string, unknown> = {}) => inside(async () => {
    const key = `pick-${++n}`
    const order = await database.client.order.create({
      data: {
        id: `test-order-${key}`, channel: 'AMAZON', channelOrderId: `TEST-${key}`, marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR',
        totalPrice: '20.00', customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: ADDRESS, purchaseDate: new Date('2026-04-01T10:00:00Z'),
        fulfillmentMethod: 'FBM', items: { create: [{ id: `test-item-${key}`, sku: `TEST-SKU-${key}`, quantity: 1, price: '20.00' }] },
      } as never,
    })
    return database.client.shipment.create({ data: { orderId: order.id, warehouseId: 'test-wh', carrierCode: 'AMAZON_BUY_SHIPPING', status: 'PACKED', weightGrams: 900, ...data } as never })
  })
  const read = (id: string) => inside(() => database.client.shipment.findUnique({ where: { id } })) as Promise<any>
  const print = async (id: string) => {
    const { printShipmentLabel } = await import('./shipment.service.js')
    return inside(() => printShipmentLabel(id, log))
  }
  /** The rate pick as the UI does it: the rates read, then PATCH /service with the row's serviceCode + serviceName. */
  const pick = async (id: string, serviceId: string) => {
    const { shipmentRates } = await import('./shipment-read.service.js')
    const rates = await inside(() => shipmentRates(id, () => undefined))
    expect(rates.status).toBe(200)
    const row = (rates.body as any).rates.find((r: any) => r.source === 'AMAZON_BUY_SHIPPING' && r.serviceName === amazon.services.find((s) => s.id === serviceId)!.name)
    const { setShipmentService } = await import('./shipment.service.js')
    const set = await inside(() => setShipmentService(id, { carrierCode: 'AMAZON_BUY_SHIPPING', serviceCode: row.serviceCode, serviceName: row.serviceName }, log))
    expect(set.status).toBe(200)
  }

  beforeAll(async () => {
    process.env.NEXUS_ENABLE_AMAZON_BUY_SHIPPING = '1'
    database = await formulaDatabase()
    await inside(() => database.client.warehouse.create({ data: { id: 'test-wh', code: 'TEST-WH', name: 'Test warehouse', isDefault: true, addressLine1: 'Via Magazzino 1', city: 'Testville', postalCode: '00100', country: 'IT' } as never }))
  }, 180_000)
  afterAll(async () => {
    delete process.env.NEXUS_ENABLE_AMAZON_BUY_SHIPPING
    await database?.close()
  })
  beforeEach(() => {
    Object.assign(amazon, { calls: 0, services: [GROUND, EXPRESS, STANDARD], buys: [] })
  })

  it('the picked service is bought at purchase although Amazon issued a new offer id (not eligibility[0])', async () => {
    const s = await shipment()
    await pick(s.id, 'TEST-STANDARD')
    const answer = await print(s.id)
    expect(answer.status).toBe(200)
    expect(amazon.buys).toEqual([`TEST-OFFER-TEST-STANDARD-${amazon.calls}`])
    expect(await read(s.id)).toMatchObject({ status: 'LABEL_PRINTED', serviceCode: 'TEST-STANDARD', costCents: 620, labelAttemptId: null })
  })

  it('an offer id saved before this fix still finds its service by the saved name', async () => {
    const s = await shipment({ serviceCode: 'TEST-OFFER-TEST-EXPRESS-0', serviceName: 'TEST EXPRESS' })
    expect((await print(s.id)).status).toBe(200)
    expect(amazon.buys).toEqual([`TEST-OFFER-TEST-EXPRESS-${amazon.calls}`])
  })

  it('the picked service is no longer offered → 409 RATE_GONE, nothing bought, the claim released', async () => {
    const s = await shipment()
    await pick(s.id, 'TEST-EXPRESS')
    amazon.services = [GROUND, STANDARD]
    const answer = await print(s.id)
    expect(answer.status).toBe(409)
    expect(answer.body).toMatchObject({ code: 'RATE_GONE', error: expect.stringContaining('TEST EXPRESS') })
    expect(amazon.buys).toEqual([])
    expect(await read(s.id)).toMatchObject({ status: 'PACKED', labelAttemptId: null, labelUrl: null })
  })

  it('no picked service → the cheapest, as before', async () => {
    const s = await shipment()
    expect((await print(s.id)).status).toBe(200)
    expect(amazon.buys).toEqual([`TEST-OFFER-TEST-GROUND-${amazon.calls}`])
  })

  it('the rates read saves the stable ShippingServiceId as the serviceCode', async () => {
    const s = await shipment()
    await pick(s.id, 'TEST-EXPRESS')
    expect(await read(s.id)).toMatchObject({ serviceCode: 'TEST-EXPRESS', serviceName: 'TEST EXPRESS' })
  })
})

describe('pickBuyShippingService', () => {
  const offer = (id: string, name: string, eur: number, round = 1): EligibleShippingService => ({
    shippingServiceName: name, carrierName: 'DPD', shippingServiceId: id, shippingServiceOfferId: `O-${id}-${round}`, rate: { currencyCode: 'EUR', amount: eur },
  })
  const list = [offer('A', 'Alpha', 5), offer('B', 'Beta', 3), offer('C', 'Gamma', 8)]

  it('matches a current offer id first', () => {
    expect(pickBuyShippingService(list, { serviceCode: 'O-C-1', serviceName: 'Alpha' })).toMatchObject({ kind: 'picked', by: 'offerId', service: { shippingServiceId: 'C' } })
  })
  it('then the stable ShippingServiceId', () => {
    expect(pickBuyShippingService(list, { serviceCode: 'C', serviceName: null })).toMatchObject({ kind: 'picked', by: 'serviceId', service: { shippingServiceId: 'C' } })
  })
  it('then the service name; several offers of one service → the cheapest of them', () => {
    const twice = [...list, offer('A', 'Alpha', 4, 2)]
    expect(pickBuyShippingService(twice, { serviceCode: 'O-A-0', serviceName: 'Alpha' })).toMatchObject({ kind: 'picked', by: 'serviceName', service: { shippingServiceOfferId: 'O-A-2' } })
  })
  it('nothing matches → gone (never another service)', () => {
    expect(pickBuyShippingService(list, { serviceCode: 'O-Z-0', serviceName: 'Zeta' })).toEqual({ kind: 'gone' })
  })
  it('no saved code → the cheapest', () => {
    expect(pickBuyShippingService(list, { serviceCode: '  ', serviceName: 'Gamma' })).toMatchObject({ kind: 'cheapest', service: { shippingServiceId: 'B' } })
  })
})
