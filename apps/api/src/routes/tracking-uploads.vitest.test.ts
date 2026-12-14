/**
 * Outbound T10 — Tracking to channels API.
 *  - The list: upload rows with their order and shipment, filters (status, channel, date, search), server paging, and
 *    counts per status under the same filters (without the status) plus `missing`.
 *  - Missing: shipments that left (SHIPPED / IN_TRANSIT / DELIVERED) with a tracking number, on a channel the job
 *    serves, not shipped by Amazon, not in the bin, with no upload row for their channel.
 *  - Retry: FAILED / DEAD_LETTER → PENDING, due now, attempts from 0; every other status is skipped. It only queues:
 *    the gateway and every channel pushback stay untouched (the paced job sends; hard rule 4).
 *  - Send missing: one PENDING row per shipment through the one writer; a second press adds none.
 *  - Both POSTs need a signed-in user (403, nothing changes) and write an audit row naming them.
 *  - T10b: at most one active row (PENDING, IN_FLIGHT, FAILED) per shipment and channel — the migration's partial
 *    unique index is created here too: two presses at once queue one row, a dead row with an active sibling is refused
 *    ALREADY_QUEUED, and the writer reads the index's refusal as "already queued".
 *
 * Real SQL (PGlite with the production schema) and the real route plugin; fake ids only.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { readdirSync, readFileSync } from 'node:fs'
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
// Every door to a channel, as spies: none may be reached by these routes.
const channel = vi.hoisted(() => ({
  gatewayCall: vi.fn(), gatewayFetch: vi.fn(), amazonSubmit: vi.fn(), ebaySubmit: vi.fn(), shopifyFulfil: vi.fn(), etsyWriter: vi.fn(),
}))
vi.mock('../services/gateway/gateway.js', async (original) => ({
  ...(await original<object>()), gatewayCall: channel.gatewayCall, gatewayFetch: channel.gatewayFetch,
}))
vi.mock('../services/amazon-pushback/index.js', async (original) => ({ ...(await original<object>()), submitShippingConfirmation: channel.amazonSubmit }))
vi.mock('../services/ebay-pushback/index.js', async (original) => ({ ...(await original<object>()), submitShippingFulfillment: channel.ebaySubmit }))
vi.mock('../services/shopify/order-actions.service.js', async (original) => ({ ...(await original<object>()), fulfilShopifyOrder: channel.shopifyFulfil }))
vi.mock('../services/etsy/write-client.js', async (original) => ({ ...(await original<object>()), etsyWriter: channel.etsyWriter }))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const USER = 'test-user-tracking'
let signedIn: string | null = USER
const DAY = 86_400_000
/** The partial unique index from the T10b migration (Prisma's schema cannot carry it, so the test database lacks it). */
function oneActiveIndexSql() {
  const migrations = new URL('../../../../packages/database/prisma/migrations/', import.meta.url)
  const sql = readFileSync(new URL(`${readdirSync(migrations).find((d) => d.endsWith('_tracking_one_active'))}/migration.sql`, migrations), 'utf8')
  return sql.slice(sql.indexOf('CREATE UNIQUE INDEX'))
}

async function order(key: string, data: Record<string, unknown> = {}) {
  await database.client.order.create({
    data: {
      id: `test-order-${key}`, channel: 'EBAY', channelOrderId: `TEST-T10-${key}`, marketplace: 'IT', status: 'SHIPPED', currencyCode: 'EUR',
      totalPrice: '20.00', customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: { city: 'Testville' },
      fulfillmentMethod: 'MFN', ...data,
    } as never,
  })
}
async function shipment(key: string, data: Record<string, unknown> = {}) {
  await database.client.shipment.create({
    data: {
      id: `test-ship-${key}`, orderId: `test-order-${key}`, carrierCode: 'SENDCLOUD', status: 'SHIPPED', shippedAt: new Date(Date.now() - DAY),
      trackingNumber: `TEST-TRACK-${key}`, ...data,
    } as never,
  })
}
async function upload(key: string, channelName: string, data: Record<string, unknown> = {}) {
  await database.client.trackingMessageLog.create({
    data: { id: `test-log-${key}`, shipmentId: `test-ship-${key}`, channel: channelName, marketplace: 'IT', status: 'PENDING', requestPayload: {}, ...data } as never,
  })
}

