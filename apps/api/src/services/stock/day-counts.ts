/**
 * Counts per calendar day of the last 14 days, today included, in the business's zone: what the small day charts of Stock draw.
 * A day without a row is there with 0. Pure but for the clock it is given.
 */
import { dayKeyIn } from '../fulfillment/ship-by-urgency.js'
import { OPERATOR_TIMEZONE, zonedMidnight } from '../dashboard/zoned-time.js'

export const CHART_DAYS = 14

/** "a, b,,a" → ["a", "b"]. */
export const listOf = (v: unknown): string[] => [...new Set((typeof v === 'string' ? v : '').split(',').map((x) => x.trim()).filter(Boolean))]

export function lastDays(now: Date, count = CHART_DAYS) {
  const [y, m, d] = dayKeyIn(now, OPERATOR_TIMEZONE).split('-').map(Number)
  // The days are counted on the calendar, never in steps of 24 hours: a day of 23 or 25 hours stays one day.
  const keys = Array.from({ length: count }, (_, i) => new Date(Date.UTC(y, m - 1, d - (count - 1 - i))).toISOString().slice(0, 10))
  const sums = new Map<string, Record<string, number>>(keys.map((k) => [k, {}]))
  return {
    /** The first moment of the first day. */
    start: zonedMidnight(y, m - 1, d - (count - 1), OPERATOR_TIMEZONE),
    add(at: Date, parts: Record<string, number>) {
      const sum = sums.get(dayKeyIn(at, OPERATOR_TIMEZONE))
      if (sum) for (const [k, n] of Object.entries(parts)) sum[k] = (sum[k] ?? 0) + n
    },
    list: <T extends object>(of: (sum: Record<string, number>) => T) => keys.map((day) => ({ day, ...of(sums.get(day)!) })),
  }
}
