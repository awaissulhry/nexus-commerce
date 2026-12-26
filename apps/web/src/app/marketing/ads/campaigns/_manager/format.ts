/** The numbers of the Ad Manager in words: money in its own currency, percent in points, "–" for what nobody read. Pure. */
import { formatMoney } from '../../_shell/adsMarkets'

export const DASH = '–'
const UNITS = new Map<string, number>()
/** The smallest unit: 100 cents, 1 yen. */
export function unitsOf(currency: string): number {
  let n = UNITS.get(currency)
  if (n === undefined) { try { n = 10 ** (new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2) } catch { n = 100 } UNITS.set(currency, n) }
  return n
}
const cache = new Map<string, Intl.NumberFormat>()
function moneyFormat(currency: string, digits: number): Intl.NumberFormat | null {
  const key = `${currency}${digits}`
  let f = cache.get(key)
  if (!f) { try { f = new Intl.NumberFormat('en-IE', { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits }) } catch { return null } cache.set(key, f) }
  return f
}
/** "€18.00"; `whole` = "€18". One formatter per currency: a list draws hundreds. */
export function money(cents: number | null | undefined, currency: string | null | undefined, whole = false): string {
  if (cents == null) return DASH
  const cur = currency ?? 'EUR', units = unitsOf(cur), digits = whole || units === 1 ? 0 : 2
  return moneyFormat(cur, digits)?.format(cents / units) ?? formatMoney(cents / units, cur, digits)
}
const INT = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 })
export const count = (n: number | null | undefined): string => (n == null ? DASH : INT.format(n))
/** An order is whole. A number that a campaign shares out over its lines is said as "about 3". */
export const ordersWords = (n: number): string => (Number.isInteger(n) ? count(n) : n < 0.5 ? 'under 1' : `about ${count(Math.round(n))}`)
/** 38.02 → "38%", 6.34 → "6.3%". */
export const percent = (points: number | null | undefined, digits?: number): string => (points == null ? DASH : `${points.toFixed(digits ?? (Math.abs(points) < 10 ? 1 : 0))}%`)
/** The ACoS of a line. null: it cost money and sold nothing. undefined: this person may not see money, and that is not "no sale". */
export const acosWords = (points: number | null | undefined): string => (points === null ? 'No sale' : percent(points))
export const ratio = (n: number | null | undefined): string => (n == null ? DASH : n.toFixed(1))
/** "+6.2%", "−0.4 pts". */
export const change = (n: number, unit = '%'): string => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(1)}${unit === '%' ? '%' : ` ${unit}`}`

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** '2026-12-03' → "3 Dec". */
export const dayWords = (day: string): string => `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1] ?? ''}`
/** "today 09:40", "yesterday 21:12", "3 Dec 08:00", in the time of the person. */
export function whenWords(iso: string | null | undefined, now = new Date()): string {
  if (!iso) return 'never'
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return 'never'
  const time = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const ago = Math.round((day(now) - day(at)) / 86_400_000)
  return ago === 0 ? `today ${time}` : ago === 1 ? `yesterday ${time}` : `${at.getDate()} ${MONTHS[at.getMonth()]} ${time}`
}
/** The same at the start of a line or a cell: "Yesterday 14:06". */
export const whenCap = (iso: string | null | undefined, now = new Date()): string => whenWords(iso, now).replace(/^./, (x) => x.toUpperCase())
/** What a person typed: "0,47", "12.5", "€ 9". Null = no number. */
export function readNumber(text: string): number | null {
  const s = text.replace(/[€£$%\s]/g, '').replace(',', '.')
  return /^\d+(\.\d+)?$|^\.\d+$/.test(s) ? Number(s) : null
}

export const ymd = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
