/**
 * Replenishment › Plan — how many pieces of one SKU sell on each day ahead. One rule for the weeks of a what-if and for the 12-month plan. PURE.
 *
 *   forecast    the days the nightly sales forecast reaches (90 days): its own numbers, all channels together
 *   last-year   after it: what the SKU sold in the same month a year before, for each day of that month, × the trend
 *   today       its speed of today goes on: the first 90 days of a SKU without a forecast, and a month in which the SKU was not sold yet
 *               a year before. Nothing better is known, and the page says how many SKUs have no year of sales (`noYear`)
 *
 * The trend: the last 90 days against the same 90 days a year before. Of the SKU itself when it sold at least 30 pieces then, else of the
 * whole shop; between a half and the double, so that one odd quarter cannot make a year of orders. No such days a year before: × 1.
 */
export type DemandFrom = 'forecast' | 'last-year' | 'today'

export const TREND_DAYS = 90
const OWN_TREND_FROM = 30, SHOP_TREND_FROM = 50, LOWEST = 0.5, HIGHEST = 2

export interface Trend { factor: number; known: boolean }
const between = (n: number) => Math.min(HIGHEST, Math.max(LOWEST, n))
/** `now` and `before`: pieces sold in the last 90 days, and in the same 90 days a year earlier. */
export const trendOf = (now: number, before: number, from = SHOP_TREND_FROM): Trend => (before >= from ? { factor: between(now / before), known: true } : { factor: 1, known: false })
export const skuTrend = (now: number, before: number, shop: Trend): Trend => { const own = trendOf(now, before, OWN_TREND_FROM); return own.known ? own : shop }

export interface DemandFacts {
  /** The first day: YYYY-MM-DD. */
  today: string
  /** Pieces a day in the forecast, by the Monday of its week; empty: there is none for this SKU. */
  forecast: ReadonlyMap<string, number>
  /** The last day the forecast reaches; null: none. */
  forecastUntil: string | null
  /** Pieces sold in each past month, by "2026-03". */
  months: ReadonlyMap<string, number>
  /** The first day it was ever sold; null: never. */
  firstSoldOn: string | null
  /** The speed of its suggestion, pieces a day. */
  velocity: number
  trend: Trend
}

const DAY = 86_400_000
const at = (day: string) => Date.parse(`${day}T00:00:00Z`)
const dayText = (ms: number) => new Date(ms).toISOString().slice(0, 10)
/** The Monday of the week of a day. */
export const mondayOf = (day: string): string => { const ms = at(day); return dayText(ms - ((new Date(ms).getUTCDay() + 6) % 7) * DAY) }

export interface DemandCurve { units: Float64Array; from: DemandFrom[]; /** After the forecast its speed of today goes on: there is no year of sales. */ noYear: boolean }

/** The pieces of each day from today, `days` long, and where each number comes from. */
export function demandCurve(f: DemandFacts, days: number): DemandCurve {
  const units = new Float64Array(days), from: DemandFrom[] = new Array(days), start = at(f.today)
  const until = f.forecastUntil ? at(f.forecastUntil) : start + (TREND_DAYS - 1) * DAY
  let noYear = false
  // One answer for each month and each week, not for each day.
  const known = new Map<string, readonly [number, DemandFrom]>()
  for (let i = 0; i < days; i++) {
    const ms = start + i * DAY, near = ms <= until, day = dayText(ms), key = near ? mondayOf(day) : day.slice(0, 7)
    let one = known.get(key)
    if (!one) {
      one = !near ? ofLastYear(f, key) : f.forecastUntil ? [f.forecast.get(key) ?? 0, 'forecast'] : [f.velocity, 'today']
      if (!near && one[1] === 'today') noYear = true
      known.set(key, one)
    }
    units[i] = one[0]; from[i] = one[1]
  }
  return { units, from, noYear }
}

function ofLastYear(f: DemandFacts, month: string): readonly [number, DemandFrom] {
  const [y, m] = month.split('-').map(Number), before = `${y - 1}-${month.slice(5)}`
  if (!f.firstSoldOn || f.firstSoldOn > `${before}-01`) return [f.velocity, 'today']
  return [((f.months.get(before) ?? 0) / new Date(Date.UTC(y - 1, m, 0)).getUTCDate()) * f.trend.factor, 'last-year']
}
