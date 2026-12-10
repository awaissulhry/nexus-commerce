/**
 * Part shipments (PR A, docs/fulfillment-redesign/outbound/part-ship-edit-address/plan.md) — the order lines ONE parcel
 * carries, each with the parcel's own quantity (ShipmentItem.orderItemId → OrderItem). Used by the channel tracking
 * uploads (each parcel confirms only its own lines), the label purchase (weight, Buy Shipping itemList, Sendcloud
 * parcel_items), the rate shop and the customs reads.
 *
 * `whole` = the parcel is the whole order: it has no items (an older row), or its items cover every order line at full
 * quantity. A whole parcel keeps today's whole-order behaviour everywhere (an Amazon feed without <Item>, every eBay line,
 * every open Shopify fulfillment order). A parcel item that names no order line of this order is `unmapped`.
 */
export interface ParcelItem { orderItemId: string | null; quantity: number }

export interface ParcelLines<T> {
  whole: boolean
  /** The order lines in the parcel, each with the parcel's quantity (the whole order when `whole` is true). */
  lines: T[]
  /** Parcel items whose order line is unknown (no orderItemId, or a line not on this order). */
  unmapped: number
}

export function parcelLines<T extends { id: string; quantity: number }>(orderItems: readonly T[], parcelItems: readonly ParcelItem[] | null | undefined): ParcelLines<T> {
  const items = (parcelItems ?? []).filter((it) => it.quantity > 0)
  if (items.length === 0) return { whole: true, lines: [...orderItems], unmapped: 0 }
  const known = new Set(orderItems.map((it) => it.id))
  const qty = new Map<string, number>()
  let unmapped = 0
  for (const it of items) {
    if (!it.orderItemId || !known.has(it.orderItemId)) { unmapped++; continue }
    qty.set(it.orderItemId, (qty.get(it.orderItemId) ?? 0) + it.quantity)
  }
  const lines = orderItems.filter((it) => (qty.get(it.id) ?? 0) > 0).map((it) => ({ ...it, quantity: Math.min(qty.get(it.id)!, it.quantity) }))
  const whole = unmapped === 0 && orderItems.every((it) => !(it.quantity > 0) || (qty.get(it.id) ?? 0) >= it.quantity)
  return whole ? { whole: true, lines: [...orderItems], unmapped: 0 } : { whole: false, lines, unmapped }
}

/**
 * A part parcel whose lines cannot be named to the channel (a parcel item with no order line, or an order line with no
 * channel line id). Nothing is sent: a whole-order confirmation would tell the buyer the rest shipped too.
 */
export class ParcelLinesError extends Error {
  readonly code = 'PARCEL_LINES_UNKNOWN'
  constructor(message: string) {
    super(message)
    this.name = 'ParcelLinesError'
  }
}

/**
 * The Tracking to channels row's words for a part parcel whose item has no channel line id (Owner wording, 2026-12-10):
 * what is wrong, and what the operator can do. Nothing was sent.
 */
export function noChannelLineIdSentence(channel: 'Amazon' | 'eBay' | 'Shopify'): string {
  return `This parcel's item has no ${channel} line id, so ${channel} cannot be told which item shipped. Ship the rest, or mark it sent on ${channel} by hand.`
}

/** A string id from a channel metadata blob, else null. */
export function metaId(meta: unknown, ...keys: string[]): string | null {
  if (!meta || typeof meta !== 'object') return null
  for (const key of keys) {
    const v = (meta as Record<string, unknown>)[key]
    if (typeof v === 'string' && v) return v
    if (typeof v === 'number') return String(v)
  }
  return null
}
