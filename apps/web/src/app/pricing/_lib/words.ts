/** Pricing — how money, percents, days and places are written. */
import { amountError, typedAmount, typedCents as readCents } from '@/lib/typed-money'

export { shortTitle } from '../../insights/_lib/words'

const writers = new Map<string, Intl.NumberFormat>()
function writer(currency: string): Intl.NumberFormat {
  let w = writers.get(currency)
  if (!w) { w = new Intl.NumberFormat('en-GB', { style: 'currency', currency }); writers.set(currency, w) }
  return w
}
/** 16990 EUR → €169.90, with a true minus. */
export const money = (cents: number, currency: string) => writer(currency).format(cents / 100).replace('-', '−')
export const signOf = (currency: string) => writer(currency).formatToParts(0).find((p) => p.type === 'currency')?.value ?? currency
/** The number and its sign stay on one line. */
export const pct = (value: number) => `${Math.round(value)}\u00a0%`.replace('-', '−')
/** One minus in front, whatever the number brings along: never "−−4 %". */
export const minus = (words: string) => `−${words.replace(/^[-−]+/, '')}`
/** What a buyer reads as "less": "−18 %", "less than 1 %". */
export const lessWords = (percent: number) => (Math.round(percent) >= 1 ? minus(pct(percent)) : 'less than 1 %')
/** The price a person types: "159,90" and "159.90" are the same (`lib/typed-money.ts`). null = no price, or one that reads two ways ("1.159"). */
export function typedCents(text: string): number | null {
  const cents = readCents(text)
  return typeof cents === 'number' && cents > 0 ? cents : null
}
/** A percent or a number of days, read like money: "12,5" and "12.5" are the same. null = empty, under 0, or a text that reads two ways. */
export const typedNumber = (text: string): number | null => typedAmount(text) ?? null
/** What stands under a box when the typed text is no price; null = it is one, or the box is empty. */
export function amountProblem(text: string, what = 'A price'): string | null {
  const n = typedAmount(text)
  return n === null ? null : n === 0 || /^\s*[-−–]/.test(text) ? `${what} is more than 0.` : n === undefined ? amountError(text)! : null
}
/** What stands in the box when it opens: the plain number, as people type it. */
export const toType = (cents: number | null) => (cents === null ? '' : (cents / 100).toFixed(2))

export const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : more}`

const utc = (day: string) => new Date(`${day}T00:00:00Z`)
const dayFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const longFormat = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
/** 31 Jan */
export const shortDay = (day: string) => dayFormat.format(utc(day)).replace('Sept', 'Sep')
/** Fri 15 Jan */
export const longDay = (day: string) => longFormat.format(utc(day)).replace(',', '').replace('Sept', 'Sep')
export const addDays = (day: string, n: number) => new Date(utc(day).getTime() + n * 86_400_000).toISOString().slice(0, 10)
export const today = (zone = 'Europe/Rome') => new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date())
export const clock = (at: string | number, zone = 'Europe/Rome') => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: zone }).format(new Date(at))
/** "Today 08:40" · "Yesterday 17:05" · "Mon 4 Jan 09:20" */
export function momentWords(at: string, now = Date.now(), zone = 'Europe/Rome'): string {
  const of = (t: number) => new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date(t))
  const day = of(Date.parse(at))
  return `${day === of(now) ? 'Today' : day === of(now - 86_400_000) ? 'Yesterday' : longDay(day)} ${clock(at, zone)}`
}

/** ["Amazon IT", "Amazon DE", "Shopify"] → ["Amazon IT, DE", "Shopify"]: a channel once, with its markets. */
export function placeLines(names: readonly string[]): string[] {
  const by = new Map<string, string[]>()
  for (const name of names) {
    const [, channel, code] = /^(.*?)(?: ([A-Z]{2}))?$/.exec(name) ?? [null, name, undefined]
    const codes = by.get(channel!) ?? []
    if (code) codes.push(code)
    by.set(channel!, codes)
  }
  return [...by].map(([channel, codes]) => (codes.length ? `${channel} ${codes.join(', ')}` : channel))
}
