import { said } from '../../core/errors'
import type { MinorUnits } from '../../core/money'
import { Dec, parseDecimal, ZERO, type Decimal } from '../../tax/decimal'
import { amountText, DOC_TYPE_WORDS, type InvoiceDocType } from '../invoices'
import { sizeShown } from '../../product/sizes/shown'

/**
 * Is the order settled: every line shipped, invoiced and paid? (B-W1-51; PLAN §4.7 "Closing the order": the port the
 * close command of B-W1-25 asks; stage 15-invoice), pure.
 *
 * Settled means all of:
 *   shipped      every size of every line shipped (lines on SHIPPED or DELIVERED shipments) as ordered, a line closed
 *                short counting as shipped for what it never shipped (B-W2a-54);
 *   invoiced     every garment shipped billed by an issued TD01 or TD24 (none less, none more);
 *   documents    every fiscal document of the order (its TD01/TD24 invoices, the TD02s of its deposit requests, the
 *                TD04s that credit them) reached the customer's side at SDI: DELIVERED or NOT_DELIVERABLE (the latter
 *                is a valid invoice in the customer's tax drawer; B-W1-50) — on ISSUED alone only for a company without a way to
 *                the tax office, where nothing else ever comes back;
 *   deposits     every issued TD02 deducted in full on the order's invoices (less its credit notes), and no deposit
 *                paid without its deposit invoice when its request asks for one;
 *   money        the balance (the invoices' gross less their credit notes less what is paid on them, less the small
 *                differences written off on them — B-OM-001 — less the deposits paid on requests that issue no TD02) is 0,
 *                and no refund is due (a credit note on a paid invoice
 *                leaves a refund due until it is refunded — B-W2a-61: a PAID refund of its credit notes gives the money
 *                back — or the excess is carried to the customer's credit balance).
 * A CANCELLED order is never settled. Each missing piece is said in words (`missing`), with a code.
 */

export interface SettlementLine {
  readonly salesOrderLineId: string
  readonly seq: number
  readonly description: string
  /** Its sizes as ordered (a line without size rows: one entry, size null, the line's quantity). */
  readonly sizes: readonly { readonly size: string | null; readonly ordered: number }[]
  /**
   * B-W2a-54: the line was closed short (B-W2a-30 SalesOrderLine.closedShortQuantity): each size's pieces not shipped are
   * done, not owed (toShip 0), so a closed-short order settles on what shipped.
   */
  readonly closedShort?: boolean
}

export interface SettlementInvoice {
  readonly id: string
  readonly docType: InvoiceDocType
  readonly number: string | null
  readonly status: string
  readonly grossTotal: MinorUnits
  /** TD01/TD24: the gross of its issued credit notes, and what payments pay on it. */
  readonly creditedGross: MinorUnits
  readonly paid: MinorUnits
  /** B-W2a-61: what PAID refunds of its credit notes gave back (0 when absent). */
  readonly refunded?: MinorUnits
  // B-OM-001 (order money tab M1-B1): a small difference written off counts — the invoice is no longer open for it.
  /** The UNDERPAYMENT write-offs still standing on its allocations (payments write-offs; 0 when absent). `paid` stays money received. */
  readonly writtenOff?: MinorUnits
}

export interface SettlementDepositInvoice {
  readonly id: string
  readonly depositRequestId: string
  readonly number: string | null
  readonly status: string
  readonly netTotal: MinorUnits
  readonly grossTotal: MinorUnits
  readonly creditedNet: MinorUnits
  readonly creditedGross: MinorUnits
  /** What issued invoices deduct from it (net, positive). */
  readonly deductedNet: MinorUnits
  /** B-W2a-61: what PAID refunds of its credit notes gave back (0 when absent). */
  readonly refunded?: MinorUnits
}

