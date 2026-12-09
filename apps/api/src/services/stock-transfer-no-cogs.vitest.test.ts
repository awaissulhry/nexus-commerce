/**
 * Stock breach #21 (2026-12-09) — moving units between our own locations books no COGS and makes no new cost layer.
 * An FBA send still consumes layers (FBA sales reach Nexus as SYNC_RECONCILIATION, which consumes none).
 *
 * Before: TRANSFER_OUT and FBA_TRANSFER_OUT consumed cost layers (COGS on the movement row) and TRANSFER_IN made a
 * fresh layer at Product.costPrice, so one move booked a sale that never happened and counted the units twice in the
 * valuation. Cost layers belong to the product, not to a location, so a move needs no layer work at all.
 * Control: a WRITE_OFF still consumes layers and books COGS.
 *
 * Real SQL (PGlite with the production schema); the services are the real ones.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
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

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)

describe('#21 — a move between own locations books no COGS', () => {
  let movement: typeof import('./stock-movement.service.js')
  let levels: typeof import('./stock-level.service.js')
  const loc = { wh: '', wh2: '' }

  /** A product costing 5.00 that received 10 units at WH through a supplier delivery (one layer of 10 at 500). */
  const product = () => inside(async () => {
    const db = database.client
    const sku = `TEST-SKU-COGS-${randomUUID().slice(0, 8)}`
    const { id } = await db.product.create({ data: { sku, name: sku, basePrice: '10.00', costPrice: '5.00', costingMethod: 'FIFO', totalStock: 0 } as never })
    await movement.applyStockMovement({ productId: id, locationId: loc.wh, change: 10, reason: 'SUPPLIER_DELIVERY' })
    return id
  })
  const layers = (productId: string) => inside(async () => (await database.client.stockCostLayer.findMany({
    where: { productId }, select: { unitsReceived: true, unitsRemaining: true, unitCost: true },
  })).map((l) => ({ unitsReceived: l.unitsReceived, unitsRemaining: l.unitsRemaining, unitCostCents: Math.round(Number(l.unitCost) * 100) })))
  const moves = (productId: string, reasons: string[]) => inside(() => database.client.stockMovement.findMany({
    where: { productId, reason: { in: reasons as never } }, select: { reason: true, change: true, cogsCents: true },
  }))

  beforeAll(async () => {
    database = await formulaDatabase()
    await inside(async () => {
      const db = database.client
      loc.wh = (await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-COGS-WH', name: 'Test warehouse' } })).id
      loc.wh2 = (await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-COGS-WH2', name: 'Second warehouse' } })).id
    })
    movement = await import('./stock-movement.service.js')
    levels = await import('./stock-level.service.js')
  }, 180_000)

  afterAll(async () => {
    await database?.close()
  })

  it('setup: the supplier delivery made one layer of 10 units at 500', async () => {
    const id = await product()
    expect(await layers(id)).toEqual([{ unitsReceived: 10, unitsRemaining: 10, unitCostCents: 500 }])
  })

  it('a transfer WH → WH2 consumes no layer, makes no layer and books no COGS', async () => {
    const id = await product()
    await inside(() => levels.transferStock({ productId: id, fromLocationId: loc.wh, toLocationId: loc.wh2, quantity: 3 }))
    expect(await layers(id)).toEqual([{ unitsReceived: 10, unitsRemaining: 10, unitCostCents: 500 }])
    const rows = await moves(id, ['TRANSFER_OUT', 'TRANSFER_IN'])
    expect(rows).toHaveLength(2)
    expect(rows.map((r) => r.cogsCents)).toEqual([null, null])
  })

  it('an FBA send (FBA_TRANSFER_OUT) still consumes layers: FBA sales arrive as SYNC_RECONCILIATION, which consumes none', async () => {
    const id = await product()
    await inside(() => movement.applyStockMovement({ productId: id, locationId: loc.wh, change: -4, reason: 'FBA_TRANSFER_OUT' }))
    expect(await layers(id)).toEqual([{ unitsReceived: 10, unitsRemaining: 6, unitCostCents: 500 }])
    expect(await moves(id, ['FBA_TRANSFER_OUT'])).toEqual([{ reason: 'FBA_TRANSFER_OUT', change: -4, cogsCents: 2000 }])
  })

  it('control: a WRITE_OFF still consumes layers and books COGS', async () => {
    const id = await product()
    await inside(() => movement.applyStockMovement({ productId: id, locationId: loc.wh, change: -2, reason: 'WRITE_OFF' }))
    expect(await layers(id)).toEqual([{ unitsReceived: 10, unitsRemaining: 8, unitCostCents: 500 }])
    expect(await moves(id, ['WRITE_OFF'])).toEqual([{ reason: 'WRITE_OFF', change: -2, cogsCents: 1000 }])
  })
})
