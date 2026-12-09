/**
 * Inbound A2 — a QC release takes the line lock, so held units are released once. On a REAL multi-connection
 * PostgreSQL.
 *
 * Before, a release read the line without a lock and booked stock outside any transaction with the line: two releases
 * at the same moment (two people, a double click, Claude and a person) both saw the same held units and both stocked
 * them. Now release, scrap and receive of one line hold the line FOR UPDATE and re-read the counts inside.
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

vi.mock('../inbound-events.service.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../inbound-events.service.js')>()),
  publishInboundEvent: vi.fn(),
}))

const WS = 'nexus_legacy_workspace'
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const business = { workspaceId: WS, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }

describe.skipIf(!serverUrl)(`inbound A2 — held units are released once (needs ${CONCURRENT_PG_ENV})`, () => {
  let app: FastifyInstance
  const id: Record<string, string> = {}
  let made = 0
  const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows as T[]
  const release = (sid: string, iid: string, body: Record<string, unknown>) =>
    app.inject({ method: 'POST', url: `/api/fulfillment/inbound/${sid}/items/${iid}/release-hold`, payload: body })
  const receive = (sid: string, iid: string, quantityReceived: number) =>
    app.inject({ method: 'POST', url: `/api/fulfillment/inbound/${sid}/receive`, payload: { items: [{ itemId: iid, quantityReceived }] } })
  /** A line of its own product with `held` units received and held (no stock). */
  const heldLine = async (held: number) => {
    made += 1
    const productId = randomUUID()
    const sid = randomUUID()
    const iid = randomUUID()
    await q(`INSERT INTO "Product" (id, "workspaceId", sku, name, "basePrice", "updatedAt") VALUES ($1,$2,$3,'Test jacket',100,now())`, [productId, WS, `TEST-SKU-A2-RACE-${made}`])
    await q(`INSERT INTO "InboundShipment" (id, "workspaceId", type, status, reference, "warehouseId", "updatedAt") VALUES ($1,$2,'SUPPLIER','ARRIVED',$3,$4,now())`, [sid, WS, `TEST-A2-RACE-${made}`, id.warehouse])
    await q(`INSERT INTO "InboundShipmentItem" (id, "workspaceId", "inboundShipmentId", "productId", sku, "quantityExpected", "quantityReceived", "quantityHeld", "qcStatus") VALUES ($1,$2,$3,$4,$5,10,$6,$6,'HOLD')`, [iid, WS, sid, productId, `TEST-SKU-A2-RACE-${made}`, held])
    return { sid, iid, productId }
  }
  const stock = async (productId: string) => (await q<{ n: number }>(`SELECT COALESCE(SUM(quantity),0)::int AS n FROM "StockLevel" WHERE "productId" = $1`, [productId]))[0].n
  const counts = async (iid: string) => (await q<{ r: number; p: number; h: number }>(`SELECT "quantityReceived" AS r, "quantityPassed" AS p, "quantityHeld" AS h FROM "InboundShipmentItem" WHERE id = $1`, [iid]))[0]

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 16 })
    id.warehouse = randomUUID()
    id.location = randomUUID()
    await q(`INSERT INTO "Warehouse" (id, "workspaceId", code, name, "isDefault", "updatedAt") VALUES ($1,$2,'IT-MAIN','Test main',true,now())`, [id.warehouse, WS])
    await q(`INSERT INTO "StockLocation" (id, "workspaceId", type, code, name, "warehouseId", "updatedAt") VALUES ($1,$2,'WAREHOUSE','IT-MAIN','Test main',$3,now())`, [id.location, WS, id.warehouse])
    app = Fastify()
    app.addHook('preHandler', (request, _reply, done) => { (request as { authUser?: { id: string } }).authUser = { id: 'u-a2-race' }; withWorkspace(business, done) })
    await app.register((await import('../../routes/fulfillment.routes.js')).default, { prefix: '/api' })
    await app.ready()
  }, 180_000)

  afterAll(async () => {
    await app?.close()
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  it('R1 — four releases of 3 from 5 held units at the same moment: one books 3, the others are refused', async () => {
    const l = await heldLine(5)
    const answers = await Promise.all([1, 2, 3, 4].map(() => release(l.sid, l.iid, { quantity: 3 })))
    expect(answers.map((a) => a.statusCode).sort()).toEqual([200, 409, 409, 409])
    expect(await stock(l.productId)).toBe(3)
    expect(await counts(l.iid)).toEqual({ r: 5, p: 3, h: 2 })
  }, 60_000)

  it('R2 — a double click with one key: the stock moves once', async () => {
    const l = await heldLine(4)
    const answers = await Promise.all([release(l.sid, l.iid, { idempotencyKey: 'dbl' }), release(l.sid, l.iid, { idempotencyKey: 'dbl' })])
    expect(answers.map((a) => a.statusCode)).toEqual([200, 200])
    expect(answers.map((a) => a.json().repeated).sort()).toEqual([false, true])
    expect(await stock(l.productId)).toBe(4)
  }, 60_000)

  it('R3 — a receive of 2 passed units while every held unit is released: the counts add up and stock = passed', async () => {
    const l = await heldLine(4)
    const answers = await Promise.all([receive(l.sid, l.iid, 6), release(l.sid, l.iid, {})])
    expect(answers.map((a) => a.statusCode)).toEqual([200, 200])
    expect(await counts(l.iid)).toEqual({ r: 6, p: 6, h: 0 })
    expect(await stock(l.productId)).toBe(6)
  }, 60_000)
})
