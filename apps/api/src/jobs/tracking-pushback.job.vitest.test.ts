/**
 * T9 — the tracking pushback job, on a real PostgreSQL with the production schema (PGlite). The channel pushbacks are
 * MOCKED: nothing leaves the machine.
 *
 *   N1  a FAILED row whose nextAttemptAt has come is sent again (before T9 only PENDING was read: never retried).
 *   N8  the gateway's own rate refusal (RATE_LIMITED_LOCAL, nothing sent) puts the row back to PENDING after the wait
 *       it names, counts no attempt, and ends that account's turn for the tick.
 *   cap at most 20 rows per Amazon / eBay / Shopify account and 10 per Etsy account each tick, oldest first.
 *   N9  an Amazon market outside the shared marketplace map is refused (DEAD_LETTER, the reason said), never sent as IT.
 *   D4  FAILED rows from before T9 older than 7 days go to DEAD_LETTER with the reason; younger ones are retried.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({
  default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }),
}))
vi.mock('../lib/queue.js', () => ({
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null,
  searchIndexQueue: null, readCacheQueue: null, readinessQueue: null,
  addJobSafely: vi.fn(async () => ({ enqueued: false })),
}))
vi.mock('../services/outbound-events.service.js', () => ({ publishOutboundEvent: vi.fn() }))

const mocks = vi.hoisted(() => ({
  amazon: [] as Array<{ orderId: string; marketplaceIds: string[] }>,
  ebay: [] as string[],
  ebayThrow: null as unknown,
  shopify: [] as Array<{ number: string; company: string; url: string | null }>,
  etsy: [] as Array<Record<string, string>>,
}))
vi.mock('../services/shopify/order-actions.service.js', () => ({
  shopifyOrderAccount: vi.fn(async () => 'test-shopify-account'),
  fulfilShopifyOrder: vi.fn(async (args: { tracking: { number: string; company: string; url: string | null } }) => { mocks.shopify.push(args.tracking); return { ok: true } }),
}))
vi.mock('../services/etsy/write-client.js', () => ({
  etsyWriter: vi.fn(async () => ({ shopId: '424242', send: vi.fn(async (req: { form: Record<string, string> }) => { mocks.etsy.push(req.form); return { ok: true } }) })),
}))
vi.mock('../services/amazon-pushback/index.js', () => {
  class AmazonPushbackError extends Error { constructor(message: string, readonly statusCode: number, readonly code: string | null) { super(message) } }
  return {
    AmazonPushbackError,
    buildConfirmationInputForShipment: vi.fn(async (shipmentId: string) => ({ amazonOrderId: `TEST-AMZ-${shipmentId}` })),
    submitShippingConfirmation: vi.fn(async (input: { amazonOrderId: string }, marketplaceIds: string[]) => {
      mocks.amazon.push({ orderId: input.amazonOrderId, marketplaceIds })
      return { feedId: 'TEST-FEED', feedDocumentId: 'TEST-DOC', dryRun: true }
    }),
  }
})
vi.mock('../services/ebay-pushback/index.js', () => {
  class EbayPushbackError extends Error { constructor(message: string, readonly statusCode: number, readonly code: string | null) { super(message) } }
  return {
    EbayPushbackError,
    buildFulfillmentInputForShipment: vi.fn(async (shipmentId: string) => ({ input: { shipmentId }, connectionId: 'test-ebay-connection' })),
    submitShippingFulfillment: vi.fn(async (input: { shipmentId: string }) => {
      mocks.ebay.push(input.shipmentId)
      if (mocks.ebayThrow) throw mocks.ebayThrow
      return { fulfillmentId: 'TEST-FUL', status: 'CREATED', dryRun: true }
    }),
  }
})

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const ids: Record<string, string> = {}
const DAY = 86_400_000
let seq = 0

/** One order + shipment + its tracking row. */
async function row(channel: 'AMAZON' | 'EBAY', data: { connection?: string; marketplace?: string | null; status?: 'PENDING' | 'FAILED'; createdAt?: Date; lastAttemptedAt?: Date | null; nextAttemptAt?: Date | null; attemptCount?: number } = {}) {
  seq += 1
  return inside(async () => {
    const order = await database.client.order.create({ data: {
      channel, channelOrderId: `TEST-T9-${seq}`, marketplace: data.marketplace === undefined ? 'IT' : data.marketplace, status: 'SHIPPED', currencyCode: 'EUR', totalPrice: '10.00',
      customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: { city: 'Testville' }, fulfillmentMethod: 'MFN',
      channelConnectionId: data.connection ?? (channel === 'AMAZON' ? ids.amazonA : ids.ebayA),
    } as never })
    const shipment = await database.client.shipment.create({ data: { id: `test-t9-shipment-${seq}`, orderId: order.id, carrierCode: 'MANUAL', status: 'SHIPPED', trackingNumber: `TEST-TRK-${seq}` } as never })
    const log = await database.client.trackingMessageLog.create({ data: {
      shipmentId: shipment.id, channel, marketplace: order.marketplace, status: data.status ?? 'PENDING',
      attemptCount: data.attemptCount ?? 0, nextAttemptAt: data.nextAttemptAt === undefined ? new Date(Date.now() - 1_000) : data.nextAttemptAt,
      lastAttemptedAt: data.lastAttemptedAt ?? null, createdAt: data.createdAt ?? new Date(Date.now() - 60_000 + seq), requestPayload: {},
    } as never })
    return log.id
  })
}
const logOf = (id: string) => inside(() => database.client.trackingMessageLog.findUniqueOrThrow({ where: { id }, select: { status: true, attemptCount: true, nextAttemptAt: true, lastError: true, lastErrorCode: true } }))
const sweep = async () => { const { runTrackingPushbackSweep } = await import('./tracking-pushback.job.js'); return inside(() => runTrackingPushbackSweep()) }

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    ids.amazonA = (await database.client.channelConnection.create({ data: { channelType: 'AMAZON', isActive: true, externalAccountId: 'TESTSELLER-A' } as never })).id
    ids.amazonB = (await database.client.channelConnection.create({ data: { channelType: 'AMAZON', isActive: true, externalAccountId: 'TESTSELLER-B' } as never })).id
    ids.ebayA = (await database.client.channelConnection.create({ data: { channelType: 'EBAY', isActive: true, externalAccountId: 'test-seller-a' } as never })).id
  })
}, 180_000)
afterAll(async () => { await database?.close() }, 30_000)
beforeEach(async () => {
  mocks.amazon = []; mocks.ebay = []; mocks.ebayThrow = null; mocks.shopify = []; mocks.etsy = []
  await inside(() => database.client.trackingMessageLog.deleteMany({}))
})

