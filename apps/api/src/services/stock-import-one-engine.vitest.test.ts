/**
 * Stock breach #16 — the stock import is no second write engine.
 *
 * Before: the import wrote StockLevel and Product.totalStock with its own SQL and its own cascade copy. It published
 * no inventory.stock_changed, made no cost layer, and did not refuse a Shopify location. Now every warehouse quantity
 * goes through applyStockMovementInTx, one movement per row, in the chunk's transaction:
 *   - one MANUAL_ADJUSTMENT movement per row (referenceType BulkImport) and one inventory.stock_changed each;
 *   - Product.totalStock is the writer's recompute (own WAREHOUSE locations only, FBA left out);
 *   - a row at a SHOPIFY_LOCATION is refused with the writer's own reason (preview and apply), an AMAZON_FBA location
 *     is refused before anything runs;
 *   - a receive row with a unit cost makes a cost layer at that cost; without one, at the average cost, marked as no receipt
 *     (2026-12-25: before, those pieces stood on the shelf and in no layer, so in no year-end value); a decrease uses layers up.
 *
 * Real SQL (PGlite with the production schema); the import and the writer are the real ones.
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
vi.mock('./product-read-cache.service.js', () => ({ productReadCacheService: { refresh: vi.fn(async () => undefined), refreshMany: vi.fn(), refreshInTransaction: vi.fn() } }))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)

describe('Stock breach #16 — the stock import books through the one stock writer', () => {
  let stockImport: typeof import('./stock-import.service.js')
  const loc: Record<'wh' | 'wh2' | 'fba' | 'shop', string> = { wh: '', wh2: '', fba: '', shop: '' }

  /** A product with WH 10, WH2 3, FBA 7, Shopify 4 (totalStock 13: own warehouses only). */
  const product = () => inside(async () => {
    const db = database.client
    const sku = `TEST-SKU-B16-${randomUUID().slice(0, 8)}`
    const { id } = await db.product.create({ data: { sku, name: sku, basePrice: '10.00', totalStock: 13, costPrice: '2.00' } as never })
    for (const [location, quantity] of [[loc.wh, 10], [loc.wh2, 3], [loc.fba, 7], [loc.shop, 4]] as const) {
      await db.stockLevel.create({ data: { locationId: location, productId: id, quantity, reserved: 0, available: quantity } })
    }
    return { id, sku }
  })
  const row = (p: { id: string; sku: string }, quantity: number, extra: Record<string, unknown> = {}) => ({
    raw: p.sku, resolvedSku: p.sku, productId: p.id, productName: p.sku, quantity, tier: 'EXACT', candidates: [],
    currentWarehouseQty: null, wouldBeWarehouseQty: null, currentChannelQty: null, wouldBeChannelQty: null, channelListings: [], warnings: [], error: null,
    ...extra,
  }) as never
  const at = (productId: string, location: string) => inside(async () => (await database.client.stockLevel.findFirst({ where: { productId, locationId: location } }))?.quantity)
  const totalStock = (productId: string) => inside(async () => (await database.client.product.findUniqueOrThrow({ where: { id: productId }, select: { totalStock: true } })).totalStock)
  const movements = (productId: string) => inside(() => database.client.stockMovement.findMany({
    where: { productId }, orderBy: { createdAt: 'asc' }, select: { id: true, change: true, reason: true, referenceType: true, referenceId: true, quantityBefore: true, balanceAfter: true },
  }))
  const events = (movementIds: string[]) => inside(async () => {
    const rows = await database.client.eventOutbox.findMany({ where: { type: 'inventory.stock_changed' }, select: { payload: true } })
    return rows.map((r) => r.payload as { movementId: string; change: number; quantityAfter: number; poolTotal: number }).filter((p) => movementIds.includes(p.movementId))
  })
  const layers = (productId: string) => inside(() => database.client.stockCostLayer.findMany({ where: { productId }, select: { unitsReceived: true, unitsRemaining: true, unitCost: true, stockMovementId: true, notes: true } as never }))

  beforeAll(async () => {
    database = await formulaDatabase()
    await inside(async () => {
      const db = database.client
      const fbaWarehouseId = (await db.warehouse.create({ data: { code: 'TEST-B16-FBA-WH', name: 'Amazon FBA (test)' } as never })).id
      loc.wh = (await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-B16-WH', name: 'Test warehouse' } })).id
      loc.wh2 = (await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-B16-WH2', name: 'Second warehouse' } })).id
      loc.fba = (await db.stockLocation.create({ data: { type: 'AMAZON_FBA', code: 'TEST-B16-FBA', name: 'Amazon FBA', warehouseId: fbaWarehouseId } as never })).id
      loc.shop = (await db.stockLocation.create({ data: { type: 'SHOPIFY_LOCATION', code: 'TEST-B16-SHOP', name: 'Shopify shop' } })).id
    })
    stockImport = await import('./stock-import.service.js')
  }, 180_000)

  afterAll(async () => {
    await database?.close()
  })

  it('writes one movement per row through the writer, each with its inventory.stock_changed; totalStock = own warehouses', async () => {
    const p = await product()
    const result = await inside(() => stockImport.applyImport({ rows: [row(p, 15), row(p, 12)], locationCode: 'TEST-B16-WH', mode: 'SET', target: 'WAREHOUSE' }))
    expect(result).toMatchObject({ succeeded: 2, failed: 0 })
    const moved = await movements(p.id)
    expect(moved.map((m) => [m.change, m.quantityBefore, m.balanceAfter, m.reason, m.referenceType, m.referenceId])).toEqual([
      [5, 10, 15, 'MANUAL_ADJUSTMENT', 'BulkImport', result.jobId],
      [-3, 15, 12, 'MANUAL_ADJUSTMENT', 'BulkImport', result.jobId],
    ])
    const facts = await events(moved.map((m) => m.id))
    expect(facts.map((f) => [f.change, f.quantityAfter, f.poolTotal])).toEqual([[5, 15, 18], [-3, 12, 15]])
    expect(await at(p.id, loc.wh)).toBe(12)
    // 12 + 3 (WH2); FBA 7 and Shopify 4 are never in the merchant pool.
    expect(await totalStock(p.id)).toBe(15)
  })

  it('ADJUST books the delta; the job can still be reverted from the ledger (BulkImport movements)', async () => {
    const p = await product()
    const result = await inside(() => stockImport.applyImport({ rows: [row(p, -4)], locationCode: 'TEST-B16-WH2', mode: 'ADJUST', target: 'WAREHOUSE' }))
    expect(result).toMatchObject({ succeeded: 0, failed: 1 })
    expect(result.results[0].error).toMatch(/negative/)
    const ok = await inside(() => stockImport.applyImport({ rows: [row(p, -2)], locationCode: 'TEST-B16-WH2', mode: 'ADJUST', target: 'WAREHOUSE' }))
    expect(ok).toMatchObject({ succeeded: 1, failed: 0 })
    expect(await at(p.id, loc.wh2)).toBe(1)
    expect(await totalStock(p.id)).toBe(11)
    const reverted = await inside(() => stockImport.revertImport(ok.jobId))
    expect(reverted).toBeTruthy()
    expect(await at(p.id, loc.wh2)).toBe(3)
    expect(await totalStock(p.id)).toBe(13)
  })

  it('a Shopify location: every row is refused with the writer\'s reason, in preview and apply; nothing moves', async () => {
    const p = await product()
    const preview = await inside(() => stockImport.previewImport({ rows: [{ raw: p.sku, quantity: 9 }], locationCode: 'TEST-B16-SHOP', mode: 'SET', target: 'WAREHOUSE' }))
    expect(preview.rows[0].error).toMatch(/Shopify/i)
    const result = await inside(() => stockImport.applyImport({ rows: [row(p, 9), row(p, 2)], locationCode: 'TEST-B16-SHOP', mode: 'SET', target: 'WAREHOUSE' }))
    expect(result).toMatchObject({ succeeded: 0, failed: 2 })
    for (const r of result.results) expect(r).toMatchObject({ applied: false, warehouseApplied: false, error: expect.stringMatching(/Shopify/i) })
    expect(await at(p.id, loc.shop)).toBe(4)
    expect(await movements(p.id)).toEqual([])
  })

  it('an Amazon FBA location is refused before anything runs', async () => {
    const p = await product()
    await expect(inside(() => stockImport.applyImport({ rows: [row(p, 1)], locationCode: 'TEST-B16-FBA', mode: 'SET', target: 'WAREHOUSE' }))).rejects.toThrow(/FBA/)
    expect(await at(p.id, loc.fba)).toBe(7)
    expect(await movements(p.id)).toEqual([])
  })

  it('a receive row with a unit cost makes a cost layer at that cost; a row without one makes one at the average; a decrease makes none and uses the oldest', async () => {
    const p = await product()
    const result = await inside(() => stockImport.applyImport({
      rows: [row(p, 4, { unitCost: 3.25 }), row(p, 2), row(p, -1, { unitCost: 9 })], locationCode: 'TEST-B16-WH', mode: 'ADJUST', target: 'WAREHOUSE',
    }))
    expect(result).toMatchObject({ succeeded: 3, failed: 0 })
    const moved = await movements(p.id)
    const made = (await layers(p.id) as unknown as Array<{ unitsReceived: number; unitsRemaining: number; unitCost: unknown; stockMovementId: string; notes: string | null }>)
      .sort((a, b) => b.unitsReceived - a.unitsReceived)
    expect(made).toHaveLength(2)
    expect(made[0]).toMatchObject({ unitsReceived: 4, unitsRemaining: 3, stockMovementId: moved[0].id, notes: 'auto-layer: MANUAL_ADJUSTMENT' })
    expect(made[1]).toMatchObject({ unitsReceived: 2, unitsRemaining: 2, stockMovementId: moved[1].id, notes: 'No receipt: set by hand' })
    for (const layer of made) expect(Number(layer.unitCost)).toBeCloseTo(3.25)
    expect(await at(p.id, loc.wh)).toBe(15)
  })

  it('a bad unit cost refuses the row with a reason', async () => {
    const p = await product()
    const result = await inside(() => stockImport.applyImport({ rows: [row(p, 4, { unitCost: -1 })], locationCode: 'TEST-B16-WH', mode: 'ADJUST', target: 'WAREHOUSE' }))
    expect(result).toMatchObject({ succeeded: 0, failed: 1 })
    expect(result.results[0].error).toMatch(/Unit cost/)
    expect(await movements(p.id)).toEqual([])
  })
})
