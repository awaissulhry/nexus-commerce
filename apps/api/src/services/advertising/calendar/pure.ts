/** The Calendar, the part that counts and no more: days that a law or a habit fixes, gaps in the stock, what clashes (`pure.vitest.test.ts`). */
import type { AdsCalClash, AdsCalDate, AdsCalendar } from '@nexus/shared/ads-calendar'

const DAY = 86_400_000
export const at = (day: string): number => Date.parse(`${day}T00:00:00Z`), isoDay = (t: number | Date): string => new Date(t).toISOString().slice(0, 10), plus = (day: string, n: number): string => isoDay(at(day) + n * DAY), monday = (day: string): string => plus(day, -((new Date(at(day)).getUTCDay() + 6) % 7))
const on = (y: number, m: number, d: number): string => isoDay(Date.UTC(y, m - 1, d))
/** The n-th weekday of a month (0 Sunday … 6 Saturday); n -1: the last one. */
export function nth(y: number, m: number, weekday: number, n: number): string {
  if (n > 0) { const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(); return on(y, m, 1 + ((weekday - first + 7) % 7) + (n - 1) * 7) }
  const end = new Date(Date.UTC(y, m, 0)); return isoDay(end.getTime() - ((end.getUTCDay() - weekday + 7) % 7) * DAY)
}
/** Easter Sunday of the western churches (the rule of Gauss, as Meeus wrote it). */
export function easter(y: number): string {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), x = h + l - 7 * m + 114
  return on(y, Math.floor(x / 31), (x % 31) + 1)
}
/** Holidays of the whole country. Those of one region are not here. */
export function holidaysOf(y: number): AdsCalendar['holidays'] {
  const e = easter(y), out = new Map<string, { day: string; name: string; markets: string[] }>(), add = (day: string, name: string, ...markets: string[]) => { const k = `${day}|${name}`, had = out.get(k); if (had) had.markets.push(...markets); else out.set(k, { day, name, markets }) }
  add(on(y, 1, 1), 'New Year', 'IT', 'DE', 'FR', 'ES', 'UK'); add(on(y, 1, 6), 'Epiphany', 'IT', 'ES'); add(plus(e, -2), 'Good Friday', 'DE', 'ES', 'UK'); add(plus(e, 1), 'Easter Monday', 'IT', 'DE', 'FR', 'UK')
  add(on(y, 4, 25), 'Liberation Day', 'IT'); add(on(y, 5, 1), 'Labour Day', 'IT', 'DE', 'FR', 'ES'); add(on(y, 5, 8), 'Victory Day', 'FR'); add(plus(e, 39), 'Ascension', 'DE', 'FR'); add(plus(e, 50), 'Whit Monday', 'DE', 'FR'); add(on(y, 6, 2), 'Republic Day', 'IT'); add(on(y, 7, 14), 'Bastille Day', 'FR')
  add(on(y, 8, 15), 'Assumption', 'IT', 'FR', 'ES'); add(on(y, 10, 3), 'Unity Day', 'DE'); add(on(y, 10, 12), 'National Day', 'ES'); add(on(y, 11, 1), 'All Saints', 'IT', 'FR', 'ES'); add(on(y, 11, 11), 'Armistice', 'FR'); add(on(y, 12, 6), 'Constitution Day', 'ES'); add(on(y, 12, 8), 'Immaculate Conception', 'IT', 'ES')
  add(nth(y, 5, 1, 1), 'Early May', 'UK'); add(nth(y, 5, 1, -1), 'Spring bank holiday', 'UK'); add(nth(y, 8, 1, -1), 'Summer bank holiday', 'UK'); add(on(y, 12, 25), 'Christmas', 'IT', 'DE', 'FR', 'ES', 'UK'); add(on(y, 12, 26), 'Second day of Christmas', 'IT', 'DE', 'UK')
  return [...out.values()].sort((x, z) => x.day.localeCompare(z.day))
}
const known = (name: string, y: number, from: string, to: string, o: Partial<AdsCalDate> = {}): AdsCalDate => ({ id: `known:${name.toLowerCase().replace(/[^a-z]+/g, '-')}:${y}`, kind: 'sale', name, from, to, markets: null, products: [], n: null, up: false, off: false, soft: false, lift: null, note: null, ...o })
/**
 * Sale days that can be counted. Black Friday is the day after the fourth Thursday of November. The sales in France are fixed by the
 * Code de commerce (art. D310-15-2): winter from the second Wednesday of January, or the first one when the second falls after the 12th;
 * summer from the last Wednesday of June, or the one before when the last falls after the 28th; four weeks each.
 */
export function salesOf(y: number): AdsCalDate[] {
  const friday = plus(nth(y, 11, 4, 4), 1), second = nth(y, 1, 3, 2), last = nth(y, 6, 3, -1), winter = Number(second.slice(8)) > 12 ? nth(y, 1, 3, 1) : second, summer = Number(last.slice(8)) > 28 ? plus(last, -7) : last
  return [known('Winter sales in France', y, winter, plus(winter, 27), { markets: ['FR'], note: 'law' }), known('Summer sales in France', y, summer, plus(summer, 27), { markets: ['FR'], note: 'law' }), known('Black Friday week', y, plus(friday, -4), plus(friday, 3), { note: 'custom' })]
}

export interface StockFact { id: string; name: string; units: number; days: number | null; next: { day: string; units: number } | null }
/** Days on which a product has nothing to sell. Without a delivery the gap goes on to the end of what is looked at. */
export function gapOf(f: StockFact, today: string, until: string): { from: string; to: string; free: string | null } | null {
  const end = f.units <= 0 ? today : f.days === null ? null : plus(today, f.days); if (!end || end > until) return null
  if (f.next && f.next.day <= end) return null
  return { from: end, to: f.next ? plus(f.next.day, -1) : until, free: f.next?.day ?? null }
}
const meets = (a: { from: string; to: string }, b: { from: string; to: string }): boolean => a.from <= b.to && b.from <= a.to
/** More money or a sale while there is nothing to sell. A sale without a named product clashes with nothing: nobody knows for whom it is. */
export function clashesOf(dates: readonly AdsCalDate[], gaps: ReadonlyMap<string, { from: string; to: string; free: string | null }>): AdsCalClash[] {
  return dates.filter((d) => !d.off && (d.up || d.kind === 'sale')).flatMap((d) => d.products.flatMap((p): AdsCalClash[] => { const g = gaps.get(p.id); return g && meets(d, g) ? [{ id: `${d.id}|${p.id}`, date: d.id, name: d.name, product: p, gap: { from: g.from, to: g.to }, free: g.free, schedule: d.id.startsWith('budget:') ? d.id.slice('budget:'.length) : null }] : [] }))
}
/** Pieces by week of a year ago, put on the weeks from `from` on. 364 days: the same weekday. Null: outside of what was read, `first` to `last`. */
export function demandOf(sold: ReadonlyArray<{ day: string; units: number }>, from: string, weeks: number, read: { first: string; last: string } | null): AdsCalendar['demand'] {
  const by = new Map<string, number>(); for (const s of sold) { const w = monday(plus(s.day, 364)); by.set(w, (by.get(w) ?? 0) + s.units) }
  return Array.from({ length: weeks }, (_, i) => { const week = plus(monday(from), i * 7), then = plus(week, -364); return { week, units: read && then >= monday(read.first) && plus(then, 6) <= read.last ? by.get(week) ?? 0 : null } })
}
