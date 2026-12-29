import { type ReaderLocale } from '../../../platform/portal/product-name'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import type { ComplaintStatus } from '@nexus/factory-domain/quality/complaints/rules'
import { customerRefOf } from '@nexus/factory-domain/sales/customer-numbers'
import { complaintStateOf, isRowWish, returnStateOf } from '@nexus/factory-domain/sales/portal-returns/rules'
import type { ReturnStatus } from '@nexus/factory-domain/sales/returns/rules'
import { PORTAL_RETURNS_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal'
import { rowTest, type Ask } from '@nexus/factory-domain/views/filters/spec'
import { asksOf } from '../../../platform/list-filters/where'
import { lineKeyOf, soldFactsOf, type SoldFacts } from '../returns/store'
import { stylesOf } from './views'
import { readComplaints, readLines, readReturns, type CaseComplaint, type CaseRma, type Place, type Reader } from './store'

/**
 * N33 — the filter bar of the customer's Returns & claims (GET /portal/returns/grid?f=). The sheet is made in code from the party's own
 * returns and complaints (readReturns, readComplaints: the session's company and party), so the bar keeps its cases here, before the
 * search, the tabs and their counts: a tab never counts a case the sheet does not show. Its choices (the reasons, the orders, the
 * products) come from the same rows only, an order named by the customer's own number and reference, never the office's.
 */

/** What the bar reads of one case of the sheet: a return (its live rows) or a complaint. */
export interface BarCase {
  readonly id: string
  readonly status: string
  readonly kind: 'RETURN' | 'COMPLAINT'
  readonly wish: readonly string[]
  readonly reason: readonly string[]
  readonly order: readonly string[]
  readonly product: readonly string[]
  readonly opened: BusinessDate
}

type BarLine = { readonly salesOrderLineId: string | null; readonly invoiceLineId: string | null; readonly reasonCode: string; readonly outcomeWanted: string | null }

/** What the term asks (400: a field the list does not have; 403: a field the person may not use). */
export const portalReturnsAsks = (actor: Actor, term: string | undefined): ReadonlyMap<string, Ask> => asksOf(actor, PORTAL_RETURNS_FILTERS, term)

/** A return as the bar reads it. `orders`: the party's own orders (an order of another customer is never a value). */
export function returnBarCase(rma: Pick<CaseRma, 'id' | 'status' | 'outcomeWanted' | 'requestedAt'>, live: readonly BarLine[], sold: ReadonlyMap<string, SoldFacts>, orders: ReadonlySet<string>, /** The clock of the company of the portal. */ timeZone: string): BarCase {
  const facts = live.map((line) => sold.get(lineKeyOf(line)))
  const own = isRowWish(rma.outcomeWanted) ? rma.outcomeWanted : null
  const rows = live.map((line) => (isRowWish(line.outcomeWanted) ? line.outcomeWanted : null))
  return {
    id: rma.id,
    status: returnStateOf(rma.status as ReturnStatus),
    kind: 'RETURN',
    // The case's own wish, or one of its rows'. NONE ("Let us decide"): neither says one (the office's rule, sales/returns/bar.ts).
    wish: [...(own ? [own] : []), ...rows.flatMap((wish) => (wish ? [wish] : [])), ...(own === null && rows.includes(null) ? ['NONE'] : [])],
    reason: live.map((line) => line.reasonCode),
    order: facts.flatMap((fact) => (fact?.orderLine && orders.has(fact.orderLine.orderId) ? [fact.orderLine.orderId] : [])),
    product: facts.flatMap((fact) => (fact?.style ? [fact.style.id] : [])),
    opened: businessDate(rma.requestedAt, timeZone),
  }
}

/** A complaint as the bar reads it: no wish, reason or order (an ask of one of them keeps no complaint). */
export const complaintBarCase = (row: Pick<CaseComplaint, 'id' | 'status' | 'styleId' | 'receivedAt'>, timeZone: string): BarCase => ({
  id: row.id,
  status: complaintStateOf(row.status as ComplaintStatus),
  kind: 'COMPLAINT',
  wish: [],
  reason: [],
  order: [],
  product: row.styleId ? [row.styleId] : [],
  opened: businessDate(row.receivedAt, timeZone),
})

/** The test of a case: true when it meets every ask. */
export const barKeeps = (asks: ReadonlyMap<string, Ask>, today: BusinessDate): ((entry: BarCase) => boolean) =>
  rowTest(PORTAL_RETURNS_FILTERS, asks, { status: (entry) => entry.status, kind: (entry) => entry.kind, wish: (entry) => entry.wish, reason: (entry) => entry.reason, order: (entry) => entry.order, product: (entry) => entry.product, opened: (entry) => entry.opened }, today)

export interface ReturnChoiceFacts {
  readonly reasons: readonly string[]
  readonly orders: readonly { readonly value: string; readonly label: string }[]
  readonly products: readonly { readonly value: string; readonly label: string }[]
}

/** The values the bar offers: of this party's own returns (their live rows) and complaints only. */
export async function returnChoiceFacts(db: Reader, place: Place, locale: ReaderLocale): Promise<ReturnChoiceFacts> {
  const rmas = await readReturns(db, place)
  const lines = await readLines(db, rmas.map((row) => row.id))
  const sold = await soldFactsOf(db, lines, locale)
  const orderIds = [...new Set([...sold.values()].flatMap((facts) => (facts.orderLine ? [facts.orderLine.orderId] : [])))]
  const orders = orderIds.length ? await db.salesOrder.findMany({ where: { id: { in: orderIds }, companyId: place.companyId, partyId: place.partyId }, orderBy: { id: 'desc' }, select: { id: true, customerSeq: true, customerRef: true } }) : []
  const complaints = await readComplaints(db, place)
  const styles = new Map([...sold.values()].flatMap((facts) => (facts.style ? [[facts.style.id, `${facts.style.code} · ${facts.style.name}`] as const] : [])))
  for (const [id, style] of await stylesOf(db, complaints.map((row) => row.styleId), place.partyId, locale)) styles.set(id, `${style.code} · ${style.name}`)
  return {
    reasons: [...new Set(lines.map((line) => line.reasonCode))],
    orders: orders.map((order) => ({ value: order.id, label: [customerRefOf('ORDER', order.customerSeq), order.customerRef?.trim() || null].filter((part) => part !== null).join(' · ') || '—' })),
    products: [...styles].map(([value, label]) => ({ value, label })).sort((a, b) => (a.label < b.label ? -1 : 1)),
  }
}