describe('T9 — tracking pushback job', () => {
  it('N1: a FAILED row whose time has come is sent again; one not yet due waits', async () => {
    const due = await row('EBAY', { status: 'FAILED', attemptCount: 1, lastAttemptedAt: new Date(Date.now() - 600_000) })
    const later = await row('EBAY', { status: 'FAILED', attemptCount: 1, nextAttemptAt: new Date(Date.now() + 600_000), lastAttemptedAt: new Date() })
    const stats = await sweep()
    expect(stats).toMatchObject({ processed: 1, succeeded: 1 })
    expect(await logOf(due)).toMatchObject({ status: 'SUCCESS', attemptCount: 2 })
    expect(await logOf(later)).toMatchObject({ status: 'FAILED', attemptCount: 1 })
  })

  it('N8: a gateway rate refusal goes back to PENDING after its wait, counts no attempt, and ends the account\'s turn', async () => {
    mocks.ebayThrow = Object.assign(new Error('Not sent yet: the eBay rate limit for this account needs 30 s more. Retry later.'), { name: 'GatewayRefusal', code: 'RATE_LIMITED_LOCAL', retryAfterMs: 30_000 })
    const first = await row('EBAY', { status: 'FAILED', attemptCount: 2 })
    const second = await row('EBAY')
    const before = Date.now()
    const stats = await sweep()
    expect(stats).toMatchObject({ processed: 0, rateLimited: 1, failed: 0 })
    expect(mocks.ebay).toHaveLength(1)
    const log = await logOf(first)
    expect(log).toMatchObject({ status: 'PENDING', attemptCount: 2, lastErrorCode: 'RATE_LIMITED_LOCAL' })
    expect(log.nextAttemptAt!.getTime()).toBeGreaterThanOrEqual(before + 30_000)
    expect(await logOf(second)).toMatchObject({ status: 'PENDING', attemptCount: 0 })
  })

  it('🔴 the tracking of a cancelled order never goes out: it stands with the reason, and nothing is asked', async () => {
    const waiting = await row('AMAZON'), other = await row('EBAY')
    await inside(async () => {
      const { orderId } = await database.client.shipment.findFirstOrThrow({ where: { trackingMessageLogs: { some: { id: waiting } } }, select: { orderId: true } })
      await database.client.order.update({ where: { id: orderId! }, data: { status: 'CANCELLED' } })
    })
    await sweep()
    expect(mocks.amazon).toEqual([])
    expect(await logOf(waiting)).toMatchObject({ status: 'DEAD_LETTER', nextAttemptAt: null, lastErrorCode: 'ORDER_CANCELLED', lastError: 'The order is cancelled, so its tracking was not sent.' })
    expect(await logOf(other), 'the others go').toMatchObject({ status: 'SUCCESS' })
  })
  it('a channel failure still counts an attempt and lands FAILED with a backoff', async () => {
    mocks.ebayThrow = Object.assign(new Error('eBay said no'), { code: '32100' })
    const id = await row('EBAY')
    await sweep()
    const log = await logOf(id)
    expect(log).toMatchObject({ status: 'FAILED', attemptCount: 1, lastErrorCode: '32100' })
    expect(log.nextAttemptAt!.getTime()).toBeGreaterThan(Date.now() + 4 * 60_000)
  })

  it('caps each channel account per tick, oldest first: 20 for an Amazon account, 20 for eBay; another account has its own 20', async () => {
    const amazonA: string[] = []
    for (let i = 0; i < 22; i++) amazonA.push(await row('AMAZON'))
    const amazonB = [await row('AMAZON', { connection: ids.amazonB }), await row('AMAZON', { connection: ids.amazonB })]
    const ebay: string[] = []
    for (let i = 0; i < 21; i++) ebay.push(await row('EBAY'))
    const stats = await sweep()
    expect(stats).toMatchObject({ processed: 42, succeeded: 42 })
    expect(mocks.amazon).toHaveLength(22)
    expect(mocks.ebay).toHaveLength(20)
    for (const id of [...amazonA.slice(0, 20), ...amazonB, ...ebay.slice(0, 20)]) expect((await logOf(id)).status).toBe('SUCCESS')
    for (const id of [...amazonA.slice(20), ebay[20]]) expect((await logOf(id)).status).toBe('PENDING')
    const { __test } = await import('./tracking-pushback.job.js')
    expect(__test.CAP_PER_ACCOUNT).toEqual({ AMAZON: 20, EBAY: 20, SHOPIFY: 20, ETSY: 10 })
  })

  it('N9: an Amazon market outside the shared map is refused and never sent as IT; Belgium gets its own id', async () => {
    const unknown = await row('AMAZON', { marketplace: 'XX' })
    const none = await row('AMAZON', { marketplace: null })
    const belgium = await row('AMAZON', { marketplace: 'BE' })
    await sweep()
    expect(await logOf(unknown)).toMatchObject({ status: 'DEAD_LETTER', lastErrorCode: 'UNKNOWN_MARKETPLACE', lastError: expect.stringContaining('(XX)') })
    expect(await logOf(none)).toMatchObject({ status: 'DEAD_LETTER', lastErrorCode: 'UNKNOWN_MARKETPLACE' })
    expect(await logOf(belgium)).toMatchObject({ status: 'SUCCESS' })
    expect(mocks.amazon).toEqual([{ orderId: 'TEST-AMZ-test-t9-shipment-' + String(seq), marketplaceIds: ['AMEN7PMS3EDWL'] }])
  })

  it('D4: FAILED rows from before T9 older than 7 days go to DEAD_LETTER with the reason; younger ones are retried', async () => {
    const { LEGACY_FAILED_REASON } = await import('./tracking-pushback.job.js')
    // A day before T9 went live (9 December 2026), never "10 days ago": since 19 December that is a day after it.
    const longAgo = new Date('2026-12-01T00:00:00.000Z')
    const old = await row('EBAY', { status: 'FAILED', attemptCount: 1, createdAt: longAgo, lastAttemptedAt: longAgo, nextAttemptAt: new Date(longAgo.getTime() + 300_000) })
    const young = await row('EBAY', { status: 'FAILED', attemptCount: 1, createdAt: new Date(Date.now() - 3 * DAY), lastAttemptedAt: new Date(Date.now() - 3 * DAY) })
    // An old row tried since T9 (a person's retry) is not swept away by D4.
    const retriedSince = await row('EBAY', { status: 'FAILED', attemptCount: 1, createdAt: longAgo, lastAttemptedAt: new Date(), nextAttemptAt: new Date(Date.now() + 600_000) })
    const stats = await sweep()
    expect(stats).toMatchObject({ retired: 1, succeeded: 1 })
    expect(await logOf(old)).toMatchObject({ status: 'DEAD_LETTER', lastError: LEGACY_FAILED_REASON, nextAttemptAt: null })
    expect(LEGACY_FAILED_REASON).toBe('older than 7 days at T9 deploy — not retried')
    expect(await logOf(young)).toMatchObject({ status: 'SUCCESS' })
    expect(await logOf(retriedSince)).toMatchObject({ status: 'FAILED' })
    expect(mocks.ebay).toEqual(['test-t9-shipment-' + String(seq - 1)])
  })
})

