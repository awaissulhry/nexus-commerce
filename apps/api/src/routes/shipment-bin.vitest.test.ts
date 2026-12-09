/**
 * Outbound T2 (S2, G13) — the shipment bin.
 *  - Only a shipment that never got a label goes to the bin: a label (labelUrl / sendcloudParcelId /
 *    carrierShipmentId) or a label purchase in flight (labelAttemptId) → 409 SHIPMENT_LABELLED, and nothing in the
 *    call changes. Hard delete keeps the same rule.
 *  - Restore never makes a second live root for an order (K4's Shipment_one_root_per_order) → 409 SHIPMENT_SECOND_ROOT.
 *  - A binned shipment leaves the pick list and the overview counts; its order is back in the Ship queue.
 *  - The audit names the signed-in user; without one the call is refused (403).
 *
 * Real SQL (PGlite with the production schema) and the real route plugin; fake ids only.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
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
const USER = 'test-user-bin'
let signedIn: string | null = USER

async function order(key: string) {
  await database.client.order.create({
    data: {
      id: `test-order-${key}`, channel: 'EBAY', channelOrderId: `TEST-${key}`, marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR',
      totalPrice: '20.00', customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: { line1: 'Via Test 1', city: 'Testville', countryCode: 'IT' },
      purchaseDate: new Date(Date.now() - 5 * 3_600_000), shipByDate: new Date(Date.now() + 20 * 3_600_000),
      items: { create: [{ id: `test-item-${key}`, sku: `TEST-SKU-${key}`, quantity: 1, price: '20.00' }] },
    } as never,
  })
}
async function shipment(id: string, orderKey: string | null, data: Record<string, unknown> = {}) {
  await database.client.shipment.create({
    data: { id, orderId: orderKey ? `test-order-${orderKey}` : null, carrierCode: 'SENDCLOUD', status: 'DRAFT', ...data } as never,
  })
}

describe('Outbound T2 — only unlabelled shipments go to the bin; binned rows leave every list', () => {
  let app: FastifyInstance
  const post = async (url: string, ids: string[]) => {
    const response = await app.inject({ method: 'POST', url: `/api/fulfillment/shipments/${url}`, payload: { ids } })
    return { status: response.statusCode, body: JSON.parse(response.body) }
  }
  const get = async (url: string) => {
    const response = await app.inject({ method: 'GET', url: `/api${url}` })
    expect(response.statusCode).toBe(200)
    return JSON.parse(response.body)
  }
  const row = (id: string) => inside(() => database.client.shipment.findUnique({ where: { id }, select: { deletedAt: true } }))
  const audits = (id: string) => inside(() => database.client.auditLog.findMany({ where: { entityType: 'Shipment', entityId: id }, orderBy: { createdAt: 'asc' } }))

  beforeAll(async () => {
    database = await formulaDatabase()
    await inside(async () => {
      for (const key of ['free', 'labelled', 'attempt', 'parcel', 'restore', 'pair', 'purge']) await order(key)
      await shipment('test-ship-free', 'free', { status: 'READY_TO_PICK' })
      await shipment('test-ship-labelled', 'labelled', { status: 'LABEL_PRINTED', labelUrl: 'https://example.test/label.pdf', trackingNumber: 'TEST-TRACK-1' })
      await shipment('test-ship-attempt', 'attempt', { status: 'PACKED', labelAttemptId: 'test-attempt-1', labelAttemptAt: new Date() })
      await shipment('test-ship-parcel', 'parcel', { status: 'PACKED', carrierShipmentId: 'test-carrier-ship-1' })
      // restore: the binned first root and the live second root of one order
      await shipment('test-ship-restore-old', 'restore', { deletedAt: new Date() })
      await shipment('test-ship-restore-new', 'restore')
      // pair: two binned roots of one order restored in one call
      await shipment('test-ship-pair-a', 'pair', { deletedAt: new Date() })
      await shipment('test-ship-pair-b', 'pair', { deletedAt: new Date() })
      // purge: binned before the label rule, one labelled, one not
      await shipment('test-ship-purge-labelled', 'purge', { status: 'CANCELLED', deletedAt: new Date(), sendcloudParcelId: 'test-parcel-9' })
      await shipment('test-ship-purge-free', null, { deletedAt: new Date() })
    })
    app = Fastify()
    app.addHook('preHandler', (request, _reply, done) => {
      if (signedIn) (request as unknown as { authUser: { id: string } }).authUser = { id: signedIn }
      withWorkspace(business, done)
    })
    const { default: fulfillmentRoutes } = await import('./fulfillment.routes.js')
    await app.register(fulfillmentRoutes, { prefix: '/api' })
    await app.ready()
  }, 180_000)

  beforeEach(() => { signedIn = USER })

  afterAll(async () => {
    await app?.close()
    await database?.close()
  })

  it('refuses every bin call without a signed-in user (403), and changes nothing', async () => {
    signedIn = null
    for (const url of ['bulk-soft-delete', 'bulk-restore', 'bulk-hard-delete']) {
      expect((await post(url, ['test-ship-free'])).status).toBe(403)
    }
    expect((await row('test-ship-free'))?.deletedAt).toBeNull()
  })

  it('refuses a labelled shipment and one with a label purchase in flight (409), binning nothing of the call', async () => {
    const r = await post('bulk-soft-delete', ['test-ship-free', 'test-ship-labelled', 'test-ship-attempt', 'test-ship-parcel'])
    expect(r.status).toBe(409)
    expect(r.body.code).toBe('SHIPMENT_LABELLED')
    expect(r.body.shipments).toEqual(expect.arrayContaining([
      { id: 'test-ship-labelled', reason: 'LABELLED' },
      { id: 'test-ship-attempt', reason: 'LABEL_IN_PROGRESS' },
      { id: 'test-ship-parcel', reason: 'LABELLED' },
    ]))
    expect(r.body.shipments).toHaveLength(3)
    for (const id of ['test-ship-free', 'test-ship-labelled', 'test-ship-attempt', 'test-ship-parcel']) expect((await row(id))?.deletedAt).toBeNull()
  })

  it('bins an unlabelled shipment: it leaves the pick list and the overview, its order is back in the Ship queue, the audit names the user', async () => {
    const queueBefore = JSON.stringify(await get('/fulfillment/outbound/pending-orders?pageSize=100'))
    expect(queueBefore).not.toContain('test-order-free')
    expect(JSON.stringify(await get('/fulfillment/pick-list?status=READY_TO_PICK'))).toContain('test-ship-free')
    const overviewBefore = (await get('/fulfillment/overview')).outbound

    const r = await post('bulk-soft-delete', ['test-ship-free'])
    expect(r).toEqual({ status: 200, body: { ok: true, changed: 1, skipped: 0 } })

    expect(JSON.stringify(await get('/fulfillment/outbound/pending-orders?pageSize=100'))).toContain('test-order-free')
    expect(JSON.stringify(await get('/fulfillment/pick-list?status=READY_TO_PICK'))).not.toContain('test-ship-free')
    const overviewAfter = (await get('/fulfillment/overview')).outbound
    expect(overviewAfter.pendingShipments).toBe(overviewBefore.pendingShipments - 1)
    expect(overviewAfter.readyToPick).toBe(overviewBefore.readyToPick - 1)
    expect(overviewAfter.overduePending).toBe(overviewBefore.overduePending)

    const log = await audits('test-ship-free')
    expect(log.map((a) => [a.action, a.userId])).toEqual([['soft-delete', USER]])
  })

  it('restore refuses a second live root for an order (409) and works once the other root is gone', async () => {
    const refused = await post('bulk-restore', ['test-ship-restore-old'])
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      code: 'SHIPMENT_SECOND_ROOT',
      shipments: [{ id: 'test-ship-restore-old', orderId: 'test-order-restore', liveShipmentId: 'test-ship-restore-new' }],
    })
    expect((await row('test-ship-restore-old'))?.deletedAt).not.toBeNull()

    expect((await post('bulk-soft-delete', ['test-ship-restore-new'])).status).toBe(200)
    expect((await post('bulk-restore', ['test-ship-restore-old']))).toEqual({ status: 200, body: { ok: true, changed: 1, skipped: 0 } })
    expect((await row('test-ship-restore-old'))?.deletedAt).toBeNull()
    expect((await audits('test-ship-restore-old')).map((a) => [a.action, a.userId])).toEqual([['restore', USER]])
  })

  it('restore refuses two binned roots of one order in the same call', async () => {
    const r = await post('bulk-restore', ['test-ship-pair-a', 'test-ship-pair-b'])
    expect(r.status).toBe(409)
    expect(r.body.code).toBe('SHIPMENT_SECOND_ROOT')
    expect(r.body.shipments).toHaveLength(1)
    expect((await row('test-ship-pair-a'))?.deletedAt).not.toBeNull()
    expect((await row('test-ship-pair-b'))?.deletedAt).not.toBeNull()
  })

  it('hard delete refuses a labelled shipment in the bin (409) and erases an unlabelled one, audited by the user', async () => {
    const refused = await post('bulk-hard-delete', ['test-ship-purge-labelled', 'test-ship-purge-free'])
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({ code: 'SHIPMENT_LABELLED', shipments: [{ id: 'test-ship-purge-labelled', reason: 'LABELLED' }] })
    expect(await row('test-ship-purge-free')).not.toBeNull()

    const purged = await post('bulk-hard-delete', ['test-ship-purge-free'])
    expect(purged).toEqual({ status: 200, body: { ok: true, purged: 1, skipped: 0, dependents: { shipments: 1 } } })
    expect(await row('test-ship-purge-free')).toBeNull()
    expect((await audits('test-ship-purge-free')).map((a) => [a.action, a.userId])).toEqual([['hard-delete', USER]])
  })
})
