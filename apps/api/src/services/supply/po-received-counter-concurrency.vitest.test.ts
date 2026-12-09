/**
 * Inbound A1 — a PO line's received count is written in each receive line's transaction, under a lock on the PO line.
 * On a REAL multi-connection PostgreSQL.
 *
 * Before, the count was a SUM written after each receive committed: two shipments of one PO line received at the same
 * moment could each read the sum before the other committed and write it last, losing the other's units on the PO.
 * Now each receive locks the PO line, sums every linked inbound line and writes it before it commits.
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

const WS = 'nexus_legacy_workspace'
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const business = { workspaceId: WS, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }

describe.skipIf(!serverUrl)(`inbound A1 — the PO line count loses no receipt (needs ${CONCURRENT_PG_ENV})`, () => {
  let app: FastifyInstance
  const id: Record<string, string> = {}
  const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows as T[]
  const receive = (sid: string, iid: string, quantityReceived: number) =>
    app.inject({ method: 'POST', url: `/api/fulfillment/inbound/${sid}/receive`, payload: { items: [{ itemId: iid, quantityReceived }] } })
  /** A PO line of `ordered` units split over `parts` shipments, one line each. */
  const po = async (tag: string, ordered: number, parts: number) => {
    const poId = randomUUID()
    const poiId = randomUUID()
    await q(`INSERT INTO "PurchaseOrder" (id, "workspaceId", "poNumber", status, "updatedAt") VALUES ($1,$2,$3,'ACKNOWLEDGED',now())`, [poId, WS, `TEST-PO-${tag}`])
    await q(`INSERT INTO "PurchaseOrderItem" (id, "workspaceId", "purchaseOrderId", sku, "quantityOrdered") VALUES ($1,$2,$3,$4,$5)`, [poiId, WS, poId, 'TEST-SKU-A1-RACE', ordered])
    const lines: Array<{ sid: string; iid: string }> = []
    for (let i = 0; i < parts; i += 1) {
      const sid = randomUUID()
      const iid = randomUUID()
      // Each line its own product: the stock writer locks the product, which would queue the receives by itself and
      // hide a lost update on the PO line.
      const productId = randomUUID()
      await q(`INSERT INTO "Product" (id, "workspaceId", sku, name, "basePrice", "updatedAt") VALUES ($1,$2,$3,'Test jacket',100,now())`, [productId, WS, `TEST-SKU-A1-${tag}-${i}`])
      await q(`INSERT INTO "InboundShipment" (id, "workspaceId", type, status, reference, "warehouseId", "purchaseOrderId", "updatedAt") VALUES ($1,$2,'SUPPLIER','ARRIVED',$3,$4,$5,now())`, [sid, WS, `TEST-${tag}-${i}`, id.warehouse, poId])
      await q(`INSERT INTO "InboundShipmentItem" (id, "workspaceId", "inboundShipmentId", "productId", sku, "quantityExpected", "purchaseOrderItemId") VALUES ($1,$2,$3,$4,$5,$6,$7)`, [iid, WS, sid, productId, `TEST-SKU-A1-${tag}-${i}`, ordered / parts, poiId])
      lines.push({ sid, iid })
    }
    return { poId, poiId, lines }
  }
  const poLine = async (poiId: string) => (await q<{ n: number }>(`SELECT "quantityReceived" AS n FROM "PurchaseOrderItem" WHERE id = $1`, [poiId]))[0].n

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 16 })
    id.warehouse = randomUUID()
    id.location = randomUUID()
    id.product = randomUUID()
    await q(`INSERT INTO "Warehouse" (id, "workspaceId", code, name, "isDefault", "updatedAt") VALUES ($1,$2,'IT-MAIN','Test main',true,now())`, [id.warehouse, WS])
    await q(`INSERT INTO "StockLocation" (id, "workspaceId", type, code, name, "warehouseId", "updatedAt") VALUES ($1,$2,'WAREHOUSE','IT-MAIN','Test main',$3,now())`, [id.location, WS, id.warehouse])
    await q(`INSERT INTO "Product" (id, "workspaceId", sku, name, "basePrice", "updatedAt") VALUES ($1,$2,'TEST-SKU-A1-RACE','Test jacket',100,now())`, [id.product, WS])
    app = Fastify()
    app.addHook('preHandler', (request, _reply, done) => { (request as { authUser?: { id: string } }).authUser = { id: 'u-a1-race' }; withWorkspace(business, done) })
    await app.register((await import('../../routes/fulfillment.routes.js')).default, { prefix: '/api' })
    await app.ready()
  }, 180_000)

  afterAll(async () => {
    await app?.close()
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  it('R1 — five shipments of one 10-unit PO line, each receiving 2 at the same moment: the PO line shows 10 and the PO is RECEIVED', async () => {
    const { poId, poiId, lines } = await po('FIVE', 10, 5)
    const answers = await Promise.all(lines.map((l) => receive(l.sid, l.iid, 2)))
    expect(answers.map((a) => a.statusCode)).toEqual([200, 200, 200, 200, 200])
    expect(await poLine(poiId)).toBe(10)
    expect((await q<{ status: string }>(`SELECT status::text FROM "PurchaseOrder" WHERE id = $1`, [poId]))[0].status).toBe('RECEIVED')
  }, 60_000)

  it('R2 — a correction down on one shipment while another receives: the PO line equals the sum of both lines', async () => {
    const { poiId, lines: [a, b] } = await po('MIX', 10, 2)
    expect((await receive(a.sid, a.iid, 5)).statusCode).toBe(200)
    await Promise.all([receive(a.sid, a.iid, 3), receive(b.sid, b.iid, 4)])
    const sum = (await q<{ n: number }>(`SELECT COALESCE(SUM("quantityReceived"),0)::int AS n FROM "InboundShipmentItem" WHERE "purchaseOrderItemId" = $1`, [poiId]))[0].n
    expect(sum).toBe(7)
    expect(await poLine(poiId)).toBe(7)
  }, 60_000)
})
