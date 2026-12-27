/** Channels and Settings — how times, money and changes read. Pure; `words.vitest.test.ts` pins them. */
import type { OrderReading } from './types'

const DAY = 86_400_000
const pad = (n: number) => String(n).padStart(2, '0')
/** The clock of the shop, wherever the browser stands: the same moment reads the same for everybody (Messages does it too). */
const ZONE = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' })
interface Wall { year: number; month: number; day: number; hour: number; minute: number }
const wall = (at: Date): Wall => Object.fromEntries(ZONE.formatToParts(at).filter((p) => p.type !== 'literal').map((p) => [p.type, Number(p.value)])) as unknown as Wall
export const clock = (at: Date): string => { const w = wall(at); return `${pad(w.hour)}:${pad(w.minute)}` }
const midnight = (at: Date) => { const w = wall(at); return Date.UTC(w.year, w.month - 1, w.day) }
export const daysAgo = (at: Date, now: Date): number => Math.round((midnight(now) - midnight(at)) / DAY)
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** "Today", "Yesterday", "Mon 4 Jan", "4 Jan 2025" when it is another year. */
export function dayWords(at: Date, now: Date): string {
  const ago = daysAgo(at, now)
  if (ago === 0) return 'Today'
  if (ago === 1) return 'Yesterday'
  const w = wall(at)
  return w.year === wall(now).year ? `${DAYS[new Date(midnight(at)).getUTCDay()]} ${w.day} ${MONTHS[w.month - 1]}` : dateWords(at)
}
/** "14 Mar 2028". */
export const dateWords = (at: Date): string => { const w = wall(at); return `${w.day} ${MONTHS[w.month - 1]} ${w.year}` }
/** "today 08:20", "yesterday 18:20", "Mon 4 Jan 16:12". In the middle of a sentence. */
export function momentWords(at: Date, now: Date): string {
  const day = dayWords(at, now)
  return `${day === 'Today' || day === 'Yesterday' ? day.toLowerCase() : day} ${clock(at)}`
}
/** "2 min ago", "3 h ago"; from two days on the day itself. */
export function agoWords(at: Date, now: Date): string {
  const minutes = Math.max(0, Math.round((now.getTime() - at.getTime()) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h ago`
  return dayWords(at, now)
}
/** "14 months left", "19 days left", "50 min left", "ended". */
export function leftWords(end: Date, now: Date): string {
  const ms = end.getTime() - now.getTime()
  if (ms <= 0) return 'ended'
  const one = (n: number, unit: string) => `${n} ${unit}${n === 1 || unit === 'min' ? '' : 's'} left`
  if (ms < 60 * 60_000) return one(Math.max(1, Math.round(ms / 60_000)), 'min')
  if (ms < 2 * DAY) return one(Math.round(ms / 3_600_000), 'hour')
  if (ms < 90 * DAY) return one(Math.round(ms / DAY), 'day')
  return one(Math.round(ms / (30.44 * DAY)), 'month')
}

const SIGN: Record<string, string> = { EUR: '€', GBP: '£', USD: '$' }
/** A value of a change: money with its sign and two digits, everything else as it is. */
export function valueWords(value: string | null, currency: string | null): string | null {
  if (value === null || !currency) return value
  const n = Number(value)
  if (!Number.isFinite(n)) return value
  const text = n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return SIGN[currency] ? `${SIGN[currency]}${text}` : `${text} ${currency}`
}
export interface Changed { label: string; from: string | null; to: string | null; currency?: string | null }
export const changeLine = (c: Changed) => ({ label: c.label, from: valueWords(c.from, c.currency ?? null), to: valueWords(c.to, c.currency ?? null) })

export const count = (n: number): string => n.toLocaleString('en-GB')
export const plural = (n: number, one: string, more = `${one}s`): string => `${count(n)} ${n === 1 ? one : more}`

/** The two letters of a channel's tile. No brand logo. */
const SHORT: Record<string, string> = { AMAZON: 'Az', EBAY: 'eB', SHOPIFY: 'Sh', ETSY: 'Et', AMAZON_ADS: 'Ad', META: 'Me', GOOGLE: 'Go', WOOCOMMERCE: 'Wo' }
export const channelShort = (channel: string | null): string => (channel ? SHORT[channel] ?? channel.slice(0, 2) : 'Nx')
export const channelTone = (channel: string | null): number => ({ AMAZON: 4, EBAY: 5, SHOPIFY: 2, ETSY: 3, AMAZON_ADS: 1, META: 1, GOOGLE: 1 })[channel ?? ''] ?? 6
/** "eBay · Main shop"; an account without a name of its own is the channel alone. */
export const accountTitle = (a: { channelName: string; name: string }): string => (a.name ? `${a.channelName} · ${a.name}` : a.channelName)

/** Where a person takes the right away at the channel, when Nexus cannot do it from here (the channel's spec: `revokeHint`). */
export interface RevokeHint { url: string; label: string; detail: string }
/**
 * What is left after "Disconnect". Null: the channel took the right away, nothing is left. Otherwise Nexus threw its own copy of
 * the keys away, and the channel still lists Nexus as allowed: the person must hear it, with the way to the place.
 */
export function leftAtChannel(gone: { revokedAtChannel: boolean; revokeHint: RevokeHint | null }, channelName: string): { title: string; text: string; link: { href: string; words: string } | null } | null {
  if (gone.revokedAtChannel) return null
  const title = `One step is left at ${channelName}`
  if (!gone.revokeHint) return { title, text: `Nexus does not use the account any more, but ${channelName} still lists Nexus as allowed. Take Nexus away in the settings of ${channelName}.`, link: null }
  return { title, text: `Nexus does not use the account any more, but ${channelName} still lists Nexus as allowed. You find it here: ${gone.revokeHint.label}.`, link: { href: gone.revokeHint.url, words: `Open ${channelName}` } }
}

/** Are the orders of this shop read? One sentence, and whether a person has to do something. */
export function ordersWords(orders: OrderReading, now: Date): { words: string; ask: boolean } {
  if (orders.since) return { words: `Orders are read from ${momentWords(new Date(orders.since), now)} on.`, ask: false }
  return { words: 'Orders of this shop are not read. New orders do not come in, and they take no stock.', ask: true }
}
export interface OrdersChoice { id: 'now' | 'earlier'; label: string; /** What happens then, one line each. */ happens: string[] }
/** The look before "Read its orders": what each choice does with orders and stock. Nobody can say how many orders came meanwhile, so it says the days. */
export function ordersChoices(orders: OrderReading, now: Date): OrdersChoice[] {
  const open = orders.openOrders
  const stock = 'Each new order takes its pieces out of your stock, on every channel.'
  return [
    { id: 'now', label: `From now on (${momentWords(now, now)})`, happens: [
      stock,
      orders.earlier ? `Orders placed while the shop was away (${plural(orders.earlier.awayDays, 'day')}) do not come in. Look for them in Shopify.` : 'Older orders do not come in.',
      ...(open ? [`${plural(open, 'order')} of this shop ${open === 1 ? 'is' : 'are'} still open here. What Shopify does with ${open === 1 ? 'it' : 'them'} later (sent, cancelled, paid back) is not read.`] : []),
    ] },
    ...(orders.earlier ? [{ id: 'earlier' as const, label: `From the old day on (${momentWords(new Date(orders.earlier.since), now)})`, happens: [
      stock,
      `The shop was away since ${momentWords(new Date(orders.earlier.awaySince), now)}: ${plural(orders.earlier.awayDays, 'day')} of orders can come in, and they take stock too. Each one comes when something happens to it in Shopify, not all at once.`,
      ...(open ? [`${plural(open, 'order')} still open here ${open === 1 ? 'goes' : 'go'} on as before.`] : []),
    ] }] : []),
  ]
}
