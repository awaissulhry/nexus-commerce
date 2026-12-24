/** Pricing — how money, percents, days and places are written. */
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
export const pct = (value: number) => `${Math.round(value)} %`.replace('-', '−')
/** The number a person types: "159,90", "159.90", "1.159,90" → cents; null = no price. */
export function typedCents(text: string): number | null {
  const clean = text.replace(/[\s\u00a0'€£$]/g, '')
  if (!clean || !/^\d[\d.,]*$/.test(clean)) return null
  const last = Math.max(clean.lastIndexOf(','), clean.lastIndexOf('.'))
  // The last mark stands before the cents when one or two digits follow it; else every mark parts thousands.
  const cents = last >= 0 && clean.length - last - 1 <= 2 && clean.length - last - 1 > 0
  const whole = (cents ? clean.slice(0, last) : clean).replace(/[.,]/g, '')
  const value = Number(`${whole || '0'}.${cents ? clean.slice(last + 1) : '0'}`)
  return Number.isFinite(value) && value > 0 ? Math.round(value * 100) : null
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
