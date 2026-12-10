/**
 * Stock breach #13 — a cycle count is applied as counted − LIVE on hand, exactly once.
 *
 * Before: reconcileItem moved the shelf by counted − the snapshot taken when the count was created. A sale between the
 * snapshot and the apply was booked twice (the sale, and again inside the variance); a second reconcile of the same
 * item could book again. Now the counted number is the truth at apply time: the movement is counted − on hand, read
 * under the product stock lock, and the item is claimed COUNTED → RECONCILED in the same transaction (a second apply
 * is refused, 409). The race (two applies at once) is in cycle-count-apply-once-postgres.vitest.test.ts.
 *
 * Real SQL (PGlite with the production schema); the service and the route plugin are the real ones.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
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
vi.mock('./advertising/ads-cache.js', () => ({
  cached: async (_key: string, _ttl: number, work: () => Promise<unknown>) => work(),
  peekCached: async () => undefined,
  putCached: () => undefined,
  flushAdsCache: async () => undefined,
}))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)

describe('Stock breach #13 — a count applies counted − live, once', () => {
  let movement: typeof import('./stock-movement.service.js')
  let cycleCount: typeof import('./cycle-count.service.js')
  let app: FastifyInstance
  let wh = ''

  /** A fresh product with `onHand` at the warehouse, and a started count whose snapshot is `onHand`. */
  const seed = (onHand: number) => inside(async () => {
    const db = database.client
    const sku = `TEST-SKU-B13-${randomUUID().slice(0, 8)}`
    const { id: productId } = await db.product.create({ data: { sku, name: sku, basePrice: '10.00', totalStock: onHand } })
    await db.stockLevel.create({ data: { locationId: wh, productId, quantity: onHand, reserved: 0, available: onHand } })
    const count = await db.cycleCount.create({ data: { locationId: wh, status: 'IN_PROGRESS' } })
    const item = await db.cycleCountItem.create({ data: { cycleCountId: count.id, productId, sku, expectedQuantity: onHand, status: 'PENDING' } })
    return { productId, countId: count.id, itemId: item.id }
  })
  const record = (itemId: string, countedQuantity: number) => inside(() => cycleCount.recordCount({ itemId, countedQuantity }))
  const reconcile = (itemId: string) => inside(() => cycleCount.reconcileItem({ itemId }))
  const state = (productId: string) => inside(async () => {
    const db = database.client
    const level = await db.stockLevel.findFirst({ where: { productId, locationId: wh } })
    const product = await db.product.findUniqueOrThrow({ where: { id: productId }, select: { totalStock: true } })
    const moves = await db.stockMovement.findMany({ where: { productId }, select: { reason: true, change: true }, orderBy: { createdAt: 'asc' } })
    return { onHand: level?.quantity, totalStock: product.totalStock, counts: moves.filter((m) => m.reason === 'INVENTORY_COUNT').map((m) => m.change) }
  })

  beforeAll(async () => {
    database = await formulaDatabase()
    await inside(async () => {
      wh = (await database.client.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-B13-WH', name: 'Test warehouse' } })).id
    })
    movement = await import('./stock-movement.service.js')
    cycleCount = await import('./cycle-count.service.js')
    app = Fastify()
    app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(business, done) })
    const { default: fulfillmentRoutes } = await import('../routes/fulfillment.routes.js')
    await app.register(fulfillmentRoutes, { prefix: '/api' })
    await app.ready()
  }, 180_000)

  afterAll(async () => {
    await app?.close()
    await database?.close()
  })

  it('moves by counted − live on hand, not counted − the snapshot (a receive since the snapshot is kept)', async () => {
    const p = await seed(10)
    await inside(() => movement.applyStockMovement({ productId: p.productId, locationId: wh, change: 2, reason: 'SUPPLIER_DELIVERY' }))
    await record(p.itemId, 11)
    const item = await reconcile(p.itemId)
    expect(item.status).toBe('RECONCILED')
    expect(item.reconciledMovementId).toBeTruthy()
    // Old rule: 11 − 10 = +1 → 13 (the receive counted on top of the count). New: 11 − 12 = −1 → 11.
    expect(await state(p.productId)).toEqual({ onHand: 11, totalStock: 11, counts: [-1] })
  })

  it('a sale between the snapshot and the apply is booked once: counted equals on hand → no count movement', async () => {
    const p = await seed(10)
    await inside(() => movement.applyStockMovement({ productId: p.productId, locationId: wh, change: -1, reason: 'ORDER_PLACED' }))
    await record(p.itemId, 9)
    const item = await reconcile(p.itemId)
    expect(item.status).toBe('RECONCILED')
    expect(item.reconciledMovementId).toBeNull()
    // Old rule: 9 − 10 = −1 → 8 (the sale taken twice). New: 9 − 9 = 0 → 9.
    expect(await state(p.productId)).toEqual({ onHand: 9, totalStock: 9, counts: [] })
  })

  it('a sale between the snapshot and the apply, and a real shortfall: only the shortfall is booked', async () => {
    const p = await seed(10)
    await record(p.itemId, 7)
    await inside(() => movement.applyStockMovement({ productId: p.productId, locationId: wh, change: -1, reason: 'ORDER_PLACED' }))
    await reconcile(p.itemId)
    expect(await state(p.productId)).toEqual({ onHand: 7, totalStock: 7, counts: [-2] })
  })

  it('the count publishes inventory.stock_changed in the same transaction (through the one writer)', async () => {
    const p = await seed(5)
    await record(p.itemId, 3)
    const item = await reconcile(p.itemId)
    const events = await inside(() => database.client.eventOutbox.findMany({ where: { type: 'inventory.stock_changed' }, select: { payload: true } }))
    const mine = events.filter((e) => (e.payload as { movementId?: string }).movementId === item.reconciledMovementId)
    expect(mine).toHaveLength(1)
    expect(mine[0].payload).toMatchObject({ change: -2, quantityAfter: 3, reason: 'INVENTORY_COUNT' })
  })

  it('a second apply of the same item is refused (CycleCountConflictError) and books nothing more', async () => {
    const p = await seed(10)
    await record(p.itemId, 8)
    await reconcile(p.itemId)
    await expect(reconcile(p.itemId)).rejects.toBeInstanceOf(cycleCount.CycleCountConflictError)
    expect(await state(p.productId)).toEqual({ onHand: 8, totalStock: 8, counts: [-2] })
  })

  it('the reconcile route answers 409 to a second apply', async () => {
    const p = await seed(6)
    await record(p.itemId, 4)
    const url = `/api/fulfillment/cycle-counts/${p.countId}/items/${p.itemId}/reconcile`
    const first = await app.inject({ method: 'POST', url, payload: {} })
    expect(first.statusCode, first.body).toBe(200)
    const second = await app.inject({ method: 'POST', url, payload: {} })
    expect(second.statusCode, second.body).toBe(409)
    expect(second.json()).toMatchObject({ code: 'CYCLE_COUNT_CONFLICT' })
    expect(await state(p.productId)).toEqual({ onHand: 4, totalStock: 4, counts: [-2] })
  })
})
