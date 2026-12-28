/** Insights › Buyers in numbers and Forecast — what their answers hold, and how it reads. Pure. */
import type { InsightsFilterState } from '@/components/insights/types'

/** What the two reports are asked with. `compare` is not sent: no answer of the server ever used it. */
export function filterQuery(state: InsightsFilterState): string {
  const q = new URLSearchParams()
  if (state.window) q.set('window', state.window)
  if (state.from) q.set('from', state.from)
  if (state.to) q.set('to', state.to)
  for (const key of ['channels', 'markets', 'brands'] as const) if (state[key].length) q.set(key, state[key].join(','))
  return q.toString()
}

// ── Buyers in numbers ──
export interface CohortRow { cohort: string; cohortSize: number; cells: Array<{ monthOffset: number; retainedCount: number; retainedPct: number }> }
export interface TopCustomer { id: string; email: string; name: string | null; totalOrders: number; totalSpent: number; rfmLabel: string | null; firstOrderAt: string | null; lastOrderAt: string | null }
export interface CustomerReport {
  totals: { activeCustomers: number; newCustomers: number; returningCustomers: number; repeatRatePct: number | null; avgOrdersPerCustomer: number | null; avgLifetimeValue: number; revenueNew: number; revenueReturning: number; concentrationTop10Pct: number | null }
  rfm: Array<{ key: string; label: string; count: number; totalSpend: number }>; ltvBands: Array<{ bandKey: string; label: string; count: number; totalSpendCents: number }>
  cohort: CohortRow[]; byGeography: Array<{ marketplace: string; customers: number; revenue: number }>; topCustomers: TopCustomer[]
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "2026-03" → "Mar 2026". */
export const monthWords = (key: string): string => { const m = /^(\d{4})-(\d{2})/.exec(key); return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : key }
/** How dark a share stands in the table: 0 (nobody) to 5. */
export const shareStep = (pct: number): number => (pct <= 0 ? 0 : pct <= 5 ? 1 : pct <= 10 ? 2 : pct <= 20 ? 3 : pct <= 40 ? 4 : 5)
/** The rows of the table: one for each month, a share for each month after it; a month that has not come yet has no value. */
export function cohortView(rows: readonly CohortRow[], now = new Date()): { rows: Array<{ month: string; buyers: number }>; columns: string[]; data: Array<Array<number | null>> } {
  const width = Math.max(0, ...rows.flatMap((r) => r.cells.map((one) => one.monthOffset + 1)))
  const reached = (cohort: string) => { const m = /^(\d{4})-(\d{2})/.exec(cohort); return m ? (now.getUTCFullYear() - Number(m[1])) * 12 + now.getUTCMonth() + 1 - Number(m[2]) : width }
  return {
    rows: rows.map((r) => ({ month: monthWords(r.cohort), buyers: r.cohortSize })), columns: Array.from({ length: width }, (_, i) => (i === 0 ? 'Same month' : i === 1 ? '1 month later' : String(i))),
    data: rows.map((r) => Array.from({ length: width }, (_, i) => { const cell = r.cells.find((one) => one.monthOffset === i); return i > reached(r.cohort) || !cell ? null : cell.retainedPct * 100 })),
  }
}

// ── Forecast ──
export interface ForecastRow { sku: string; productName: string | null; brand: string | null; forecast30: number; forecast60: number; forecast90: number; lower30: number; upper30: number; projectedRevenue30: number; available: number; daysToStockout: number | null; needsReorder: boolean; signalsActive: string[]; modelRegime: string | null }
export interface Accuracy { modelRegime: string; rowCount: number; mape: number | null; meanAbsError: number; withinBandPct: number }
export interface ForecastReport { totals: { forecast30: number; forecast60: number; forecast90: number; projectedRevenue30: number; stockoutRiskCount: number; skuCount: number }; trend: Array<{ date: string; forecast: number; lower80: number; upper80: number }>; topSkus: ForecastRow[]; stockoutWatch: ForecastRow[]; accuracyOverall: Accuracy; accuracyByModel: Accuracy[] }
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
/** "Mon 4 Jan"; a day of the calendar, so no time zone moves it. */
export const dayOf = (iso: string): string => { const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`); return Number.isNaN(d.getTime()) ? iso : `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}` }
const pieces = (n: number) => `${Math.round(n).toLocaleString('en-GB')} ${Math.round(n) === 1 ? 'piece' : 'pieces'}`
export const forecastDays = (trend: ForecastReport['trend']) => trend.map((one) => ({ id: one.date, value: one.forecast, label: `${dayOf(one.date)}: ${pieces(one.forecast)} expected, between ${Math.round(one.lower80)} and ${Math.round(one.upper80)}` }))
/** In how many days it is gone: what needs a person now, and what can wait. */
export const goneTone = (days: number | null): 'bad' | 'warn' | null => (days === null ? null : days <= 7 ? 'bad' : days <= 21 ? 'warn' : null)
const SIGNAL: Record<string, string> = { holiday: 'holidays', weather: 'weather', retail: 'sales days', season: 'season' }
export const signalWords = (key: string): string => SIGNAL[key] ?? key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase()
const WAY: Record<string, string> = { COLD_START: 'New product, few sales', TRAILING_MEAN_FALLBACK: 'Average of the last weeks', TRAILING_MEAN: 'Average of the last weeks', HOLT_LINEAR: 'With the trend', HOLT_WINTERS: 'With trend and season', CROSTON: 'Sells now and then', SBA: 'Sells now and then, in uneven sizes' }
export const wayWords = (regime: string): string => WAY[regime] ?? regime.toLowerCase().replace(/_/g, ' ')
