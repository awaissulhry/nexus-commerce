/** The holidays a person may leave out with one click: the next one of each, from a day on. Days as 'YYYY-MM-DD'. Pure. */
import type { LeftOut } from './schedule'

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10)
/** Easter Sunday of the Gregorian calendar (Meeus). */
export function easter(y: number): string {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114
  return iso(y, Math.floor(n / 31), (n % 31) + 1)
}
const plus = (day: string, n: number) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
export function nextHolidays(today: string): LeftOut[] {
  const y = Number(today.slice(0, 4)), of = (name: string, at: (year: number) => [string, string]): LeftOut => { const [from, to] = at(y)[1] >= today ? at(y) : at(y + 1); return { name, from, to } }
  return [of('Epiphany', (x) => [iso(x, 1, 6), iso(x, 1, 6)]), of('Easter', (x) => [plus(easter(x), -2), plus(easter(x), 1)]), of('Christmas', (x) => [iso(x, 12, 25), iso(x, 12, 26)])]
}