export interface SettlementFacts {
  /** False: a company outside Italy, no document of it goes to a tax office: they end at ISSUED. Absent: they go there. */
  readonly taxOffice?: boolean
  /** Issued documents a person said went another way (their bookkeeper sent the file): they end at ISSUED too. */
  readonly sentElsewhere?: ReadonlySet<string>
  readonly order: { readonly id: string; readonly number: string; readonly status: string; readonly currency: string }
  readonly lines: readonly SettlementLine[]
  /** Garments on SHIPPED or DELIVERED shipments, per order line and size. */
  readonly shipped: readonly { readonly salesOrderLineId: string; readonly size: string; readonly quantity: number }[]
  /** The GOODS lines of issued TD01/TD24 per order line and size (Decimal(18,4) strings). */
  readonly invoiced: readonly { readonly salesOrderLineId: string; readonly size: string | null; readonly quantity: string }[]
  /** The issued TD01/TD24 that bill the order (a line of it, or the order named). */
  readonly invoices: readonly SettlementInvoice[]
  readonly depositRequests: readonly { readonly id: string; readonly status: string; readonly fiscalDocument: 'TD02' | 'NONE'; readonly amount: MinorUnits; readonly paid: MinorUnits }[]
  readonly depositInvoices: readonly SettlementDepositInvoice[]
  /** The issued TD04s of those invoices and deposit invoices. */
  readonly creditNotes: readonly { readonly id: string; readonly number: string | null; readonly status: string; readonly creditOfId: string }[]
}

export type SettlementGap = 'ORDER_CANCELLED' | 'NOT_SHIPPED' | 'NOT_INVOICED' | 'OVER_INVOICED' | 'NO_INVOICE' | 'AT_SDI' | 'DEPOSIT_NOT_DEDUCTED' | 'DEPOSIT_NOT_INVOICED' | 'BALANCE_DUE' | 'REFUND_DUE'

export interface SettlementLineView {
  readonly salesOrderLineId: string
  readonly seq: number
  readonly description: string
  readonly size: string | null
  readonly ordered: number
  readonly shipped: number
  /** Decimal string. */
  readonly invoiced: string
  readonly toShip: number
  /** Pieces closed short (ordered, never shipped, no longer owed); 0 on an open line. */
  readonly closedShort: number
  readonly toInvoice: string
}

export interface OrderSettlement {
  readonly orderId: string
  readonly settled: boolean
  readonly missing: readonly { readonly code: SettlementGap; readonly message: string }[]
  readonly fullyShipped: boolean
  readonly fullyInvoiced: boolean
  readonly documentsFinal: boolean
  readonly lines: readonly SettlementLineView[]
  readonly invoices: readonly (SettlementInvoice & { readonly open: MinorUnits; readonly refundDue: MinorUnits })[]
  readonly money: {
    /** The issued TD01/TD24 totals (after the deposits they deduct). */
    readonly invoicedGross: MinorUnits
    readonly creditedGross: MinorUnits
    readonly paidOnInvoices: MinorUnits
    /** Paid on deposit requests that issue no TD02: it pays the order's invoices. */
    readonly depositsPaidWithoutInvoice: MinorUnits
    readonly balanceDue: MinorUnits
    readonly refundDue: MinorUnits
    /** B-OM-001: the small differences written off on the invoices (still standing). */
    readonly writtenOff: MinorUnits
  }
}

const FINAL = new Set(['DELIVERED', 'NOT_DELIVERABLE'])
const sizeKey = (lineId: string, size: string | null): string => `${lineId}|${size ?? ''}`

