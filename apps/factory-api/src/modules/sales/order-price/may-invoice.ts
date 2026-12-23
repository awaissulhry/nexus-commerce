import { DomainError, type Issue } from '@nexus/factory-domain/core/errors'
import { PRICE_AGREED_ACTION, PRICE_GIVEN_ACTION, priceHoldWords, type PriceHold } from '@nexus/factory-domain/sales/order-price/rules'
import { SPLIT_OFF_ACTION } from '@nexus/factory-domain/sales/orders-depth/rules'
import { serverClock } from '../../../core/time'
import { pricedOrderLines, priceFactsOf, priceRecordOf, type PriceLine, type Reader } from './facts'

/**
 * MAY THESE ORDER LINES BE INVOICED, as far as their price goes: the one answer for every way an invoice is made (./facts priceFactsOf reads it
 * from the order's history; the rule is factory-domain sales/order-price priceHoldOf). A line that may be invoiced is not in the map.
 */
export interface InvoiceHold {
  readonly why: PriceHold
  readonly orderId: string
  readonly orderNumber: string
  readonly what: string
  readonly customer: string
}

export async function priceHoldsInvoice(db: Reader, orderLineIds: readonly string[], now: Date = serverClock.now()): Promise<Map<string, InvoiceHold>> {
  const holds = new Map<string, InvoiceHold>()
  const prices = await linePricesOf(db, orderLineIds, now)
  const waiting = [...prices].filter(([, line]) => line.hold !== null)
  if (waiting.length === 0) return holds
  const orders = await db.salesOrder.findMany({ where: { id: { in: [...new Set(waiting.map(([, line]) => line.orderId))] } }, select: { id: true, number: true, party: { select: { legalName: true, tradeName: true } } } })
  const of = new Map(orders.map((order) => [order.id, order]))
  for (const [lineId, line] of waiting) {
    const order = of.get(line.orderId)
    holds.set(lineId, { why: line.hold!, orderId: line.orderId, orderNumber: order?.number ?? '', what: line.what, customer: order?.party.tradeName?.trim() || order?.party.legalName || '' })
  }
  return holds
}

/** The price of one order line and where it stands, as every page and every paper says it. */
export interface LinePriceNow {
  readonly orderId: string
  readonly what: string
  /** Null: still to come. */
  readonly price: string | null
  readonly bySize: PriceLine['bySize']
  readonly from: PriceLine['from']
  /** Why it is not invoiced yet; null: nothing is open about it. */
  readonly hold: PriceHold | null
}

/**
 * THE PRICES OF MANY ORDER LINES AT ONCE, for a list of invoices, of shipments, of orders: the same answer as for one (priceFactsOf). An order whose
 * prices were never talked about (no price to come or typed later, no change, no split, no second person) has nothing that could hold them, so its
 * history is not read: the number of reads does not grow with the list, only with the orders whose price is really a question.
 */
export async function linePricesOf(db: Reader, orderLineIds: readonly string[], now: Date = serverClock.now()): Promise<Map<string, LinePriceNow>> {
  const wanted = [...new Set(orderLineIds)]
  const out = new Map<string, LinePriceNow>()
  if (wanted.length === 0) return out
  const rows = await db.salesOrderLine.findMany({ where: { id: { in: wanted } }, select: { id: true, orderId: true } })
  const orderIds = [...new Set(rows.map((row) => row.orderId))]
  const talked = await pricesTalkedAbout(db, orderIds)
  for (const line of await pricedOrderLines(db, orderIds.filter((id) => !talked.has(id)))) out.set(line.lineId, { orderId: line.orderId, what: line.what, price: line.price, bySize: line.bySize ?? null, from: line.from, hold: null })
  for (const orderId of talked) {
    const record = await priceRecordOf(db, 'ORDER', orderId)
    if (!record) continue
    const facts = await priceFactsOf(db, record, now)
    for (const line of facts.lines) out.set(line.lineId, { orderId, what: line.what, price: line.price, bySize: line.bySize ?? null, from: line.from, hold: facts.holds.get(line.lineId) ?? null })
  }
  const asked = new Set(wanted)
  for (const lineId of [...out.keys()]) if (!asked.has(lineId)) out.delete(lineId)
  return out
}

/** The orders of these whose history says something about a price. */
async function pricesTalkedAbout(db: Reader, orderIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (orderIds.length === 0) return new Set()
  const ids = [...orderIds]
  const [toCome, changes, tasks, requests] = await Promise.all([
    db.salesOrderLine.findMany({ where: { orderId: { in: ids }, priceToFollow: true }, select: { orderId: true }, distinct: ['orderId'] }),
    db.salesOrderAmendment.findMany({ where: { orderId: { in: ids } }, select: { orderId: true }, distinct: ['orderId'] }),
    db.approvalTask.findMany({ where: { kind: 'SALES_ORDER', recordType: 'SalesOrder', recordId: { in: ids } }, select: { recordId: true }, distinct: ['recordId'] }),
    db.portalOrderRequest.findMany({ where: { salesOrderId: { in: ids } }, select: { id: true, salesOrderId: true } }),
  ])
  const orderOf = new Map<string, string>([...ids.map((id) => [id, id] as const), ...requests.map((row) => [row.id, row.salesOrderId!] as const)])
  const told = await db.auditLog.findMany({ where: { recordId: { in: [...orderOf.keys()] }, action: { in: [PRICE_GIVEN_ACTION, PRICE_AGREED_ACTION, SPLIT_OFF_ACTION] } }, select: { recordId: true }, distinct: ['recordId'] })
  return new Set([...toCome.map((row) => row.orderId), ...changes.map((row) => row.orderId), ...tasks.map((row) => row.recordId), ...told.flatMap((row) => (row.recordId ? [orderOf.get(row.recordId)!] : []))])
}

/** `check/<code>/<the order's id>`, with the order's number as its label: the page opens "Set the price" of that very order. */
export const PRICE_TO_FOLLOW_STOP = 'check/PRICE_TO_FOLLOW'
export const PRICE_NOT_AGREED_STOP = 'check/PRICE_NOT_AGREED'

/** The refusal in words, one line per order and reason; nothing waits: nothing. Never passed on the invoice: the way out is on the order. */
export function refusePriceHolds(holds: ReadonlyMap<string, InvoiceHold>): void {
  if (holds.size === 0) return
  const issues = new Map<string, Issue>()
  for (const hold of holds.values()) {
    const path = `${hold.why === 'TO_FOLLOW' ? PRICE_TO_FOLLOW_STOP : PRICE_NOT_AGREED_STOP}/${hold.orderId}`
    if (issues.has(path)) continue
    const lines = [...holds.values()].filter((other) => other.orderId === hold.orderId && (other.why === 'TO_FOLLOW') === (hold.why === 'TO_FOLLOW'))
    const names = [...new Set(lines.map((line) => line.what))].join(', ')
    const why = priceHoldWords(hold.why, hold.customer)
    const words = { en: `Order ${hold.orderNumber}, ${names}: ${why.en}`, it: `Ordine ${hold.orderNumber}, ${names}: ${why.it}` }
    issues.set(path, { path, message: words.en, label: hold.orderNumber, words })
  }
  const all = [...issues.values()]
  throw new DomainError('conflict', all.map((issue) => issue.message).join(' '), all)
}
