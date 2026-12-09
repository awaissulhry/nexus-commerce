/**
 * Stock breach #2 — a return is restocked ONCE, on a REAL multi-connection PostgreSQL, through the returns route.
 *
 * Before: `restockReturn` read the return without a lock and wrote RESTOCKED only at the end, so two restocks sent at
 * the same moment (a double click, a retry, Claude) both added the units. Now the Return row is locked and checked again
 * in the transaction that moves the stock: one restock books, the others answer 409 ALREADY_RESTOCKED. The same lock
 * holds scrap: two scraps after a restock write off once, and a restock racing a scrap ends with the stock as before.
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

describe.skipIf(!serverUrl)(`Stock breach #2 — one restock per return through the route (needs ${CONCURRENT_PG_ENV})`, () => {
  let app: FastifyInstance
  const id: Record<string, string> = {}
  const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows as T[]
  const stock = async () => Number((await q<{ quantity: number }>(`SELECT quantity FROM "StockLevel" WHERE "productId" = $1 AND "locationId" = $2`, [id.product, id.location]))[0]?.quantity ?? 0)
  const movements = (returnId: string) => q<{ change: number; reason: string }>(`SELECT change, reason::text AS reason FROM "StockMovement" WHERE "referenceId" = $1 ORDER BY "createdAt"`, [returnId])
  /** A return of 2 units of the test product, graded GOOD, with no order (no shared stock involved). */
  const aReturn = async (key: string, status = 'INSPECTING') => {
    const rid = randomUUID()
    await q(`INSERT INTO "Return" (id, "workspaceId", channel, marketplace, "rmaNumber", status, "updatedAt") VALUES ($1,$2,'EBAY','IT',$3,$4,now())`, [rid, WS, `TEST-RMA-B2-${key}-${rid.slice(0, 8)}`, status])
    await q(`INSERT INTO "ReturnItem" (id, "workspaceId", "returnId", sku, "productId", quantity, "conditionGrade") VALUES ($1,$2,$3,'TEST-SKU-B2-RACE',$4,2,'GOOD')`, [randomUUID(), WS, rid, id.product])
    return rid
  }
  const post = (url: string) => app.inject({ method: 'POST', url: `/api${url}`, payload: {} })

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 16 })
    await q(`ALTER TABLE "StockLevel" ADD CONSTRAINT "StockLevel_available_invariant" CHECK ("available" = "quantity" - "reserved")`)
    id.warehouse = randomUUID()
    id.location = randomUUID()
    id.product = randomUUID()
    await q(`INSERT INTO "Warehouse" (id, "workspaceId", code, name, "isDefault", "updatedAt") VALUES ($1,$2,'IT-MAIN','Test main',true,now())`, [id.warehouse, WS])
    await q(`INSERT INTO "StockLocation" (id, "workspaceId", type, code, name, "warehouseId", "updatedAt") VALUES ($1,$2,'WAREHOUSE','IT-MAIN','Test main',$3,now())`, [id.location, WS, id.warehouse])
    await q(`INSERT INTO "Product" (id, "workspaceId", sku, name, "basePrice", "updatedAt") VALUES ($1,$2,'TEST-SKU-B2-RACE','Test jacket',100,now())`, [id.product, WS])
    app = Fastify()
    app.addHook('preHandler', (request, _reply, done) => { (request as { authUser?: { id: string } }).authUser = { id: 'u-b2-race' }; withWorkspace(business, done) })
    await app.register((await import('../../routes/returns.routes.js')).default, { prefix: '/api' })
    await app.ready()
  }, 180_000)

  afterAll(async () => {
    await app?.close()
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  it('🔴 five restocks of one return at once: one 200, four 409 ALREADY_RESTOCKED, stock +2 once, one movement', async () => {
    const rid = await aReturn('five')
    const before = await stock()
    const answers = await Promise.all(Array.from({ length: 5 }, () => post(`/fulfillment/returns/${rid}/restock`)))
    const codes = answers.map((a) => a.statusCode).sort()
    expect(codes, answers.map((a) => a.body).join('\n')).toEqual([200, 409, 409, 409, 409])
    for (const a of answers.filter((x) => x.statusCode === 409)) expect(a.json()).toMatchObject({ code: 'ALREADY_RESTOCKED' })
    expect(await stock()).toBe(before + 2)
    expect(await movements(rid)).toEqual([{ change: 2, reason: 'RETURN_RESTOCKED' }])
    expect((await q<{ status: string; restockWarehouseId: string }>(`SELECT status::text AS status, "restockWarehouseId" FROM "Return" WHERE id = $1`, [rid]))[0])
      .toEqual({ status: 'RESTOCKED', restockWarehouseId: id.warehouse })
  })

  it('🔴 five scraps after a restock at once: the units are written off once', async () => {
    const rid = await aReturn('scrap')
    expect((await post(`/fulfillment/returns/${rid}/restock`)).statusCode).toBe(200)
    const afterRestock = await stock()
    const answers = await Promise.all(Array.from({ length: 5 }, () => post(`/fulfillment/returns/${rid}/scrap`)))
    expect(answers.map((a) => a.statusCode), answers.map((a) => a.body).join('\n')).toEqual([200, 200, 200, 200, 200])
    expect(await stock()).toBe(afterRestock - 2)
    expect((await movements(rid)).filter((m) => m.reason === 'WRITE_OFF')).toEqual([{ change: -2, reason: 'WRITE_OFF' }])
  })

  it('🔴 a restock racing a scrap: either order, the stock ends where it started', async () => {
    const rid = await aReturn('versus')
    const before = await stock()
    const [restock, scrap] = await Promise.all([post(`/fulfillment/returns/${rid}/restock`), post(`/fulfillment/returns/${rid}/scrap`)])
    expect(scrap.statusCode, scrap.body).toBe(200)
    expect([200, 409], restock.body).toContain(restock.statusCode)
    expect(await stock()).toBe(before)
    const moved = await movements(rid)
    expect(moved.reduce((n, m) => n + m.change, 0)).toBe(0)
    expect(moved.length).toBe(restock.statusCode === 200 ? 2 : 0)
  })
})
