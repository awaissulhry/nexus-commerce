import { said } from '../core/errors'
import type { MinorUnits } from '../core/money'
import { amountText } from '../invoicing/invoices'

/**
 * A deposit paid without a deposit invoice, carried onto its order's invoice (B-W2b-21, Z8:01; B-W2a-61's gap and schema
 * need, met by B-W2b-02's PaymentAllocation.carriedFromId), pure.
 *
 * A deposit request whose fiscal rule issues no TD02 (fiscalDocument NONE: an EU business with a VIES proof, B-W1-05)
 * keeps the money paid on it after it is PAID: no deposit invoice deducts it from the order's TD01 / TD24, so that invoice
 * stays open for its whole gross (the ageing, the reminders and the matcher would ask the money twice). Carrying it
 * places that money on the invoice in ONE command, for each live allocation of the request (an allocation not reversed):
 *   1. a reversal of the allocation (the same payment and request, the opposite amount, a note saying why)
 *   2. an allocation of the same payment to each issued TD01 / TD24 of the request's order it pays, naming the reversal (carriedFromId)
 *   3. what no invoice takes, on the request again, naming the reversal too: it stays for the next invoice of the order
 * The database holds every part of it (…_deposit_split_guards: only invoices of the request's order, the parts add up to what was taken
 * off, else it fails at commit). The request stays PAID: the order's settlement counts the money on the invoice instead.
 *
 * Half of a deposit was paid when its goods are invoiced: that half moves too and counts as paid on the deposit, which asks for the rest; once
 * all goods of the order are invoiced only their invoice asks for it (payments/deposit-asked).
 *
 * The first part delivery is paid from the deposit as far as its invoice goes: the money goes onto the invoice named, else onto the order's
 * oldest invoices first, each as far as it is open; the rest stays on the deposit for the next one.
 */

export interface CarryRequest {
  readonly status: string
  readonly fiscalDocument: 'TD02' | 'NONE'
  readonly orderId: string | null
  readonly orderNumber: string | null
  readonly currency: string
}

/** A live allocation of the request (not reversed, above 0), oldest first. */
export interface CarryAllocation {
  readonly id: string
  readonly paymentId: string
  /** What of it may move. */
  readonly amount: MinorUnits
  /** All it holds, when an invoice of the deposit itself says a part of it: that part stays. */
  readonly holds?: MinorUnits
}

/** An issued TD01 / TD24 of the order it may go onto, oldest first, with what it is still open for. */
export interface CarryInvoice {
  readonly id: string
  readonly number: string
  readonly currency: string
  readonly open: MinorUnits
}

export interface CarryStep {
  readonly allocationId: string
  readonly paymentId: string
  readonly amount: MinorUnits
  readonly invoiceId: string
}

/**
 * The order in which deposits that hold money go onto one invoice: order by order, as each order first comes (`rows` oldest first), and in
 * each order the oldest first. The worker moves them so; the paper of an invoice of several orders says it in the same order.
 */
export const inCarryOrder = <T extends { readonly orderId: string | null }>(rows: readonly T[]): T[] => [...new Set(rows.map((row) => row.orderId))].flatMap((orderId) => rows.filter((row) => row.orderId === orderId))

/** Why the request's money cannot be carried at all (null: it can), in words. */
export function carryRequestProblem(request: CarryRequest): string | null {
  const order = request.orderNumber ? `order ${request.orderNumber}` : 'its order'
  const ordine = request.orderNumber ? `dell’ordine ${request.orderNumber}` : 'del suo ordine'
  if (request.orderId === null) return said('This deposit request names no order yet: its money is carried onto an invoice of the order once the order exists.', 'Questa richiesta di acconto non ha ancora un ordine: i soldi vanno su una sua fattura quando c’è l’ordine.')
  if (request.status !== 'PAID' && request.status !== 'OPEN') return said(`The deposit of ${order} is ${request.status}: only what is paid on an open or a paid deposit is carried onto the order's invoice.`, `L’acconto ${ordine} è annullato, o non più richiesto: sulla fattura dell’ordine va solo quello che è pagato di un acconto aperto o pagato.`)
  return null
}

/**
 * Where each live allocation goes, in as many steps as it pays invoices. `invoiceId` named: onto it; none named: onto the oldest invoices
 * first, but never onto one a person took this money off again (`notOnto`): only when they name it. What no invoice takes stays (`stays`). A
 * problem in words when nothing is left to carry or nothing is open.
 */
