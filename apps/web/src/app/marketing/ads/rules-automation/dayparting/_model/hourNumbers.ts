/**
 * What the ads did in each hour of the week, in eleven numbers. Pure.
 *
 * Every number is made from sums (never a mean of ratios). A ratio without its lower part is not 0: money spent without a
 * sale says "no sale", an hour where nothing was spent a dash. Sales and orders of these hours are Amazon's of the same day
 * only, so they can stand a little lower than in the daily reports.
 */
import { DAYS_LONG, dayOf, hh, HOURS } from './week'

export interface HourSums { cost: number; sales: number; orders: number; clicks: number; views: number }
/** `GET /advertising/dayparting/heatmap` → `cells` (0 = Sunday). */
/** A person who may not see money gets the cells without the amounts. */
export interface HourCellWire { dow: number; hour: number; costCents?: number; salesCents?: number; orders: number; clicks: number; impressions: number }
export type HourGrid = HourSums[][]

export const NO_SUMS: HourSums = { cost: 0, sales: 0, orders: 0, clicks: 0, views: 0 }
export const addUp = (cells: readonly HourSums[]): HourSums =>
  cells.reduce((a, c) => ({ cost: a.cost + c.cost, sales: a.sales + c.sales, orders: a.orders + c.orders, clicks: a.clicks + c.clicks, views: a.views + c.views }), NO_SUMS)
export function hourGrid(cells: readonly HourCellWire[] | null | undefined): HourGrid {
  const grid: HourGrid = Array.from({ length: 7 }, () => HOURS.map(() => NO_SUMS))
  for (const c of cells ?? []) {
    const row = grid[dayOf(c.dow)]
    if (row?.[c.hour]) row[c.hour] = { cost: c.costCents ?? 0, sales: c.salesCents ?? 0, orders: c.orders, clicks: c.clicks, views: c.impressions }
  }
  return grid
}

export type HourNumber = 'Spend' | 'Sales' | 'Orders' | 'ACoS' | 'Clicks' | 'Views' | 'Price of a click' | 'Orders per 100 clicks' | 'Clicks per 100 views' | 'ROAS' | 'Cost of an order'
interface Def { kind: 'money' | 'count' | 'percent' | 'plain'; lowIsGood?: true; money?: true; oneDay?: true; read: (c: HourSums) => number | null | 'no sale'; decimals?: number }
const NUMBERS: Record<HourNumber, Def> = {
  Spend: { kind: 'money', money: true, read: (c) => (c.cost > 0 ? c.cost : null) },
  Sales: { kind: 'money', money: true, oneDay: true, read: (c) => c.sales },
  Orders: { kind: 'count', oneDay: true, read: (c) => c.orders },
  ACoS: { kind: 'percent', money: true, lowIsGood: true, oneDay: true, read: (c) => (!c.cost ? null : c.sales > 0 ? (c.cost / c.sales) * 100 : 'no sale') },
  Clicks: { kind: 'count', read: (c) => c.clicks },
  Views: { kind: 'count', read: (c) => c.views },
  'Price of a click': { kind: 'money', money: true, lowIsGood: true, decimals: 2, read: (c) => (c.clicks > 0 ? c.cost / c.clicks : null) },
  'Orders per 100 clicks': { kind: 'plain', oneDay: true, decimals: 1, read: (c) => (c.clicks > 0 ? (c.orders / c.clicks) * 100 : null) },
  'Clicks per 100 views': { kind: 'plain', decimals: 2, read: (c) => (c.views > 0 ? (c.clicks / c.views) * 100 : null) },
  ROAS: { kind: 'plain', money: true, oneDay: true, decimals: 1, read: (c) => (!c.cost ? null : c.sales > 0 ? c.sales / c.cost : 'no sale') },
  'Cost of an order': { kind: 'money', money: true, lowIsGood: true, oneDay: true, read: (c) => (!c.cost ? null : c.orders > 0 ? c.cost / c.orders : 'no sale') },
}
export const HOUR_NUMBERS = Object.keys(NUMBERS) as HourNumber[]
export const isHourNumber = (v: string | null | undefined): v is HourNumber => !!v && v in NUMBERS
/** The number is an amount or made with one: markets with different money cannot share it. */
export const needsMoney = (m: HourNumber) => !!NUMBERS[m].money
export const lowIsGood = (m: HourNumber) => !!NUMBERS[m].lowIsGood
/** Built on Amazon's sales of the same day. */
export const sameDaySales = (m: HourNumber) => !!NUMBERS[m].oneDay

/** `thin`: money spent and no sale, or nothing to divide by at all. Never the same picture, never a 0. */
export interface HourCell { v: number; words: string; thin?: 'nosale' | 'none' }

const compact = (v: number) => (v >= 999_500 ? `${(v / 1_000_000).toFixed(1)}m` : v >= 10_000 ? `${Math.round(v / 1000)}k` : v >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(Math.round(v)))
export function hourCell(m: HourNumber, c: HourSums, symbol = '€'): HourCell {
  const d = NUMBERS[m], v = d.read(c)
  if (v === null) return { v: 0, words: '–', thin: 'none' }
  if (v === 'no sale') return { v: 0, words: 'no sale', thin: 'nosale' }
  // In a cell a price of a click has no room for its sign.
  if (d.kind === 'money') return { v: v / 100, words: d.decimals ? (v / 100).toFixed(d.decimals) : `${symbol}${compact(v / 100)}` }
  return { v, words: d.kind === 'percent' ? `${Math.round(v)}%` : d.kind === 'count' ? compact(v) : v.toFixed(d.decimals ?? 0) }
}
/** The same number alone, for a chart. */
export const hourValue = (m: HourNumber, c: HourSums) => hourCell(m, c).v

