/**
 * Stock fix #1 (2026-12-09) — an eBay number reports drift and never changes stock.
 *
 * Before: the eBay read-back (and a second caller in ebay-sync) recorded eBay's number with no location. It was compared
 * with on-hand over every location, while eBay shows available − buffer, so a listing with a buffer of 1 read as a drift
 * of −1, which was auto-applied to the default warehouse. The cascade then pushed the lower number, the next read found
 * −1 again, and stock ratcheted down to 0. Now only a Shopify event at its own mirror auto-applies; an eBay number is
 * compared with what Nexus last sent (`expectedQty`), waits for review once, and Apply refuses it (Owner D3: Ignore only).
 *
 * Real SQL (PGlite with the production schema); the service is the real one.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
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
vi.mock('./advertising/ads-cache.js', () => ({
  cached: async (_key: string, _ttl: number, work: () => Promise<unknown>) => work(),
  peekCached: async () => undefined,
  putCached: () => undefined,
  flushAdsCache: async () => undefined,
}))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)

describe('stock fix #1 — an eBay number reports, never writes stock', () => {
  let channelEvents: typeof import('./channel-stock-event.service.js')
  const loc = { main: '', shopify: '' }

  const product = (main: number, shopify = 0) => inside(async () => {
    const db = database.client
    const sku = `TEST-SKU-EBAY1-${randomUUID().slice(0, 8)}`
    const { id } = await db.product.create({ data: { sku, name: sku, basePrice: '10.00', totalStock: main + shopify } })
    await db.stockLevel.create({ data: { locationId: loc.main, productId: id, quantity: main, reserved: 0, available: main } })
    if (shopify > 0) await db.stockLevel.create({ data: { locationId: loc.shopify, productId: id, quantity: shopify, reserved: 0, available: shopify } })
    return { id, sku }
  })
  const quantities = (productId: string) => inside(async () => {
    const rows = await database.client.stockLevel.findMany({ where: { productId }, select: { locationId: true, quantity: true } })
    const at = (location: string) => rows.find((r) => r.locationId === location)?.quantity ?? 0
    const movements = await database.client.stockMovement.count({ where: { productId } })
    return { main: at(loc.main), shopify: at(loc.shopify), movements }
  })
  const eventsOf = (productId: string) => inside(() => database.client.channelStockEvent.findMany({ where: { productId }, orderBy: { createdAt: 'asc' } }))
  /** The call the eBay read-back makes for one listing in the clock hour `hour`. */
  const readBack = (p: { id: string; sku: string }, qty: number, hour: string, expectedQty?: number | null) => inside(() => channelEvents.recordChannelStockEvent({
    channel: 'EBAY', sku: p.sku, productId: p.id, channelReportedQty: qty, expectedQty,
    channelEventId: `ebay-readback:${p.sku}:${hour}`,
  }))

  beforeAll(async () => {
    database = await formulaDatabase()
    await inside(async () => {
      const db = database.client
      loc.main = (await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'IT-MAIN', name: 'Own warehouse (test)' } })).id
      loc.shopify = (await db.stockLocation.create({ data: { type: 'SHOPIFY_LOCATION', code: 'SHOPIFY-TEST', name: 'Shopify (test)', externalChannel: 'SHOPIFY', externalLocationId: '999' } })).id
    })
    channelEvents = await import('./channel-stock-event.service.js')
  }, 180_000)

  afterAll(async () => {
    await database?.close()
  })

  it('(a) the ratchet control: a buffer of 1 read back over 3 hours leaves stock unchanged and opens one review row', async () => {
    const p = await product(3)
    // eBay shows 3 − buffer 1 = 2; with no expectedQty it is compared with on-hand (3): a drift of −1, as before the fix.
    for (const hour of ['2026-12-09T10', '2026-12-09T11', '2026-12-09T12']) {
      const out = await readBack(p, 2, hour)
      expect(out).toMatchObject({ status: 'REVIEW_NEEDED', drift: -1 })
    }
    expect(await quantities(p.id)).toEqual({ main: 3, shopify: 0, movements: 0 })
    const rows = await eventsOf(p.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ status: 'REVIEW_NEEDED', resultingMovementId: null })
  })

  it('(b) Apply on an eBay event is refused with a clear code; stock and the event stay; Ignore still settles it', async () => {
    const p = await product(5)
    const out = await readBack(p, 3, '2026-12-09T10', 4)
    expect(out).toMatchObject({ status: 'REVIEW_NEEDED', drift: -1, localQtyAtObservation: 4 })
    await expect(inside(() => channelEvents.applyChannelStockEvent(out.id, 'person'))).rejects.toMatchObject({
      name: 'ChannelNumberRefusedError', code: 'EBAY_NUMBER_REFUSED', message: expect.stringContaining('never changes Nexus stock'),
    })
    expect(await quantities(p.id)).toEqual({ main: 5, shopify: 0, movements: 0 })
    expect((await eventsOf(p.id))[0]?.status).toBe('REVIEW_NEEDED')
    await inside(() => channelEvents.ignoreChannelStockEvent(out.id, 'person', 'counted it'))
    expect((await eventsOf(p.id))[0]).toMatchObject({ status: 'IGNORED', resolution: 'counted it' })
    expect(await quantities(p.id)).toEqual({ main: 5, shopify: 0, movements: 0 })
  })

  it('(b2) an eBay event already open in the queue from before the fix is refused too', async () => {
    const p = await product(4)
    const id = await inside(async () => (await database.client.channelStockEvent.create({
      data: {
        channel: 'EBAY', channelEventId: `TEST-OLD-${randomUUID()}`, productId: p.id, sku: p.sku, locationId: null,
        channelReportedQty: 1, localQtyAtObservation: 4, drift: -3, status: 'REVIEW_NEEDED',
      },
    })).id)
    await expect(inside(() => channelEvents.applyChannelStockEvent(id, 'person'))).rejects.toMatchObject({ code: 'EBAY_NUMBER_REFUSED' })
    expect(await quantities(p.id)).toEqual({ main: 4, shopify: 0, movements: 0 })
  })

  it('(c) eBay showing exactly what Nexus last sent records no drift, whatever the buffer', async () => {
    const p = await product(10)
    const out = await readBack(p, 7, '2026-12-09T10', 7)
    expect(out).toMatchObject({ status: 'APPLIED', drift: 0, localQtyAtObservation: 7 })
    expect(await quantities(p.id)).toEqual({ main: 10, shopify: 0, movements: 0 })
  })

  it('(d) the same open drift in the next hour opens no second row; a different number does', async () => {
    const p = await product(6)
    const first = await readBack(p, 4, '2026-12-09T10', 5)
    const second = await readBack(p, 4, '2026-12-09T11', 5)
    expect(second).toMatchObject({ id: first.id, newlyRecorded: false, status: 'REVIEW_NEEDED' })
    expect(await eventsOf(p.id)).toHaveLength(1)
    const third = await readBack(p, 3, '2026-12-09T12', 5)
    expect(third).toMatchObject({ newlyRecorded: true, status: 'REVIEW_NEEDED', drift: -2 })
    expect(await eventsOf(p.id)).toHaveLength(2)
    expect(await quantities(p.id)).toEqual({ main: 6, shopify: 0, movements: 0 })
  })

  it('(e) regression: a Shopify drift of 1 at its own mirror still auto-applies there', async () => {
    const p = await product(2, 5)
    const out = await inside(() => channelEvents.recordChannelStockEvent({
      channel: 'SHOPIFY', channelEventId: `TEST-SHOP-${randomUUID()}`, productId: p.id, channelReportedQty: 6, locationId: loc.shopify,
    }))
    expect(out).toMatchObject({ status: 'AUTO_APPLIED', drift: 1 })
    expect(await quantities(p.id)).toEqual({ main: 2, shopify: 6, movements: 1 })
  })

  it('(f) WooCommerce, a manual event with no location, and Shopify pinned to an own warehouse only report', async () => {
    const p = await product(3)
    const woo = await inside(() => channelEvents.recordChannelStockEvent({ channel: 'WOOCOMMERCE', channelEventId: `TEST-WOO-${randomUUID()}`, sku: p.sku, channelReportedQty: 4 }))
    const manual = await inside(() => channelEvents.recordChannelStockEvent({ channel: 'SHOPIFY', channelEventId: `TEST-MAN-${randomUUID()}`, sku: p.sku, channelReportedQty: 2, locationId: null }))
    const pinned = await inside(() => channelEvents.recordChannelStockEvent({ channel: 'SHOPIFY', channelEventId: `TEST-PIN-${randomUUID()}`, sku: p.sku, channelReportedQty: 4, locationId: loc.main }))
    expect([woo.status, manual.status, pinned.status]).toEqual(['REVIEW_NEEDED', 'REVIEW_NEEDED', 'REVIEW_NEEDED'])
    expect(await quantities(p.id)).toEqual({ main: 3, shopify: 0, movements: 0 })
  })
})
