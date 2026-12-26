/** The part By hour of Reporting: the map of the week, the best and the weakest hours in words, today against the same weekdays. Pure (`hourWords.vitest.test.ts`). */
import type { AdsHour, AdsHoursAnswer } from '@nexus/shared/ads-insight'
import { changePct } from './address'

export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const
export const DAY_NAME = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const
export const METRICS = ['orders', 'spend', 'clicks', 'sold'] as const
export type HourMetric = (typeof METRICS)[number]
export const metricOf = (raw: string | null): HourMetric => ((METRICS as readonly string[]).includes(raw ?? '') ? (raw as HourMetric) : 'orders')
export const clock = (hour: number): string => `${String(hour).padStart(2, '0')}:00`
const weekdayOf = (day: string): number => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7
/** "last Friday". */
export const lastWeekday = (a: Pick<AdsHoursAnswer, 'today'>): string => `last ${DAY_NAME[weekdayOf(a.today)]}`

/** Seven rows of 24, the mean of a day; null where Amazon sent nothing: that is no zero. Orders of clicks need some clicks to say something. */
export function mapOf(heat: AdsHoursAnswer['heat'], m: HourMetric): Array<Array<number | null>> {
  const out: Array<Array<number | null>> = Array.from({ length: 7 }, () => Array<number | null>(24).fill(null))
  for (const c of heat) {
    if (!c.days) continue
    const v = m === 'orders' ? c.orders / c.days : m === 'clicks' ? c.clicks / c.days : m === 'spend' ? (c.spendCents === undefined ? null : c.spendCents / c.days) : c.clicks >= 5 ? (c.orders / c.clicks) * 100 : null
    out[c.weekday]![c.hour] = v
  }
  return out
}
export const daysMap = (heat: AdsHoursAnswer['heat']): Array<Array<number | null>> => { const out: Array<Array<number | null>> = Array.from({ length: 7 }, () => Array<number | null>(24).fill(null)); for (const c of heat) if (c.days) out[c.weekday]![c.hour] = c.days; return out }

/** Two hours one after the other that sell the most, and six that sell the least on all days together; null when nothing sold. */
export function bestAndWorst(heat: AdsHoursAnswer['heat']): { best: { day: number; from: number; to: number }; weak: { from: number; to: number } } | null {
  const map = mapOf(heat, 'orders'); let best: { day: number; from: number; n: number } | null = null
  map.forEach((row, day) => { for (let h = 0; h < 23; h++) { if (row[h] === null || row[h + 1] === null) continue; const n = row[h]! + row[h + 1]!; if (n > (best?.n ?? 0)) best = { day, from: h, n } } })
  if (!best) return null
  const all = Array.from({ length: 24 }, (_, h) => map.reduce((n, row) => n + (row[h] ?? 0), 0)), sums = all.map((_, h) => all.slice(h, h + 6).concat(all.slice(0, Math.max(0, h - 18))).reduce((a, b) => a + b, 0)), from = sums.indexOf(Math.min(...sums)), top = best as { day: number; from: number }
  return { best: { day: top.day, from: top.from, to: top.from + 2 }, weak: { from, to: (from + 6) % 24 } }
}

type Sums = Omit<AdsHour, 'hour'>
export interface Today { until: string; spend: number | null; sales: number | null; orders: number; acos: number | null; /** Against the same weekday a week ago, until the same hour. */ spendBy: number | null; salesBy: number | null; ordersBefore: number | null; acosBy: number | null; /** At this pace the whole day costs. */ pace: number | null; wholeBefore: number | null }
const acos = (s: Sums | undefined): number | null => (s?.spendCents === undefined || !s.salesCents ? null : (s.spendCents / s.salesCents) * 100)
/** Null: nothing of today came in yet. The pace needs a week ago to know how a day goes on. */
export function todayOf(a: AdsHoursAnswer): Today | null {
  if (a.throughHour === null) return null
  const was = a.before[0], now = acos(a.soFar), then = acos(was?.soFar), spent = a.soFar.spendCents ?? null
  return {
    until: clock(a.throughHour + 1), spend: spent, sales: a.soFar.salesCents ?? null, orders: a.soFar.orders, acos: now, spendBy: changePct(spent, was?.soFar.spendCents), salesBy: changePct(a.soFar.salesCents, was?.soFar.salesCents), ordersBefore: was?.soFar.orders ?? null, acosBy: now === null || then === null ? null : now - then,
    pace: spent !== null && was?.soFar.spendCents ? Math.round((spent / was.soFar.spendCents) * (was.whole.spendCents ?? 0)) : null, wholeBefore: was?.whole.spendCents ?? null,
  }
}
/** The bars of today and the line of the same weekday a week ago, in money of the shop. An hour that did not come has no bar. */
export function hourRows(a: AdsHoursAnswer): Array<Record<string, string | number | null>> {
  const now = new Map(a.now.map((h) => [h.hour, h])), was = new Map((a.before[0]?.hours ?? []).map((h) => [h.hour, h]))
  return Array.from({ length: 24 }, (_, h) => ({ hour: String(h), now: a.throughHour !== null && h <= a.throughHour ? (now.get(h)?.spendCents ?? 0) / 100 : null, last: a.before.length ? (was.get(h)?.spendCents ?? 0) / 100 : null }))
}
