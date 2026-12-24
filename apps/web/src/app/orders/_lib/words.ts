/** Orders — how a time, a sum and a reason are written on its lists, its window and Today. Pure. */
import { durationWords } from '@nexus/shared/message-clock'
import type { AllOrdersRow, OrderLine, OrderMoney, OrderRow } from '@nexus/shared/orders'
import { moneyWords } from '../../fulfillment/_lib/money'
import { countryWords, euros } from '../../insights/_lib/words'
import { clockAt, rowTime, sameDay, SHOP_ZONE } from '../../messages/_lib/timeWords'

export const NOT_KNOWN = 'Not known'
const DAY = 86_400_000

/** When it was bought, short: "Today 07:58", "Wed 18:02" in the last six days, then "3 Nov", "3 Nov 2025". */
export function boughtWords(at: string | null, now: Date): string {
  if (!at) return NOT_KNOWN
  if (sameDay(at, now)) return `Today ${clockAt(at)}`
  const near = now.getTime() - Date.parse(at) < 6 * DAY
  return near ? `${new Intl.DateTimeFormat('en-GB', { timeZone: SHOP_ZONE, weekday: 'short' }).format(new Date(at))} ${clockAt(at)}` : rowTime(at, now)
}

/** "7 h 48 min" while it is near, then "27 h". */
const leftWords = (ms: number): string => {
  const minutes = Math.floor(ms / 60_000), hours = Math.floor(minutes / 60)
  return hours >= 1 && hours < 12 && minutes % 60 ? `${hours} h ${minutes % 60} min` : durationWords(ms)
}
export interface Due { words: string; tone: string; /** "7 h 48 min left"; null = the day is far enough. */ left: string | null; late: boolean }
/** The ship-by clock of a row: "Today 17:00" and "7 h left". The day and the tone come from the server. */
export function dueOf(row: Pick<OrderRow, 'shipBy'>, now: Date): Due | null {
  if (!row.shipBy) return null
  const ms = Date.parse(row.shipBy.at) - now.getTime()
  const words = row.shipBy.words
  return { words: words.charAt(0).toUpperCase() + words.slice(1), tone: row.shipBy.tone, late: ms < 0, left: ms > 0 && ms < 2 * DAY ? `${leftWords(ms)} left` : null }
}

export const totalWords = (row: Pick<OrderRow, 'total'>) => moneyWords(row.total.amount, row.total.currency)

/** "€41.60"; "Not known" with why; null = nobody asked, or this person may not see it. */
export function profitOf(money: OrderMoney | null | undefined): { words: string; why: string | null; minus: boolean } | null {
  if (money === undefined) return null
  if (money === null) return { words: NOT_KNOWN, why: 'The channel has not said the price yet', minus: false }
  if (money.profit === null) return { words: NOT_KNOWN, why: money.why.join('. ') || null, minus: false }
  return { words: euros(money.profit), why: money.feesSure && money.shippingSure ? null : 'About: the channel has not said the last sum yet', minus: money.profit < 0 }
}

/** "Kassel · Germany", "Verona · 2 orders". */
export function placeWords(row: Pick<OrderRow, 'city' | 'country' | 'buyerOrders'>): string {
  const second = row.buyerOrders && row.buyerOrders > 1 ? `${row.buyerOrders} orders` : row.country ? countryWords(row.country) : null
  return [row.city, second].filter(Boolean).join(' · ')
}

/** "Track Boots · Black", "+1 more" beside it. */
export const productWords = (line: OrderLine | undefined): string => (line ? [line.name, line.colour].filter(Boolean).join(' · ') : 'No product known')
/** "43 × 1", "× 2" when the product has no size. */
export const pieceWords = (line: Pick<OrderLine, 'size' | 'quantity'>): string => `${line.size ? `${line.size} ` : ''}× ${line.quantity}`

/** "We · DHL", "Amazon". */
export const shipsWords = (row: Pick<AllOrdersRow, 'ships' | 'tracking'>): string => (row.ships === 'AMAZON' ? 'Amazon' : `We${row.tracking?.carrier ? ` · ${row.tracking.carrier}` : ''}`)

/** Does the row hold these words (number, buyer, product, SKU)? A search inside a list that is read already. */
export function rowHas(row: OrderRow, typed: string): boolean {
  const words = typed.trim().toLowerCase()
  return !words || [row.number, row.buyer, row.city, ...row.lines.flatMap((l) => [l.name, l.sku, l.orderedSku, l.size])].some((v) => v?.toLowerCase().includes(words))
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`
/** A sum of the euro list with a real minus in front: what goes away. */
export const minusEuros = (cents: number) => euros(-Math.abs(cents))
