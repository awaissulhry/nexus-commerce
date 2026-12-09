/**
 * Outbound B1 — pick batch creates at the same moment, on a REAL multi-connection PostgreSQL, through the routes.
 * Each create locks its shipment rows first (one ordered statement), then reads them: a shipment is never taken by two
 * batches, and a create that loses any shipment takes none. Two creates of different shipments both land, with
 * different codes (the unique code key refuses one, which retries with the next number).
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

describe.skipIf(!serverUrl)(`Outbound B1 — pick batch creates at once (needs ${CONCURRENT_PG_ENV})`, () => {
  let app: FastifyInstance
  const warehouse = randomUUID()
  const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows as T[]
  const create = (shipmentIds: string[]) => app.inject({ method: 'POST', url: '/api/fulfillment/pick-batches', payload: { warehouseId: warehouse, shipmentIds } })
  const shipments = async (count: number) => {
    const ids: string[] = []
    for (let i = 0; i < count; i++) {
      const id = randomUUID()
      await q(`INSERT INTO "Shipment" (id, "workspaceId", "warehouseId", status, "updatedAt") VALUES ($1,$2,$3,'DRAFT',now())`, [id, WS, warehouse])
      await q(`INSERT INTO "ShipmentItem" (id, "workspaceId", "shipmentId", sku, quantity) VALUES ($1,$2,$3,'TEST-SKU-B1',1)`, [randomUUID(), WS, id])
      ids.push(id)
    }
    return ids
  }
  const batchOf = async (ids: string[]) => (await q<{ id: string; batch: string | null }>(`SELECT id, "pickBatchId" AS batch FROM "Shipment" WHERE id = ANY($1::text[])`, [ids]))

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 16 })
    await q(`INSERT INTO "Warehouse" (id, "workspaceId", code, name, country, "isDefault", "updatedAt") VALUES ($1,$2,'TEST-B1','Test B1','IT',true,now())`, [warehouse, WS])
    app = Fastify()
    app.addHook('preHandler', (request, _reply, done) => { (request as { authUser?: { id: string } }).authUser = { id: 'test-user-b1-race' }; withWorkspace(business, done) })
    await app.register((await import('../../routes/pick-batches.routes.js')).default, { prefix: '/api' })
    await app.ready()
  }, 180_000)

  afterAll(async () => {
    await app?.close()
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  it('🔴 five creates of the same shipments at once: one batch takes them all, four are refused IN_OPEN_BATCH', async () => {
    const ids = await shipments(20)
    const answers = await Promise.all(Array.from({ length: 5 }, () => create(ids)))
    const codes = answers.map((a) => a.statusCode).sort()
    expect(codes, answers.map((a) => a.body).join('\n')).toEqual([201, 409, 409, 409, 409])
    const winner = answers.find((a) => a.statusCode === 201)!.json().batch
    for (const a of answers.filter((x) => x.statusCode === 409)) {
      expect(a.json().code).toBe('NOT_ELIGIBLE')
      expect(new Set(a.json().refused.map((r: any) => r.reason))).toEqual(new Set(['IN_OPEN_BATCH']))
    }
    expect(new Set((await batchOf(ids)).map((r) => r.batch))).toEqual(new Set([winner.id]))
    expect(await q(`SELECT count(*)::int AS n FROM "PickBatch" WHERE "warehouseId" = $1`, [warehouse])).toEqual([{ n: 1 }])
  })

  it('🔴 overlapping creates (A+B, B+C) at once: B goes to exactly one batch, and the loser takes nothing', async () => {
    const [a, b, c] = [await shipments(5), await shipments(5), await shipments(5)]
    const [first, second] = await Promise.all([create([...a, ...b]), create([...b, ...c])])
    expect([first.statusCode, second.statusCode].sort(), `${first.body}\n${second.body}`).toEqual([201, 409])
    const [won, lost] = first.statusCode === 201 ? [[...a, ...b], [...b, ...c]] : [[...b, ...c], [...a, ...b]]
    const winnerId = (first.statusCode === 201 ? first : second).json().batch.id
    expect(new Set((await batchOf(won)).map((r) => r.batch))).toEqual(new Set([winnerId]))
    const onlyLoser = lost.filter((id) => !won.includes(id))
    expect((await batchOf(onlyLoser)).map((r) => r.batch)).toEqual(onlyLoser.map(() => null))
  })

  it('creates of different shipments at once all land, each with its own code', async () => {
    const groups = await Promise.all(Array.from({ length: 4 }, () => shipments(3)))
    const answers = await Promise.all(groups.map((g) => create(g)))
    for (const a of answers) expect(a.statusCode, a.body).toBe(201)
    const batchCodes = answers.map((a) => a.json().batch.code)
    expect(new Set(batchCodes).size).toBe(4)
    for (const code of batchCodes) expect(code).toMatch(/^B-\d{6}-\d{2,}$/)
  })
})
