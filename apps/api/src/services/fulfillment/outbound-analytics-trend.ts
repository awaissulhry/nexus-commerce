/**
 * Outbound v2 visual pass (B2) — the analytics answer's per-day trend and time-to-ship spread, in ROME days (the
 * business's day, as every other Outbound date), no longer UTC days. Pure: the route (`/fulfillment/outbound/analytics`)
 * reads the rows and calls these.
 *
 * Each day uses the SAME rules as the answer's totals, so Σ over the trend = the totals:
 *   ships       shipped shipments that day (Rome day of shippedAt)
 *   late/onTime the one late / on-time verdict (shippedAt > order ship-by = late; no ship-by = neither)
 *   costCents   Σ known label cost in EUR cents (no stored cost = not known, never €0), costCount = how many had one
 *   medianHours median purchase → shipped hours of that day's shipments (the same percentile rule as the totals), or null
 */
import { romeDayKey, romeDayWindow } from './ship-by-urgency.js'

export interface TrendRow {
  shippedAt: Date | null
  purchaseDate: Date | null
  shipByDate: Date | null
  /** EUR cents of a known label cost, or null when not known. */
  costEurCents: number | null
}

export interface TrendPoint {
  /** The Rome date, YYYY-MM-DD. */
  date: string
  ships: number
  late: number
  onTime: number
  costCents: number
  costCount: number
  medianHours: number | null
}

/** The one late / on-time verdict per shipment (null = no ship-by, in no late-rate denominator). */
export function slaOutcomeOf(shippedAt: Date | null, shipByDate: Date | null): 'late' | 'onTime' | null {
  if (!shippedAt || !shipByDate) return null
  return shippedAt.getTime() > shipByDate.getTime() ? 'late' : 'onTime'
}

/** Purchase → shipped in hours, or null when either is missing. */
export function hoursToShip(shippedAt: Date | null, purchaseDate: Date | null): number | null {
  return shippedAt && purchaseDate ? (shippedAt.getTime() - purchaseDate.getTime()) / 3_600_000 : null
}

/** The analytics percentile rule: the value at floor(n × p) of the sorted list (null when empty). */
export function percentile(sorted: readonly number[], p: number): number | null {
  return sorted.length === 0 ? null : sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]
}

/** The window: `days` whole Rome days ending today; `since` = 00:00 Rome of the first one (the rows' lower bound). */
export function trendWindow(now: Date, days: number): { keys: string[]; since: Date } {
  return romeDayWindow(now, days)
}

/** One point per Rome day of the window, oldest first, gaps filled with zeros. Rows outside the window are left out. */
export function dailyTrend(rows: readonly TrendRow[], keys: readonly string[]): TrendPoint[] {
  const byDay = new Map<string, { ships: number; late: number; onTime: number; costCents: number; costCount: number; hours: number[] }>()
  for (const key of keys) byDay.set(key, { ships: 0, late: 0, onTime: 0, costCents: 0, costCount: 0, hours: [] })
  for (const row of rows) {
    if (!row.shippedAt) continue
    const day = byDay.get(romeDayKey(row.shippedAt))
    if (!day) continue
    day.ships++
    const outcome = slaOutcomeOf(row.shippedAt, row.shipByDate)
    if (outcome === 'late') day.late++
    else if (outcome === 'onTime') day.onTime++
    if (row.costEurCents != null) {
      day.costCents += row.costEurCents
      day.costCount++
    }
    const hours = hoursToShip(row.shippedAt, row.purchaseDate)
    if (hours != null) day.hours.push(hours)
  }
  return keys.map((date) => {
    const d = byDay.get(date)!
    return {
      date, ships: d.ships, late: d.late, onTime: d.onTime, costCents: d.costCents, costCount: d.costCount,
      medianHours: percentile([...d.hours].sort((a, b) => a - b), 0.5),
    }
  })
}

export const TIME_TO_SHIP_BUCKETS = [
  { key: 'LT_12H', fromHours: 0, toHours: 12 },
  { key: 'H12_24', fromHours: 12, toHours: 24 },
  { key: 'H24_48', fromHours: 24, toHours: 48 },
  { key: 'H48_72', fromHours: 48, toHours: 72 },
  { key: 'GT_72H', fromHours: 72, toHours: null },
] as const
export type TimeToShipBucketKey = (typeof TIME_TO_SHIP_BUCKETS)[number]['key']

/**
 * The time-to-ship spread: < 12 h · 12–24 · 24–48 · 48–72 · ≥ 72 h (lower edge in, upper edge out). A negative value
 * (shipped before the recorded purchase) counts in the first bucket. Σ count = timeToShipHours.count.
 */
export function timeToShipBuckets(hours: readonly number[]): Array<{ key: TimeToShipBucketKey; fromHours: number; toHours: number | null; count: number }> {
  const out = TIME_TO_SHIP_BUCKETS.map((b) => ({ ...b, count: 0 }))
  for (const h of hours) {
    const i = out.findIndex((b) => b.toHours == null || h < b.toHours)
    out[i].count++
  }
  return out
}
