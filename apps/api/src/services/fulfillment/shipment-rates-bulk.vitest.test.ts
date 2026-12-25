/**
 * Outbound v2 — the bulk rate read (shipmentRatesBulk) and its service match (chosenServiceRate): the chosen service
 * only inside the parcel's own rate source, a name only from the parcel's own carrier, Amazon Buy Shipping off →
 * Sendcloud only, on → both, and a failed carrier-preferences read is not kept for the next parcel. Nothing is bought.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
// A model a test stands in for (Prisma's delegates do not take a spy); every other read goes to the test database.
const dbOverride = vi.hoisted(() => ({} as Record<string, unknown>))
vi.mock('../../db.js', () => ({
  default: new Proxy({}, { get: (_target, property) => (property in dbOverride ? dbOverride[property as string] : Reflect.get(database.client, property)) }),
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
// The carriers: Sendcloud answers two BRT/DHL methods. Amazon Buy Shipping is the real module, which stays offline
// unless NEXUS_ENABLE_AMAZON_BUY_SHIPPING is exactly 'true' (its fixed list: DPD 4.99, UPS 6.49, DHL 12.99).
// Nothing leaves the machine.
const carrier = vi.hoisted(() => ({ sendcloud: 0 }))
vi.mock('../sendcloud/index.js', () => ({
  resolveCredentials: vi.fn(async () => ({ publicKey: 'test', secretKey: 'test' })),
  listShippingMethods: vi.fn(async () => {
    carrier.sendcloud++
    return [
      { id: 3002, name: 'Standard', carrier: 'DHL', price: 6.9, minWeightKg: 0, maxWeightKg: 5 },
      { id: 3001, name: 'Standard', carrier: 'BRT', price: 5.1, minWeightKg: 0, maxWeightKg: 5 },
    ]
  }),
}))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const warn = () => {}

describe('Outbound v2 — chosenServiceRate (pure)', () => {
  let chosenServiceRate: typeof import('./shipment-read.service.js').chosenServiceRate
  beforeAll(async () => { ({ chosenServiceRate } = await import('./shipment-read.service.js')) })
  const rates = [
    { source: 'AMAZON_BUY_SHIPPING', carrier: 'Poste Italiane', serviceName: 'Standard', serviceCode: '3001', priceEur: 4.4 },
    { source: 'SENDCLOUD', carrier: 'BRT', serviceName: 'Standard', serviceCode: '3001', priceEur: 5.1 },
    { source: 'SENDCLOUD', carrier: 'DHL', serviceName: 'Standard', serviceCode: '3002', priceEur: 6.9 },
  ]
  const none = { trackingCarrier: null, serviceCode: null, serviceName: null }

  it('the exact code, inside the parcel source only (the same id from Amazon is not it)', () => {
    expect(chosenServiceRate(rates, { ...none, carrierCode: 'SENDCLOUD', serviceCode: '3001' })?.carrier).toBe('BRT')
    expect(chosenServiceRate(rates, { ...none, carrierCode: 'AMAZON_BUY_SHIPPING', serviceCode: '3002' })).toBeNull()
  })

  it('a name only from the parcel own carrier; with no carrier, the first of its source', () => {
    expect(chosenServiceRate(rates, { ...none, carrierCode: 'SENDCLOUD', trackingCarrier: 'dhl', serviceName: 'Standard' })?.priceEur).toBe(6.9)
    expect(chosenServiceRate(rates, { ...none, carrierCode: 'SENDCLOUD', trackingCarrier: 'GLS', serviceName: 'Standard' })).toBeNull()
    expect(chosenServiceRate(rates, { ...none, carrierCode: 'SENDCLOUD', serviceName: 'Standard' })?.carrier).toBe('BRT')
    expect(chosenServiceRate(rates, { ...none, carrierCode: 'SENDCLOUD', serviceCode: '9999', serviceName: 'Express' })).toBeNull()
  })

  it('MANUAL, or nothing chosen: no match', () => {
    expect(chosenServiceRate(rates, { ...none, carrierCode: 'MANUAL', serviceCode: '3001', serviceName: 'Standard' })).toBeNull()
    expect(chosenServiceRate(rates, { ...none, carrierCode: 'SENDCLOUD' })).toBeNull()
  })
})

describe('Outbound v2 — shipmentRatesBulk', () => {
  beforeAll(async () => {
    // Load the carrier stand-ins once: 4 parcels importing a mocked module at the same moment can get the real one.
    await import('../sendcloud/index.js')
    database = await formulaDatabase()
    const db = database.client as any
    await inside(async () => {
      await db.warehouse.create({ data: { id: 'test-wh-1', code: 'TEST-WH', name: 'Test warehouse', isDefault: true, addressLine1: 'Via Magazzino 1', city: 'Testville', postalCode: '00000', country: 'IT' } })
      await db.order.create({ data: {
        id: 'test-order-amazon', channel: 'AMAZON', marketplace: 'IT', fulfillmentMethod: 'MFN', channelOrderId: 'TEST-402-0000001', status: 'PROCESSING',
        currencyCode: 'EUR', totalPrice: '30.00', customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: { line1: 'Via Test 1', city: 'Testville', countryCode: 'IT' },
        items: { create: [{ id: 'test-item-amazon', sku: 'TEST-SKU-A', quantity: 1, price: '30.00', amazonMetadata: { OrderItemId: 'test-oi-1' } }] },
      } })
      const parcels: Array<[string, Record<string, unknown>]> = [
        ['test-ship-amazon-offer', { carrierCode: 'AMAZON_BUY_SHIPPING', trackingCarrier: 'UPS', serviceName: 'AMZ_PARTNERED_UPS_STANDARD' }],
        ['test-ship-brt', { carrierCode: 'SENDCLOUD', trackingCarrier: 'BRT', serviceName: 'Standard' }],
        ['test-ship-dhl', { carrierCode: 'SENDCLOUD', trackingCarrier: 'DHL', serviceName: 'Standard' }],
        ['test-ship-cross', { carrierCode: 'SENDCLOUD', trackingCarrier: 'UPS', serviceName: 'AMZ_PARTNERED_UPS_STANDARD' }],
        ...[1, 2, 3, 4].map((n): [string, Record<string, unknown>] => [`test-ship-extra-${n}`, { carrierCode: 'SENDCLOUD' }]),
      ]
      // One order, eight parcels: the later ones are parts of the first (Shipment_one_root_per_order).
      for (const [id, data] of parcels) {
        await db.shipment.create({ data: { id, orderId: 'test-order-amazon', splitFromShipmentId: id === parcels[0][0] ? null : parcels[0][0], warehouseId: 'test-wh-1', status: 'PACKED', weightGrams: 1200, ...data,
          items: { create: [{ id: `${id}-item`, orderItemId: 'test-item-amazon', sku: 'TEST-SKU-A', quantity: 1 }] } } })
      }
    })
  }, 180_000)

  afterAll(async () => {
    delete process.env.NEXUS_ENABLE_AMAZON_BUY_SHIPPING
    await database?.close()
  })

  beforeEach(() => { carrier.sendcloud = 0 })
  afterEach(() => { delete process.env.NEXUS_ENABLE_AMAZON_BUY_SHIPPING })

  const ids = ['test-ship-amazon-offer', 'test-ship-brt', 'test-ship-dhl', 'test-ship-cross']
  const run = async (list: string[] = ids) => {
    const { shipmentRatesBulk } = await import('./shipment-read.service.js')
    return inside(() => shipmentRatesBulk(list, warn))
  }

  it('Amazon Buy Shipping off → Sendcloud only; a parcel whose Amazon service is not offered gets the cheapest', async () => {
    delete process.env.NEXUS_ENABLE_AMAZON_BUY_SHIPPING
    const answer = await run()
    expect(answer.status).toBe(200)
    const results = (answer.body as any).results
    expect(results.map((r: any) => [r.id, r.source, r.carrier, r.priceEur, r.matched])).toEqual([
      ['test-ship-amazon-offer', 'SENDCLOUD', 'BRT', 5.1, 'CHEAPEST'],
      ['test-ship-brt', 'SENDCLOUD', 'BRT', 5.1, 'SERVICE'],
      ['test-ship-dhl', 'SENDCLOUD', 'DHL', 6.9, 'SERVICE'],
      ['test-ship-cross', 'SENDCLOUD', 'BRT', 5.1, 'CHEAPEST'],
    ])
    expect(carrier.sendcloud).toBe(1)
  })

  it('Amazon Buy Shipping on → both sources; the chosen Amazon service matches only from Amazon', async () => {
    process.env.NEXUS_ENABLE_AMAZON_BUY_SHIPPING = '1' // on, but not 'true': the module answers its offline list
    const results = ((await run()).body as any).results
    expect(results.map((r: any) => [r.id, r.source, r.carrier, r.priceEur, r.matched])).toEqual([
      ['test-ship-amazon-offer', 'AMAZON_BUY_SHIPPING', 'UPS', 6.49, 'SERVICE'],
      ['test-ship-brt', 'SENDCLOUD', 'BRT', 5.1, 'SERVICE'],
      ['test-ship-dhl', 'SENDCLOUD', 'DHL', 6.9, 'SERVICE'],
      // The Amazon service is chosen on a Sendcloud parcel: not its own source → the cheapest of all.
      ['test-ship-cross', 'AMAZON_BUY_SHIPPING', 'DPD', 4.99, 'CHEAPEST'],
    ])
    expect(carrier.sendcloud).toBe(1)
  })

  it('a failed carrier-preferences read is not kept: the next parcel of the same request reads again', async () => {
    const { shipmentRates, newRatesMemo } = await import('./shipment-read.service.js')
    const real = (database.client as any).carrier
    const findMany = vi.fn((args: unknown) => real.findMany(args)).mockRejectedValueOnce(new Error('Test preferences read failed'))
    dbOverride.carrier = new Proxy(real, { get: (target, property) => (property === 'findMany' ? findMany : Reflect.get(target, property)) })
    try {
      // One request's memo, parcel after parcel (the bulk read shares it between its parcels).
      const memo = newRatesMemo()
      await expect(inside(() => shipmentRates('test-ship-brt', warn, memo))).rejects.toThrow('Test preferences read failed')
      expect(memo.prefs).toBeUndefined()
      const next: any = await inside(() => shipmentRates('test-ship-dhl', warn, memo))
      expect([next.status, next.body.rates.map((r: any) => r.priceEur)]).toEqual([200, [5.1, 6.9]])
      await inside(() => shipmentRates('test-ship-extra-1', warn, memo))
      expect(findMany.mock.calls.length).toBe(2) // the failed read, then one good read kept for the rest
    } finally {
      delete dbOverride.carrier
    }
  })

  it('nothing is bought', async () => {
    await run()
    const rows = await inside(() => (database.client as any).shipment.findMany({ where: { id: { in: ids } }, select: { status: true, labelUrl: true, trackingNumber: true } }))
    expect(rows.every((r: any) => r.status === 'PACKED' && r.labelUrl === null && r.trackingNumber === null)).toBe(true)
  })
})
