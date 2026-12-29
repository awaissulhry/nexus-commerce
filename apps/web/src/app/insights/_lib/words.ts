/** Insights — how a number, a day and a period are written. One way for the four tabs. Pure. */

const money = (currency: string, digits?: number) => new Intl.NumberFormat('en-IE', { style: 'currency', currency, currencyDisplay: 'narrowSymbol', ...(digits === undefined ? {} : { minimumFractionDigits: digits, maximumFractionDigits: digits }) })
const EUR = money('EUR'), EUR0 = money('EUR', 0)
const WHOLE = new Intl.NumberFormat('en-IE', { maximumFractionDigits: 0 })
const TENTH = new Intl.NumberFormat('en-IE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const RATE = new Intl.NumberFormat('en-IE', { maximumFractionDigits: 2 })
const minus = (text: string) => text.replace(/^-/, '−')

/** What nobody can know is never 0 and never a dash. */
export const NOT_KNOWN = 'Not known'
export const NO_RATE = 'no rate known'
export const noRateWhy = (currency: string) => `Nexus has no exchange rate for ${currency}. This money is in no sum.`
export const euros = (cents: number) => minus(EUR.format(cents / 100))
export const euros0 = (cents: number) => minus(EUR0.format(cents / 100))
/** Money of its own country: £66.29. An unknown code stays readable. */
export function ownMoney(cents: number, currency: string): string {
  try { return minus(money(currency).format(cents / 100)) } catch { return `${(cents / 100).toFixed(2)} ${currency}` }
}
export const count = (n: number) => WHOLE.format(n)
/**
 * The width in px of a column whose numbers stand on one line: as much as its longest number needs, and never less than `least`. A
 * number is never cut and never lies on its neighbour, so no table here says a fixed width for money. `around` = the room beside it.
 */
export const roomFor = (texts: readonly string[], least: number, around = 18): number => Math.max(least, ...texts.map((t) => Math.ceil([...t].reduce((w, c) => w + (/[.,: ]/.test(c) ? 4 : 8.3), around))))
/** For a tile: from a million on without cents, so that it stays on one line. The tile tells the exact sum in its tip. */
export const tileEuros = (cents: number) => (Math.abs(cents) >= 100_000_000 ? euros0(cents) : euros(cents))
/** Beside a number in a table that slides: the edges of the cell, and the sum of all rows under it, which stands in bold. */
export const IN_GRID = 32
export const px = (width: number) => `${width}px`
export const pct = (v: number) => `${minus(TENTH.format(v))} %`
/** A rate as people write it: 22 %, 8.5 %. */
export const ratePct = (v: number) => `${RATE.format(v)} %`
/** "+9.0 %", "−4.1 %", "same"; from 1,000 on without a tenth, "+1,101 %": a long one was cut in its column. */
export const signed = (v: number) => (Math.abs(v) < 0.05 ? 'same' : `${v > 0 ? '+' : ''}${Math.abs(v) >= 1_000 ? `${minus(WHOLE.format(v))} %` : pct(v)}`)
export const plural = (n: number, one: string, many = `${one}s`) => `${WHOLE.format(n)} ${n === 1 ? one : many}`

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const parts = (day: string) => day.split('-').map(Number) as [number, number, number]
export const dayWords = (day: string) => { const [, m, d] = parts(day); return `${d} ${MONTHS[m - 1]}` }
/** 0 = Monday. */
export const weekday = (day: string) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7
export const WEEKDAYS = WEEK
export const dayWithName = (day: string) => `${WEEK[weekday(day)]} ${parts(day)[2]}`
export const monthWords = (month: string) => { const [y, m] = month.split('-').map(Number); return `${LONG_MONTHS[m - 1]} ${y}` }

/** "1 to 24 Dec", "28 Nov to 3 Dec", "1 Dec 2025 to 7 Jan 2026"; one day: "24 Dec". `year`: always say it. */
export function rangeWords(first: string, last: string, options: { year?: boolean; long?: boolean } = {}): string {
  const [y1, m1, d1] = parts(first), [y2, m2, d2] = parts(last)
  const names = options.long ? LONG_MONTHS : MONTHS
  const end = `${d2} ${names[m2 - 1]}${options.year || y1 !== y2 ? ` ${y2}` : ''}`
  if (first === last) return end
  if (y1 !== y2) return `${d1} ${names[m1 - 1]} ${y1} to ${end}`
  return m1 === m2 && !options.long ? `${d1} to ${end}` : `${d1} ${names[m1 - 1]} to ${end}`
}
/** The hour a number was read, in the business's own time. */
export const clockWords = (iso: string | number, timeZone?: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', ...(timeZone ? { timeZone } : {}) })
/** "SE" → "Sweden"; a code that is no country stays as it is. */
export function countryWords(code: string): string {
  try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(code === 'UK' ? 'GB' : code) ?? code } catch { return code }
}
/** Shop titles are long: the part before the first comma is what a person calls the product. */
export const shortTitle = (name: string) => name.split(/,|;| [–—|] /)[0].trim() || name
/** "Italian time" where we know the word, else the place: "time of Berlin". */
export const zoneWords = (timeZone: string) => (timeZone === 'Europe/Rome' ? 'Italian time' : `time of ${(timeZone.split('/').pop() ?? timeZone).replace(/_/g, ' ')}`)
