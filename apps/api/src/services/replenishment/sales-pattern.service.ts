/**
 * How a SKU sells, for Replenishment › Insights. Read only; no suggestion changes.
 *
 *   readSalesFalls()   GET …/replenishment/sales-falls — the SKUs that sell at most half as fast as before: the last 7 full days
 *                      against the 23 days before them, per SKU and market, with at least one piece a day before. One that has no
 *                      piece anywhere now says so: nobody could buy it.
 *   readSteadiness()   GET …/replenishment/steadiness — XYZ: how steady a SKU sells. CV = the standard deviation of its weekly
 *                      sales ÷ their mean, over the last 13 full weeks (the window of the ABC classes) and all channels.
 *                      X up to 0.5 · Y up to 1.0 · Z above. A SKU whose first sale is less than 8 weeks old has no class yet.
 *
 * Sales reach `DailySalesAggregate` once a night. Both reads end at the last day of which it has any sale: a night without that job
 * would else look like a fall of every SKU.
 */
import prisma from '../../db.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'

export const XYZ_WEEKS = 13
export const XYZ_MIN_WEEKS = 8
export const X_MAX = 0.5
export const Y_MAX = 1
const DAY = 86_400_000
const dayKey = (d: Date) => d.toISOString().slice(0, 10)
const back = (d: Date, days: number) => new Date(d.getTime() - days * DAY)

/** The last full day with a sale in this business; null = it never sold. */
export async function lastSoldDay(now: Date): Promise<Date | null> {
  const today = new Date(`${dayKey(now)}T00:00:00.000Z`)
  return (await prisma.dailySalesAggregate.aggregate({ where: { day: { lt: today }, unitsSold: { gt: 0 } }, _max: { day: true } }))._max.day
}

// ── Falls ────────────────────────────────────────────────────────────────────────────────────────────────────────

export const SALES_FALLS_MAX = 20
const FALL_MAX_RATIO = 0.5
const FALL_MIN_BEFORE = 1

export interface SalesFall { productId: string; sku: string; name: string; channel: string; marketplace: string; perDayNow: number; perDayBefore: number; /** Nothing lies in our warehouses or at Amazon now. */ out: boolean }
export interface SalesFallsAnswer { total: number; falls: SalesFall[]; /** The last day that is counted. */ upTo: string | null }

export async function readSalesFalls(now = new Date()): Promise<SalesFallsAnswer> {
  const last = await lastSoldDay(now)
  if (!last) return { total: 0, falls: [], upTo: null }
  const recent = dayKey(back(last, 6)), before = dayKey(back(last, 29)), end = dayKey(last)
  const rows = await prisma.$queryRaw<Array<{ sku: string; channel: string; marketplace: string; now: number; before: number }>>`
    SELECT sku, channel, marketplace,
      COALESCE(SUM("unitsSold") FILTER (WHERE day >= ${recent}::date), 0)::int AS now,
      COALESCE(SUM("unitsSold") FILTER (WHERE day < ${recent}::date), 0)::int AS before
    FROM "DailySalesAggregate"
    WHERE "workspaceId" = ${workspaceIdForQuery()} AND day >= ${before}::date AND day <= ${end}::date
    GROUP BY sku, channel, marketplace`
  const hits = rows.map((r) => ({ ...r, perDayNow: r.now / 7, perDayBefore: r.before / 23 })).filter((r) => r.perDayBefore >= FALL_MIN_BEFORE && r.perDayNow <= r.perDayBefore * FALL_MAX_RATIO)
  if (!hits.length) return { total: 0, falls: [], upTo: end }
  const products = await prisma.product.findMany({ where: { sku: { in: [...new Set(hits.map((h) => h.sku))] }, isParent: false, deletedAt: null, status: { not: 'INACTIVE' } }, select: { id: true, sku: true, name: true } })
  const bySku = new Map(products.map((p) => [p.sku, p]))
  const stock = new Map((await prisma.stockLevel.groupBy({ by: ['productId'], where: { productId: { in: products.map((p) => p.id) }, location: { type: { in: ['WAREHOUSE', 'AMAZON_FBA'] } } }, _sum: { quantity: true } })).map((s) => [s.productId, s._sum.quantity ?? 0]))
  const falls = hits.flatMap((h): SalesFall[] => {
    const p = bySku.get(h.sku)
    return p ? [{ productId: p.id, sku: p.sku, name: p.name, channel: h.channel, marketplace: h.marketplace, perDayNow: h.perDayNow, perDayBefore: h.perDayBefore, out: (stock.get(p.id) ?? 0) <= 0 }] : []
    // The most pieces a day lost first.
  }).sort((a, b) => (b.perDayBefore - b.perDayNow) - (a.perDayBefore - a.perDayNow) || a.sku.localeCompare(b.sku))
  return { total: falls.length, falls: falls.slice(0, SALES_FALLS_MAX), upTo: end }
}