export function orderSettlement(facts: SettlementFacts): OrderSettlement {
  const currency = facts.order.currency
  const missing: { code: SettlementGap; message: string }[] = []
  const add = (code: SettlementGap, message: string) => missing.push({ code, message })
  if (facts.order.status === 'CANCELLED') add('ORDER_CANCELLED', said(`Order ${facts.order.number} is cancelled.`, `L’ordine ${facts.order.number} è annullato.`))

  // Shipped and invoiced, per line and size.
  const shipped = new Map<string, number>()
  const shippedByLine = new Map<string, number>()
  for (const row of facts.shipped) {
    shipped.set(sizeKey(row.salesOrderLineId, row.size), (shipped.get(sizeKey(row.salesOrderLineId, row.size)) ?? 0) + row.quantity)
    shippedByLine.set(row.salesOrderLineId, (shippedByLine.get(row.salesOrderLineId) ?? 0) + row.quantity)
  }
  const invoiced = new Map<string, Decimal>()
  const invoicedByLine = new Map<string, Decimal>()
  for (const row of facts.invoiced) {
    const quantity = parseDecimal(row.quantity) ?? ZERO
    invoiced.set(sizeKey(row.salesOrderLineId, row.size), (invoiced.get(sizeKey(row.salesOrderLineId, row.size)) ?? ZERO).plus(quantity))
    invoicedByLine.set(row.salesOrderLineId, (invoicedByLine.get(row.salesOrderLineId) ?? ZERO).plus(quantity))
  }
  const lines: SettlementLineView[] = []
  for (const line of [...facts.lines].sort((a, b) => a.seq - b.seq)) {
    for (const entry of line.sizes) {
      // A line without size rows counts every size it shipped and invoiced.
      const shippedQty = entry.size === null ? (shippedByLine.get(line.salesOrderLineId) ?? 0) : (shipped.get(sizeKey(line.salesOrderLineId, entry.size)) ?? 0)
      const invoicedQty = entry.size === null ? (invoicedByLine.get(line.salesOrderLineId) ?? ZERO) : (invoiced.get(sizeKey(line.salesOrderLineId, entry.size)) ?? ZERO)
      const toInvoice = new Dec(shippedQty).minus(invoicedQty)
      const notShipped = Math.max(0, entry.ordered - shippedQty)
      lines.push({
        salesOrderLineId: line.salesOrderLineId,
        seq: line.seq,
        description: line.description,
        size: entry.size,
        ordered: entry.ordered,
        shipped: shippedQty,
        invoiced: invoicedQty.toString(),
        toShip: line.closedShort ? 0 : notShipped,
        closedShort: line.closedShort ? notShipped : 0,
        toInvoice: (toInvoice.isNegative() ? ZERO : toInvoice).toString(),
      })
    }
  }
  const label = (line: SettlementLineView) => `line ${line.seq}${line.size ? ` size ${sizeShown(line.size)}` : ''}`
  const riga = (line: SettlementLineView) => `riga ${line.seq}${line.size ? ` taglia ${sizeShown(line.size)}` : ''}`
  const unshipped = lines.filter((line) => line.toShip > 0)
  const fullyShipped = unshipped.length === 0 && lines.length > 0
  if (lines.length === 0) add('NOT_SHIPPED', said(`Order ${facts.order.number} has no line.`, `L’ordine ${facts.order.number} non ha righe.`))
  if (unshipped.length > 0) add('NOT_SHIPPED', said(`Not shipped yet: ${unshipped.map((line) => `${line.toShip} of ${label(line)}`).join(', ')}.`, `Non ancora spediti: ${unshipped.map((line) => `${line.toShip} della ${riga(line)}`).join(', ')}.`))
  const uninvoiced = lines.filter((line) => new Dec(line.toInvoice).gt(0))
  const over = lines.filter((line) => new Dec(line.invoiced).gt(line.shipped))
  if (uninvoiced.length > 0) add('NOT_INVOICED', said(`Shipped, not invoiced: ${uninvoiced.map((line) => `${line.toInvoice} of ${label(line)}`).join(', ')}.`, `Spediti e senza fattura: ${uninvoiced.map((line) => `${line.toInvoice} della ${riga(line)}`).join(', ')}.`))
  if (over.length > 0) add('OVER_INVOICED', said(`Invoiced beyond what shipped: ${over.map((line) => label(line)).join(', ')}: a credit note corrects it.`, `Fatturati più di quanto è partito: ${over.map((line) => riga(line)).join(', ')}. Lo corregge una nota di credito.`))
  const fullyInvoiced = uninvoiced.length === 0 && over.length === 0
  if (facts.invoices.length === 0) add('NO_INVOICE', said(`Order ${facts.order.number} has no issued invoice.`, `L’ordine ${facts.order.number} non ha ancora una fattura.`))

  // Every fiscal document at the customer's side.
  const documents = [
    ...facts.invoices.map((invoice) => ({ id: invoice.id, docType: invoice.docType, number: invoice.number, status: invoice.status })),
    ...facts.depositInvoices.map((invoice) => ({ id: invoice.id, docType: 'TD02' as const, number: invoice.number, status: invoice.status })),
    ...facts.creditNotes.map((note) => ({ id: note.id, docType: 'TD04' as const, number: note.number, status: note.status })),
  ]
  // Outside Italy nothing says "delivered": an issued document is final. In Italy the file IS the invoice: without a connection a person says
  // that it went another way, and until then an order does not look finished while its invoice is nowhere.
  const pending = documents.filter((document) => !FINAL.has(document.status) && !(document.status === 'ISSUED' && (facts.taxOffice === false || facts.sentElsewhere?.has(document.id))))
  const documentsFinal = pending.length === 0
  if (pending.length > 0) {
    add('AT_SDI', `Not delivered by SDI yet: ${pending.map((document) => `${DOC_TYPE_WORDS[document.docType].toLowerCase()} ${document.number ?? '(draft)'} (${document.status})`).join(', ')}.`)
  }

  // Deposits.
  for (const deposit of facts.depositInvoices) {
    const left = deposit.netTotal - deposit.creditedNet - deposit.deductedNet
    if (left > 0 && deposit.status !== 'REJECTED') add('DEPOSIT_NOT_DEDUCTED', said(`Deposit invoice ${deposit.number} is not deducted in full: ${amountText(left, currency)} of its net is left. Deduct it on the order's invoice, or credit it.`, `La fattura di acconto ${deposit.number} non è detratta tutta: ne restano ${amountText(left, currency)} senza IVA. Detraila nella fattura dell’ordine, o fai una nota di credito.`))
  }
  let depositsPaidWithoutInvoice = 0
  let refundDue = 0
  for (const request of facts.depositRequests) {
    if (request.fiscalDocument === 'NONE') {
      depositsPaidWithoutInvoice += Math.max(0, request.paid)
      continue
    }
    const issued = facts.depositInvoices.filter((invoice) => invoice.depositRequestId === request.id && invoice.status !== 'REJECTED')
    const invoicedGross = issued.reduce((sum, invoice) => sum + invoice.grossTotal - invoice.creditedGross, 0)
    const credited = issued.reduce((sum, invoice) => sum + invoice.creditedGross, 0)
    const refunded = issued.reduce((sum, invoice) => sum + (invoice.refunded ?? 0), 0)
    const excess = request.paid - refunded - invoicedGross
    if (excess > 0 && credited > 0) refundDue += Math.min(excess, credited)
    else if (excess > 0) add('DEPOSIT_NOT_INVOICED', said(`${amountText(excess, currency)} paid on a deposit request has no deposit invoice yet (DPR 633/1972 art. 6 c.4).`, `Di un acconto pagato ${amountText(excess, currency)} non hanno ancora la loro fattura (DPR 633/1972 art. 6 c.4).`))
  }

  // The balance.
  const invoices = facts.invoices.map((invoice) => {
    // B-OM-001: less the small differences written off on it.
    const open = invoice.grossTotal - invoice.creditedGross - (invoice.paid - (invoice.refunded ?? 0)) - (invoice.writtenOff ?? 0)
    return { ...invoice, open: Math.max(0, open), refundDue: Math.max(0, -open) }
  })
  const openSum = invoices.reduce((sum, invoice) => sum + invoice.open, 0)
  refundDue += invoices.reduce((sum, invoice) => sum + invoice.refundDue, 0)
  const balanceDue = Math.max(0, openSum - depositsPaidWithoutInvoice)
  if (balanceDue > 0) add('BALANCE_DUE', said(`${amountText(balanceDue, currency)} is still to be paid on the order's invoices.`, `Sulle fatture dell’ordine mancano ancora ${amountText(balanceDue, currency)} da pagare.`))
  if (refundDue > 0) add('REFUND_DUE', said(`A refund of ${amountText(refundDue, currency)} is due to the customer (a credit note on what was paid): record it in Payments › Refunds, or carry it to the customer's credit balance.`, `Al cliente vanno restituiti ${amountText(refundDue, currency)}: scrivi il rimborso in Incassi › Rimborsi, o lasciali come suo credito.`))

  return {
    orderId: facts.order.id,
    settled: missing.length === 0,
    missing,
    fullyShipped,
    fullyInvoiced,
    documentsFinal,
    lines,
    invoices,
    money: {
      invoicedGross: facts.invoices.reduce((sum, invoice) => sum + invoice.grossTotal, 0),
      creditedGross: facts.invoices.reduce((sum, invoice) => sum + invoice.creditedGross, 0),
      paidOnInvoices: facts.invoices.reduce((sum, invoice) => sum + invoice.paid, 0),
      depositsPaidWithoutInvoice,
      balanceDue,
      refundDue,
      writtenOff: facts.invoices.reduce((sum, invoice) => sum + (invoice.writtenOff ?? 0), 0), // B-OM-001
    },
  }
}

