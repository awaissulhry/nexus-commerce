/**
 * Outbound T4 — the Shipments screen's tabs on the server, through the real route plugin on real SQL (PGlite,
 * production schema and policies): GET /fulfillment/shipments?tab=label_to_buy|label_printed|in_transit|delivered|
 * exceptions|bin with `counts.tabs` on every answer, server paging, sort and filters; Exceptions from the carrier's last
 * scan (`lastTrackingCode`), a failed tracking upload, RETURNED, and stale labels / scans. Soft-deleted rows only in
 * the bin.
 *
 * No `tab` keeps the legacy answer: the "legacy" snapshots were written by the route code BEFORE T4 touched the route.
 * The clock is fixed; every id, date and name is invented; only the clock columns are masked.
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

function stable(body: string): string {
  return JSON.stringify(JSON.parse(body), (key, value) => (key === 'createdAt' || key === 'updatedAt' ? '<clock>' : value), 2)
}

/** [id, created (hours from NOW), order, fields]. The comment after each row names the tabs it belongs to. */
const SHIPMENTS: Array<[string, number, string | null, Record<string, unknown>]> = [
  ['s-draft', -10, 'o-1', { status: 'DRAFT' }], // label_to_buy
  ['s-packed', -9, 'o-2', { status: 'PACKED', carrierCode: 'MANUAL', sku: 'TEST-SKU-PACKED' }], // label_to_buy
  ['s-hold', -8, 'o-2', { status: 'ON_HOLD', heldAt: hours(-7), heldReason: 'Test hold' }], // none (Ship queue's On hold)
  ['s-label-fresh', -6, 'o-1', { status: 'LABEL_PRINTED', labelPrintedAt: hours(-5), trackingNumber: 'TESTTRACK-FRESH' }], // label_printed
  ['s-label-stale', -60, 'o-3', { status: 'LABEL_PRINTED', labelPrintedAt: hours(-50), trackingNumber: 'TESTTRACK-STALE' }], // exceptions only (R-V7)
  ['s-shipped-stale', -100, 'o-1', { status: 'SHIPPED', shippedAt: hours(-80), lastTrackingCode: 'PICKED_UP', lastTrackingAt: hours(-80) }], // exceptions only (R-V7)
  ['s-shipped-manual', -99, 'o-2', { status: 'SHIPPED', carrierCode: 'MANUAL', shippedAt: hours(-81) }], // in_transit
  ['s-transit-exc', -30, 'o-3', { status: 'IN_TRANSIT', shippedAt: hours(-25), lastTrackingCode: 'EXCEPTION', lastTrackingAt: hours(-2), trackingNumber: 'TESTTRACK-EXC' }], // exceptions only (R-V7)
  ['s-transit-ok', -21, 'o-3', { status: 'IN_TRANSIT', shippedAt: hours(-20), lastTrackingCode: 'IN_TRANSIT', lastTrackingAt: hours(-1) }], // in_transit
  ['s-delivered', -40, 'o-1', { status: 'DELIVERED', shippedAt: hours(-38), deliveredAt: hours(-3), lastTrackingCode: 'DELIVERED', lastTrackingAt: hours(-3) }], // delivered
  ['s-delivered-after-exc', -45, 'o-2', { status: 'DELIVERED', shippedAt: hours(-44), deliveredAt: hours(-4), lastTrackingCode: 'EXCEPTION', lastTrackingAt: hours(-5) }], // delivered
  ['s-returned', -200, 'o-1', { status: 'RETURNED', shippedAt: hours(-190), lastTrackingCode: 'RETURNED_TO_SENDER', lastTrackingAt: hours(-24) }], // exceptions
  ['s-push-failed', -50, 'o-2', { status: 'DELIVERED', shippedAt: hours(-48), deliveredAt: hours(-6), trackingPushError: 'Test push refused' }], // delivered, exceptions
  ['s-cancelled', -70, 'o-3', { status: 'CANCELLED', cancelledAt: hours(-69), lastTrackingCode: 'EXCEPTION', lastTrackingAt: hours(-69) }], // none
  ['s-binned', -12, 'o-1', { status: 'DRAFT', deletedAt: hours(-1), lastTrackingCode: 'EXCEPTION', lastTrackingAt: hours(-2) }], // bin
  ['s-binned-transit', -33, null, { status: 'IN_TRANSIT', deletedAt: hours(-2), carrierCode: 'MANUAL' }], // bin
]

