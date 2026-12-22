/**
 * ISR v2 RP-1a (B4) — the replenishment draft on a REAL multi-connection PostgreSQL: five "Draft PO" presses for one
 * supplier at the same moment (no Idempotency-Key) make ONE draft with the line once. The per-supplier advisory lock
 * queues them; the first commits the draft, the others find the product on it and change nothing. "Raise 1 → 22" pressed
 * five times at once sets the line once (22, never 43), and a raise racing the send of the same PO never changes a sent
 * order.
 *
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (a throwaway Docker PostgreSQL); SKIPS without it.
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
const published = vi.hoisted(() => [] as Array<{ type: string; poId: string }>)
vi.mock('../po-events.service.js', () => ({ publishPoEvent: vi.fn((e: { type: string; poId: string }) => { published.push(e) }) }))

const WS = 'nexus_legacy_workspace'
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const inBusiness = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: WS, actorUserId: null, membershipId: null, roleKeys: [] }, work)

describe.skipIf(!serverUrl)(`replenishment draft — one draft per supplier (needs ${CONCURRENT_PG_ENV})`, () => {
  let service: typeof import('./draft-po.service.js')
  const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows as T[]

  /** Two products with one preferred supplier at 12.00 EUR. */
  const fixture = async () => {
    const supplierId = randomUUID()
    await q(`INSERT INTO "Supplier" (id, "workspaceId", name, "defaultCurrency", "updatedAt") VALUES ($1,$2,'Supplier R','EUR',now())`, [supplierId, WS])
    const productIds: string[] = []
    for (let i = 0; i < 2; i++) {
      const productId = randomUUID()
      productIds.push(productId)
      await q(`INSERT INTO "Product" (id, "workspaceId", sku, name, "basePrice", "totalStock", "updatedAt") VALUES ($1,$2,$3,'Jacket',10,0,now())`, [productId, WS, `RP1-${productId.slice(0, 8)}`])
      await q(`INSERT INTO "SupplierProduct" (id, "workspaceId", "supplierId", "productId", "costCents", "currencyCode", "updatedAt") VALUES ($1,$2,$3,$4,1200,'EUR',now())`, [randomUUID(), WS, supplierId, productId])
      await q(`INSERT INTO "ReplenishmentRule" (id, "workspaceId", "productId", "preferredSupplierId", "updatedAt") VALUES ($1,$2,$3,$4,now())`, [randomUUID(), WS, productId, supplierId])
    }
    return { supplierId, productIds }
  }
  const draftsOf = (supplierId: string) => q<{ id: string; status: string; totalCents: number; lines: number; units: number }>(
    `SELECT po.id, po.status, po."totalCents", count(i.id)::int AS lines, coalesce(sum(i."quantityOrdered"),0)::int AS units
       FROM "PurchaseOrder" po LEFT JOIN "PurchaseOrderItem" i ON i."purchaseOrderId" = po.id
      WHERE po."supplierId" = $1 GROUP BY po.id`, [supplierId])

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 16 })
    service = await import('./draft-po.service.js')
  }, 180_000)

  afterAll(async () => {
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  it('RACE — five presses at once for one supplier make one DRAFT with the line once', async () => {
    const f = await fixture()
    published.length = 0
    const results = await Promise.all(Array.from({ length: 5 }, () =>
      inBusiness(() => service.draftPurchaseOrders({ items: [{ productId: f.productIds[0]!, quantity: 10 }], actor: 'user-pg' }))))
    const drafts = await draftsOf(f.supplierId)
    expect(drafts).toEqual([expect.objectContaining({ status: 'DRAFT', totalCents: 12_000, lines: 1, units: 10 })])
    expect(results.filter((r) => r.createdPos.length === 1)).toHaveLength(1)
    expect(results.filter((r) => r.skipped[0]?.reason === 'ALREADY_ON_DRAFT')).toHaveLength(4)
    expect(published.filter((e) => e.type === 'po.created')).toHaveLength(1)
  }, 60_000)

  it('a later press for another product of that supplier adds a line to the same draft', async () => {
    const f = await fixture()
    await inBusiness(() => service.draftPurchaseOrders({ items: [{ productId: f.productIds[0]!, quantity: 10 }], actor: null }))
    const r = await inBusiness(() => service.draftPurchaseOrders({ items: [{ productId: f.productIds[1]!, quantity: 5 }], actor: null }))
    expect(r.createdPos[0]).toMatchObject({ addedToExisting: true, itemCount: 2 })
    expect(await draftsOf(f.supplierId)).toEqual([expect.objectContaining({ totalCents: 18_000, lines: 2, units: 15 })])
  }, 60_000)

  it('RACE — five "Raise 1 → 22" presses at once set the line to 22 once, on the one draft', async () => {
    const f = await fixture()
    const productId = f.productIds[0]!
    const first = await inBusiness(() => service.draftPurchaseOrders({ items: [{ productId, quantity: 1 }], actor: null }))
    const raisePoId = first.createdPos[0]!.id
    published.length = 0
    const results = await Promise.all(Array.from({ length: 5 }, (_, i) =>
      inBusiness(() => service.draftPurchaseOrders({ items: [{ productId, quantity: 22, raisePoId }], actor: `user-${i}` }))))
    expect(await draftsOf(f.supplierId)).toEqual([expect.objectContaining({ id: raisePoId, status: 'DRAFT', totalCents: 22 * 1200, lines: 1, units: 22 })])
    expect(results.flatMap((r) => r.raised)).toEqual([expect.objectContaining({ from: 1, to: 22 })])
    expect(results.filter((r) => r.skipped[0]?.reason === 'ALREADY_ON_DRAFT')).toHaveLength(4)
    expect(published).toEqual([expect.objectContaining({ type: 'po.updated', poId: raisePoId })])
    expect(await q(`SELECT version FROM "PurchaseOrder" WHERE id = $1`, [raisePoId])).toEqual([{ version: 2 }])
  }, 60_000)

  it('RACE — a raise that waits for the send of the same PO does not change the sent order', async () => {
    const f = await fixture()
    const productId = f.productIds[0]!
    const first = await inBusiness(() => service.draftPurchaseOrders({ items: [{ productId, quantity: 1 }], actor: null }))
    const raisePoId = first.createdPos[0]!.id
    const send = await database.pool.connect()
    try {
      await send.query('BEGIN')
      await send.query(`UPDATE "PurchaseOrder" SET status = 'SUBMITTED', version = version + 1 WHERE id = $1`, [raisePoId])
      const raising = inBusiness(() => service.draftPurchaseOrders({ items: [{ productId, quantity: 22, raisePoId }], actor: null }))
      await expect.poll(async () => (await q<{ n: number }>(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE '%FOR UPDATE%'`))[0]!.n, { timeout: 10_000 }).toBeGreaterThan(0)
      await send.query('COMMIT')
      expect((await raising).skipped).toEqual([expect.objectContaining({ productId, reason: 'DRAFT_CHANGED' })])
    } finally {
      send.release()
    }
    expect(await draftsOf(f.supplierId)).toEqual([expect.objectContaining({ status: 'SUBMITTED', totalCents: 1200, units: 1 })])
  }, 60_000)
})