// ── B-OM-023 (order money tab; the plan: Sales sees payment words, no amounts) ──────────────────────────────────────────────
/**
 * An invoice's payment state in a word-code, no amount — so a reader without the price grain (invoices.view) is told where it
 * stands: REFUND_DUE (more came in than it asks now: a credit note on what was paid), CREDITED (credited in full, nothing paid),
 * PAID (nothing open: paid, less what was given back, and small differences written off), PART_PAID (something placed on it,
 * some still open), OPEN (nothing placed on it yet). Derived from the settlement's own `open` and `refundDue`.
 */
export const INVOICE_PAYMENT_STATES = ['OPEN', 'PART_PAID', 'PAID', 'CREDITED', 'REFUND_DUE'] as const
export type InvoicePaymentState = (typeof INVOICE_PAYMENT_STATES)[number]

export function invoicePaymentStateOf(invoice: SettlementInvoice & { readonly open: MinorUnits; readonly refundDue: MinorUnits }): InvoicePaymentState {
  if (invoice.refundDue > 0) return 'REFUND_DUE'
  const placed = invoice.paid - (invoice.refunded ?? 0) + (invoice.writtenOff ?? 0)
  // Credited in full with nothing kept (money kept on it would be a refund due, above).
  if (invoice.grossTotal - invoice.creditedGross <= 0) return 'CREDITED'
  if (invoice.open === 0) return 'PAID'
  return placed > 0 ? 'PART_PAID' : 'OPEN'
}
// ── end B-OM-023 ──

