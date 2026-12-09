/**
 * Stock breach #13 — two applies of the same counted item at the same moment book once, on a REAL multi-connection
 * PostgreSQL.
 *
 * reconcileItem claims the item COUNTED → RECONCILED by a compare-and-swap in the transaction that books the movement
 * (counted − live on hand, under the product stock lock). The second apply waits on the item row, then matches nothing
 * and is refused (CycleCountConflictError, 409). A sale racing the apply is never booked twice: whichever comes
 * first, the shelf ends at counted minus the sales that landed after the apply, and the ledger adds up.
 *
 * 🔴 Needs a MULTI-CONNECTION PostgreSQL (NEXUS_TEST_CONCURRENT_PG_URL; scripts/run-real-postgres-tests.mjs supplies
 * one). PGlite serialises every transaction, so nothing could race there. Without a server the suite SKIPS with that
 * reason; it never pretends to have measured anything.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../db.js', () => ({
  default: new Proxy({} as Record<string, unknown>, {
    get: (_t, property) => (database.client as unknown as Record<string, unknown>)[property as string],
  }),
}))
// Post-commit BullMQ adds must not reach a real Redis (a local .env may name the shared one).
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []) }
  return {
    addJobSafely: vi.fn(async () => undefined),
    outboundSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, channelSyncQueue: queue, bulkJobQueue: queue,
    redis: { connection: null },
  }
})

const WS = 'nexus_legacy_workspace'
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const inBusiness = <T>(work: () => Promise<T>) =>
  withWorkspace({ workspaceId: WS, actorUserId: null, membershipId: null, roleKeys: [] }, work)

describe.skipIf(!serverUrl)(`Stock breach #13 — a count applied once under concurrency (needs ${CONCURRENT_PG_ENV})`, () => {
  let movement: typeof import('../stock-movement.service.js')
  let cycleCount: typeof import('../cycle-count.service.js')
  let location = ''

  const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
    (await database.pool.query(sql, params)).rows as T[]

  /** A product with `onHand` at the warehouse and one COUNTED item of an IN_PROGRESS count: snapshot `onHand`, counted `counted`. */
  const seed = async (onHand: number, counted: number) => {
    const productId = randomUUID()
    const sku = `TEST-SKU-B13R-${productId.slice(0, 8)}`
    await q(`INSERT INTO "Product" (id, "workspaceId", sku, name, "basePrice", "totalStock", "updatedAt") VALUES ($1,$2,$3,$3,10,$4,now())`, [productId, WS, sku, onHand])
    await q(`INSERT INTO "StockLevel" (id, "workspaceId", "locationId", "productId", quantity, reserved, available, "lastUpdatedAt") VALUES ($1,$2,$3,$4,$5,0,$5,now())`, [randomUUID(), WS, location, productId, onHand])
    const countId = randomUUID()
    await q(`INSERT INTO "CycleCount" (id, "workspaceId", "locationId", status, "updatedAt") VALUES ($1,$2,$3,'IN_PROGRESS',now())`, [countId, WS, location])
    const itemId = randomUUID()
    await q(`INSERT INTO "CycleCountItem" (id, "workspaceId", "cycleCountId", "productId", sku, "expectedQuantity", "countedQuantity", status, "updatedAt") VALUES ($1,$2,$3,$4,$5,$6,$7,'COUNTED',now())`, [itemId, WS, countId, productId, sku, onHand, counted])
    return { productId, itemId }
  }

  /** ONE statement: on hand, totalStock, units sold, the count's booked change and its number of movements, the item's status. */
  const snapshot = async (productId: string, itemId: string) => {
    const [row] = await q<{ onHand: number; totalStock: number; sold: number; counted: number; countMoves: number; status: string }>(
      `SELECT (SELECT quantity FROM "StockLevel" WHERE "productId" = $1 AND "locationId" = $2)::int AS "onHand",
              (SELECT "totalStock" FROM "Product" WHERE id = $1)::int AS "totalStock",
              (SELECT COALESCE(SUM(-change), 0) FROM "StockMovement" WHERE "productId" = $1 AND reason = 'ORDER_PLACED')::int AS sold,
              (SELECT COALESCE(SUM(change), 0) FROM "StockMovement" WHERE "productId" = $1 AND reason = 'INVENTORY_COUNT')::int AS counted,
              (SELECT count(*) FROM "StockMovement" WHERE "productId" = $1 AND reason = 'INVENTORY_COUNT')::int AS "countMoves",
              (SELECT status::text FROM "CycleCountItem" WHERE id = $3) AS status`,
      [productId, location, itemId],
    )
    return row
  }

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 24 })
    // Deployed databases carry these; schema.prisma cannot express them (as stock-concurrency.vitest.test.ts does).
    await q(`ALTER TABLE "StockLevel" ADD CONSTRAINT "StockLevel_available_invariant" CHECK ("available" = "quantity" - "reserved")`)
    await q(`ALTER TABLE "StockLevel" ADD CONSTRAINT "StockLevel_quantity_nonneg" CHECK ("quantity" >= 0)`)
    await q(`ALTER TABLE "StockLevel" ADD CONSTRAINT "StockLevel_reserved_nonneg" CHECK ("reserved" >= 0)`)
    await q(`CREATE UNIQUE INDEX "StockLevel_loc_prod_novar_unique" ON "StockLevel" ("workspaceId", "locationId", "productId") WHERE "variationId" IS NULL`)
    location = randomUUID()
    await q(`INSERT INTO "StockLocation" (id, "workspaceId", type, code, name, "updatedAt") VALUES ($1,$2,'WAREHOUSE','IT-MAIN','Main',now())`, [location, WS])
    movement = await import('../stock-movement.service.js')
    cycleCount = await import('../cycle-count.service.js')
  }, 180_000)

  afterAll(async () => {
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  const apply = (itemId: string) => inBusiness(() => cycleCount.reconcileItem({ itemId }))
  const sell = (productId: string) => inBusiness(() => movement.applyStockMovement({ productId, locationId: location, change: -1, reason: 'ORDER_PLACED' }))

  it('CONTROL — one apply then another, one after the other: the second is refused, the harness counts right', async () => {
    const { productId, itemId } = await seed(10, 7)
    await apply(itemId)
    await expect(apply(itemId)).rejects.toBeInstanceOf(cycleCount.CycleCountConflictError)
    expect(await snapshot(productId, itemId)).toEqual({ onHand: 7, totalStock: 7, sold: 0, counted: -3, countMoves: 1, status: 'RECONCILED' })
  }, 60_000)

  it('R1 — two applies of the same item at the same moment book once (5 rounds)', async () => {
    for (let round = 0; round < 5; round++) {
      const { productId, itemId } = await seed(10, 6)
      const results = await Promise.allSettled([apply(itemId), apply(itemId)])
      const won = results.filter((r) => r.status === 'fulfilled')
      const lost = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected')
      expect(won, `round ${round}`).toHaveLength(1)
      expect(lost, `round ${round}`).toHaveLength(1)
      expect(lost[0].reason).toBeInstanceOf(cycleCount.CycleCountConflictError)
      expect(await snapshot(productId, itemId), `round ${round}`).toEqual({ onHand: 6, totalStock: 6, sold: 0, counted: -4, countMoves: 1, status: 'RECONCILED' })
    }
  }, 120_000)

  it('R2 — an apply while 4 sales land: no sale is booked twice, the shelf ends at counted − the sales after the apply', async () => {
    const { productId, itemId } = await seed(20, 15)
    const sales = (async () => { for (let i = 0; i < 4; i++) await sell(productId) })()
    await Promise.all([sales, apply(itemId)])
    const after = await snapshot(productId, itemId)
    expect(after.sold).toBe(4)
    expect(after.countMoves).toBeLessThanOrEqual(1)
    expect(after.status).toBe('RECONCILED')
    // The ledger adds up: start − sold + the count's change = on hand.
    expect(20 - after.sold + after.counted).toBe(after.onHand)
    expect(after.totalStock).toBe(after.onHand)
    // counted is the truth at the apply: the sales that landed after it are the only units below 15.
    expect(after.onHand).toBeGreaterThanOrEqual(15 - 4)
    expect(after.onHand).toBeLessThanOrEqual(15)
    // The count's change is counted − on hand at its moment (20 − sales before), never counted − the snapshot plus a sale again.
    const salesBefore = after.counted + 5 // change = 15 − (20 − before) ⇒ before = change + 5
    expect(salesBefore).toBeGreaterThanOrEqual(0)
    expect(salesBefore).toBeLessThanOrEqual(4)
    expect(after.onHand).toBe(15 - (4 - salesBefore))
  }, 120_000)
})