/** One order has one first parcel (Shipment_one_root_per_order); its later ones are parts of it. A cancelled or a deleted parcel does not count. */
const FIRST: Record<string, string> = { 'o-1': 's-draft', 'o-2': 's-packed', 'o-3': 's-label-stale' }
const partOf = (id: string, orderId: string | null, fields: Record<string, unknown> = {}) =>
  (orderId && FIRST[orderId] !== id && fields.status !== 'CANCELLED' && !fields.deletedAt ? { splitFromShipmentId: FIRST[orderId] } : {})

async function seed() {
  const db = database.client
  await inside(async () => {
    await db.warehouse.create({ data: { id: 'test-wh-1', code: 'TEST-WH', name: 'Test warehouse', isDefault: true } as never })
    const orders: Array<[string, string, string]> = [['o-1', 'EBAY', 'Anna Bianchi'], ['o-2', 'SHOPIFY', 'Mario Rossi'], ['o-3', 'AMAZON', 'Hans Muller']]
    for (const [id, channel, customerName] of orders) {
      await db.order.create({ data: {
        id, channel, channelOrderId: `TEST-${id.toUpperCase()}`, marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '10.00',
        customerName, customerEmail: `${id}@example.test`, purchaseDate: hours(-300), shippingAddress: { countryCode: 'IT' }, fulfillmentMethod: 'FBM',
      } as never })
    }
    for (const [id, created, orderId, fields] of SHIPMENTS) {
      const { sku, ...data } = fields
      await db.shipment.create({ data: {
        id, orderId, warehouseId: 'test-wh-1', carrierCode: 'SENDCLOUD', createdAt: hours(created), ...partOf(id, orderId, data), ...data,
        items: { create: [{ id: `item-${id}`, sku: (sku as string | undefined) ?? `TEST-SKU-${id.toUpperCase()}`, quantity: 1 }] },
      } as never })
    }
  })
}

