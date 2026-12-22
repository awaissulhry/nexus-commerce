import { DomainError, type Issue } from '@nexus/factory-domain/core/errors'
import { priceHoldWords, type PriceHold } from '@nexus/factory-domain/sales/order-price/rules'
import { serverClock } from '../../../core/time'
import { priceFactsOf, priceRecordOf, type Reader } from './facts'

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
  const wanted = new Set(orderLineIds)
  const holds = new Map<string, InvoiceHold>()
  if (wanted.size === 0) return holds
  const rows = await db.salesOrderLine.findMany({ where: { id: { in: [...wanted] } }, select: { orderId: true }, distinct: ['orderId'] })
  for (const { orderId } of rows) {
    const record = await priceRecordOf(db, 'ORDER', orderId)
    if (!record) continue
    const facts = await priceFactsOf(db, record, now)
    if (facts.holds.size === 0) continue
    const party = await db.party.findUnique({ where: { id: record.partyId }, select: { legalName: true, tradeName: true } })
    const customer = party?.tradeName?.trim() || party?.legalName || ''
    for (const line of facts.lines) {
      const why = wanted.has(line.lineId) ? facts.holds.get(line.lineId) : undefined
      if (why) holds.set(line.lineId, { why, orderId, orderNumber: record.number ?? '', what: line.what, customer })
    }
  }
  return holds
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