// ── B-OM-026 (order money tab W-12): the payment words of the deposit invoices (TD02) and the credit notes (TD04), no amount ──
/**
 * Each deposit invoice's payment state by B-OM-023's rule (`invoicePaymentStateOf`). A TD02 bills money received (DPR 633/1972
 * art. 6 c.4), so what is paid on it is its request's money — its payments, less what refunds of its credit notes gave back —
 * laid against the request's TD02s in the order given (the order they were made): first their live part (gross less credit
 * notes), then what their credit notes took back and no refund gave back yet (a refund due, as the settlement counts it). A
 * TD02 of no request read here bills the money it was issued for (paid = its gross).
 */
export function depositInvoicePaymentStatesOf(facts: Pick<SettlementFacts, 'depositRequests' | 'depositInvoices'>): Map<string, InvoicePaymentState> {
  const paidOf = new Map<string, MinorUnits>()
  for (const request of facts.depositRequests) {
    const own = facts.depositInvoices.filter((invoice) => invoice.depositRequestId === request.id)
    let money = Math.max(0, request.paid - own.reduce((sum, invoice) => sum + (invoice.refunded ?? 0), 0))
    const take = (room: MinorUnits): MinorUnits => {
      const taken = Math.min(money, Math.max(0, room))
      money -= taken
      return taken
    }
    const live = own.map((invoice) => take(invoice.grossTotal - invoice.creditedGross))
    const back = own.map((invoice) => take(invoice.creditedGross - (invoice.refunded ?? 0)))
    own.forEach((invoice, index) => paidOf.set(invoice.id, (live[index] ?? 0) + (back[index] ?? 0) + (invoice.refunded ?? 0)))
  }
  const states = new Map<string, InvoicePaymentState>()
  for (const invoice of facts.depositInvoices) {
    const refunded = invoice.refunded ?? 0
    const paid = paidOf.get(invoice.id) ?? invoice.grossTotal
    const open = invoice.grossTotal - invoice.creditedGross - (paid - refunded)
    states.set(invoice.id, invoicePaymentStateOf({ id: invoice.id, docType: 'TD02', number: invoice.number, status: invoice.status, grossTotal: invoice.grossTotal, creditedGross: invoice.creditedGross, paid, refunded, open: Math.max(0, open), refundDue: Math.max(0, -open) }))
  }
  return states
}

