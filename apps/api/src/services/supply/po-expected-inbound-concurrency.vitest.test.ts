/**
 * Inbound A3 — a PO's units are expected on exactly one inbound line. On a REAL multi-connection PostgreSQL.
 *
 * ensureExpectedShipment locks the PO before it counts what is covered. Without the lock two callers at the same
 * moment (two "Receive" clicks on an older PO, a send racing a quick-receive) both find nothing covered and both make
 * an expected shipment: every unit counted twice as stock to come.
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

vi.mock('../po-supplier-email.service.js', () => ({
  sendPoToSupplier: vi.fn(async () => ({ ok: true, token: '', ackUrl: '', emailDelivery: { sent: false, dryRun: true } })),
}))
vi.mock('../inbound-events.service.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../inbound-events.service.js')>()),
  publishInboundEvent: vi.fn(),
}))

const WS = 'nexus_legacy_workspace'
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const business = { workspaceId: WS, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }

describe.skipIf(!serverUrl)(`inbound A3 — one expected line per unit owed (needs ${CONCURRENT_PG_ENV})`, () => {
  let app: FastifyInstance
  const id: Record<string, string> = {}
  let made = 0
  const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows as T[]
  const post = (url: string, payload: unknown = {}) => app.inject({ method: 'POST', url: `/api${url}`, payload: payload as never })
  /** A PO of one 10-unit line at `status`. */
  const po = async (status: string) => {
    made += 1
    const poId = randomUUID()
    const productId = randomUUID()
    await q(`INSERT INTO "Product" (id, "workspaceId", sku, name, "basePrice", "updatedAt") VALUES ($1,$2,$3,'Test jacket',100,now())`, [productId, WS, `TEST-SKU-A3-RACE-${made}`])
    await q(`INSERT INTO "PurchaseOrder" (id, "workspaceId", "poNumber", status, "warehouseId", "updatedAt") VALUES ($1,$2,$3,$4,$5,now())`, [poId, WS, `TEST-PO-A3-${made}`, status, id.warehouse])
    await q(`INSERT INTO "PurchaseOrderItem" (id, "workspaceId", "purchaseOrderId", "productId", sku, "quantityOrdered", "unitCostCents") VALUES ($1,$2,$3,$4,$5,10,500)`, [randomUUID(), WS, poId, productId, `TEST-SKU-A3-RACE-${made}`])
    return poId
  }
  const expected = async (poId: string) => (await q<{ shipments: number; units: number }>(
    `SELECT count(DISTINCT s.id)::int AS shipments, COALESCE(SUM(i."quantityExpected"),0)::int AS units
       FROM "InboundShipment" s JOIN "InboundShipmentItem" i ON i."inboundShipmentId" = s.id
      WHERE s."purchaseOrderId" = $1 AND s."deletedAt" IS NULL AND s.status <> 'CANCELLED'`, [poId]))[0]

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 16 })
    id.warehouse = randomUUID()
    await q(`INSERT INTO "Warehouse" (id, "workspaceId", code, name, "isDefault", "updatedAt") VALUES ($1,$2,'IT-MAIN','Test main',true,now())`, [id.warehouse, WS])
    await q(`INSERT INTO "StockLocation" (id, "workspaceId", type, code, name, "warehouseId", "updatedAt") VALUES ($1,$2,'WAREHOUSE','IT-MAIN','Test main',$3,now())`, [randomUUID(), WS, id.warehouse])
    app = Fastify()
    app.addHook('preHandler', (request, _reply, done) => { (request as { authUser?: { id: string } }).authUser = { id: 'u-a3-race' }; withWorkspace(business, done) })
    await app.register((await import('../../routes/fulfillment.routes.js')).default, { prefix: '/api' })
    await app.ready()
  }, 180_000)

  afterAll(async () => {
    await app?.close()
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  it('R1 — five "Receive" clicks at once on a PO sent before Expected existed: one shipment, 10 units', async () => {
    const poId = await po('SUBMITTED')
    const answers = await Promise.all([1, 2, 3, 4, 5].map(() => post(`/fulfillment/purchase-orders/${poId}/receive`)))
    expect(answers.map((a) => a.statusCode)).toEqual([200, 200, 200, 200, 200])
    expect(new Set(answers.map((a) => a.json().inboundShipmentId)).size).toBe(1)
    expect(await expected(poId)).toEqual({ shipments: 1, units: 10 })
  }, 60_000)

  it('R2 — a send racing two "Receive" clicks: still one shipment, 10 units', async () => {
    const poId = await po('APPROVED')
    await Promise.all([post(`/fulfillment/purchase-orders/${poId}/transition`, { transition: 'send' }), post(`/fulfillment/purchase-orders/${poId}/receive`), post(`/fulfillment/purchase-orders/${poId}/receive`)])
    expect(await expected(poId)).toEqual({ shipments: 1, units: 10 })
  }, 60_000)
})
