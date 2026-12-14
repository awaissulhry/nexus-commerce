/**
 * ISR v2 SK-3 (G8) — the stock import in SET mode wrote "the file's number" over the live on-hand: a sale booked
 * between the preview and the apply was silently undone. Now a person's apply (checkPreviewBase) compares the on-hand
 * the preview saw (the product's first row, currentWarehouseQty) with the on-hand read inside the stock lock; when
 * they differ, every SET row of that product is refused as CHANGED_SINCE_PREVIEW and nothing moves for it. Other
 * products of the same file still apply. Without the flag (the revert, scripts) the old behaviour stays.
 *
 * Real SQL (PGlite with the production schema); copy of the stock-import-one-engine setup.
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

describe('ISR v2 SK-3 (G8) — a SET import never overwrites what moved since the preview', () => {
  let stockImport: typeof import('./stock-import.service.js')
  const loc: Record<'wh' | 'wh2' | 'fba' | 'shop', string> = { wh: '', wh2: '', fba: '', shop: '' }

  /** A product with WH 10, WH2 3, FBA 7, Shopify 4 (totalStock 13: own warehouses only). */
  const product = () => inside(async () => {
    const db = database.client
    const sku = `TEST-SKU-G8-${randomUUID().slice(0, 8)}`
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
  const layers = (productId: string) => inside(() => database.client.stockCostLayer.findMany({ where: { productId }, select: { unitsReceived: true, unitCost: true, stockMovementId: true } as never }))

  beforeAll(async () => {
    database = await formulaDatabase()
    await inside(async () => {
      const db = database.client
      const fbaWarehouseId = (await db.warehouse.create({ data: { code: 'TEST-G8-FBA-WH', name: 'Amazon FBA (test)' } as never })).id
      loc.wh = (await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-G8-WH', name: 'Test warehouse' } })).id
      loc.wh2 = (await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-G8-WH2', name: 'Second warehouse' } })).id
      loc.fba = (await db.stockLocation.create({ data: { type: 'AMAZON_FBA', code: 'TEST-G8-FBA', name: 'Amazon FBA', warehouseId: fbaWarehouseId } as never })).id
      loc.shop = (await db.stockLocation.create({ data: { type: 'SHOPIFY_LOCATION', code: 'TEST-G8-SHOP', name: 'Shopify shop' } })).id
    })
    stockImport = await import('./stock-import.service.js')
  }, 180_000)

  afterAll(async () => {
    await database?.close()
  })


  const sellOne = (productId: string) => inside(() => database.client.stockLevel.updateMany({ where: { productId, locationId: loc.wh }, data: { quantity: 9, available: 9 } }))

  it('the on-hand moved since the preview: every SET row of the product is refused, nothing moves; another product applies', async () => {
    const moved = await product()
    const still = await product()
    await sellOne(moved.id)
    const result = await inside(() => stockImport.applyImport({
      rows: [row(moved, 15, { currentWarehouseQty: 10 }), row(moved, 12, { currentWarehouseQty: 10 }), row(still, 4, { currentWarehouseQty: 10 })],
      locationCode: 'TEST-G8-WH', mode: 'SET', target: 'WAREHOUSE', checkPreviewBase: true,
    }))
    expect(result.succeeded).toBe(1)
    expect(result.failed).toBe(2)
    const errors = (result as any).results.filter((r: any) => r.error).map((r: any) => r.error)
    expect(errors).toEqual([
      expect.stringMatching(/^CHANGED_SINCE_PREVIEW: on hand is 9 now, the preview saw 10/),
      expect.stringMatching(/^CHANGED_SINCE_PREVIEW: on hand is 9 now, the preview saw 10/),
    ])
    expect(await at(moved.id, loc.wh)).toBe(9)
    expect(await movements(moved.id)).toEqual([])
    expect(await at(still.id, loc.wh)).toBe(4)
  }, 60_000)

  it('the on-hand is what the preview saw: the SET applies', async () => {
    const p = await product()
    const result = await inside(() => stockImport.applyImport({ rows: [row(p, 15, { currentWarehouseQty: 10 })], locationCode: 'TEST-G8-WH', mode: 'SET', target: 'WAREHOUSE', checkPreviewBase: true }))
    expect(result.succeeded).toBe(1)
    expect(await at(p.id, loc.wh)).toBe(15)
  }, 60_000)

  it('without the check (revert, scripts) the old SET behaviour stays', async () => {
    const p = await product()
    await sellOne(p.id)
    const result = await inside(() => stockImport.applyImport({ rows: [row(p, 15, { currentWarehouseQty: 10 })], locationCode: 'TEST-G8-WH', mode: 'SET', target: 'WAREHOUSE' }))
    expect(result.succeeded).toBe(1)
    expect(await at(p.id, loc.wh)).toBe(15)
  }, 60_000)

  it('ADJUST is never refused: it adds to whatever is there now', async () => {
    const p = await product()
    await sellOne(p.id)
    const result = await inside(() => stockImport.applyImport({ rows: [row(p, 2, { currentWarehouseQty: 10 })], locationCode: 'TEST-G8-WH', mode: 'ADJUST', target: 'WAREHOUSE', checkPreviewBase: true }))
    expect(result.succeeded).toBe(1)
    expect(await at(p.id, loc.wh)).toBe(11)
  }, 60_000)
})
