/**
 * Replenishment rules engine, PR 1 — the product facts' raw DailySalesAggregate query
 * (`sku = ANY(${skus}::text[])`, FILTER windows, MIN(day)) on a REAL PostgreSQL, through the
 * workspace-scoped client: velocityTrend and daysOfHistory per SKU, summed over channels, and
 * another business's rows never counted.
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

const WS = 'nexus_legacy_workspace'
const OTHER_WS = `rcf-other-${randomUUID().slice(0, 8)}`
const DAY = 86_400_000
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const inBusiness = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: WS, actorUserId: null, membershipId: null, roleKeys: [] }, work)

describe.skipIf(!serverUrl)(`rule context product facts on real PostgreSQL (needs ${CONCURRENT_PG_ENV})`, () => {
  let facts: typeof import('./rule-context-facts.service.js')
  const q = async (sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows

  const today = new Date()
  today.setUTCHours(0, 0, 0, 0)
  const dayAgo = (n: number) => new Date(today.getTime() - n * DAY).toISOString().slice(0, 10)
  const sale = (ws: string, sku: string, channel: string, daysBack: number, units: number) =>
    q(`INSERT INTO "DailySalesAggregate" (id, "workspaceId", sku, channel, marketplace, day, "unitsSold", "updatedAt") VALUES ($1,$2,$3,$4,'IT',$5::date,$6,now())`,
      [randomUUID(), ws, sku, channel, dayAgo(daysBack), units])

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 4 })
    facts = await import('./rule-context-facts.service.js')
  }, 180_000)

  afterAll(async () => {
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  it('velocityTrend (7 d vs 30 d, summed over channels) and daysOfHistory (first day with sales)', async () => {
    const tag = randomUUID().slice(0, 8)
    const falling = `RCF-FALL-${tag}`
    const rising = `RCF-RISE-${tag}`
    const quiet = `RCF-QUIET-${tag}`
    const none = `RCF-NONE-${tag}`
    // falling: 7 units in the last 7 days, 60 in 30 days (split over two channels) → 1/day vs 2/day = -0.5.
    await sale(WS, falling, 'AMAZON', 2, 7)
    await sale(WS, falling, 'AMAZON', 20, 30)
    await sale(WS, falling, 'EBAY', 25, 23)
    // A zero day older than the first sale does not count as history; the first sale is 200 days ago.
    await sale(WS, falling, 'AMAZON', 300, 0)
    await sale(WS, falling, 'AMAZON', 200, 4)
    // rising: 14 in 7 days, 30 in 30 days → 2/day vs 1/day = +1.
    await sale(WS, rising, 'AMAZON', 1, 14)
    await sale(WS, rising, 'AMAZON', 15, 16)
    // quiet: sales only 100 days ago → no 30-day sales, trend unknown, history 100.
    await sale(WS, quiet, 'AMAZON', 100, 3)
    // Another business's rows for the same SKU are never counted.
    await q(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1,$1,'active','test',$1,now()) ON CONFLICT DO NOTHING`, [OTHER_WS])
    await sale(OTHER_WS, rising, 'AMAZON', 1, 1000)

    const products = [falling, rising, quiet, none].map((sku) => ({ id: `p-${sku}`, sku }))
    const out = await inBusiness(() => facts.loadProductFacts(products))

    expect(out.get(`p-${falling}`)).toEqual({ velocityTrend: -0.5, daysOfHistory: 200 })
    expect(out.get(`p-${rising}`)).toEqual({ velocityTrend: 1, daysOfHistory: 15 })
    expect(out.get(`p-${quiet}`)).toEqual({ velocityTrend: undefined, daysOfHistory: 100 })
    expect(out.get(`p-${none}`)).toEqual({ velocityTrend: undefined, daysOfHistory: undefined })
  }, 60_000)
})