describe('Outbound T10 — Tracking to channels API', () => {
  let app: FastifyInstance
  const get = async (url: string) => {
    const response = await app.inject({ method: 'GET', url: `/api/fulfillment/outbound/tracking-uploads${url}` })
    expect(response.statusCode, response.body).toBe(200)
    return JSON.parse(response.body)
  }
  const post = async (url: string, payload: unknown) => {
    const response = await app.inject({ method: 'POST', url: `/api/fulfillment/outbound/tracking-uploads/${url}`, payload: payload as object })
    return { status: response.statusCode, body: JSON.parse(response.body) }
  }
  const log = (id: string) => inside(() => database.client.trackingMessageLog.findUnique({ where: { id } }))
  const logsOf = (shipmentId: string) => inside(() => database.client.trackingMessageLog.findMany({ where: { shipmentId } }))
  const audits = (entityId: string) => inside(() => database.client.auditLog.findMany({ where: { entityId }, orderBy: { createdAt: 'asc' } }))

  beforeAll(async () => {
    database = await formulaDatabase()
    await database.db.exec(oneActiveIndexSql())
    await inside(async () => {
      // Upload rows, one per status.
      for (const [key, status, channelName, extra] of [
        ['pending', 'PENDING', 'EBAY', {}],
        ['flight', 'IN_FLIGHT', 'EBAY', {}],
        ['failed', 'FAILED', 'AMAZON', { attemptCount: 3, nextAttemptAt: new Date(Date.now() + 3_600_000), lastError: 'Test refusal', lastErrorCode: 'TEST_CODE' }],
        ['dead', 'DEAD_LETTER', 'SHOPIFY', { attemptCount: 8, nextAttemptAt: null, lastError: 'Test dead', lastErrorCode: 'TEST_DEAD' }],
        ['sent', 'SUCCESS', 'ETSY', { attemptCount: 1 }],
        ['old', 'SUCCESS', 'EBAY', { createdAt: new Date(Date.now() - 60 * DAY), updatedAt: new Date(Date.now() - 60 * DAY) }],
      ] as const) {
        await order(key, { channel: channelName })
        await shipment(key)
        await upload(key, channelName, { status, ...extra })
      }
      // Missing: left with tracking, no row for its channel.
      await order('miss-ebay'); await shipment('miss-ebay', { status: 'IN_TRANSIT' })
      await order('miss-shop', { channel: 'SHOPIFY', fulfillmentMethod: null }); await shipment('miss-shop', { status: 'DELIVERED' })
      // Not missing: no tracking, not left, binned, Amazon ships, a channel the job cannot serve, older than the window.
      await order('no-track'); await shipment('no-track', { trackingNumber: null })
      await order('not-left'); await shipment('not-left', { status: 'LABEL_PRINTED' })
      await order('binned'); await shipment('binned', { deletedAt: new Date() })
      await order('fba', { channel: 'AMAZON', fulfillmentMethod: 'FBA' }); await shipment('fba')
      await order('woo', { channel: 'WOOCOMMERCE', fulfillmentMethod: null }); await shipment('woo')
      await order('ancient'); await shipment('ancient', { shippedAt: new Date(Date.now() - 90 * DAY) })
    })
    app = Fastify()
    app.addHook('preHandler', (request, _reply, done) => {
      if (signedIn) (request as unknown as { authUser: { id: string } }).authUser = { id: signedIn }
      withWorkspace(business, done)
    })
    const { default: trackingUploadsRoutes } = await import('./tracking-uploads.routes.js')
    await app.register(trackingUploadsRoutes, { prefix: '/api' })
    await app.ready()
  }, 180_000)

  beforeEach(() => {
    signedIn = USER
    for (const spy of Object.values(channel)) spy.mockClear()
  })

  afterAll(async () => {
    await app?.close()
    await database?.close()
  })

  it('lists the upload rows with order, tracking and status; counts per status plus missing; newest first', async () => {
    const r = await get('')
    expect(r.total).toBe(6)
    expect(r.counts).toEqual({ pending: 1, inFlight: 1, failed: 1, dead: 1, sent: 2, missing: 2, sentToday: 1 })
    expect(r.items.at(-1).id).toBe('test-log-old')
    expect(r.items.find((i: { id: string }) => i.id === 'test-log-failed')).toMatchObject({
      shipmentId: 'test-ship-failed', orderId: 'test-order-failed', channelOrderId: 'TEST-T10-failed', channel: 'AMAZON', marketplace: 'IT',
      status: 'FAILED', attemptCount: 3, maxAttempts: 8, lastError: 'Test refusal', lastErrorCode: 'TEST_CODE', trackingNumber: 'TEST-TRACK-failed',
      carrierCode: 'SENDCLOUD', sentAt: null,
    })
    expect(r.items.find((i: { id: string }) => i.id === 'test-log-sent').sentAt).not.toBeNull()
    expect(Object.keys(r.mode).sort()).toEqual(['AMAZON', 'EBAY', 'ETSY', 'SHOPIFY'])
    // Outbound v2 visual pass: the job's next run (its own schedule), within the next 2 minutes by default.
    const next = new Date(r.nextRunAt).getTime() - Date.now()
    expect(next).toBeGreaterThan(-1000)
    expect(next).toBeLessThanOrEqual(120_000)
  })

  it('Outbound v2 — each row carries the buyer, the parcel\'s lines (title · variant · photo) and the order\'s tags', async () => {
    await withWorkspace(business, async () => {
      const db = database.client as any
      await db.product.create({ data: { id: 'test-p-t10', sku: 'TEST-T10-SKU', name: 'Test helmet', basePrice: '10.00', variantAttributes: { Color: 'White', Size: 'M' } } })
      await db.productImage.create({ data: { productId: 'test-p-t10', url: 'https://img.example.test/helmet.jpg', type: 'MAIN', isPrimary: true } })
      await db.shipmentItem.create({ data: { id: 'test-si-t10', shipmentId: 'test-ship-failed', productId: 'test-p-t10', sku: 'TEST-T10-SKU', quantity: 2 } })
    })
    const row = (await get('')).items.find((i: { id: string }) => i.id === 'test-log-failed')
    expect(row).toMatchObject({
      customerName: 'Test Buyer', fulfilment: expect.any(String), isBusinessOrder: false, isPrime: false,
      items: [{ sku: 'TEST-T10-SKU', quantity: 2, title: 'Test helmet', variant: 'White · M', thumbnailUrl: 'https://img.example.test/helmet.jpg' }],
    })
    expect(row).not.toHaveProperty('amazonMetadata')
    await withWorkspace(business, () => (database.client as any).shipmentItem.delete({ where: { id: 'test-si-t10' } }))
  })

  it('filters by status, channel, date and search; the counts follow every filter but the status', async () => {
    const failedOrDead = await get('?status=FAILED,DEAD_LETTER')
    expect(failedOrDead.items.map((i: { id: string }) => i.id).sort()).toEqual(['test-log-dead', 'test-log-failed'])
    expect(failedOrDead.counts.pending).toBe(1)

    const ebay = await get('?channel=EBAY')
    expect(ebay.items.map((i: { id: string }) => i.id).sort()).toEqual(['test-log-flight', 'test-log-old', 'test-log-pending'])
    expect(ebay.counts).toEqual({ pending: 1, inFlight: 1, failed: 0, dead: 0, sent: 1, missing: 1, sentToday: 0 })

    const recent = await get(`?from=${new Date(Date.now() - 7 * DAY).toISOString()}`)
    expect(recent.items.map((i: { id: string }) => i.id)).not.toContain('test-log-old')
    expect(recent.total).toBe(5)

    expect((await get('?search=test-track-DEAD')).items.map((i: { id: string }) => i.id)).toEqual(['test-log-dead'])
    expect((await get('?search=TEST-T10-sent')).items.map((i: { id: string }) => i.id)).toEqual(['test-log-sent'])
  })

  it('Outbound v2 — Sent today: accepted since 00:00 Rome, under channel and search but not the date fields', async () => {
    expect((await get('')).counts.sentToday).toBe(1)
    expect((await get(`?from=${new Date(Date.now() + DAY).toISOString()}`)).counts.sentToday).toBe(1)
    expect((await get('?channel=ETSY')).counts.sentToday).toBe(1)
    expect((await get('?search=TEST-T10-old')).counts.sentToday).toBe(0)
  })

  it('Outbound v2 — sentFrom=today lists exactly the rows Sent today counts; counts unchanged; a date works too', async () => {
    const plain = await get('?status=SUCCESS')
    const today = await get('?status=SUCCESS&sentFrom=today')
    expect(today.items.map((i: { id: string }) => i.id)).toEqual(['test-log-sent'])
    expect(today.total).toBe(today.counts.sentToday)
    expect(today.counts).toEqual(plain.counts)
    // Even without a status, only accepted rows qualify.
    expect((await get('?sentFrom=today')).items.map((i: { id: string }) => i.id)).toEqual(['test-log-sent'])
    const wide = await get(`?status=SUCCESS&sentFrom=${new Date(Date.now() - 90 * DAY).toISOString()}`)
    expect(wide.items.map((i: { id: string }) => i.id).sort()).toEqual(['test-log-old', 'test-log-sent'])
    expect((await get('?status=SUCCESS&sentFrom=junk')).total).toBe(plain.total)
  })

  it('Outbound v2 visual pass (B2) — countsByChannel: per channel the job serves; Σ = the counts; the channel filter leaves it alone', async () => {
    const all = await get('')
    const channels = Object.keys(all.countsByChannel)
    expect(channels).toEqual(['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY'])
    for (const key of ['pending', 'inFlight', 'failed', 'dead', 'sent', 'missing'] as const) {
      const sum = channels.reduce((s, c) => s + all.countsByChannel[c][key], 0)
      expect([key, sum]).toEqual([key, all.counts[key]])
    }
    const ebay = await get('?channel=EBAY')
    expect(ebay.countsByChannel).toEqual(all.countsByChannel)
    // One channel's card = that channel's own counts (the filtered answer's counts, without sentToday).
    const { sentToday: _sentToday, ...ebayCounts } = ebay.counts
    expect(all.countsByChannel.EBAY).toEqual(ebayCounts)
  })

  it('Outbound v2 — romeTodayStart is 00:00 in Rome (CET in winter, CEST in summer)', async () => {
    const { romeTodayStart } = await import('../services/fulfillment/tracking-upload-read.service.js')
    expect(romeTodayStart(new Date('2026-12-10T22:30:00Z')).toISOString()).toBe('2026-12-09T23:00:00.000Z')
    expect(romeTodayStart(new Date('2026-12-10T23:30:00Z')).toISOString()).toBe('2026-12-10T23:00:00.000Z')
    expect(romeTodayStart(new Date('2026-07-01T12:00:00Z')).toISOString()).toBe('2026-06-30T22:00:00.000Z')
  })

  it('Outbound v2 — search finds a line\'s SKU and the buyer\'s name, in the list and in missing', async () => {
    await withWorkspace(business, async () => {
      const db = database.client as any
      await db.order.update({ where: { id: 'test-order-dead' }, data: { customerName: 'Ada Searchable' } })
      await db.order.update({ where: { id: 'test-order-miss-shop' }, data: { customerName: 'Bo Findme' } })
      await db.shipmentItem.create({ data: { id: 'test-si-search-1', shipmentId: 'test-ship-pending', sku: 'TEST-SKU-FINDABLE', quantity: 1 } })
      await db.shipmentItem.create({ data: { id: 'test-si-search-2', shipmentId: 'test-ship-miss-ebay', sku: 'TEST-SKU-MISSFIND', quantity: 1 } })
    })
    try {
      expect((await get('?search=searchable')).items.map((i: { id: string }) => i.id)).toEqual(['test-log-dead'])
      expect((await get('?search=sku-findable')).items.map((i: { id: string }) => i.id)).toEqual(['test-log-pending'])
      expect((await get('/missing?search=findme')).items.map((i: { shipmentId: string }) => i.shipmentId)).toEqual(['test-ship-miss-shop'])
      expect((await get('/missing?search=SKU-MISSFIND')).items.map((i: { shipmentId: string }) => i.shipmentId)).toEqual(['test-ship-miss-ebay'])
      expect((await get('?search=nothing-like-this')).total).toBe(0)
    } finally {
      await withWorkspace(business, async () => {
        const db = database.client as any
        await db.order.update({ where: { id: 'test-order-dead' }, data: { customerName: 'Test Buyer' } })
        await db.order.update({ where: { id: 'test-order-miss-shop' }, data: { customerName: 'Test Buyer' } })
        await db.shipmentItem.deleteMany({ where: { id: { in: ['test-si-search-1', 'test-si-search-2'] } } })
      })
    }
  })

  it('Outbound v2 — a missing row carries the buyer, its lines and the order tags like an upload row', async () => {
    await withWorkspace(business, async () => {
      const db = database.client as any
      await db.product.upsert({ where: { id: 'test-p-miss' }, create: { id: 'test-p-miss', sku: 'TEST-MISS-SKU', name: 'Test gloves', basePrice: '10.00', variantAttributes: { Color: 'Black', Size: 'L' } }, update: {} })
      await db.shipmentItem.create({ data: { id: 'test-si-miss', shipmentId: 'test-ship-miss-ebay', productId: 'test-p-miss', sku: 'TEST-MISS-SKU', quantity: 3 } })
    })
    try {
      const r = await get('/missing')
      const row = r.items.find((i: { shipmentId: string }) => i.shipmentId === 'test-ship-miss-ebay')
      expect(row).toMatchObject({
        channel: 'EBAY', customerName: 'Test Buyer', fulfilment: expect.any(String), isBusinessOrder: false, isPrime: false,
        items: [{ sku: 'TEST-MISS-SKU', quantity: 3, title: 'Test gloves', variant: 'Black · L', thumbnailUrl: null }],
      })
      expect(row).not.toHaveProperty('amazonMetadata')
      expect(r.items.find((i: { shipmentId: string }) => i.shipmentId === 'test-ship-miss-shop').items).toEqual([])
    } finally {
      await withWorkspace(business, () => (database.client as any).shipmentItem.delete({ where: { id: 'test-si-miss' } }))
    }
  })

  it('pages on the server', async () => {
    const first = await get('?pageSize=4&page=1')
    const second = await get('?pageSize=4&page=2')
    expect(first.items).toHaveLength(4)
    expect(second.items).toHaveLength(2)
    expect(first.total).toBe(6)
    expect(new Set([...first.items, ...second.items].map((i: { id: string }) => i.id)).size).toBe(6)
  })

  it('missing = left with a tracking number, served channel, not Amazon-ships, not binned, no row for its channel', async () => {
    const r = await get('/missing')
    expect(r.items.map((i: { shipmentId: string }) => i.shipmentId).sort()).toEqual(['test-ship-miss-ebay', 'test-ship-miss-shop'])
    expect(r.items.find((i: { shipmentId: string }) => i.shipmentId === 'test-ship-miss-shop')).toMatchObject({
      channel: 'SHOPIFY', channelOrderId: 'TEST-T10-miss-shop', shipmentStatus: 'DELIVERED', trackingNumber: 'TEST-TRACK-miss-shop',
    })
    expect(r.total).toBe(2)
    // The window is bounded (30 days by default); an older one shows with an earlier `from`.
    const wide = await get(`/missing?from=${new Date(Date.now() - 120 * DAY).toISOString()}`)
    expect(wide.items.map((i: { shipmentId: string }) => i.shipmentId)).toContain('test-ship-ancient')
    const paged = await get('/missing?pageSize=1&page=2')
    expect(paged.items).toHaveLength(1)
    expect(paged.total).toBe(2)
    expect((await get('/missing?channel=SHOPIFY')).items.map((i: { shipmentId: string }) => i.shipmentId)).toEqual(['test-ship-miss-shop'])
  })

  it('refuses retry and send-missing without a signed-in user (403), and changes nothing', async () => {
    signedIn = null
    expect((await post('retry', { ids: ['test-log-failed'] })).status).toBe(403)
    expect((await post('send-missing', { shipmentIds: ['test-ship-miss-ebay'] })).status).toBe(403)
    expect((await log('test-log-failed'))?.status).toBe('FAILED')
    expect(await logsOf('test-ship-miss-ebay')).toHaveLength(0)
  })

  it('refuses an empty or oversized id list (400)', async () => {
    expect((await post('retry', { ids: [] })).status).toBe(400)
    expect((await post('retry', {})).status).toBe(400)
    expect((await post('retry', { ids: Array.from({ length: 201 }, (_, i) => `test-log-x${i}`) })).status).toBe(400)
    expect((await post('send-missing', { shipmentIds: [42] })).status).toBe(400)
  })

  it('retry re-queues FAILED and DEAD_LETTER only (due now, attempts from 0), skips the rest, calls no channel, audits the user', async () => {
    const before = Date.now()
    const r = await post('retry', { ids: ['test-log-failed', 'test-log-dead', 'test-log-pending', 'test-log-flight', 'test-log-sent', 'test-log-nope'] })
    expect(r.status).toBe(200)
    expect(r.body.requeued).toBe(2)
    expect(r.body.skipped).toEqual([
      { id: 'test-log-pending', reason: 'NOT_RETRYABLE_PENDING' },
      { id: 'test-log-flight', reason: 'NOT_RETRYABLE_IN_FLIGHT' },
      { id: 'test-log-sent', reason: 'ALREADY_SENT' },
      { id: 'test-log-nope', reason: 'NOT_FOUND' },
    ])
    for (const id of ['test-log-failed', 'test-log-dead']) {
      const row = await log(id)
      expect(row).toMatchObject({ status: 'PENDING', attemptCount: 0, maxAttempts: 8 })
      expect(row!.nextAttemptAt!.getTime()).toBeGreaterThanOrEqual(before - 1000)
      expect(row!.nextAttemptAt!.getTime()).toBeLessThanOrEqual(Date.now())
    }
    expect((await log('test-log-sent'))?.status).toBe('SUCCESS')
    expect((await audits('test-log-dead')).map((a) => [a.action, a.userId, (a.before as { status: string; attemptCount: number })])).toEqual([
      ['tracking-upload-retry', USER, expect.objectContaining({ status: 'DEAD_LETTER', attemptCount: 8 })],
    ])
    for (const [name, spy] of Object.entries(channel)) expect(spy, name).not.toHaveBeenCalled()

    // A second press finds them PENDING: nothing more changes.
    const again = await post('retry', { ids: ['test-log-failed'] })
    expect(again.body).toEqual({ requeued: 0, skipped: [{ id: 'test-log-failed', reason: 'NOT_RETRYABLE_PENDING' }] })
    expect(await audits('test-log-failed')).toHaveLength(1)
  })

  it('send-missing queues one PENDING row per missing shipment through the writer; a second press adds none; refusals say why', async () => {
    const r = await post('send-missing', { shipmentIds: ['test-ship-miss-ebay', 'test-ship-miss-shop', 'test-ship-not-left', 'test-ship-fba', 'test-ship-woo', 'test-ship-binned', 'test-ship-nope'] })
    expect(r.status).toBe(200)
    expect(r.body.queued).toBe(2)
    const by = Object.fromEntries(r.body.results.map((x: { shipmentId: string }) => [x.shipmentId, x]))
    expect(by['test-ship-miss-ebay']).toMatchObject({ queued: true, logId: expect.any(String) })
    expect(by['test-ship-not-left']).toEqual({ shipmentId: 'test-ship-not-left', queued: false, reason: 'it has not left yet (LABEL_PRINTED)' })
    expect(by['test-ship-fba']).toMatchObject({ queued: false, reason: 'Amazon ships this order (FBA or Multi-Channel Fulfilment)' })
    expect(by['test-ship-woo']).toMatchObject({ queued: false, reason: 'no tracking upload for WOOCOMMERCE yet' })
    expect(by['test-ship-binned']).toMatchObject({ queued: false, reason: 'no such shipment' })
    expect(by['test-ship-nope']).toMatchObject({ queued: false, reason: 'no such shipment' })

    expect(await logsOf('test-ship-miss-ebay')).toEqual([
      expect.objectContaining({ channel: 'EBAY', marketplace: 'IT', status: 'PENDING', requestPayload: expect.objectContaining({ trackingNumber: 'TEST-TRACK-miss-ebay', shipmentId: 'test-ship-miss-ebay', orderId: 'test-order-miss-ebay' }) }),
    ])
    expect((await audits('test-ship-miss-ebay')).map((a) => [a.action, a.userId])).toEqual([['tracking-upload-send-missing', USER]])

    const again = await post('send-missing', { shipmentIds: ['test-ship-miss-ebay'] })
    expect(again.body).toEqual({ queued: 0, results: [{ shipmentId: 'test-ship-miss-ebay', queued: false, reason: 'its tracking upload is already queued or sent' }] })
    expect(await logsOf('test-ship-miss-ebay')).toHaveLength(1)
    expect((await get('/missing')).total).toBe(0)
    for (const [name, spy] of Object.entries(channel)) expect(spy, name).not.toHaveBeenCalled()
  })

  it('T10b: send-missing pressed twice at once queues one row; the other press is told it is already queued', async () => {
    await inside(async () => { await order('race'); await shipment('race', { status: 'IN_TRANSIT' }) })
    const [a, b] = await Promise.all([post('send-missing', { shipmentIds: ['test-ship-race'] }), post('send-missing', { shipmentIds: ['test-ship-race'] })])
    expect([a.status, b.status]).toEqual([200, 200])
    expect(a.body.queued + b.body.queued).toBe(1)
    expect([a, b].find((x) => x.body.queued === 0)!.body.results[0]).toMatchObject({ queued: false, reason: expect.stringMatching(/^its tracking upload is already queued/) })
    expect(await logsOf('test-ship-race')).toEqual([expect.objectContaining({ status: 'PENDING' })])
    expect(await audits('test-ship-race')).toHaveLength(1)
  })

  it('T10b: three uploads queued at once through the writer leave one row; the index refusal reads as already queued, never a throw', async () => {
    const { enqueueTrackingUpload, isOneActiveTrackingViolation } = await import('../services/fulfillment/tracking-upload.service.js')
    await inside(async () => { await order('race3'); await shipment('race3') })
    const outcomes = await Promise.all([0, 1, 2].map(() => inside(() => enqueueTrackingUpload('test-ship-race3', { shippedAt: new Date(), trackingNumber: 'TEST-TRACK-race3' }))))
    expect(outcomes.filter((o) => o.queued)).toHaveLength(1)
    expect(await logsOf('test-ship-race3')).toHaveLength(1)
    // A second enqueue afterwards: already queued.
    expect(await inside(() => enqueueTrackingUpload('test-ship-race3', { shippedAt: new Date(), trackingNumber: 'TEST-TRACK-race3' }, { explicit: true })))
      .toMatchObject({ queued: false, reason: expect.stringMatching(/^its tracking upload is already queued/) })
    // The database refuses a second ACTIVE row and the writer recognises that refusal; history rows are not limited.
    const refusal = await inside(() => database.client.trackingMessageLog.create({ data: { shipmentId: 'test-ship-race3', channel: 'EBAY', status: 'FAILED', requestPayload: {} } as never })).catch((e: unknown) => e)
    expect(isOneActiveTrackingViolation(refusal)).toBe(true)
    await inside(async () => {
      await upload('race3', 'EBAY', { id: 'test-log-race3-sent', status: 'SUCCESS' })
      await upload('race3', 'EBAY', { id: 'test-log-race3-dead', status: 'DEAD_LETTER' })
    })
    expect(await logsOf('test-ship-race3')).toHaveLength(3)
  })

  it('T10b: a DEAD_LETTER retry while its shipment and channel have an active row is refused ALREADY_QUEUED; two dead rows of one shipment wake one', async () => {
    await inside(async () => {
      await order('sib'); await shipment('sib')
      await upload('sib', 'EBAY', { status: 'FAILED' })
      await upload('sib', 'EBAY', { id: 'test-log-sib-dead', status: 'DEAD_LETTER', attemptCount: 8 })
      await order('twodead'); await shipment('twodead')
      await upload('twodead', 'EBAY', { id: 'test-log-twodead-a', status: 'DEAD_LETTER' })
      await upload('twodead', 'EBAY', { id: 'test-log-twodead-b', status: 'DEAD_LETTER' })
    })
    const r = await post('retry', { ids: ['test-log-sib-dead'] })
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ requeued: 0, skipped: [{ id: 'test-log-sib-dead', reason: 'ALREADY_QUEUED' }] })
    expect(await log('test-log-sib-dead')).toMatchObject({ status: 'DEAD_LETTER', attemptCount: 8 })
    expect(await audits('test-log-sib-dead')).toHaveLength(0)

    const both = await post('retry', { ids: ['test-log-twodead-a', 'test-log-twodead-b'] })
    expect(both.body).toEqual({ requeued: 1, skipped: [{ id: 'test-log-twodead-b', reason: 'ALREADY_QUEUED' }] })
    expect((await log('test-log-twodead-a'))?.status).toBe('PENDING')
    expect((await log('test-log-twodead-b'))?.status).toBe('DEAD_LETTER')
  })
})