/** Enough behind a number to call its hour the best one. */
const enough = (m: HourNumber, c: HourSums) => (lowIsGood(m) || NUMBERS[m].kind === 'plain' ? (NUMBERS[m].oneDay ? c.orders >= 2 : c.clicks >= 10) : true)
export function bestHour(m: HourNumber, grid: HourGrid): { day: number; hour: number; words: string } | null {
  let best: { day: number; hour: number; v: number } | null = null
  grid.forEach((row, day) => row.forEach((c, hour) => {
    const cell = hourCell(m, c)
    if (cell.thin || cell.v <= 0 || !enough(m, c)) return
    if (!best || (lowIsGood(m) ? cell.v < best.v : cell.v > best.v)) best = { day, hour, v: cell.v }
  }))
  const b = best as { day: number; hour: number } | null
  return b && { day: b.day, hour: b.hour, words: `${DAYS_LONG[b.day]} ${hh(b.hour)}` }
}
/** The best one of a list of sums (the days, or the hours): its place, or -1. */
export function bestOf(m: HourNumber, sums: readonly HourSums[]): number {
  let at = -1, v = 0
  sums.forEach((c, i) => { const cell = hourCell(m, c); if (!cell.thin && cell.v > 0 && (at < 0 || (lowIsGood(m) ? cell.v < v : cell.v > v))) { at = i; v = cell.v } })
  return at
}
/** The longest stretch, also over midnight, with hardly a click (under a tenth of the busiest hour); null when shorter than 3 hours. */
export function quietHours(grid: HourGrid): { from: number; to: number; words: string } | null {
  const clicks = HOURS.map((h) => addUp(grid.map((r) => r[h]!)).clicks), top = Math.max(...clicks)
  if (top <= 0) return null
  const quiet = clicks.map((c) => c < top * 0.1)
  if (quiet.every(Boolean) || !quiet.some(Boolean)) return null
  let best = { from: 0, n: 0 }
  for (const from of HOURS) {
    let n = 0
    while (n < 24 && quiet[(from + n) % 24]) n++
    if (n > best.n) best = { from, n }
  }
  if (best.n < 3) return null
  const to = (best.from + best.n) % 24
  return { from: best.from, to, words: `${hh(best.from)} to ${hh(to)}` }
}

/** What happened in the hours where a plan pushes, against all hours. Percent of orders, spend and sales; null without them. */
export function shareIn(grid: HourGrid, on: (day: number, hour: number) => boolean): { hours: number; orders: number | null; spend: number | null; sales: number | null } {
  const inside = addUp(grid.flatMap((r, d) => r.filter((_, h) => on(d, h)))), all = addUp(grid.flat())
  const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : null)
  return { hours: grid.reduce((n, r, d) => n + r.filter((_, h) => on(d, h)).length, 0), orders: pct(inside.orders, all.orders), spend: pct(inside.cost, all.cost), sales: pct(inside.sales, all.sales) }
}
/** The hours with the most orders where the plan does not push. */
export function missedHours(grid: HourGrid, on: (day: number, hour: number) => boolean, many = 3): Array<{ day: number; hour: number; orders: number }> {
  return grid.flatMap((r, day) => r.map((c, hour) => ({ day, hour, orders: c.orders, sales: c.sales })))
    .filter((x) => x.orders > 0 && !on(x.day, x.hour)).sort((a, b) => b.orders - a.orders || b.sales - a.sales).slice(0, many).map(({ day, hour, orders }) => ({ day, hour, orders }))
}

/** Fewer orders than this say nothing about hours. */
export const ENOUGH_ORDERS = 30
/**
 * The hours to push, from orders by day and hour: hours with a fifth more orders than a normal hour (one weaker hour
 * between two of them stays in), on the days with a fifth more than a normal day, or on every day when no day stands out.
 * Null with too few orders.
 */
export function bestHours(orders: readonly (readonly number[])[]): { days: number[]; hours: number[] } | null {
  const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0), all = sum(orders.map(sum))
  if (all < ENOUGH_ORDERS) return null
  const byHour = HOURS.map((h) => sum(orders.map((r) => r[h] ?? 0))), byDay = orders.map(sum), good = byHour.map((v) => v >= (all / 24) * 1.2)
  const hours = HOURS.filter((h) => good[h] || (h > 0 && h < 23 && good[h - 1] && good[h + 1])), days = byDay.flatMap((v, d) => (v >= (all / 7) * 1.2 ? [d] : []))
  return hours.length ? { hours, days: days.length ? days : [0, 1, 2, 3, 4, 5, 6] } : null
}
/** How sure "the best hour" is. */
export const sureWords = (orders: number) => (orders >= 300 ? 'so quite sure' : orders >= 60 ? 'so a first picture' : 'too few to be sure')