/**
 * A credit note's payment state: REFUND_DUE while the document it credits has a refund due and the note's own refunds gave back
 * less than it credits (the money is still the customer's to get back); else CREDITED.
 */
export function creditNotePaymentStateOf(note: { readonly gross: MinorUnits; readonly refunded: MinorUnits }, credited: InvoicePaymentState | null): InvoicePaymentState {
  return credited === 'REFUND_DUE' && note.refunded < note.gross ? 'REFUND_DUE' : 'CREDITED'
}
// ── end B-OM-026 ──

// ── B-OM-027 / B-OM-028 (order money tab W-14, W-13): which deposit invoice was issued for which payment ──
/** A payment's money placed on a deposit request: one live allocation (reversals left out), in the order it was placed. */
export interface DepositPaymentPart {
  readonly allocationId: string
  readonly depositRequestId: string
  readonly amount: MinorUnits
}
/** An issued deposit invoice (not a draft) of a request, in the order it was made: its gross and what its credit notes took back. */
export interface DepositInvoicePart {
  readonly id: string
  readonly depositRequestId: string
  readonly gross: MinorUnits
  readonly credited: MinorUnits
}

/**
 * Which TD02 was issued for which payment, by the issuing rule itself (payments deposit-invoice.ts: a payment's TD02 bills what
 * it placed on the request beyond what the request's TD02s, less their credit notes, invoice already — so a TD02 kept after its
 * payment was taken back bills the next payment's money). Per request, the payments' money (in the order given) is laid against
 * its TD02s' (each its gross less its credit notes, in the order given; one credited in full holds nothing): a payment's TD02 is
 * the newest whose money overlaps its own; a TD02's payment is the newest whose money overlaps it (the one that brought it about).
 * Absent from a map: none (nothing invoiced for that money yet, or credited in full).
 */
export function depositInvoicePaymentsOf(payments: readonly DepositPaymentPart[], invoices: readonly DepositInvoicePart[]): { readonly invoiceOf: ReadonlyMap<string, string>; readonly paymentOf: ReadonlyMap<string, string> } {
  const invoiceOf = new Map<string, string>()
  const paymentOf = new Map<string, string>()
  for (const requestId of new Set(payments.map((payment) => payment.depositRequestId))) {
    const spans: { readonly id: string; readonly from: number; readonly to: number }[] = []
    let end = 0
    for (const invoice of invoices) {
      if (invoice.depositRequestId !== requestId) continue
      const size = Math.max(0, invoice.gross - invoice.credited)
      if (size > 0) spans.push({ id: invoice.id, from: end, to: end + size })
      end += size
    }
    let from = 0
    for (const payment of payments) {
      if (payment.depositRequestId !== requestId || payment.amount <= 0) continue
      const to = from + payment.amount
      for (const span of spans) {
        if (span.from >= to || span.to <= from) continue
        invoiceOf.set(payment.allocationId, span.id)
        paymentOf.set(span.id, payment.allocationId)
      }
      from = to
    }
  }
  return { invoiceOf, paymentOf }
}
// ── end B-OM-027 / B-OM-028 ──
