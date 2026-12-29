/**
 * Messages — the order beside the chat, in words: money, the ship-by line, why the parcel waits, what "Hold" and "Release"
 * did. The two are Fulfillment's own routes: a parcel is held there; an order without a parcel is only hidden from the Ship
 * queue until 2 hours before ship-by, and the page says exactly that. Pure.
 */
import type { OrderLineView, OrderView } from '@nexus/shared/messages'
import { momentWords } from './timeWords'

export function money(total: OrderView['total']): string {
  const value = Number(total.amount)
  if (!Number.isFinite(value)) return 'Not known'
  try { return new Intl.NumberFormat('en-IE', { style: 'currency', currency: total.currency }).format(value) } catch { return `${total.amount} ${total.currency}` }
}
/** "Black · size M · 1 piece" without the size: the page draws that bold. */
export function lineFacts(lines: readonly OrderLineView[]): { colour: string | null; size: string | null; count: string } {
  const first = lines[0]
  const pieces = first?.quantity ?? 0
  return { colour: first?.colour ?? null, size: first?.size ?? null, count: lines.length > 1 ? `+${lines.length - 1} more` : `${pieces} ${pieces === 1 ? 'piece' : 'pieces'}` }
}
export const hasLeft = (order: OrderView): boolean => !!order.shippedAt || ['SHIPPED', 'PARTIALLY_SHIPPED', 'DELIVERED', 'RETURNED', 'REFUNDED'].includes(order.status)

/** The amber line: why the parcel waits and when that ends; null = it does not wait. */
export function waitLine(order: OrderView, now: Date): string | null {
  const { wait } = order
  if (wait) {
    const why = (wait.reason ?? 'The parcel waits').replace(/[.\s]+$/, '')
    // A late order without a parcel: a person holds it, and only Release ends that.
    if (wait.until === null) return `${why}. It has no end: release it when it can go.`
    return wait.stopsParcel ? `${why}. Ends by itself ${momentWords(wait.until, now)}.` : `Hidden from the Ship queue until ${momentWords(wait.until, now)}. A label can still be bought.`
  }
  return order.notes.find((note) => note.words.startsWith('On hold'))?.words ?? null
}

/** Said when a late Amazon order is held: the clock there goes on. Empty for every other order. */
export const lateAtAmazon = (order: OrderView, now: Date): string =>
  order.channel === 'AMAZON' && !!order.shipBy && Date.parse(order.shipBy.at) < now.getTime() ? ' It is late: a hold makes your late shipment rate at Amazon worse.' : ''

const TWO_HOURS = 2 * 3_600_000
/** When a hidden order comes back: 2 hours before ship-by; null = too late, or no ship-by to count from. */
export function hideUntil(order: OrderView, now: Date): string | null {
  if (!order.shipBy) return null
  const until = new Date(new Date(order.shipBy.at).getTime() - TWO_HOURS)
  return until.getTime() > now.getTime() + 5 * 60_000 ? until.toISOString() : null
}
export interface Skipped { orderId?: string; reason: string; detail?: string }
export const noParcel = (skipped: readonly Skipped[] | undefined): boolean => !!skipped?.some((skip) => skip.reason === 'NO_SHIPMENT')
export const skippedWords = (skipped: readonly Skipped[] | undefined, fallback: string): string => skipped?.find((skip) => skip.detail)?.detail ?? fallback

/** The labels a cancel could not void: they stay paid. The server names them (order-cancellation/index.ts `labelsPaid`). */
export interface PaidLabel { carrier: string; tracking: string | null; costCents: number | null; why: string }
/** Who sold the label, as people know it. */
const SOLD_BY: Record<string, string> = { AMAZON_BUY_SHIPPING: 'Amazon Buy Shipping', SENDCLOUD: 'Sendcloud' }
/** The words after a cancel; null = every label is void, nothing more to say. */
export function paidLabelWords(number: string, labels: readonly PaidLabel[] | null | undefined): string | null {
  if (!labels?.length) return null
  const names = labels.map((l) => [SOLD_BY[l.carrier] ?? l.carrier, l.tracking, l.costCents === null ? null : `€${(l.costCents / 100).toFixed(2)}`].filter(Boolean).join(' '))
  return `Order ${number} is cancelled, but ${names.length === 1 ? 'a label is' : `${names.length} labels are`} still paid: ${names.join(', ')}. Do not use ${names.length === 1 ? 'it' : 'them'}. Cancel ${names.length === 1 ? 'it' : 'them'} at the carrier.`
}

/** What a cancel from here costs, said before the press. */
export function cancelCost(channel: string): { tone: 'warning' | 'info'; title: string; words: string } {
  if (channel === 'AMAZON') return { tone: 'warning', title: 'A cancel from here counts against the shop.', words: 'Better: ask the buyer to press “Cancel items” in “Your Orders”. Their own cancel does not count.' }
  if (channel === 'EBAY') return { tone: 'info', title: 'Pick “The buyer asked for it” only when they did.', words: 'That reason is not a defect on eBay. “Out of stock” is one.' }
  return { tone: 'info', title: 'No effect on any score.', words: 'Look that the buyer gets the money back: a cancel alone does not always pay it.' }
}
