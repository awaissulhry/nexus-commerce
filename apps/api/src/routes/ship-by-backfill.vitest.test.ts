/**
 * Outbound T13 — POST /api/fulfillment/outbound/ship-by/backfill.
 *  - Dry run (the default) writes nothing: counts per channel and source, a sample of the changes.
 *  - A real run writes open orders only (shipped, cancelled and binned orders keep their date), one audit row per
 *    changed order naming the signed-in user; a second run changes nothing (idempotent).
 *  - A CHANNEL date is never replaced by a rule or an estimate; an unreadable eBay order falls back to purchase + 1 day.
 *  - 403 without a signed-in user, for the dry run too; 400 on a bad body.
 *
 * Real SQL (PGlite with the production schema) and the real route plugin; channel reads are fixtures (no live call).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../lib/cron/clustered.js', () => ({ default: { schedule: () => ({ stop: () => {} }) } }))
vi.mock('../db.js', () => ({
  default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }),
}))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const USER = 'test-user-ship-by'
let signedIn: string | null = USER
const CONN = 'test-conn-1'

// Fixtures for the two channel reads.
const reads = {
  ebayOrder: vi.fn(async (_connectionId: string, orderId: string): Promise<unknown> => {
    if (orderId.startsWith('TEST-EBAY-FAIL')) throw new Error('rate limited')
    return { orderId, lineItems: [{ lineItemId: '1', lineItemFulfillmentInstructions: { shipByDate: '2026-12-11T22:59:59.000Z' } }] }
  }),
  etsyReceipt: vi.fn(async (_connectionId: string, receiptId: string): Promise<unknown> => ({ receipt_id: Number(receiptId), transactions: [{ expected_ship_date: 1765580399 }] })),
}

async function order(key: string, data: Record<string, unknown>) {
  await database.client.order.create({
    data: {
      id: `test-order-${key}`, channelOrderId: `TEST-${key}`, status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '20.00',
      customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: { city: 'Testville' },
      purchaseDate: new Date('2026-12-10T10:00:00.000Z'), channelConnectionId: CONN, ...data,
    } as never,
  })
}

describe('Outbound T13 — ship-by backfill route', () => {
  let app: FastifyInstance
  const post = async (payload: unknown) => {
    const response = await app.inject({ method: 'POST', url: '/api/fulfillment/outbound/ship-by/backfill', payload: payload as object })
    return { status: response.statusCode, body: JSON.parse(response.body) }
  }
  const row = (key: string) => inside(() => database.client.order.findUnique({ where: { id: `test-order-${key}` }, select: { shipByDate: true, shipBySource: true } }))
  const audits = () => inside(() => database.client.auditLog.findMany({ where: { action: 'ship-by-backfill' }, orderBy: { entityId: 'asc' } }))

  beforeAll(async () => {
    database = await formulaDatabase()
    await inside(async () => {
      await database.client.channelConnection.create({ data: { id: CONN, channelType: 'EBAY', managedBy: 'oauth' } as never })
      // eBay: old +24 h estimate, untagged → eBay's own date (CHANNEL).
      await order('ebay', { channel: 'EBAY', channelOrderId: 'TEST-EBAY-1', shipByDate: new Date('2026-12-11T10:00:00.000Z') })
      // eBay read fails → purchase + 1 day, tagged HANDLING_TIME.
      await order('ebay-fail', { channel: 'EBAY', channelOrderId: 'TEST-EBAY-FAIL', shipByDate: new Date('2026-12-11T10:00:00.000Z') })
      // eBay already CHANNEL and the read fails: kept.
      await order('ebay-kept', { channel: 'EBAY', channelOrderId: 'TEST-EBAY-FAIL-2', shipByDate: new Date('2026-12-12T22:59:59.000Z'), shipBySource: 'CHANNEL' })
      // Etsy: no date yet → expected_ship_date.
      await order('etsy', { channel: 'ETSY', channelOrderId: '9000001' })
      // Shopify: no date → Thu purchase + 1 business day = Fri end of day, Rome.
      await order('shop', { channel: 'SHOPIFY', channelOrderId: 'TEST-SHOP-1' })
      // Amazon: the stored LatestShipDate, tagged CHANNEL.
      await order('amz', { channel: 'AMAZON', channelOrderId: 'TEST-AMZ-1', shipByDate: new Date('2026-12-11T22:59:59.000Z'), amazonMetadata: { LatestShipDate: '2026-12-11T22:59:59Z' } })
      // Not open: shipped, cancelled, binned — never touched.
      await order('shipped', { channel: 'SHOPIFY', channelOrderId: 'TEST-SHOP-2', status: 'SHIPPED', shippedAt: new Date('2026-12-10T12:00:00.000Z') })
      await order('cancelled', { channel: 'SHOPIFY', channelOrderId: 'TEST-SHOP-3', status: 'CANCELLED', cancelledAt: new Date('2026-12-10T12:00:00.000Z') })
      await order('binned', { channel: 'SHOPIFY', channelOrderId: 'TEST-SHOP-4', deletedAt: new Date('2026-12-10T12:00:00.000Z') })
    })
    app = Fastify()
    app.addHook('preHandler', (request, _reply, done) => {
      if (signedIn) (request as unknown as { authUser: { id: string } }).authUser = { id: signedIn }
      withWorkspace(business, done)
    })
    const { default: shipByBackfillRoutes } = await import('./ship-by-backfill.routes.js')
    await app.register(shipByBackfillRoutes, { prefix: '/api', reads })
    await app.ready()
  }, 180_000)

  afterAll(async () => {
    await app?.close()
    await database?.close()
  })

  beforeEach(() => { signedIn = USER; reads.ebayOrder.mockClear(); reads.etsyReceipt.mockClear() })

  it('403 without a signed-in user, for the dry run too; nothing read', async () => {
    signedIn = null
    expect((await post({ dryRun: true })).status).toBe(403)
    expect((await post({ dryRun: false })).status).toBe(403)
    expect(reads.ebayOrder).not.toHaveBeenCalled()
    expect(await row('shop')).toEqual({ shipByDate: null, shipBySource: null })
  })

  it('400 on a bad body', async () => {
    expect((await post({ dryRun: 'no' })).status).toBe(400)
    expect((await post({ since: 'yesterday' })).status).toBe(400)
    expect((await post({ channel: 'WOOCOMMERCE' })).status).toBe(400)
    expect((await post({ limit: 0 })).status).toBe(400)
  })

  it('dry run (the default) writes nothing and reports counts per channel and source with a sample', async () => {
    const { status, body } = await post({})
    expect(status).toBe(200)
    expect(body).toMatchObject({ dryRun: true, scanned: 6, hasMore: false, changes: 5, changed: 0 })
    expect(body.byChannel.EBAY).toMatchObject({ scanned: 3, changes: 2, readFailed: 2, sources: { CHANNEL: 2, HANDLING_TIME: 1 } })
    expect(body.byChannel.ETSY).toMatchObject({ scanned: 1, changes: 1, sources: { CHANNEL: 1 } })
    expect(body.byChannel.SHOPIFY).toMatchObject({ scanned: 1, changes: 1, sources: { BUSINESS_DAY_RULE: 1 } })
    expect(body.byChannel.AMAZON).toMatchObject({ scanned: 1, changes: 1, sources: { CHANNEL: 1 } })
    expect(body.sample).toHaveLength(5)
    expect(body.sample.find((s: any) => s.orderId === 'test-order-shop')).toMatchObject({ from: { shipByDate: null, source: null }, to: { shipByDate: '2026-12-11T22:59:59.999Z', source: 'BUSINESS_DAY_RULE' } })
    expect(await row('shop')).toEqual({ shipByDate: null, shipBySource: null })
    expect(await row('ebay')).toEqual({ shipByDate: new Date('2026-12-11T10:00:00.000Z'), shipBySource: null })
    expect(await audits()).toEqual([])
  })

  it('channel and since filter what is scanned', async () => {
    expect((await post({ channel: 'SHOPIFY' })).body).toMatchObject({ scanned: 1, changes: 1 })
    expect((await post({ since: '2026-12-11T00:00:00.000Z' })).body).toMatchObject({ scanned: 0, changes: 0 })
  })

  it('a real run writes open orders only, one audit row each naming the user; CHANNEL kept; a second run changes nothing', async () => {
    const first = await post({ dryRun: false })
    expect(first.status).toBe(200)
    expect(first.body).toMatchObject({ dryRun: false, scanned: 6, changes: 5, changed: 5 })
    expect(await row('ebay')).toEqual({ shipByDate: new Date('2026-12-11T22:59:59.000Z'), shipBySource: 'CHANNEL' })
    expect(await row('ebay-fail')).toEqual({ shipByDate: new Date('2026-12-11T10:00:00.000Z'), shipBySource: 'HANDLING_TIME' })
    expect(await row('ebay-kept')).toEqual({ shipByDate: new Date('2026-12-12T22:59:59.000Z'), shipBySource: 'CHANNEL' })
    expect(await row('etsy')).toEqual({ shipByDate: new Date(1765580399 * 1000), shipBySource: 'CHANNEL' })
    expect(await row('shop')).toEqual({ shipByDate: new Date('2026-12-11T22:59:59.999Z'), shipBySource: 'BUSINESS_DAY_RULE' })
    expect(await row('amz')).toEqual({ shipByDate: new Date('2026-12-11T22:59:59.000Z'), shipBySource: 'CHANNEL' })
    for (const key of ['shipped', 'cancelled', 'binned']) expect(await row(key)).toEqual({ shipByDate: null, shipBySource: null })
    const rows = await audits()
    expect(rows).toHaveLength(5)
    expect(new Set(rows.map((r) => r.userId))).toEqual(new Set([USER]))
    expect(rows.find((r) => r.entityId === 'test-order-ebay')).toMatchObject({
      entityType: 'Order', before: { shipByDate: '2026-12-11T10:00:00.000Z', shipBySource: null }, after: { shipByDate: '2026-12-11T22:59:59.000Z', shipBySource: 'CHANNEL' },
    })

    const again = await post({ dryRun: false })
    expect(again.body).toMatchObject({ scanned: 6, changes: 0, changed: 0, sample: [] })
    expect(await audits()).toHaveLength(5)
  })

  it('an open order whose stored day is a holiday moves to the next working day; the day of a channel stays', async () => {
    const newYear = new Date('2027-01-01T22:59:59.999Z')
    const stored = { purchaseDate: new Date('2026-12-31T10:00:00.000Z'), shipByDate: newYear }
    await inside(async () => {
      await order('shop-holiday', { channel: 'SHOPIFY', channelOrderId: 'TEST-SHOP-5', shipBySource: 'BUSINESS_DAY_RULE', ...stored })
      await order('shop-channel', { channel: 'SHOPIFY', channelOrderId: 'TEST-SHOP-6', shipBySource: 'CHANNEL', ...stored })
    })
    expect((await post({ dryRun: false, channel: 'SHOPIFY' })).body).toMatchObject({ scanned: 3, changes: 1, changed: 1 })
    expect(await row('shop-holiday')).toEqual({ shipByDate: new Date('2027-01-04T22:59:59.999Z'), shipBySource: 'BUSINESS_DAY_RULE' })
    expect(await row('shop-channel')).toEqual({ shipByDate: newYear, shipBySource: 'CHANNEL' })
  })

  it('🔴 by itself: an open order of our own shop without a day gets one, once; every other order stays as it is', async () => {
    const { fillShipBy } = await import('../jobs/ship-by-fill.job.js')
    await inside(async () => {
      await order('fill-new', { channel: 'SHOPIFY', channelOrderId: 'TEST-FILL-1' })
      await order('fill-hold', { channel: 'SHOPIFY', channelOrderId: 'TEST-FILL-2', status: 'ON_HOLD' })
      // Has a day, also one by an older rule: kept. Shipped, and of another channel: not looked at. Without the day of the order: marked once.
      await order('fill-has', { channel: 'SHOPIFY', channelOrderId: 'TEST-FILL-3', shipByDate: new Date('2026-12-20T10:00:00.000Z') })
      await order('fill-gone', { channel: 'SHOPIFY', channelOrderId: 'TEST-FILL-4', status: 'SHIPPED', shippedAt: new Date('2026-12-10T12:00:00.000Z') })
      await order('fill-ebay', { channel: 'EBAY', channelOrderId: 'TEST-FILL-5' })
      await order('fill-no-day', { channel: 'SHOPIFY', channelOrderId: 'TEST-FILL-6', purchaseDate: null })
    })
    const calls = reads.ebayOrder.mock.calls.length + reads.etsyReceipt.mock.calls.length
    vi.stubEnv('NEXUS_ENABLE_SHIP_BY_FILL', '0')
    expect(await inside(() => fillShipBy())).toBe(0)
    expect(await row('fill-new')).toEqual({ shipByDate: null, shipBySource: null })
    vi.unstubAllEnvs()
    expect(await inside(() => fillShipBy())).toBe(3)
    const friday = { shipByDate: new Date('2026-12-11T22:59:59.999Z'), shipBySource: 'BUSINESS_DAY_RULE' }
    expect([await row('fill-new'), await row('fill-hold')]).toEqual([friday, friday])
    expect(await row('fill-has')).toEqual({ shipByDate: new Date('2026-12-20T10:00:00.000Z'), shipBySource: null })
    for (const key of ['fill-gone', 'fill-ebay']) expect(await row(key)).toEqual({ shipByDate: null, shipBySource: null })
    expect(await row('fill-no-day')).toEqual({ shipByDate: null, shipBySource: 'UNKNOWN' })
    expect(reads.ebayOrder.mock.calls.length + reads.etsyReceipt.mock.calls.length).toBe(calls)
    // Nobody pressed, and the history says so.
    expect((await audits()).filter((a) => a.entityId.startsWith('test-order-fill')).map((a) => [a.entityId, a.userId])).toEqual([['test-order-fill-hold', null], ['test-order-fill-new', null], ['test-order-fill-no-day', null]])
    // The next hours find nothing and leave no run behind.
    const runs = () => inside(() => database.client.cronRun.count({ where: { jobName: 'ship-by-fill' } }))
    expect(await inside(() => fillShipBy())).toBe(0)
    expect(await runs()).toBe(1)
  })
})
