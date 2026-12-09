/**
 * Outbound T11 (G12, N5) — one paid label per shipment, on a REAL multi-connection PostgreSQL, through the route.
 *
 * Before: print-label read the shipment, checked it had no label (T1), then called the carrier. Two clicks at the same
 * moment both passed the check and both bought a label. Now print-label claims the shipment with a conditional update
 * before any carrier call: of N simultaneous clicks exactly one reaches the carrier; the rest answer 409.
 *
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (a throwaway Docker PostgreSQL); SKIPS without it.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import Fastify, { type FastifyInstance } from 'fastify'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: Record<string, unknown> | null = null
  return {
    default: new Proxy({} as Record<string, unknown>, {
      get: (_t, property) => (wrapped ??= contextualDatabase(database.client as never) as unknown as Record<string, unknown>)[property as string],
    }),
  }
})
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
vi.mock('../../services/advertising/ads-cache.js', () => ({
  cached: async (_key: string, _ttl: number, work: () => Promise<unknown>) => work(),
  peekCached: async () => undefined,
  putCached: () => undefined,
  flushAdsCache: async () => undefined,
}))
const carrier = vi.hoisted(() => ({ calls: 0, next: 8000 }))
vi.mock('../sendcloud/index.js', () => ({
  SendcloudError: class SendcloudError extends Error {
    constructor(message: string, readonly status: number, readonly code: string | null) { super(message); this.name = 'SendcloudError' }
  },
  resolveCredentials: vi.fn(async () => ({ publicKey: 'test', privateKey: 'test' })),
  resolveServiceMap: vi.fn(async () => null),
  getSendcloudMode: vi.fn(() => ({ dryRun: true, env: 'test' })),
  findParcelsByReference: vi.fn(async () => []),
  createParcel: vi.fn(async () => {
    carrier.calls++
    await new Promise((resolve) => setTimeout(resolve, 50)) // the purchase takes a moment: the other clicks arrive meanwhile
    const n = ++carrier.next
    return { id: n, tracking_number: `TEST-SC-${n}`, tracking_url: null, label: { normal_printer: [`https://label.example.test/${n}.pdf`] }, shipment: { name: 'Test Standard' }, status: { id: 1000 }, carrier: { code: 'brt' } }
  }),
}))

const WS = 'nexus_legacy_workspace'
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const business = { workspaceId: WS, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const ADDRESS = { AddressLine1: 'Via Test 1', City: 'Testville', PostalCode: '00100', CountryCode: 'IT' }

describe.skipIf(!serverUrl)(`T11 — one paid label per shipment through the route (needs ${CONCURRENT_PG_ENV})`, () => {
  let app: FastifyInstance
  const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows as T[]
  const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
  let warehouseId = ''
  const aShipment = async () => inside(async () => {
    const key = randomUUID().slice(0, 8)
    const order = await database.client.order.create({
      data: {
        channel: 'EBAY', channelOrderId: `TEST-T11-${key}`, marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '20.00',
        customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: ADDRESS, purchaseDate: new Date('2026-04-01T10:00:00Z'),
        items: { create: [{ sku: `TEST-SKU-T11-${key}`, quantity: 1, price: '20.00' }] },
      } as never,
    })
    return (await database.client.shipment.create({ data: { orderId: order.id, warehouseId, carrierCode: 'SENDCLOUD', status: 'PACKED', weightGrams: 900 } as never })).id
  })
  const print = (id: string) => app.inject({ method: 'POST', url: `/api/fulfillment/shipments/${id}/print-label`, payload: {} })

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 16 })
    warehouseId = randomUUID()
    await q(`INSERT INTO "Warehouse" (id, "workspaceId", code, name, "isDefault", "addressLine1", city, "postalCode", country, "updatedAt") VALUES ($1,$2,'IT-T11','Test main',true,'Via Magazzino 1','Testville','00100','IT',now())`, [warehouseId, WS])
    app = Fastify()
    app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(business, done) })
    await app.register((await import('../../routes/fulfillment.routes.js')).default, { prefix: '/api' })
    await app.ready()
    // Warm-up: one label first, so the route's lazily imported modules are loaded before the race. Two racing FIRST
    // dynamic imports can hand one request the real Sendcloud module instead of the mock (seen: one click answered
    // "Sendcloud carrier is not connected") — a test-runner artefact, not the claim.
    expect((await print(await aShipment())).statusCode).toBe(200)
  }, 180_000)

  afterAll(async () => {
    await app?.close()
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  })

  it('two simultaneous print-label clicks: one carrier call, one 200, one 409', async () => {
    const id = await aShipment()
    carrier.calls = 0
    const answers = await Promise.all([print(id), print(id)])
    expect(answers.map((a) => a.statusCode).sort()).toEqual([200, 409])
    expect(carrier.calls).toBe(1)
    const [row] = await q<{ status: string; labelAttemptId: string | null; sendcloudParcelId: string | null }>(`SELECT status::text AS status, "labelAttemptId", "sendcloudParcelId" FROM "Shipment" WHERE id = $1`, [id])
    expect(row).toMatchObject({ status: 'LABEL_PRINTED', labelAttemptId: null })
    expect(row.sendcloudParcelId).not.toBeNull()
  })

  it('eight simultaneous clicks: still one carrier call and one label', async () => {
    const id = await aShipment()
    carrier.calls = 0
    const answers = await Promise.all(Array.from({ length: 8 }, () => print(id)))
    expect(answers.filter((a) => a.statusCode === 200)).toHaveLength(1)
    expect(answers.filter((a) => a.statusCode === 409)).toHaveLength(7)
    for (const refused of answers.filter((a) => a.statusCode === 409)) {
      expect(['LABEL_IN_PROGRESS', 'SHIPMENT_STATE']).toContain(JSON.parse(refused.body).code)
    }
    expect(carrier.calls).toBe(1)
    const started = await q(`SELECT 1 FROM "AuditLog" WHERE "entityId" = $1 AND action = 'label-purchase-started'`, [id])
    expect(started).toHaveLength(1)
  })
})
