/** The money of each day of a month: how a person shares it, and what is saved. Pure; the parts are @nexus/shared/ads-month. */
import { adsMonthCalendar, adsMonthFirstWeekday, adsMonthParts, type AdsMonthDay } from '@nexus/shared/ads-month'

/** same · more at weekends · like the days of the month before · less on some quiet days */
export type Shape = 'same' | 'weekend' | 'last' | 'quiet'
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const
export const weekdayOf = (month: string, day: number): number => (day - 1 + adsMonthFirstWeekday(month)) % 7
export const isWeekend = (month: string, day: number): boolean => weekdayOf(month, day) > 4
/** Christmas in December, else the first days: when most shops sell little. */
export const quietName = (month: string): string => (month.endsWith('-12') ? 'Less at Christmas' : 'Less at the start')
const quiet = (month: string, day: number): boolean => (month.endsWith('-12') ? day >= 24 && day <= 26 : day <= 6)

/** The weight of each day. `last`: what the days of the month before cost; its weekdays are taken, not its dates. */
export function weightsOf(shape: Shape, month: string, days: number, last: ReadonlyArray<number | null> | null, lastMonth: string): number[] {
  const by = Array.from({ length: 7 }, (): number[] => [])
  if (shape === 'last') (last ?? []).forEach((v, i) => { if (v != null) by[weekdayOf(lastMonth, i + 1)]!.push(v) })
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0), all = mean(by.flat())
  return Array.from({ length: days }, (_, i) => { const d = i + 1; return shape === 'weekend' ? (isWeekend(month, d) ? 1.5 : 1) : shape === 'quiet' ? (quiet(month, d) ? 0.5 : 1) : shape === 'last' ? (all > 0 ? mean(by[weekdayOf(month, d)]!) / all : 1) : 1 })
}
/** Which of the ready ways a stored calendar is (what is saved has two decimals, and the last day takes the rest); null: made by hand. */
export function shapeOf(calendar: readonly AdsMonthDay[], month: string, days: number): Shape | null {
  if (!calendar.length) return 'same'
  const now = adsMonthParts(calendar, days)
  return (['same', 'weekend', 'quiet'] as const).find((s) => { const w = weightsOf(s, month, days, null, month), sum = w.reduce((a, b) => a + b, 0); return now.every((v, i) => Math.abs(v - (w[i]! / sum) * 100) < 0.2) }) ?? null
}

/** The parts of the days that are still to come, adding up to 100: what "of what is left" means. */
export function restParts(weights: readonly number[], done: number): number[] {
  const sum = weights.slice(done).reduce((a, b) => a + b, 0)
  return weights.map((w, i) => (i < done ? 0 : sum > 0 ? (w / sum) * 100 : 100 / Math.max(1, weights.length - done)))
}
/** One day gets this part of what is left; the others keep their proportions and share the rest. */
export function withDay(weights: readonly number[], done: number, day: number, part: number): number[] {
  const p = Math.max(0, Math.min(100, part)), others = weights.reduce((a, w, i) => a + (i >= done && i !== day - 1 ? w : 0), 0), free = weights.length - done - 1
  if (free <= 0) return [...weights]
  // All of it on one day: the others get nothing.
  if (p >= 100) return weights.map((w, i) => (i < done ? w : i === day - 1 ? 1 : 0))
  const each = others > 0 ? null : 1, sum = others > 0 ? others : free
  return weights.map((w, i) => (i < done ? w : i === day - 1 ? (sum * p) / (100 - p) : each ?? w))
}
/** What is saved for the whole month: the days that are over keep their part, so the line of the plan does not jump back. */
export function calendarOf(weights: readonly number[], done: number, stored: readonly AdsMonthDay[]): AdsMonthDay[] {
  const days = weights.length, before = adsMonthParts(stored, days), past = before.slice(0, done).reduce((a, b) => a + b, 0), rest = restParts(weights, done)
  return adsMonthCalendar(weights.map((_, i) => (i < done ? before[i]! : (rest[i]! * (100 - past)) / 100)))
}