describe('Outbound T4 — Shipments tabs and counts on the server', () => {
  let app: FastifyInstance
  const get = async (url: string) => {
    const response = await app.inject({ method: 'GET', url: `/api${url}` })
    return { status: response.statusCode, body: response.body, json: () => JSON.parse(response.body) }
  }
  const ids = (body: { items: Array<{ id: string }> }) => body.items.map((s) => s.id)

  beforeAll(async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
    database = await formulaDatabase()
    await seed()
    app = Fastify()
    app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(business, done) })
    const { default: fulfillmentRoutes } = await import('./fulfillment.routes.js')
    await app.register(fulfillmentRoutes, { prefix: '/api' })
    await app.ready()
  }, 180_000)

  afterAll(async () => {
    vi.useRealTimers()
    await app?.close()
    await database?.close()
  })

  it.each([
    ['default', '/fulfillment/shipments'],
    ['status IN_FLIGHT', '/fulfillment/shipments?status=IN_FLIGHT'],
    ['status DELIVERED', '/fulfillment/shipments?status=DELIVERED'],
    ['bin', '/fulfillment/shipments?deleted=true'],
    ['search', '/fulfillment/shipments?search=testtrack'],
    ['carrier, paged', '/fulfillment/shipments?carrierCode=SENDCLOUD&page=2&pageSize=3'],
  ])('legacy (no tab): %s', async (_label, url) => {
    const answer = await get(url)
    expect(answer.status).toBe(200)
    expect(stable(answer.body)).toMatchSnapshot()
  })

  const EXPECTED: Record<string, string[]> = {
    label_to_buy: ['s-packed', 's-draft'],
    label_printed: ['s-label-fresh'],
    in_transit: ['s-transit-ok', 's-shipped-manual'],
    delivered: ['s-delivered', 's-delivered-after-exc', 's-push-failed'],
    exceptions: ['s-transit-exc', 's-push-failed', 's-label-stale', 's-shipped-stale', 's-returned'],
    bin: ['s-binned', 's-binned-transit'],
  }
  const COUNTS = { labelToBuy: 2, labelPrinted: 1, inTransit: 2, delivered: 3, exceptions: 5, bin: 2 }

  it.each(Object.entries(EXPECTED))('tab %s: its shipments, newest first by the tab\'s date, and every tab\'s count', async (tab, expected) => {
    const answer = await get(`/fulfillment/shipments?tab=${tab}`)
    expect(answer.status).toBe(200)
    const body = answer.json()
    expect(body.tab).toBe(tab)
    expect(ids(body)).toEqual(expected)
    expect(body.total).toBe(expected.length)
    expect(body.counts).toEqual({ tabs: COUNTS })
  })

  it('every count equals that tab\'s total over all pages', async () => {
    for (const [tab, key] of [['label_to_buy', 'labelToBuy'], ['label_printed', 'labelPrinted'], ['in_transit', 'inTransit'], ['delivered', 'delivered'], ['exceptions', 'exceptions'], ['bin', 'bin']] as const) {
      const body = (await get(`/fulfillment/shipments?tab=${tab}&pageSize=1`)).json()
      expect(body.total).toBe(COUNTS[key])
      expect(body.totalPages).toBe(Math.max(1, COUNTS[key]))
    }
  })

  it('soft-deleted shipments appear only in the bin, even with an exception scan', async () => {
    for (const tab of ['label_to_buy', 'label_printed', 'in_transit', 'delivered', 'exceptions']) {
      expect(ids((await get(`/fulfillment/shipments?tab=${tab}`)).json())).not.toEqual(expect.arrayContaining(['s-binned']))
      expect(ids((await get(`/fulfillment/shipments?tab=${tab}`)).json())).not.toEqual(expect.arrayContaining(['s-binned-transit']))
    }
  })

  it('exceptions: an exception scan counts until delivered; ON_HOLD and CANCELLED are in no tab', async () => {
    const all = new Set<string>()
    for (const tab of Object.keys(EXPECTED)) for (const id of ids((await get(`/fulfillment/shipments?tab=${tab}`)).json())) all.add(id)
    expect(all.has('s-hold')).toBe(false)
    expect(all.has('s-cancelled')).toBe(false)
    expect(EXPECTED.exceptions).not.toContain('s-delivered-after-exc')
    expect(EXPECTED.exceptions).not.toContain('s-shipped-manual')
    // R-V7: a label printed 50 h ago with no pickup is an exception, listed and counted there only.
    expect(EXPECTED.label_printed).not.toContain('s-label-stale')
  })

  it('paging, oldest-first sort and the row shape (order summary, warehouse, items)', async () => {
    const page2 = (await get('/fulfillment/shipments?tab=in_transit&page=2&pageSize=1')).json()
    expect(ids(page2)).toEqual(['s-shipped-manual'])
    expect(page2).toMatchObject({ page: 2, pageSize: 1, total: 2, totalPages: 2 })
    expect(ids((await get('/fulfillment/shipments?tab=in_transit&sort=oldest')).json())).toEqual(['s-shipped-manual', 's-transit-ok'])
    const row = (await get('/fulfillment/shipments?tab=exceptions&search=TESTTRACK-EXC')).json().items[0]
    expect(row).toMatchObject({
      id: 's-transit-exc', lastTrackingCode: 'EXCEPTION', lastTrackingAt: hours(-2).toISOString(),
      order: { id: 'o-3', channel: 'AMAZON', marketplace: 'IT', channelOrderId: 'TEST-O-3', customerName: 'Hans Muller' },
      warehouse: { code: 'TEST-WH', name: 'Test warehouse' },
      items: [expect.objectContaining({ sku: 'TEST-SKU-S-TRANSIT-EXC', quantity: 1 })],
    })
    // Outbound v2 — the order's tags and each line's title · variant · photo (an unlinked line → nulls); no raw metadata.
    expect(row.order).toMatchObject({ fulfilment: 'FBM', isBusinessOrder: false, isPrime: null })
    expect(row.order).not.toHaveProperty('amazonMetadata')
    expect(row.items[0]).toMatchObject({ title: null, variant: null, thumbnailUrl: null })
  })

  it('filters narrow the list and every count: carrier, channel, warehouse, search (tracking, order, buyer, SKU), dates', async () => {
    const manual = (await get('/fulfillment/shipments?tab=in_transit&carrierCode=MANUAL')).json()
    expect(ids(manual)).toEqual(['s-shipped-manual'])
    expect(manual.counts.tabs).toEqual({ labelToBuy: 1, labelPrinted: 0, inTransit: 1, delivered: 0, exceptions: 0, bin: 1 })
    expect((await get('/fulfillment/shipments?tab=label_to_buy&channel=SHOPIFY')).json().counts.tabs).toEqual({ labelToBuy: 1, labelPrinted: 0, inTransit: 1, delivered: 2, exceptions: 1, bin: 0 })
    expect(ids((await get('/fulfillment/shipments?tab=label_to_buy&search=anna')).json())).toEqual(['s-draft'])
    expect(ids((await get('/fulfillment/shipments?tab=label_to_buy&search=test-o-2')).json())).toEqual(['s-packed'])
    expect(ids((await get('/fulfillment/shipments?tab=label_to_buy&search=SKU-PACKED')).json())).toEqual(['s-packed'])
    expect((await get('/fulfillment/shipments?tab=bin&warehouseId=test-wh-none')).json().counts.tabs).toEqual({ labelToBuy: 0, labelPrinted: 0, inTransit: 0, delivered: 0, exceptions: 0, bin: 0 })
    const recent = (await get(`/fulfillment/shipments?tab=label_printed&dateFrom=${hours(-24).toISOString()}`)).json()
    expect(ids(recent)).toEqual(['s-label-fresh'])
  })

  it('W4 — shippedFrom / shippedTo: whole Rome days on shippedAt, in the list and every count; a bad day is ignored', async () => {
    const { romeDayKey } = await import('../services/fulfillment/ship-by-urgency.js')
    const day = romeDayKey(hours(-20))
    const onDay = (body: { items: Array<{ id: string; shippedAt: string | null }> }) =>
      body.items.filter((r) => r.shippedAt && romeDayKey(new Date(r.shippedAt)) === day).map((r) => r.id).sort()
    for (const tab of ['in_transit', 'delivered']) {
      const all = (await get(`/fulfillment/shipments?tab=${tab}`)).json()
      const narrowed = (await get(`/fulfillment/shipments?tab=${tab}&shippedFrom=${day}&shippedTo=${day}`)).json()
      expect(ids(narrowed).sort()).toEqual(onDay(all))
    }
    const counts = (await get(`/fulfillment/shipments?tab=delivered&shippedFrom=${day}&shippedTo=${day}`)).json().counts.tabs
    expect(counts.labelToBuy).toBe(0)
    expect(counts.inTransit).toBeGreaterThan(0)
    expect((await get('/fulfillment/shipments?tab=in_transit&shippedFrom=2026-02-31')).json().total)
      .toBe((await get('/fulfillment/shipments?tab=in_transit')).json().total)
  })

  it('tab names in kebab or camel case work; an unknown tab falls back to label_to_buy', async () => {
    expect((await get('/fulfillment/shipments?tab=label-printed')).json().tab).toBe('label_printed')
    expect((await get('/fulfillment/shipments?tab=inTransit')).json().tab).toBe('in_transit')
    expect((await get('/fulfillment/shipments?tab=whatever')).json().tab).toBe('label_to_buy')
  })

  it('Outbound v2 — GET /fulfillment/shipments/:id (Pack): line title · variant · photo, unit weight, suggested weight', async () => {
    await inside(async () => {
      const db = database.client
      await db.product.create({ data: { id: 'test-p-kg', sku: 'TEST-P-KG', name: 'Test boots', basePrice: '10.00', weightValue: '1.5', weightUnit: 'kg', variantAttributes: { Color: 'Brown', Size: '43' } } as never })
      await db.productImage.create({ data: { productId: 'test-p-kg', url: 'https://img.example.test/boots.jpg', type: 'MAIN', isPrimary: true } as never })
      await db.product.create({ data: { id: 'test-p-none', sku: 'TEST-P-NONE', name: 'Test key ring', basePrice: '10.00' } as never })
      await db.shipment.create({ data: { id: 's-pack-known', orderId: 'o-1', ...partOf('s-pack-known', 'o-1'), warehouseId: 'test-wh-1', carrierCode: 'SENDCLOUD', status: 'PACKED',
        items: { create: [{ id: 'item-pack-1', sku: 'TEST-P-KG', productId: 'test-p-kg', quantity: 2 }] } } as never })
      await db.shipment.create({ data: { id: 's-pack-unknown', orderId: 'o-1', ...partOf('s-pack-unknown', 'o-1'), warehouseId: 'test-wh-1', carrierCode: 'SENDCLOUD', status: 'PACKED',
        items: { create: [{ id: 'item-pack-2', sku: 'TEST-P-KG', productId: 'test-p-kg', quantity: 1 }, { id: 'item-pack-3', sku: 'TEST-P-NONE', productId: 'test-p-none', quantity: 1 }] } } as never })
    })
    const known = (await get('/fulfillment/shipments/s-pack-known')).json()
    expect(known.items[0]).toMatchObject({ sku: 'TEST-P-KG', title: 'Test boots', variant: 'Brown · 43', thumbnailUrl: 'https://img.example.test/boots.jpg', unitWeightGrams: 1500 })
    expect(known.suggestedWeightGrams).toBe(3000)
    const unknown = (await get('/fulfillment/shipments/s-pack-unknown')).json()
    expect(unknown.items.map((it: any) => it.unitWeightGrams)).toEqual([1500, null])
    expect(unknown.suggestedWeightGrams).toBeNull()
    expect((await get('/fulfillment/shipments/s-none')).status).toBe(404)
    await inside(() => database.client.shipment.deleteMany({ where: { id: { in: ['s-pack-known', 's-pack-unknown'] } } }))
  })

  it('Outbound v2 — exceptionReason: one per reason, null when healthy, and on the Exceptions tab exactly when not null', async () => {
    const db = database.client as any
    await inside(async () => {
      await db.shipment.create({ data: { id: 's-attempted', orderId: 'o-1', ...partOf('s-attempted', 'o-1'), warehouseId: 'test-wh-1', carrierCode: 'SENDCLOUD', status: 'IN_TRANSIT', shippedAt: hours(-30), lastTrackingCode: 'DELIVERY_ATTEMPTED', lastTrackingAt: hours(-1), createdAt: hours(-31) } })
      await db.shipment.create({ data: { id: 's-returned-plain', orderId: 'o-2', ...partOf('s-returned-plain', 'o-2'), warehouseId: 'test-wh-1', carrierCode: 'SENDCLOUD', status: 'RETURNED', shippedAt: hours(-90), createdAt: hours(-91) } })
    })
    const reasons = new Map<string, string | null>()
    const inExceptions = new Set<string>()
    for (const tab of ['label_to_buy', 'label_printed', 'in_transit', 'delivered', 'exceptions', 'bin']) {
      const body = (await get(`/fulfillment/shipments?tab=${tab}&pageSize=200`)).json()
      for (const row of body.items) {
        reasons.set(row.id, row.exceptionReason)
        if (tab === 'exceptions') inExceptions.add(row.id)
        expect(row).toHaveProperty('trackingUpload')
      }
    }
    expect(Object.fromEntries([...reasons].filter(([id]) => ['s-transit-exc', 's-attempted', 's-returned', 's-returned-plain', 's-push-failed', 's-label-stale', 's-shipped-stale', 's-transit-ok', 's-label-fresh', 's-delivered-after-exc', 's-binned'].includes(id)))).toEqual({
      's-transit-exc': 'EXCEPTION', 's-attempted': 'DELIVERY_ATTEMPTED', 's-returned': 'RETURNED_TO_SENDER', 's-returned-plain': 'RETURNED',
      's-push-failed': 'UPLOAD_FAILED', 's-label-stale': 'NO_PICKUP_48H', 's-shipped-stale': 'NO_SCAN_72H',
      's-transit-ok': null, 's-label-fresh': null, 's-delivered-after-exc': null, 's-binned': null,
    })
    // Agreement with the tab's own where: a row is on the Exceptions tab exactly when it has a reason.
    for (const [id, reason] of reasons) expect([id, reason !== null]).toEqual([id, inExceptions.has(id)])
    await inside(() => db.shipment.deleteMany({ where: { id: { in: ['s-attempted', 's-returned-plain'] } } }))
  })

  it('Outbound v2 — a parcel in transit whose tracking upload failed is in Exceptions only, never also In transit (lead ruling 12-11)', async () => {
    const db = database.client as any
    await inside(async () => {
      await db.shipment.create({ data: { id: 's-transit-push-failed', orderId: 'o-1', ...partOf('s-transit-push-failed', 'o-1'), warehouseId: 'test-wh-1', carrierCode: 'SENDCLOUD', status: 'IN_TRANSIT', shippedAt: hours(-6), lastTrackingCode: 'IN_TRANSIT', lastTrackingAt: hours(-1), trackingPushError: 'eBay refused the carrier name', createdAt: hours(-7) } })
      await db.shipment.create({ data: { id: 's-shipped-push-failed', orderId: 'o-2', ...partOf('s-shipped-push-failed', 'o-2'), warehouseId: 'test-wh-1', carrierCode: 'MANUAL', status: 'SHIPPED', shippedAt: hours(-3), trackingPushError: 'Test push refused', createdAt: hours(-4) } })
    })
    try {
      const transit = (await get('/fulfillment/shipments?tab=in_transit&pageSize=200')).json()
      const exceptions = (await get('/fulfillment/shipments?tab=exceptions&pageSize=200')).json()
      expect(ids(transit)).toEqual(EXPECTED.in_transit)
      for (const id of ['s-transit-push-failed', 's-shipped-push-failed']) {
        expect(ids(exceptions)).toContain(id)
        expect(exceptions.items.find((r: any) => r.id === id).exceptionReason).toBe('UPLOAD_FAILED')
      }
      // The counts agree with the lists: In transit unchanged, Exceptions two more, no parcel in both.
      expect(transit.counts.tabs).toEqual({ ...COUNTS, exceptions: COUNTS.exceptions + 2 })
      expect(exceptions.counts.tabs).toEqual(transit.counts.tabs)
      // Once the upload goes through, the parcel is back in In transit and out of Exceptions.
      await inside(() => db.shipment.update({ where: { id: 's-transit-push-failed' }, data: { trackingPushError: null, trackingPushedAt: hours(0) } }))
      expect(ids((await get('/fulfillment/shipments?tab=in_transit&pageSize=200')).json())).toContain('s-transit-push-failed')
      expect(ids((await get('/fulfillment/shipments?tab=exceptions&pageSize=200')).json())).not.toContain('s-transit-push-failed')
    } finally {
      await inside(() => db.shipment.deleteMany({ where: { id: { in: ['s-transit-push-failed', 's-shipped-push-failed'] } } }))
    }
  })

  it('R-V7 — a parcel on the way that is an exception (scan code, 72 h without a scan) is in Exceptions only, and back in In transit once it clears', async () => {
    const db = database.client as any
    const transitIds = async () => ids((await get('/fulfillment/shipments?tab=in_transit&pageSize=200')).json())
    const exceptionIds = async () => ids((await get('/fulfillment/shipments?tab=exceptions&pageSize=200')).json())
    // No tab lists a live parcel on the way twice, and every one is in one of the two.
    const transit = await transitIds()
    const exceptions = await exceptionIds()
    expect(transit.filter((id) => exceptions.includes(id))).toEqual([])
    for (const id of ['s-transit-exc', 's-shipped-stale']) expect([id, exceptions.includes(id), transit.includes(id)]).toEqual([id, true, false])
    // Edge rows of the NULL-safe "not": no scan code at all, a carrier with no scans, no dates.
    await inside(async () => {
      await db.shipment.create({ data: { id: 's-rv7-noscan-fresh', orderId: 'o-1', ...partOf('s-rv7-noscan-fresh', 'o-1'), warehouseId: 'test-wh-1', carrierCode: 'SENDCLOUD', status: 'SHIPPED', shippedAt: hours(-10), createdAt: hours(-11) } })
      await db.shipment.create({ data: { id: 's-rv7-no-carrier', orderId: 'o-2', ...partOf('s-rv7-no-carrier', 'o-2'), warehouseId: 'test-wh-1', carrierCode: 'MANUAL', status: 'SHIPPED', shippedAt: hours(-200), createdAt: hours(-201) } })
      await db.shipment.create({ data: { id: 's-rv7-no-dates', orderId: 'o-3', ...partOf('s-rv7-no-dates', 'o-3'), warehouseId: 'test-wh-1', carrierCode: 'SENDCLOUD', status: 'SHIPPED', createdAt: hours(-300) } })
    })
    try {
      const t = await transitIds()
      expect(t).toEqual(expect.arrayContaining(['s-rv7-noscan-fresh', 's-rv7-no-carrier', 's-rv7-no-dates']))
      expect(await exceptionIds()).not.toEqual(expect.arrayContaining(['s-rv7-noscan-fresh']))
      // The exception scan clears (a new IN_TRANSIT scan): back to In transit, out of Exceptions.
      await inside(() => db.shipment.update({ where: { id: 's-transit-exc' }, data: { lastTrackingCode: 'IN_TRANSIT', lastTrackingAt: hours(0) } }))
      expect(await transitIds()).toContain('s-transit-exc')
      expect(await exceptionIds()).not.toContain('s-transit-exc')
    } finally {
      await inside(async () => {
        await db.shipment.update({ where: { id: 's-transit-exc' }, data: { lastTrackingCode: 'EXCEPTION', lastTrackingAt: hours(-2) } })
        await db.shipment.deleteMany({ where: { id: { in: ['s-rv7-noscan-fresh', 's-rv7-no-carrier', 's-rv7-no-dates'] } } })
      })
    }
  })

  it('Trash (board O21): deletedByName is who moved it, from the newest soft-delete audit row; none → null; only on the bin', async () => {
    const db = database.client as any
    await inside(async () => {
      await db.userProfile.create({ data: { id: 'test-user-bin', email: 'bin.person@example.test', status: 'active', displayName: 'Test Person' } })
      await db.auditLog.create({ data: { userId: 'test-user-bin', entityType: 'Shipment', entityId: 's-binned', action: 'soft-delete', createdAt: hours(-1) } })
      await db.auditLog.create({ data: { userId: null, entityType: 'Shipment', entityId: 's-binned', action: 'soft-delete', createdAt: hours(-3) } })
    })
    try {
      const bin = (await get('/fulfillment/shipments?tab=bin')).json()
      expect(Object.fromEntries(bin.items.map((r: any) => [r.id, r.deletedByName]))).toEqual({ 's-binned': 'Test Person', 's-binned-transit': null })
      expect((await get('/fulfillment/shipments?tab=label_to_buy')).json().items[0]).not.toHaveProperty('deletedByName')
    } finally {
      await inside(async () => {
        await database.db.exec('TRUNCATE "AuditLog"') // a row of it cannot be deleted (audit_log_no_delete)
        await db.userProfile.delete({ where: { id: 'test-user-bin' } })
      })
    }
  })

  it('Outbound v2 — trackingUpload is the newest upload row, and Retry accepts its id', async () => {
    const db = database.client as any
    await inside(async () => {
      await db.trackingMessageLog.create({ data: { id: 'test-log-old', shipmentId: 's-push-failed', channel: 'SHOPIFY', status: 'DEAD_LETTER', attemptCount: 8, maxAttempts: 8, requestPayload: {}, createdAt: hours(-30) } })
      await db.trackingMessageLog.create({ data: { id: 'test-log-new', shipmentId: 's-push-failed', channel: 'SHOPIFY', status: 'FAILED', attemptCount: 3, maxAttempts: 8, lastError: 'Test refused', lastErrorCode: 'TEST_CODE', requestPayload: {}, createdAt: hours(-2) } })
    })
    const row = (await get('/fulfillment/shipments?tab=exceptions&search=TEST-SKU-S-PUSH-FAILED')).json().items.find((r: any) => r.id === 's-push-failed')
    expect(row.trackingUpload).toEqual({ id: 'test-log-new', status: 'FAILED', channel: 'SHOPIFY', attemptCount: 3, maxAttempts: 8, lastError: 'Test refused', lastErrorCode: 'TEST_CODE', nextAttemptAt: null })
    expect((await get('/fulfillment/shipments?tab=delivered&search=TEST-SKU-S-DELIVERED')).json().items.find((r: any) => r.id === 's-delivered').trackingUpload).toBeNull()
    const { retryTrackingUploads } = await import('../services/fulfillment/tracking-upload-read.service.js')
    const result: any = await inside(() => retryTrackingUploads([row.trackingUpload.id], 'test-user-1'))
    expect(JSON.stringify(result.skipped ?? [])).not.toContain('test-log-new')
    expect((await inside(() => db.trackingMessageLog.findUnique({ where: { id: 'test-log-new' } }))).status).toBe('PENDING')
    await inside(() => db.trackingMessageLog.deleteMany({ where: { shipmentId: 's-push-failed' } }))
  })

  it('no tab: no `tab` and no `counts` keys (the legacy shape)', async () => {
    const body = (await get('/fulfillment/shipments')).json()
    expect(Object.keys(body)).toEqual(['items', 'total', 'page', 'pageSize', 'totalPages'])
  })
})