// ── XYZ ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export type Xyz = 'X' | 'Y' | 'Z'
export interface Steadiness { productId: string; abc: string | null; /** null = it sells for less than 8 weeks, or not at all in the window. */ xyz: Xyz | null; cv: number | null; weeks: number; perWeek: number }
export interface SteadinessAnswer { upTo: string | null; weeks: number; minWeeks: number; xMax: number; yMax: number; items: Steadiness[] }

/** `weekly` = the pieces of each week, zeros included. Pure. */
export function steadinessOf(weekly: readonly number[]): { xyz: Xyz | null; cv: number | null; perWeek: number } {
  const mean = weekly.length ? weekly.reduce((a, b) => a + b, 0) / weekly.length : 0
  if (weekly.length < XYZ_MIN_WEEKS || mean <= 0) return { xyz: null, cv: null, perWeek: mean }
  const cv = Math.sqrt(weekly.reduce((n, w) => n + (w - mean) ** 2, 0) / weekly.length) / mean
  return { xyz: cv <= X_MAX ? 'X' : cv <= Y_MAX ? 'Y' : 'Z', cv: Math.round(cv * 100) / 100, perWeek: mean }
}

export async function readSteadiness(now = new Date()): Promise<SteadinessAnswer> {
  const rule = { weeks: XYZ_WEEKS, minWeeks: XYZ_MIN_WEEKS, xMax: X_MAX, yMax: Y_MAX }
  const last = await lastSoldDay(now)
  if (!last) return { upTo: null, ...rule, items: [] }
  const end = dayKey(last), start = dayKey(back(last, XYZ_WEEKS * 7 - 1))
  const [products, weeks, older] = await Promise.all([
    prisma.product.findMany({ where: { isParent: false, deletedAt: null, status: { not: 'INACTIVE' } }, select: { id: true, sku: true, abcClass: true } }),
    // week 0 = the 7 days that end on the last day.
    prisma.$queryRaw<Array<{ sku: string; week: number; units: number }>>`
      SELECT sku, ((${end}::date - day) / 7)::int AS week, SUM("unitsSold")::int AS units
      FROM "DailySalesAggregate"
      WHERE "workspaceId" = ${workspaceIdForQuery()} AND day >= ${start}::date AND day <= ${end}::date AND "unitsSold" > 0
      GROUP BY 1, 2`,
    prisma.dailySalesAggregate.findMany({ where: { day: { lt: new Date(`${start}T00:00:00.000Z`) }, unitsSold: { gt: 0 } }, distinct: ['sku'], select: { sku: true } }),
  ])
  const soldBefore = new Set(older.map((o) => o.sku))
  const bySku = new Map<string, Map<number, number>>()
  for (const w of weeks) (bySku.get(w.sku) ?? bySku.set(w.sku, new Map()).get(w.sku)!).set(w.week, w.units)
  return {
    upTo: end, ...rule,
    items: products.map((p): Steadiness => {
      const mine = bySku.get(p.sku)
      // Counted from the week of its first sale: the weeks before it was on sale are not weeks without a sale.
      const count = soldBefore.has(p.sku) ? XYZ_WEEKS : mine ? Math.max(...mine.keys()) + 1 : 0
      return { productId: p.id, abc: p.abcClass, weeks: count, ...steadinessOf(Array.from({ length: count }, (_, i) => mine?.get(i) ?? 0)) }
    }),
  }
}
