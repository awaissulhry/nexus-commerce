/**
 * Slow movers on a REAL PostgreSQL: where the unit cost comes from, what "not known" does to the numbers, and that the
 * limit cuts the asked rows only (never a slow mover behind richer products that do move).
 *
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (a throwaway local PostgreSQL); SKIPS without it.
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

const WS = 'nexus_legacy_workspace'
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED

describe.skipIf(!serverUrl)(`slow movers on real PostgreSQL (needs ${CONCURRENT_PG_ENV})`, () => {
  let service: typeof import('./slow-movers.service.js')
  const place = randomUUID()
  const q = async (sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows
  const read = (o: Partial<Parameters<typeof service.readSlowMovers>[0]> = {}) =>
    withWorkspace({ workspaceId: WS, actorUserId: null, membershipId: null, roleKeys: [] }, () => service.readSlowMovers({ bucket: 'ALL', limit: 100, ...o }))
  const bySku = (a: Awaited<ReturnType<typeof read>>) => new Map(a.rows.map((r) => [r.sku, r]))

  /** `days` since the last movement; null = never moved. `suggestion` = the unit cost on an ACTIVE suggestion. */
  const product = async (sku: string, o: { units?: number; days?: number | null; average?: number; price?: string; suggestion?: number }) => {
    const id = randomUUID()
    await q(`INSERT INTO "Product" (id,"workspaceId",sku,name,"basePrice","totalStock","weightedAvgCostCents","costPrice",status,"updatedAt") VALUES ($1,$2,$3,$3,10,$4,$5,$6,'ACTIVE',now())`,
      [id, WS, sku, o.units ?? 2, o.average ?? null, o.price ?? null])
    if (o.days != null) await q(`INSERT INTO "StockMovement" (id,"workspaceId","productId",change,"balanceAfter",reason,"locationId","createdAt") VALUES ($1,$2,$3,1,1,'MANUAL_ADJUSTMENT',$5,now() - make_interval(days => $4))`, [randomUUID(), WS, id, o.days, place])
    if (o.suggestion != null) {
      await q(`INSERT INTO "ReplenishmentRecommendation" (id,"workspaceId","productId",sku,status,velocity,"velocitySource","leadTimeDays","leadTimeSource","safetyDays","totalAvailable","inboundWithinLeadTime","effectiveStock","reorderPoint","reorderQuantity",urgency,"needsReorder","unitCostCents")
               VALUES ($1,$2,$3,$4,'ACTIVE',0,'TRAILING_VELOCITY',14,'FALLBACK',7,2,0,2,0,0,'LOW',false,$5)`, [randomUUID(), WS, id, sku, o.suggestion])
    }
  }

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 4 })
    service = await import('./slow-movers.service.js')
    await q(`INSERT INTO "StockLocation" (id,"workspaceId",type,code,name,"updatedAt") VALUES ($1,$2,'WAREHOUSE','SLOW-MAIN','Main',now())`, [place, WS])
    await product('PRICE', { days: 200, price: '98.00', average: 12000 })
    await product('PRICE-AND-SUGGESTION', { days: 200, price: '98.00', average: 12000, suggestion: 15000 })
    await product('AVERAGE-ONLY', { days: 120, average: 2555 })
    await product('SUGGESTION-ONLY', { days: null, suggestion: 1500 })
    await product('NO-COST', { days: 300, units: 7, price: '0.00', average: 0, suggestion: 0 })
    await product('ZERO-PRICE', { days: 130, price: '0.00', average: 1200 })
    // Rich products that move: they must never push a slow mover out of the list.
    for (let i = 0; i < 12; i++) await product(`MOVES-${i}`, { days: 1, units: 100, average: 50000 })
  }, 180_000)
  afterAll(async () => {
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  })

  it('no suggestion: the product\'s cost price (the value on Overview and Valuation), else its average cost', async () => {
    const rows = bySku(await read())
    expect(rows.get('PRICE')).toMatchObject({ unitCostCents: 9800, capitalTiedUpCents: 19600 })
    expect(rows.get('ZERO-PRICE'), 'a cost of 0 is not a cost').toMatchObject({ unitCostCents: 1200, capitalTiedUpCents: 2400 })
    expect(rows.get('AVERAGE-ONLY')).toMatchObject({ unitCostCents: 2555, capitalTiedUpCents: 5110 })
  })

  it('a suggestion with another cost: the same value as Overview\'s row; it is the last fall back', async () => {
    const rows = bySku(await read())
    expect(rows.get('PRICE-AND-SUGGESTION')).toMatchObject({ unitCostCents: 9800, capitalTiedUpCents: 19600 })
    expect(rows.get('SUGGESTION-ONLY')).toMatchObject({ unitCostCents: 1500, capitalTiedUpCents: 3000, bucket: 'DORMANT' })
  })

  it('no cost at all: not known, never 0, and the totals count it', async () => {
    const a = await read({ bucket: 'DORMANT' })
    expect(bySku(a).get('NO-COST')).toMatchObject({ unitCostCents: null, capitalTiedUpCents: null })
    expect(a.totals).toMatchObject({ rows: 4, totalUnits: 13, totalCapitalTiedUpCents: 19600 + 19600 + 3000, withoutCost: 1 })
    const dear = await read({ bucket: 'DORMANT', minCapitalCents: 19000 })
    expect(dear.rows.map((r) => r.sku).sort()).toEqual(['PRICE', 'PRICE-AND-SUGGESTION'])
  })

  it('more products than the limit: the bucket and the days are applied first, and the totals count every match', async () => {
    const dormant = await read({ bucket: 'DORMANT', limit: 4 })
    expect(dormant.rows.map((r) => r.sku).sort()).toEqual(['NO-COST', 'PRICE', 'PRICE-AND-SUGGESTION', 'SUGGESTION-ONLY'])
    const still = await read({ minDays: 30, limit: 5 })
    expect(still.rows).toHaveLength(5)
    expect(still.rows.every((r) => r.daysSinceLastMovement == null || r.daysSinceLastMovement >= 30)).toBe(true)
    expect(still.totals.allUnits, 'every own unit, moved or not').toBe(1217)
    const cut = await read({ bucket: 'DORMANT', limit: 1 })
    expect(cut.rows).toHaveLength(1)
    expect(cut.totals).toMatchObject({ rows: 4, withoutCost: 1 })
  })

  it('nothing matches: empty rows and zero totals, not an error', async () => {
    const none = await read({ minDays: 5000, bucket: 'SLOW' })
    expect(none).toMatchObject({ rows: [], totals: { rows: 0, totalUnits: 0, totalCapitalTiedUpCents: 0, withoutCost: 0 } })
  })
})