export function depositCarryPlan(
  request: CarryRequest,
  allocations: readonly CarryAllocation[],
  invoices: readonly CarryInvoice[],
  invoiceId?: string | null,
  notOnto: ReadonlySet<string> = new Set(),
): { readonly steps: readonly CarryStep[]; readonly amount: MinorUnits; readonly stays: MinorUnits; readonly problem: string | null } {
  const live = allocations.filter((allocation) => allocation.amount > 0)
  const total = live.reduce((sum, allocation) => sum + allocation.amount, 0)
  const refused = (problem: string) => ({ steps: [] as CarryStep[], amount: 0, stays: total, problem })
  const requestProblem = carryRequestProblem(request)
  if (requestProblem) return refused(requestProblem)
  const order = request.orderNumber ? `order ${request.orderNumber}` : 'the order'
  const ordine = request.orderNumber ? `dell’ordine ${request.orderNumber}` : 'dell’ordine'
  if (live.length === 0 && request.fiscalDocument === 'TD02') return refused(`The money on the deposit of ${order} has its own deposit invoice, or gets one: the order's invoice takes that invoice off, nothing is carried.`)
  if (live.length === 0) return refused(`Nothing is left on the deposit of ${order}: its money is carried onto the invoice already.`)
  let candidates = invoices.filter((invoice) => invoice.currency === request.currency)
  if (invoiceId) {
    const invoice = invoices.find((entry) => entry.id === invoiceId)
    if (!invoice) return refused(`The invoice named is not an issued invoice (TD01 or TD24) of ${order}: the deposit is carried onto an invoice of its own order.`)
    if (invoice.currency !== request.currency) return refused(`Invoice ${invoice.number} is in ${invoice.currency}, the deposit in ${request.currency}.`)
    candidates = [invoice]
  }
  if (!invoiceId && candidates.length > 0) {
    candidates = candidates.filter((invoice) => !notOnto.has(invoice.id))
    if (candidates.length === 0) return refused(`This money was taken off the invoices of ${order} again: name the invoice it is for, or it waits for the next one.`)
  }
  if (candidates.length === 0) return refused(`${order.charAt(0).toUpperCase()}${order.slice(1)} has no issued invoice (TD01 or TD24) open yet: the deposit is carried once the invoice is issued.`)
  const left = new Map(candidates.map((invoice) => [invoice.id, invoice.open]))
  const steps: CarryStep[] = []
  for (const allocation of live) {
    let rest = allocation.amount
    for (const invoice of candidates) {
      const amount = Math.min(rest, Math.max(0, left.get(invoice.id)!))
      if (amount === 0) continue
      rest -= amount
      left.set(invoice.id, left.get(invoice.id)! - amount)
      steps.push({ allocationId: allocation.id, paymentId: allocation.paymentId, amount, invoiceId: invoice.id })
    }
  }
  if (steps.length === 0)
    return refused(
      invoiceId
        ? said(`Nothing is open on invoice ${candidates[0]!.number}: the ${amountText(total, request.currency)} of the deposit stay for another invoice of ${order}.`, `Sulla fattura ${candidates[0]!.number} non c’è niente di aperto: ${amountText(total, request.currency)} di acconto restano per un’altra fattura ${ordine}.`)
        : said(`Nothing is open on the invoices of ${order}: the ${amountText(total, request.currency)} of the deposit stay for its next invoice.`, `Sulle fatture ${ordine} non c’è niente di aperto: ${amountText(total, request.currency)} di acconto restano per la prossima.`),
    )
  const amount = steps.reduce((sum, step) => sum + step.amount, 0)
  return { steps, amount, stays: total - amount, problem: null }
}

/** The reversal's note (the database wants one): the order and the invoice, in the office's words. */
export const carryNote = (orderNumber: string | null, invoiceNumber: string, note: string | null | undefined, fiscalDocument: 'TD02' | 'NONE' = 'NONE'): string =>
  (note && note.trim() !== '' ? note.trim() : `Deposit${orderNumber ? ` of order ${orderNumber}` : ''} carried onto invoice ${invoiceNumber}: ${fiscalDocument === 'NONE' ? 'the deposit issues no deposit invoice (fiscal document NONE)' : 'the goods left or were invoiced before this money, so no deposit invoice is due'}.`).slice(0, 500)
