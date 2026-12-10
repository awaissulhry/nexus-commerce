/**
 * Replenishment rules engine, PR 2 — the `create_po` rule action on a REAL multi-connection PostgreSQL: one
 * recommendation, five runs at the same moment (two rules, two ticks…), one DRAFT purchase order. The claim is a guarded
 * update inside the transaction that creates the PO and sets `resultingPoId`; the runs that lose it make nothing.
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

describe.skipIf(!serverUrl)(`create_po — one draft per recommendation (needs ${CONCURRENT_PG_ENV})`, () => {
  let handler: typeof import('./automation-create-po.service.js')
  const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows as T[]

  /** A product with a preferred supplier at 12.00 EUR and one ACTIVE recommendation for 10 units. */
  const fixture = async () => {
    const productId = randomUUID()
    const supplierId = randomUUID()
    const recId = randomUUID()
    const sku = `CPO-${productId.slice(0, 8)}`
    await q(`INSERT INTO "Product" (id, "workspaceId", sku, name, "basePrice", "totalStock", "updatedAt") VALUES ($1,$2,$3,'Jacket',10,0,now())`, [productId, WS, sku])
    await q(`INSERT INTO "Supplier" (id, "workspaceId", name, "defaultCurrency", "updatedAt") VALUES ($1,$2,'Supplier A','EUR',now())`, [supplierId, WS])
    await q(`INSERT INTO "SupplierProduct" (id, "workspaceId", "supplierId", "productId", "costCents", "currencyCode", "updatedAt") VALUES ($1,$2,$3,$4,1200,'EUR',now())`, [randomUUID(), WS, supplierId, productId])
    await q(`INSERT INTO "ReplenishmentRule" (id, "workspaceId", "productId", "preferredSupplierId", "updatedAt") VALUES ($1,$2,$3,$4,now())`, [randomUUID(), WS, productId, supplierId])
    await q(`INSERT INTO "ReplenishmentRecommendation" (id, "workspaceId", "productId", sku, velocity, "velocitySource", "leadTimeDays", "leadTimeSource", "safetyDays", "totalAvailable", "inboundWithinLeadTime", "effectiveStock", "reorderPoint", "reorderQuantity", urgency, "needsReorder", "preferredSupplierId", "unitCostCents")
      VALUES ($1,$2,$3,$4,1,'TRAILING_VELOCITY',7,'FALLBACK',7,0,0,0,10,10,'CRITICAL',true,$5,1200)`, [recId, WS, productId, sku, supplierId])
    return { productId, supplierId, recId }
  }
  const posOf = (productId: string) => q<{ id: string; status: string; totalCents: number; poNumber: string; unitCostCents: number }>(
    `SELECT po.id, po.status, po."totalCents", po."poNumber", i."unitCostCents" FROM "PurchaseOrder" po JOIN "PurchaseOrderItem" i ON i."purchaseOrderId" = po.id WHERE i."productId" = $1`, [productId])

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 16 })
    handler = await import('./automation-create-po.service.js')
  }, 180_000)

  afterAll(async () => {
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  it('CONTROL — one run: one DRAFT at unit cost, linked to the recommendation, po.created published', async () => {
    const f = await fixture()
    published.length = 0
    const r = await inBusiness(() => handler.createPoAction({ type: 'create_po' }, { recommendation: { id: f.recId } }, { dryRun: false, ruleId: 'rule-pg' }))
    expect(r.ok).toBe(true)
    const pos = await posOf(f.productId)
    expect(pos).toHaveLength(1)
    expect(pos[0]).toMatchObject({ status: 'DRAFT', totalCents: 12_000, unitCostCents: 1200 })
    expect(pos[0]!.poNumber).toMatch(/^PO-\d{6}-/)
    const [rec] = await q<{ status: string; resultingPoId: string }>(`SELECT status, "resultingPoId" FROM "ReplenishmentRecommendation" WHERE id = $1`, [f.recId])
    expect(rec).toEqual({ status: 'ACTED', resultingPoId: pos[0]!.id })
    expect(published).toEqual([expect.objectContaining({ type: 'po.created', poId: pos[0]!.id })])
  }, 60_000)

  it('RACE — five runs on one recommendation at the same moment make exactly one DRAFT', async () => {
    const f = await fixture()
    published.length = 0
    const results = await Promise.all(Array.from({ length: 5 }, (_, i) =>
      inBusiness(() => handler.createPoAction({ type: 'create_po' }, { recommendation: { id: f.recId } }, { dryRun: false, ruleId: `rule-${i}` }))))
    const pos = await posOf(f.productId)
    expect(pos).toHaveLength(1)
    expect(pos[0]!.status).toBe('DRAFT')
    expect(results.every((r) => r.ok)).toBe(true)
    expect(results.filter((r) => !(r.output as { skipped?: boolean }).skipped)).toHaveLength(1)
    expect(published).toHaveLength(1)
    // A run after the race finds the PO and does nothing.
    const again = await inBusiness(() => handler.createPoAction({ type: 'create_po' }, { recommendation: { id: f.recId } }, { dryRun: false, ruleId: 'rule-late' }))
    expect(again.output).toMatchObject({ skipped: true })
    expect(await posOf(f.productId)).toHaveLength(1)
  }, 60_000)
})
