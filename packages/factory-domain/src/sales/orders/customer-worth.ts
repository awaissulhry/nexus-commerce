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

// ── owr-s2-32 step 5c (C-O10c To collect; prototype rec.js:225 `payPlan(o).steps` "Deposit € 168: open · Rest on the invoice € 392: not
// due yet", PAY_STATE rec.js:618) — each payment step of an order in work, and its state, by the order Money tab's own rule (factory-web
// orders/record/money/plan.ts rowOf: waived · cancelled = not owed · paid (its request paid, or the goods' invoices cover an on-invoice
// step) · overdue (an advance step past its day) · part paid (money on it) · open (asked: an open request, or the goods' invoice out)),
// and the design's "not due yet" for a step not asked yet (no open request, no invoice). ──

/** A payment step's kind: the order's schedule steps, and an EXTRA deposit (a live request no step names). */
export const COLLECT_STEP_KINDS = ['DEPOSIT', 'EXTRA', 'BEFORE_SHIPPING', 'ON_DELIVERY', 'ON_INVOICE'] as const
export type CollectStepKind = (typeof COLLECT_STEP_KINDS)[number]
export const COLLECT_STATES = ['PAID', 'PART', 'OPEN', 'OVERDUE', 'NOT_DUE', 'WAIVED', 'NOT_OWED'] as const
export type CollectState = (typeof COLLECT_STATES)[number]

const ADVANCE_KINDS: readonly CollectStepKind[] = ['DEPOSIT', 'EXTRA', 'BEFORE_SHIPPING']
const ON_GOODS_KINDS: readonly CollectStepKind[] = ['ON_DELIVERY', 'ON_INVOICE']

/** One payment step's facts, as the server reads them (amounts in minor units, VAT included). */
export interface CollectStepFacts {
  readonly kind: CollectStepKind
  /** The step's status (an EXTRA deposit: its request's). */
  readonly status: 'OPEN' | 'PAID' | 'WAIVED' | 'CANCELLED'
  readonly amount: number
  /** YYYY-MM-DD; null: no day yet. */
  readonly dueDate: string | null
  /** An OPEN payment request asks it. */
  readonly asked: boolean
  /** Placed on its request so far. */
  readonly paid: number
  /** What the goods' invoices cover of an on-delivery / on-invoice step (coverageOf). */
  readonly covered: number
  /** A goods' invoice of the order is out (an on-delivery / on-invoice step is then asked). */
  readonly invoiced: boolean
}

/** The step's state (pure; `today` YYYY-MM-DD). */
export function collectStateOf(step: CollectStepFacts, today: string): CollectState {
  if (step.status === 'WAIVED') return 'WAIVED'
  if (step.status === 'CANCELLED') return 'NOT_OWED'
  const onGoods = ON_GOODS_KINDS.includes(step.kind)
  const coveredFull = onGoods && step.amount > 0 && step.covered >= step.amount
  if (step.status === 'PAID' || coveredFull) return 'PAID'
  if (ADVANCE_KINDS.includes(step.kind) && step.dueDate !== null && step.dueDate < today) return 'OVERDUE'
  if (step.paid > 0 || step.covered > 0) return 'PART'
  return step.asked || (onGoods && step.invoiced) ? 'OPEN' : 'NOT_DUE'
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
