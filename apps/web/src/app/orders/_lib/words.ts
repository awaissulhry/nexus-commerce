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

const STILL_OURS: readonly string[] = ['NOT_PAID', 'PENDING', 'TO_SHIP', 'NO_STOCK', 'WAITS_SIZE', 'WAITS_ADDRESS', 'ON_HOLD', 'CANCEL_ASKED', 'LABEL_READY', 'PART_LEFT']
/** A parcel of it still has to leave from here: in the trash no ship queue shows it any more, so the page asks first. */
export const mustShip = (row: Partial<Pick<OrderRow, 'ships' | 'state'>>): boolean => row.ships === 'US' && !!row.state && STILL_OURS.includes(row.state)

/** `paper`: an invoice or a credit note holds it (11 years after the last one, in place of 7 after the sale). */
export interface Kept { channelOrderId: string; until: string; reason: string; paper?: boolean }
/** The orders "Delete for good" left where they are, and why; null = all of them went. */
export function keptWords(kept: readonly Kept[] | undefined): string | null {
  if (!kept?.length) return null
  if (kept.length === 1) return `Order ${kept[0].channelOrderId} stays. ${kept[0].reason}`
  const first = kept.map((one) => one.until).sort()[0]
  return `${kept.length} orders stay: orders must stay at least 7 years${kept.some((one) => one.paper) ? ', with an invoice or a credit note 11' : ''}. The first can go on ${new Intl.DateTimeFormat('en-GB', { timeZone: SHOP_ZONE, day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(first))}.`
}

/** What the buyer paid. Amazon holds the price of a new order back, and no order is worth nothing there: 0 = nobody knows it yet. */
export const totalWords = (row: Pick<OrderRow, 'total'> & Partial<Pick<OrderRow, 'channel' | 'state'>>, notYet = 'No price yet') =>
  row.total.amount === 0 && (row.channel === 'AMAZON' || row.state === 'NOT_PAID') ? (row.state === 'CANCELLED' ? 'No price' : notYet) : moneyWords(row.total.amount, row.total.currency)
/** The same in the window of the order, where there is room for the reason. */
export const totalInWindow = (row: Parameters<typeof totalWords>[0]) => totalWords(row, 'Awaiting payment')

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

/** After "Ask for a review": who is asked, and who is not with the reason. An answer that asked nobody is no good news. Pure. */
export function reviewWords(answer: { results?: ReadonlyArray<{ outcome: string; words: string }>; words?: string }): { good: string | null; bad: string | null } {
  const { results } = answer
  if (!results?.length) return { good: null, bad: answer.words ?? 'No buyer was asked.' }
  const of = (...outcomes: string[]) => results.filter((one) => outcomes.includes(one.outcome))
  const sent = of('sent').length, waits = of('waiting').length, not = of('not_sent', 'failed', 'held')
  const good = [sent > 0 && `${plural(sent, 'buyer')} asked for a review`, waits > 0 && `${sent ? waits : plural(waits, 'request')} ${waits === 1 ? 'waits' : 'wait'} to be sent`].filter(Boolean).join(', ')
  return { good: good ? `${good}.` : null, bad: not.length ? `${plural(not.length, 'buyer')} not asked: ${[...new Set(not.map((one) => one.words))].slice(0, 3).join(' ')}` : null }
}
/** What "+2 more" stands for: "Rain Gloves · Black, L × 1; Track Boots, 43 × 1". */
export const otherLines = (row: Pick<OrderRow, 'lines' | 'moreLines'>): string =>
  [...row.lines.slice(1).map((line) => `${productWords(line)}, ${pieceWords(line)}`), row.moreLines > 0 && `${row.moreLines} more in the order`].filter(Boolean).join('; ')
/** The same on a phone, where nothing can be pointed at: "+2 more". */
export const moreLinesWords = (row: Pick<OrderRow, 'lines' | 'moreLines'>): string | null => { const more = row.lines.length + row.moreLines - 1; return more > 0 ? `+${more} more` : null }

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

/** The third button of an order that waits for goods: put it on hold, or let it go again. Two buttons stand in the row; this one behind its ⋯, on the phone beside them. */
export const holdAfter = (row: Pick<OrderRow, 'need'>) => (row.need?.verbs ?? []).slice(2).filter((verb) => verb.id === 'hold' || verb.id === 'release')
/** The buttons beside the next step in the order window: its bar has Hold and Release already, so there they stand only when they ARE the next step. */
export const stepVerbs = (need: NonNullable<OrderRow['need']>) => need.verbs.filter((verb, i) => i === 0 || (verb.id !== 'hold' && verb.id !== 'release'))
