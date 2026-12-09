/**
 * Stock breach #2 — a return is restocked ONCE.
 *
 * `restockReturn` read the return without a lock and never checked `restockedAt` or the status; each item was its own
 * stock transaction and RESTOCKED was written at the end. A double click, a retry, Claude, or a restock after a refund
 * or a scrap added the units again. It also never wrote `restockWarehouseId`, so a scrap after a restock wrote off the
 * default warehouse instead of the one the units went to.
 *
 * 🔴 WHAT THIS GUARDS (through the real returns routes).
 *   - A second restock → 409 ALREADY_RESTOCKED; stock rose once.
 *   - A restocked-then-refunded return (status REFUNDED, restockedAt set) → 409 ALREADY_RESTOCKED.
 *   - A SCRAPPED or REJECTED return → 409 NOT_RESTOCKABLE; nothing moves.
 *   - The restock records `restockWarehouseId`; a scrap after it writes off THAT warehouse, once even when sent twice.
 *
 * PGlite runs on one connection and cannot show a race: the race is return-restock-once-postgres.vitest.test.ts.
 * Real SQL (PGlite with the production schema). Every id is invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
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

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client
let app: FastifyInstance
const PRODUCT = 'b2-product'

const post = (url: string) => app.inject({ method: 'POST', url: `/api${url}`, payload: {} })
const onHand = async (locationId: string) =>
  (await inside(() => db().stockLevel.findFirst({ where: { productId: PRODUCT, locationId }, select: { quantity: true } })))?.quantity ?? 0
const movementsOf = (returnId: string) => inside(() => db().stockMovement.findMany({ where: { referenceId: returnId }, select: { change: true, reason: true, locationId: true } }))

/** A return with no order (no shared stock involved), two units of one product, graded GOOD. */
const aReturn = (key: string, status: string, data: Record<string, unknown> = {}) => inside(async () => (await db().return.create({
  data: {
    id: `b2-${key}`, channel: 'EBAY', marketplace: 'IT', rmaNumber: `TEST-RMA-B2-${key}`, status,
    items: { create: [{ id: `b2-${key}-item`, sku: 'SKU-B2', productId: PRODUCT, quantity: 2, conditionGrade: 'GOOD' }] }, ...data,
  } as never,
})).id)

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    await db().warehouse.create({ data: { id: 'b2-main', code: 'B2-MAIN', name: 'Test main', isDefault: true } as never })
    await db().stockLocation.create({ data: { id: 'b2-main-loc', code: 'B2-MAIN', name: 'Test main', type: 'WAREHOUSE', warehouseId: 'b2-main' } as never })
    await db().warehouse.create({ data: { id: 'b2-second', code: 'B2-SECOND', name: 'Test second', isDefault: false } as never })
    await db().stockLocation.create({ data: { id: 'b2-second-loc', code: 'B2-SECOND', name: 'Test second', type: 'WAREHOUSE', warehouseId: 'b2-second' } as never })
    await db().product.create({ data: { id: PRODUCT, sku: 'SKU-B2', name: 'Test jacket', basePrice: 50, costPrice: 20, totalStock: 0 } as never })
  })
  app = Fastify()
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(business, done) })
  await app.register((await import('../../routes/returns.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() }, 60_000)

describe('Stock breach #2 — a return is restocked once', () => {
  it('🔴 a second restock → 409 ALREADY_RESTOCKED; stock +2 once; restockWarehouseId recorded', async () => {
    const id = await aReturn('twice', 'INSPECTING')
    const before = await onHand('b2-main-loc')
    const first = await post(`/fulfillment/returns/${id}/restock`)
    expect(first.statusCode, first.body).toBe(200)
    expect(first.json()).toMatchObject({ status: 'RESTOCKED', restockWarehouseId: 'b2-main' })
    const second = await post(`/fulfillment/returns/${id}/restock`)
    expect(second.statusCode, second.body).toBe(409)
    expect(second.json()).toMatchObject({ code: 'ALREADY_RESTOCKED' })
    expect(await onHand('b2-main-loc')).toBe(before + 2)
    expect(await movementsOf(id)).toEqual([{ change: 2, reason: 'RETURN_RESTOCKED', locationId: 'b2-main-loc' }])
  })

  it('🔴 restocked then refunded (status REFUNDED, restockedAt set) → 409 ALREADY_RESTOCKED, nothing moves', async () => {
    const id = await aReturn('refunded', 'REFUNDED', { restockedAt: new Date('2026-12-01T10:00:00Z') })
    const res = await post(`/fulfillment/returns/${id}/restock`)
    expect(res.statusCode, res.body).toBe(409)
    expect(res.json()).toMatchObject({ code: 'ALREADY_RESTOCKED' })
    expect(await movementsOf(id)).toEqual([])
  })

  it.each(['SCRAPPED', 'REJECTED'])('🔴 a %s return → 409 NOT_RESTOCKABLE, nothing moves, status kept', async (status) => {
    const id = await aReturn(`not-${status.toLowerCase()}`, status)
    const res = await post(`/fulfillment/returns/${id}/restock`)
    expect(res.statusCode, res.body).toBe(409)
    expect(res.json()).toMatchObject({ code: 'NOT_RESTOCKABLE' })
    expect(await movementsOf(id)).toEqual([])
    expect(await inside(() => db().return.findUniqueOrThrow({ where: { id }, select: { status: true, restockedAt: true } }))).toEqual({ status, restockedAt: null })
  })

  it('🔴 scrap after a restock to a non-default warehouse writes off THAT warehouse, once even when sent twice', async () => {
    const id = await aReturn('scrap', 'INSPECTING')
    const restock = await app.inject({ method: 'POST', url: `/api/fulfillment/returns/${id}/restock`, payload: { warehouseId: 'b2-second' } })
    expect(restock.statusCode, restock.body).toBe(200)
    expect(await onHand('b2-second-loc')).toBe(2)
    const mainBefore = await onHand('b2-main-loc')
    expect((await post(`/fulfillment/returns/${id}/scrap`)).statusCode).toBe(200)
    expect((await post(`/fulfillment/returns/${id}/scrap`)).statusCode).toBe(200)
    expect(await onHand('b2-second-loc')).toBe(0)
    expect(await onHand('b2-main-loc')).toBe(mainBefore)
    expect((await movementsOf(id)).filter((m) => m.reason === 'WRITE_OFF')).toEqual([{ change: -2, reason: 'WRITE_OFF', locationId: 'b2-second-loc' }])
  })

  it('the restock route honours an Idempotency-Key (COMMAND_SCOPES)', async () => {
    const { COMMAND_SCOPE_ROUTES } = await import('../../lib/command-idempotency.js')
    expect(COMMAND_SCOPE_ROUTES).toContain('/api/fulfillment/returns/:id/restock')
  })
})
