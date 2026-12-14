/**
 * Outbound v2 visual pass §9 (ov2v/api-order-window) — the order window's facts on real SQL (PGlite, production schema
 * and policies), through the service and through GET /api/fulfillment/outbound/orders/:id. Invented ids and names only.
 *
 *   stock = the Ship queue's own readiness (short line have / need; Ship what we have only when the split has both halves)
 *   · not on the queue → null, never READY · hold reason as a field · customs outside the EU · carrier scans (Nexus's
 *   "announced" is not a scan) · upload per channel and how long it waited (a missing upload too) · 3 reads off the
 *   queue · route: the keys, per-parcel scans, no hsCode on the wire
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
const counter = vi.hoisted(() => ({ on: false, n: 0 }))
vi.mock('../../db.js', () => ({
  default: new Proxy({}, {
    get: (_target, property) => {
      const model = Reflect.get(database.client, property)
      if (!counter.on || typeof property !== 'string' || property.startsWith('$') || typeof model !== 'object' || !model) return model
      return new Proxy(model, {
        get: (m, key) => {
          const value = Reflect.get(m, key)
          if (typeof value !== 'function') return value
          return (...args: unknown[]) => { counter.n++; return value.apply(m, args) }
        },
      })
    },
  }),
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

import { outboundOrderWindow } from './outbound-order-window.service.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const NOW = Date.now()
const ago = (hours: number) => new Date(NOW - hours * 3_600_000)

const loaded = (id: string) => inside(() => database.client.order.findUniqueOrThrow({
  where: { id },
  include: { items: { include: { product: { select: { hsCode: true } } } }, shipments: { orderBy: { createdAt: 'asc' } } },
}))
const windowOf = async (id: string, country = 'IT') => {
  const order = await loaded(id)
  return inside(() => outboundOrderWindow(order as never, { voidUnconfirmed: new Set(), shipToCountry: country, nameOf: () => null }))
}

beforeAll(async () => {
  database = await formulaDatabase()
  const db = database.client
  await inside(async () => {
    await db.warehouse.create({ data: { id: 'test-wh-1', code: 'TEST-WH', name: 'Test warehouse', isDefault: true, addressLine1: 'Via Prova 1', city: 'Testville', postalCode: '00000', country: 'IT' } as never })
    const loc = (await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-LOC-WH', name: 'Own warehouse' } })).id
    await db.product.create({ data: { id: 'test-p-in', sku: 'TEST-IN', name: 'In stock', basePrice: '10.00', totalStock: 5, hsCode: '620193' } as never })
    await db.product.create({ data: { id: 'test-p-out', sku: 'TEST-OUT', name: 'Out of stock', basePrice: '10.00', totalStock: 0 } as never })
    await db.stockLevel.create({ data: { locationId: loc, productId: 'test-p-in', quantity: 5, reserved: 0, available: 5 } as never })
    await db.stockLevel.create({ data: { locationId: loc, productId: 'test-p-out', quantity: 0, reserved: 0, available: 0 } as never })
    const order = (id: string, data: Record<string, unknown>, lines: Array<[string, number]>) => db.order.create({ data: {
      id, channel: 'EBAY', channelOrderId: `TEST-${id.toUpperCase()}`, marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '10.00',
      customerName: `Buyer ${id}`, customerEmail: '', purchaseDate: ago(72), paidAt: ago(71), shipByDate: ago(-24), shippingAddress: { countryCode: 'IT' }, ...data,
      items: { create: lines.map(([productId, quantity], n) => ({ id: `item-${id}-${n}`, sku: `TEST-SKU-${id}-${n}`, productId, quantity, price: '10.00' })) },
    } as never })
    await order('w-ready', {}, [['test-p-in', 1]])
    await order('w-short', {}, [['test-p-in', 1], ['test-p-out', 2]])
    await order('w-held', { shippingAddress: { countryCode: 'GB' } }, [['test-p-in', 1], ['test-p-out', 1]])
    await db.shipment.create({ data: { id: 'test-s-held', orderId: 'w-held', warehouseId: 'test-wh-1', carrierCode: 'SENDCLOUD', status: 'ON_HOLD', heldAt: ago(5), heldReason: "Rule 'Orders over €500'" } as never })
    await order('w-transit', { status: 'SHIPPED' }, [['test-p-in', 1]])
    await db.shipment.create({ data: { id: 'test-s-transit', orderId: 'w-transit', warehouseId: 'test-wh-1', carrierCode: 'SENDCLOUD', status: 'SHIPPED', trackingNumber: 'TEST-T1', createdAt: ago(200), packedAt: ago(196), labelPrintedAt: ago(195), shippedAt: ago(192) } as never })
    await db.trackingEvent.create({ data: { shipmentId: 'test-s-transit', occurredAt: ago(195), code: 'ANNOUNCED', description: 'Label created', source: 'SENDCLOUD' } as never })
    await db.trackingMessageLog.create({ data: { shipmentId: 'test-s-transit', channel: 'EBAY', marketplace: 'IT', status: 'PENDING', requestPayload: {}, createdAt: ago(190) } as never })
    await order('w-scanned', { status: 'SHIPPED' }, [['test-p-in', 1]])
    await db.shipment.create({ data: { id: 'test-s-scanned', orderId: 'w-scanned', warehouseId: 'test-wh-1', carrierCode: 'SENDCLOUD', status: 'IN_TRANSIT', trackingNumber: 'TEST-T2', shippedAt: ago(72) } as never })
    await db.trackingEvent.create({ data: { shipmentId: 'test-s-scanned', occurredAt: ago(74), code: 'ANNOUNCED', description: 'Label created', source: 'SENDCLOUD' } as never })
    await db.trackingEvent.create({ data: { shipmentId: 'test-s-scanned', occurredAt: ago(70), code: 'PICKED_UP', description: 'Picked up', source: 'SENDCLOUD' } as never })
    await db.trackingEvent.create({ data: { shipmentId: 'test-s-scanned', occurredAt: ago(20), code: 'IN_TRANSIT', description: 'At the hub', location: 'Bologna', source: 'SENDCLOUD' } as never })
    await db.trackingEvent.create({ data: { shipmentId: 'test-s-scanned', occurredAt: ago(2), code: 'INFO', description: 'Typed in', source: 'MANUAL' } as never })
  })
}, 180_000)

afterAll(async () => {
  await database?.close()
}, 30_000)

describe('Outbound v2 §9 — the order window', () => {
  it('ready: the queue says READY; no blocker; Create shipment', async () => {
    const w = await windowOf('w-ready')
    expect(w).toMatchObject({ stockState: 'READY', shortUnits: 0, shortLines: [], blockers: [], hold: null, snooze: null, uploads: [], lastScan: null })
    expect(w.nextAction).toEqual({ kind: 'create', label: 'Create shipment', shipmentIds: [], productId: null })
    expect(w.steps).toMatchObject({ orderedAt: ago(72).toISOString(), paidAt: ago(71).toISOString(), packedAt: null, shippedAt: null })
  })

  it('short: have / need per line from the queue; Ship what we have (one line is in stock)', async () => {
    const w = await windowOf('w-short')
    expect(w.stockState).toBe('SHORT')
    expect(w.shortUnits).toBe(2)
    expect(w.shortLines).toEqual([{ sku: 'TEST-SKU-w-short-1', productId: 'test-p-out', need: 2, have: 0, reason: 'SHORT' }])
    expect(w.blockers).toEqual([{ kind: 'stock', words: "Can't ship: 2 of 2 TEST-SKU-w-short-1 short", tab: 'overview', shipmentId: null, since: null }])
    expect(w.nextAction).toMatchObject({ kind: 'ship_what_we_have', label: 'Ship what we have' })
  })

  it('held, to GB: the hold reason as a field, a Parcels blocker and a Customs blocker; Release', async () => {
    const w = await windowOf('w-held', 'GB')
    expect(w.hold).toEqual({ shipmentId: 'test-s-held', reason: "Rule 'Orders over €500'", heldAt: ago(5).toISOString() })
    expect(w.stockState).toBe('SHORT') // the held order is still on the queue's readiness: TEST-OUT has none
    expect(w.blockers.map((b) => [b.kind, b.tab])).toEqual([['hold', 'parcels'], ['stock', 'overview'], ['customs', 'customs']])
    expect(w.blockers[2].words).toBe('TEST-SKU-w-held-1 has no HS code (GB, outside the EU)')
    expect(w.customsReady).toBe(false)
    expect(w.nextAction).toMatchObject({ kind: 'release', label: 'Release anyway…', shipmentIds: ['test-s-held'] })
  })

  it('shipped 8 days ago, only Nexus\'s announce, upload pending: no stock state, no scan + upload waiting, Check with carrier', async () => {
    const w = await windowOf('w-transit')
    expect(w).toMatchObject({ stockState: null, shortUnits: null, shortLines: null, lastScan: null })
    expect(w.scans).toEqual({ 'test-s-transit': { firstScanAt: null, lastScanAt: null } })
    expect(w.steps).toMatchObject({ shipmentCreatedAt: ago(200).toISOString(), packedAt: ago(196).toISOString(), labelPrintedAt: ago(195).toISOString(), shippedAt: ago(192).toISOString(), firstScanAt: null, deliveredAt: null })
    expect(w.uploads).toEqual([{ shipmentId: 'test-s-transit', channel: 'EBAY', marketplace: 'IT', state: 'PENDING', attempts: 0, maxAttempts: 8, lastError: null, waitingSince: ago(192).toISOString(), waitedMs: expect.any(Number), sentAt: null }])
    expect(w.uploads[0].waitedMs).toBeGreaterThanOrEqual(192 * 3_600_000)
    expect(w.blockers.map((b) => [b.kind, b.words, b.tab])).toEqual([
      ['no_scan', 'No carrier scan in 8 days since it shipped', 'parcels'],
      ['upload_waiting', 'Upload to eBay IT pending for 8 days', 'activity'],
    ])
    expect(w.nextAction).toMatchObject({ kind: 'check_carrier', shipmentIds: ['test-s-transit'] })
  })

  it('carrier scans: first / last of the carrier (not Nexus\'s announce, not a manual entry); a missing upload is said', async () => {
    const w = await windowOf('w-scanned')
    expect(w.scans['test-s-scanned']).toEqual({ firstScanAt: ago(70).toISOString(), lastScanAt: ago(20).toISOString() })
    expect(w.lastScan).toEqual({ shipmentId: 'test-s-scanned', at: ago(20).toISOString(), code: 'IN_TRANSIT', description: 'At the hub', location: 'Bologna' })
    expect(w.steps).toMatchObject({ firstScanAt: ago(70).toISOString(), lastScanAt: ago(20).toISOString() })
    expect(w.uploads).toEqual([expect.objectContaining({ shipmentId: 'test-s-scanned', channel: 'EBAY', state: 'MISSING', waitingSince: ago(72).toISOString() })])
    expect(w.blockers.map((b) => b.kind)).toEqual(['upload_waiting'])
    expect(w.nextAction).toMatchObject({ kind: 'mark_delivered' })
  })

  it('off the queue: 3 reads (scans, last scan, uploads), whatever the parcels', async () => {
    const order = await loaded('w-transit')
    counter.n = 0
    counter.on = true
    try {
      await inside(() => outboundOrderWindow(order as never, { voidUnconfirmed: new Set(), shipToCountry: 'IT', nameOf: () => null }))
    } finally {
      counter.on = false
    }
    expect(counter.n).toBe(3)
  })
})

describe('GET /api/fulfillment/outbound/orders/:id — the window keys', () => {
  let app: FastifyInstance
  beforeAll(async () => {
    app = Fastify()
    app.addHook('preHandler', (request, _reply, done) => {
      ;(request as any).authUser = { id: 'test-user-1' }
      withWorkspace(business, done)
    })
    const { default: fulfillmentRoutes } = await import('../../routes/fulfillment.routes.js')
    await app.register(fulfillmentRoutes, { prefix: '/api' })
    await app.ready()
  }, 180_000)
  afterAll(async () => { await app?.close() })

  it('answers stock, steps, hold, blockers and nextAction; each parcel its scans; no hsCode on the wire', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/fulfillment/outbound/orders/w-held' })
    expect(res.statusCode, res.body).toBe(200)
    const body = res.json()
    expect(body).toMatchObject({
      id: 'w-held', stockState: 'SHORT', shortUnits: 1, customsReady: false,
      hold: { shipmentId: 'test-s-held', reason: "Rule 'Orders over €500'" },
      nextAction: { kind: 'release' }, snooze: null, uploads: [], lastScan: null,
      steps: expect.objectContaining({ orderedAt: ago(72).toISOString() }),
    })
    expect(body.blockers.map((b: any) => b.kind)).toEqual(['hold', 'stock', 'customs'])
    expect(body.shipments[0]).toMatchObject({ id: 'test-s-held', firstScanAt: null, lastScanAt: null })
    expect(body.scans).toBeUndefined()
    expect(body.items[0].product).toEqual({ id: 'test-p-in', sku: 'TEST-IN', name: 'In stock', imageUrl: null })
  })
})
