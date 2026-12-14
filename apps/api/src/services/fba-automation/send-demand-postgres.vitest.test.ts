/**
 * FBA v3 FB-8 — `readSendDemandFacts` on a REAL PostgreSQL through the workspace-scoped client: the forecast groupBy
 * (Σ units, days covered, oldest generatedAt; HOLT_WINTERS_V1 only; the pool's markets only), the OOS days (stockout
 * events at the pool or product-wide + sales rows flagged out of stock, distinct days), the FBA/FBM split from Amazon
 * order lines (cancelled orders and other pools' markets left out), the category season for SKUs without a fresh
 * forecast, and another business's rows never counted. Then `sendDemandBasis` joins it into the basis.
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
const OTHER_WS = `sd-other-${randomUUID().slice(0, 8)}`
const DAY = 86_400_000
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const inBusiness = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: WS, actorUserId: null, membershipId: null, roleKeys: [] }, work)

describe.skipIf(!serverUrl)(`FB-8 send demand facts on real PostgreSQL (needs ${CONCURRENT_PG_ENV})`, () => {
  let svc: typeof import('./send-demand.service.js')
  // Dates go in as UTC ISO text: the columns are timestamp without time zone, read by Prisma as UTC (pg's Date would
  // write the Mac's local time).
  const q = async (sql: string, params: unknown[] = []) =>
    (await database.pool.query(sql, params.map((p) => (p instanceof Date ? p.toISOString() : p)))).rows

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 4 })
    svc = await import('./send-demand.service.js')
  }, 180_000)

  afterAll(async () => {
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  it('reads forecast, OOS days, FBA/FBM split and season in batched queries; the basis follows', async () => {
    const tag = randomUUID().slice(0, 8)
    const now = new Date()
    const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
    const since = new Date(now.getTime() - 30 * DAY)
    const dayAgo = (n: number) => new Date(today.getTime() - n * DAY).toISOString().slice(0, 10)
    const dayAhead = (n: number) => new Date(today.getTime() + n * DAY).toISOString().slice(0, 10)

    const pool = `loc-fba-${tag}`
    const other = `loc-wh-${tag}`
    const fresh = { id: `p-fresh-${tag}`, sku: `SD-FRESH-${tag}` } // fresh forecast IT+DE, FBA/FBM split
    const stale = { id: `p-stale-${tag}`, sku: `SD-STALE-${tag}` } // stale forecast, OOS days, season curve
    await q(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1,$1,'active','test',$1,now()) ON CONFLICT DO NOTHING`, [OTHER_WS])
    await q(`INSERT INTO "StockLocation" (id, "workspaceId", type, code, name, "updatedAt") VALUES ($1,$2,'AMAZON_FBA',$3,$3,now()), ($4,$2,'WAREHOUSE',$5,$5,now())`, [pool, WS, `FBA-${tag}`, other, `WH-${tag}`])
    for (const p of [fresh, stale]) {
      await q(`INSERT INTO "Product" (id, "workspaceId", sku, name, "basePrice", "totalStock", "productType", "updatedAt") VALUES ($1,$2,$3,$3,10,0,$4,now())`, [p.id, WS, p.sku, `JACKET-${tag}`])
    }

    // Forecasts: fresh (1 h old) for IT and DE over 51 days, 2 a day IT, 1 a day DE; a challenger model and UK (another
    // pool) never counted. Stale (3 d old) for the other SKU. Another business's rows never counted.
    const fc = (ws: string, sku: string, market: string, n: number, units: number, generatedAt: Date, model = 'HOLT_WINTERS_V1') =>
      q(`INSERT INTO "ReplenishmentForecast" (id, "workspaceId", sku, channel, marketplace, "horizonDay", "forecastUnits", model, "generatedAt") VALUES ($1,$2,$3,'AMAZON',$4,$5::date,$6,$7,$8)`,
        [randomUUID(), ws, sku, market, dayAhead(n), units, model, generatedAt])
    const hourAgo = new Date(now.getTime() - 60 * 60 * 1000)
    const threeDaysAgo = new Date(now.getTime() - 3 * DAY)
    for (let n = 0; n < 60; n++) {
      await fc(WS, fresh.sku, 'IT', n, 2, hourAgo)
      await fc(WS, fresh.sku, 'DE', n, 1, hourAgo)
      await fc(WS, fresh.sku, 'IT', n, 50, hourAgo, 'CHALLENGER_V2')
      await fc(WS, fresh.sku, 'UK', n, 50, hourAgo)
      await fc(OTHER_WS, fresh.sku, 'IT', n, 50, hourAgo)
      await fc(WS, stale.sku, 'IT', n, 4, threeDaysAgo)
    }

    // OOS: an event at the pool 5..3 days ago (3 days), a product-wide open event from 1 day ago (2 days: yesterday,
    // today), an event at another warehouse (never counted), a sales row flagged out of stock 3 days ago (already
    // counted) and 10 days ago (+1) → 6 days. Another business's event never counted.
    const ev = (ws: string, productId: string, sku: string, loc: string | null, start: Date, end: Date | null) =>
      q(`INSERT INTO "StockoutEvent" (id, "workspaceId", "productId", sku, "locationId", "startedAt", "endedAt", "detectedBy", "velocityAtStart") VALUES ($1,$2,$3,$4,$5,$6,$7,'cron',1)`,
        [randomUUID(), ws, productId, sku, loc, start, end])
    await ev(WS, stale.id, stale.sku, pool, new Date(today.getTime() - 5 * DAY + 3600_000), new Date(today.getTime() - 3 * DAY + 3600_000))
    await ev(WS, stale.id, stale.sku, null, new Date(today.getTime() - 1 * DAY + 3600_000), null)
    await ev(WS, stale.id, stale.sku, other, new Date(today.getTime() - 20 * DAY), new Date(today.getTime() - 15 * DAY))
    const sale = (ws: string, sku: string, channel: string, market: string, back: number, units: number, oos: boolean) =>
      q(`INSERT INTO "DailySalesAggregate" (id, "workspaceId", sku, channel, marketplace, day, "unitsSold", "isStockOut", "updatedAt") VALUES ($1,$2,$3,$4,$5,$6::date,$7,$8,now())`,
        [randomUUID(), ws, sku, channel, market, dayAgo(back), units, oos])
    await sale(WS, stale.sku, 'AMAZON', 'IT', 3, 0, true)
    await sale(WS, stale.sku, 'AMAZON', 'IT', 10, 0, true)
    await sale(WS, stale.sku, 'EBAY', 'IT', 12, 0, true) // not Amazon: not counted

    // Split: fresh sells IT 6 FBA + 4 FBM (AFN/MFN spelling too), DE 5 FBA; a cancelled FBM order, an UK FBM order and
    // an order older than the window are left out.
    const order = async (market: string, method: string, qty: number, opts: { status?: string; at?: Date; ws?: string } = {}) => {
      const id = randomUUID()
      await q(`INSERT INTO "Order" (id, "workspaceId", channel, "channelOrderId", marketplace, status, "totalPrice", "customerName", "customerEmail", "shippingAddress", "fulfillmentMethod", "purchaseDate", "updatedAt")
        VALUES ($1,$2,'AMAZON',$3,$4,$5,10,'x','x@example.test','{}'::jsonb,$6,$7,now())`,
        [id, opts.ws ?? WS, `SD-${id}`, market, opts.status ?? 'SHIPPED', method, opts.at ?? new Date(now.getTime() - 2 * DAY)])
      await q(`INSERT INTO "OrderItem" (id, "workspaceId", "orderId", sku, quantity, price, "updatedAt") VALUES ($1,$2,$3,$4,$5,10,now())`, [randomUUID(), opts.ws ?? WS, id, fresh.sku, qty])
    }
    await order('IT', 'FBA', 4)
    await order('IT', 'AFN', 2)
    await order('IT', 'FBM', 3)
    await order('IT', 'MFN', 1)
    await order('DE', 'FBA', 5)
    await order('IT', 'FBM', 50, { status: 'CANCELLED' })
    await order('UK', 'FBM', 50)
    await order('IT', 'FBM', 50, { at: new Date(now.getTime() - 40 * DAY) })
    await order('IT', 'FBM', 50, { ws: OTHER_WS })

    const seasonalIndex = vi.fn(async () => new Map([[`JACKET-${tag}`, new Array(12).fill(1).map((_, i) => (i === today.getUTCMonth() ? 1 : 1.2))]]))
    const scope = {
      products: [fresh, stale], poolLocationId: pool, poolMarkets: ['IT', 'DE', 'FR'], since, windowDays: 30, coverTargetDays: 51, now,
    }
    const facts = await inBusiness(() => svc.readSendDemandFacts(scope, database.client as never, { seasonalIndex }))

    expect(facts.forecast.get(fresh.sku)?.get('IT')).toMatchObject({ units: 102, daysCovered: 51 })
    expect(facts.forecast.get(fresh.sku)?.get('DE')).toMatchObject({ units: 51, daysCovered: 51 })
    expect(facts.forecast.get(fresh.sku)?.has('UK')).toBe(false)
    expect(facts.forecast.get(stale.sku)?.get('IT')?.generatedAt.getTime()).toBe(threeDaysAgo.getTime())
    expect(facts.oosDays.get(stale.id)).toBe(6)
    expect(facts.oosDays.has(fresh.id)).toBe(false)
    expect(facts.split.get(fresh.sku)?.get('IT')).toEqual({ fba: 6, fbm: 4 })
    expect(facts.split.get(fresh.sku)?.get('DE')).toEqual({ fba: 5, fbm: 0 })
    expect(facts.split.get(fresh.sku)?.has('UK')).toBe(false)
    // Season only for the SKU without a fresh forecast; the index is read once.
    expect(seasonalIndex).toHaveBeenCalledTimes(1)
    expect(facts.season.has(stale.sku)).toBe(true)
    expect(facts.season.has(fresh.sku)).toBe(false)

    // The basis: fresh → FORECAST 3 a day. IT sold 10 on Amazon, 4 FBM → 60 % FBA → 2 × 0.6 + 1 = 2.2 FBA a day.
    const freshBasis = svc.sendDemandBasis({ productId: fresh.id, sku: fresh.sku, trailingByMarket: new Map([['IT', 10], ['DE', 5]]), facts, windowDays: 30, coverTargetDays: 51, now })
    expect(freshBasis).toMatchObject({ method: 'FORECAST', forecastState: 'FRESH', dailyDemand: 3, fbaDailyDemand: 2.2, fbaShareFrom: 'ORDERS' })
    // Stale → SEASON_AVG (or AVG when the window and target months weigh the same): 48 units ÷ (30 − 6) = 2 a day.
    const staleBasis = svc.sendDemandBasis({ productId: stale.id, sku: stale.sku, trailingByMarket: new Map([['IT', 48]]), facts, windowDays: 30, coverTargetDays: 51, now })
    expect(staleBasis).toMatchObject({ forecastState: 'STALE', oosDaysCorrected: 6, trailingDaily: 2 })
    expect(['SEASON_AVG', 'AVG']).toContain(staleBasis.method)
  }, 120_000)
})