/** T8 — one Shopify or Etsy order + shipment + its tracking row. */
async function carrierRow(channel: 'SHOPIFY' | 'ETSY', shipment: Record<string, unknown>) {
  seq += 1
  return inside(async () => {
    const order = await database.client.order.create({ data: {
      channel, channelOrderId: `TEST-T8-${seq}`, marketplace: 'IT', status: 'SHIPPED', currencyCode: 'EUR', totalPrice: '10.00',
      customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: { city: 'Testville' }, fulfillmentMethod: 'MFN',
      channelConnectionId: channel === 'ETSY' ? ids.etsy : ids.shopify,
    } as never })
    const created = await database.client.shipment.create({ data: { id: `test-t8-shipment-${seq}`, orderId: order.id, status: 'SHIPPED', trackingNumber: `TEST-TRK-${seq}`, ...shipment } as never })
    await database.client.trackingMessageLog.create({ data: { shipmentId: created.id, channel, marketplace: 'IT', status: 'PENDING', nextAttemptAt: new Date(Date.now() - 1_000), requestPayload: {} } as never })
  })
}

describe('T8 — each channel is sent the real carrier, not SENDCLOUD / MANUAL', () => {
  beforeAll(async () => {
    vi.stubEnv('NEXUS_ENABLE_SHOPIFY_SHIP_CONFIRM', 'true')
    vi.stubEnv('NEXUS_ENABLE_ETSY_SHIP_CONFIRM', 'true')
    await inside(async () => {
      ids.shopify = (await database.client.channelConnection.create({ data: { channelType: 'SHOPIFY', isActive: true, externalAccountId: 'test-shop' } as never })).id
      ids.etsy = (await database.client.channelConnection.create({ data: { channelType: 'ETSY', isActive: true, externalAccountId: 'test-etsy' } as never })).id
    })
  })
  afterAll(() => { vi.unstubAllEnvs() })

  it('Shopify: the registry company for a Sendcloud label (BRT), free text for an unlisted MANUAL carrier, the old value when nothing is known', async () => {
    await carrierRow('SHOPIFY', { carrierCode: 'SENDCLOUD', trackingCarrier: 'BRT', trackingUrl: 'https://track.example.test/1' })
    await carrierRow('SHOPIFY', { carrierCode: 'MANUAL', trackingCarrier: 'Fercam' })
    await carrierRow('SHOPIFY', { carrierCode: 'SENDCLOUD' })
    await carrierRow('SHOPIFY', { carrierCode: 'SENDCLOUD', trackingCarrier: 'SDA', trackingNumber: 'TEST-SDA-1' })
    await carrierRow('SHOPIFY', { carrierCode: 'SENDCLOUD', trackingCarrier: 'INPOST' })
    await sweep()
    expect(mocks.shopify.map((t) => t.company)).toEqual(['BRT', 'Fercam', 'SENDCLOUD', 'SDA', 'Inpost'])
    expect(mocks.shopify[0]).toMatchObject({ url: 'https://track.example.test/1' })
    // SDA is not in Shopify's supported list: the tracking URL goes with it, from the registry when the shipment has none.
    expect(mocks.shopify[3]).toMatchObject({ url: 'https://www.sda.it/wps/portal/Servizi_online/RicercaSpedizioni?locale=it&tracing.letteraVettura=TEST-SDA-1' })
  })

  it('Etsy: the registry carrier_name (Poste Italiane → poste-italiane); an older MANUAL row by its service name; free text → other', async () => {
    await carrierRow('ETSY', { carrierCode: 'SENDCLOUD', trackingCarrier: 'POSTE_ITALIANE' })
    await carrierRow('ETSY', { carrierCode: 'MANUAL', serviceName: 'GLS' })
    await carrierRow('ETSY', { carrierCode: 'MANUAL', trackingCarrier: 'Fercam' })
    await carrierRow('ETSY', { carrierCode: 'SENDCLOUD', trackingCarrier: 'SDA' })
    await carrierRow('ETSY', { carrierCode: 'SENDCLOUD', trackingCarrier: 'BRT' })
    await sweep()
    expect(mocks.etsy.map((f) => f.carrier_name)).toEqual(['poste-italiane', 'gls', 'other', 'italy-sda', 'other'])
  })
})
