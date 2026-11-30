import { orderLifeOf, type OrderLife } from '../order-life'
import type { LeftShipments } from '../portal-orders/status'
import type { SalesOrderStatus } from './orders'

/**
 * owr-s2-32 (C-O10c, the customer's Money tab; prototype rec.js:193 `work` = the orders past Draft and Sent, rec.js:221 `open` = work
 * not delivered; rec.js:223 the green line "Orders in work: € … Delivered: € …", rec.js:224 Balance "In work · Delivered · Orders")
 * — which of ONE customer's orders count as IN WORK and which as DELIVERED, and their worth per currency. Pure: the API reads the
 * orders the reader may see (apps/factory-api modules/sales/orders/customer-worth.ts) and asks this.
 *
 *   IN_WORK    the base's nine words (order-life.ts orderLifeOf: ONE rule with every door) Confirmed · In production · Ready to ship ·
 *              Shipped · At our warehouse — past Sent, not delivered
 *   DELIVERED  Delivered (the office's delivered mark, or every shipment that left arrived); and a CLOSED order, whatever its carrier
 *              said: a closed order is done (shipped, invoiced and paid, or closed by hand with a reason) — never "in work"
 *   no group   Draft · Sent (a request, or an order that waits for the office's yes) · Withdrawn (cancelled or refused): no worth
 *
 * The worth is the order's own net (SalesOrder.netAmount: the sum of its lines as accepted, minor units — the one price source of an
 * order; never a price looked up again), per currency, never added across currencies. The amounts are the price grain's: the API says
 * them only to a reader holding it.
 */

export const WORTH_GROUPS = ['IN_WORK', 'DELIVERED'] as const
export type WorthGroup = (typeof WORTH_GROUPS)[number]

/** Each of the nine words' group (null: no worth). */
export const WORTH_GROUP_OF_LIFE: Readonly<Record<OrderLife, WorthGroup | null>> = Object.freeze({
  DRAFT: null,
  SENT: null,
  CONFIRMED: 'IN_WORK',
  IN_PRODUCTION: 'IN_WORK',
  READY_TO_SHIP: 'IN_WORK',
  SHIPPED: 'IN_WORK',
  AT_OUR_WAREHOUSE: 'IN_WORK',
  DELIVERED: 'DELIVERED',
  WITHDRAWN: null,
})

/** A confirmed order's facts, as the sheet reads them for its life word. */
export interface WorthFacts {
  readonly status: SalesOrderStatus
  /** The shipments that left and those the carrier delivered (a SHIPPED order is Delivered once every one arrived). Left out: none. */
  readonly shipments?: LeftShipments | null
  /** A warehouse leg of one of its shipments arrived at our warehouse and was not sent on yet. */
  readonly atOurWarehouse?: boolean | null
}

/** The order's group (null: no worth). */
export function worthGroupOf(facts: WorthFacts): WorthGroup | null {
  if (facts.status === 'CLOSED') return 'DELIVERED'
  return WORTH_GROUP_OF_LIFE[orderLifeOf({ order: { status: facts.status, shipments: facts.shipments ?? null, atOurWarehouse: facts.atOurWarehouse ?? null } }).life]
}

/** One counted order: its currency, its own net (minor units) and its group. */
export interface WorthOrder {
  readonly currency: string
  readonly net: number
  readonly group: WorthGroup
}

/** One group's figures in one currency: how many orders and their net (minor units). */
export interface WorthFigure {
  readonly orders: number
  readonly net: number
}

export interface CurrencyWorth {
  readonly currency: string
  readonly inWork: WorthFigure
  readonly delivered: WorthFigure
}

/** The worth per currency (one entry per currency the orders are in, by code; never added across currencies). */
export function worthByCurrency(orders: readonly WorthOrder[]): CurrencyWorth[] {
  const out = new Map<string, { inWork: { orders: number; net: number }; delivered: { orders: number; net: number } }>()
  for (const order of orders) {
    const entry = out.get(order.currency) ?? { inWork: { orders: 0, net: 0 }, delivered: { orders: 0, net: 0 } }
    const figure = order.group === 'IN_WORK' ? entry.inWork : entry.delivered
    figure.orders += 1
    figure.net += order.net
    out.set(order.currency, entry)
  }
  return [...out.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([currency, entry]) => ({ currency, inWork: entry.inWork, delivered: entry.delivered }))
}
