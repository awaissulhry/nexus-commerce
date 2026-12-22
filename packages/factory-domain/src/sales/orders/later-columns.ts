import { daysBetween } from '../../alerts/rules'
import { toMinorUnits } from '../../core/money'
import type { BusinessDate } from '../../core/time'
import { OPEN_STATUSES, type SalesOrderStatus } from './orders'

/**
 * The later columns of Sales › Orders and the overall view's figures, as pure rules (B-TH-058 / B-TH-059; threads plan TH-4;
 * features SHEET.overall-F02/F03/F11, O-SAL-ORD-LIST.grid-F16/F17, O-SAL-ORD-LIST.tiles-F05; gaps SHEET-G08, N23, ORD-G08).
 * The API reads the rows (modules/sales/orders/later-columns.ts, summary.ts) and asks these, so the row, the overall view's
 * totals and the file say the same number.
 *
 *   open pieces  an order not shipped yet (CONFIRMED, IN_PRODUCTION, READY, PARTLY_SHIPPED) still owes its pieces less those
 *                closed short and those that left; a shipped, closed or cancelled order owes none.
 *   at risk      the ORDER_LATE_RISK alert rule's own reading (platform/alerts/evaluators.ts), never a second rule: an order
 *                still being made (CONFIRMED, IN_PRODUCTION) promised within the rule's days, the promise not passed yet. A
 *                passed promise is "late" (daysLate), not "at risk". No enabled rule for the order's company: never at risk.
 *   paid         the money received for the order: payments placed on its deposit requests, plus its share of what is placed on
 *                the issued invoices that bill it (TD01, TD24, TD05; all of it when an invoice bills this order only; an
 *                invoice that bills several orders, a monthly TD24, splits by the net each order's lines carry on it), less
 *                the PAID refunds of their credit notes (and of its deposit invoices' credit notes). Reversals are negative
 *                allocations, so they count.
 *   balance      what is still to pay: the order's gross (VAT included, as amended) less what will never be billed (pieces
 *                closed short, a fee credited against the customer's bulk order), less its share of the credit notes of its
 *                invoices, less `paid`, less its share of the small differences written off on its invoices (B-OM-001);
 *                never below 0. B-OM-002: a CANCELLED order owes nothing more (0; a refund of what
 *                was paid is the settlement's REFUND_DUE, never a negative balance).
 *   charges      what an invoice asks beside the order's lines (transport, packing, a change's fee: chargedOn) is owed too: the
 *                order's share of it joins the total the rule reads. One truth: the order counts what was invoiced.
 *   a deposit    paid on it stays the deposit's money, also once it was moved onto the invoice of the goods (`movedHere`).
 *   undecided VAT  an order made for a customer without tax details has a net total; the VAT its invoices then add
 *                (undecidedVatOf) is owed too, so it joins the total the rule reads.
 *   shares       integer minor units, rounded half away from zero, exact (BigInt): no float ever touches an amount.
 */

// ---- open pieces -----------------------------------------------------------------------------------------------------------

/** The pieces an order still owes: open orders only, its pieces less those closed short and those that left. */
export function openUnitsOf(status: SalesOrderStatus, ordered: number, closedShort: number, shipped: number): number {
  if (!OPEN_STATUSES.includes(status)) return 0
  return Math.max(0, ordered - closedShort - shipped)
}

// ---- at risk ---------------------------------------------------------------------------------------------------------------

/** The states in which ORDER_LATE_RISK calls a not-yet-late order "at risk": still being made (W1's rule). */
export const AT_RISK_STATUSES: readonly SalesOrderStatus[] = Object.freeze(['CONFIRMED', 'IN_PRODUCTION'])

export interface AtRisk {
  /** Days left until the promise (0: promised today). */
  readonly daysLeft: number
  /** The rule's threshold for the order's company. */
  readonly daysBeforePromise: number
}

/** At risk under a threshold (null: no enabled rule for the order's company): promised within it, not passed, still being made. */
export function atRiskOf(status: SalesOrderStatus, promiseDate: BusinessDate | null, today: BusinessDate, daysBeforePromise: number | null): AtRisk | null {
  if (daysBeforePromise === null || promiseDate === null || !AT_RISK_STATUSES.includes(status)) return null
  const daysLeft = daysBetween(today, promiseDate)
  return daysLeft >= 0 && daysLeft <= daysBeforePromise ? { daysLeft, daysBeforePromise } : null
}

/**
 * The threshold of each company from the enabled ORDER_LATE_RISK rules: a rule of the company or of every company (companyId
 * null; its site does not matter: the rule reads orders by company only) covers it, and a record any covering rule finds is
 * flagged, so the widest covering threshold counts. Null: no enabled rule covers the company.
 */
export function riskDaysFor(rules: readonly { readonly companyId: string | null; readonly daysBeforePromise: number }[], companyId: string): number | null {
  let days: number | null = null
  for (const rule of rules) if (rule.companyId === null || rule.companyId === companyId) days = Math.max(days ?? 0, rule.daysBeforePromise)
  return days
}

// ---- paid and balance ------------------------------------------------------------------------------------------------------

/** `amount × part / whole` in minor units, rounded half away from zero, exactly (0 when the whole is 0). */
export function shareOf(amount: number, part: number, whole: number): number {
  if (whole === 0 || part === 0 || amount === 0) return 0
  if (part === whole) return amount
  const negative = amount < 0 !== whole < 0 !== part < 0
  const numerator = BigInt(Math.abs(amount)) * BigInt(Math.abs(part))
  const denominator = BigInt(Math.abs(whole))
  const rounded = (numerator * 2n + denominator) / (denominator * 2n)
  const value = Number(rounded)
  return negative ? -value : value
}

export interface OrderMoneyLine {
  readonly quantity: number
  /** Pieces closed short (null: the line is open). */
  readonly closedShortQuantity: number | null
  /** Minor units, as on the line (its price basis). */
  readonly netAmount: number
  readonly vatAmount: number
  /** A fee credited against the customer's bulk order: settled there, never billed here. */
  readonly feeCredited: boolean
}

export interface OrderMoneyInvoice {
  /** What is placed on it (allocations less their reversals), without the money moved there from deposits. */
  readonly placed: number
  /** The gross of its issued credit notes. */
  readonly creditedGross: number
  /** The PAID refunds of its credit notes. */
  readonly refunded: number
  /** This order's share of it: the net of this order's lines on it over the net of every order line it bills. */
  readonly part: number
  readonly whole: number
  /** B-OM-001: the UNDERPAYMENT write-offs still standing on its allocations (0 when absent): no longer owed. */
  readonly writtenOff?: number
}

/** An invoice line as the charges' sum reads it. */
export interface ChargedLine {
  /** A CHARGE: transport, packing, a fee …; else goods, a service, a deposit taken off. */
  readonly charge: boolean
  readonly net: number
  /** Its gross on an invoice whose prices hold the VAT; null: its net and the VAT at its rate. */
  readonly gross: number | null
  readonly ratePct: string
}
/**
 * What the charges on one invoice add to it, without and with VAT. The VAT is summed per rate over the whole invoice, so theirs is the
 * difference they make to that sum: the order's lines and the charges come to the invoice's gross to the cent.
 */
export function chargedOn(lines: readonly ChargedLine[]): { readonly net: number; readonly gross: number } {
  const charges = lines.filter((line) => line.charge)
  const net = charges.reduce((sum, line) => sum + line.net, 0)
  if (charges.every((line) => line.gross !== null)) return { net, gross: charges.reduce((sum, line) => sum + line.gross!, 0) }
  const vat = [...new Set(charges.map((line) => hundredthsOf(line.ratePct)))].reduce((sum, rate) => {
    const own = lines.filter((line) => hundredthsOf(line.ratePct) === rate)
    const all = own.reduce((total, line) => total + line.net, 0)
    return sum + shareOf(all, rate, 10000) - shareOf(all - own.filter((line) => line.charge).reduce((total, line) => total + line.net, 0), rate, 10000)
  }, 0)
  return { net, gross: net + vat }
}

export interface OrderMoneyFacts {
  /** B-OM-002: the order's state (a CANCELLED order owes 0); absent: an open order. */
  readonly status?: SalesOrderStatus
  /** The order's gross total, as amended, with what its invoices added to it (VAT decided there, charges). */
  readonly grossAmount: number
  readonly lines: readonly OrderMoneyLine[]
  /** Paid on its deposit requests: what lies there, and what was moved from there onto an invoice. */
  readonly depositPlaced: number
  /** The PAID refunds of its deposit invoices' credit notes. */
  readonly depositRefunded: number
  readonly invoices: readonly OrderMoneyInvoice[]
}

export interface OrderMoney {
  readonly paid: number
  readonly balance: number
}

/**
 * The parts of what an order will never bill: its pieces closed short (their share of the line's gross) and its credited fees (a fee's
 * whole gross). Next round 2026-12-18 (Owner Q1 = A): the customer's page names each part in its own words ("Cancelled pieces", "Cancelled
 * charges"), so a figure that holds a credited fee is never called pieces. The ONE rule: neverBilledOf is their sum.
 */
export function neverBilledPartsOf(lines: readonly OrderMoneyLine[]): { readonly pieces: number; readonly fees: number } {
  return lines.reduce(
    (parts, line) => {
      const gross = line.netAmount + line.vatAmount
      if (line.feeCredited) return { ...parts, fees: parts.fees + gross }
      if (line.closedShortQuantity === null || line.closedShortQuantity <= 0 || line.quantity <= 0) return parts
      return { ...parts, pieces: parts.pieces + shareOf(gross, Math.min(line.closedShortQuantity, line.quantity), line.quantity) }
    },
    { pieces: 0, fees: 0 },
  )
}

/** The order's gross that will never be billed: pieces closed short (their share of the line's gross) and credited fees. */
export function neverBilledOf(lines: readonly OrderMoneyLine[]): number {
  const parts = neverBilledPartsOf(lines)
  return parts.pieces + parts.fees
}

// ── B-OM-002 (order money tab M1-B3, B9): ONE "still to pay" rule, and the parts it is made of ──
/** The parts of an order's still to pay (the order read's `money`, the Totals' "How it adds up"). */
export interface OrderMoneyParts extends OrderMoney {
  /** Its gross that will never be billed (pieces closed short, credited fees). */
  readonly neverBilled: number
  /** Its share of the credit notes of its invoices. */
  readonly credited: number
  /** B-OM-001: its share of the small differences written off on its invoices. */
  readonly writtenOff: number
}

/** Paid and balance of an order and their parts (see the header): the one rule the list, the summary and the order page read. */
export function orderMoneyPartsOf(facts: OrderMoneyFacts): OrderMoneyParts {
  const paid = facts.depositPlaced - facts.depositRefunded + facts.invoices.reduce((sum, invoice) => sum + shareOf(invoice.placed - invoice.refunded, invoice.part, invoice.whole), 0)
  const credited = facts.invoices.reduce((sum, invoice) => sum + shareOf(invoice.creditedGross, invoice.part, invoice.whole), 0)
  const neverBilled = neverBilledOf(facts.lines)
  const due = facts.grossAmount - neverBilled - credited
  // B-OM-001: a small difference written off on an invoice is no longer owed (its share of it).
  const writtenOff = facts.invoices.reduce((sum, invoice) => sum + shareOf(invoice.writtenOff ?? 0, invoice.part, invoice.whole), 0)
  // B-OM-002: a cancelled order owes nothing more.
  const balance = facts.status === 'CANCELLED' ? 0 : Math.max(0, due - paid - writtenOff)
  return { paid, balance, neverBilled, credited, writtenOff }
}

/** The VAT of an order whose own VAT is undecided (the customer had no tax details when it was made). */
export interface UndecidedVat {
  /** The VAT its issued invoices added to its lines, in minor units: part of what the customer owes. */
  readonly invoiced: number
  /** Something of it is still to invoice: VAT is added later. */
  readonly later: boolean
}
/** An order whose VAT was decided: nothing is added to it. */
export const VAT_DECIDED: UndecidedVat = { invoiced: 0, later: false }

/** A VAT rate ("22.00") in hundredths of a percent, a whole number: 2200. */
const hundredthsOf = (ratePct: string): number => toMinorUnits(ratePct, 'EUR')

/**
 * What the invoices decided of an undecided order: per invoice, the net of the order's lines on it and their VAT rate. The order
 * itself keeps its net total; its money reads net + `invoiced`, so a paid invoice never looks "paid too much".
 */
export function undecidedVatOf(lines: readonly OrderMoneyLine[], billed: readonly { readonly net: number; readonly ratePct: string }[]): UndecidedVat {
  const invoiced = billed.reduce((sum, part) => sum + shareOf(part.net, hundredthsOf(part.ratePct), 10000), 0)
  const toBill = lines.reduce((sum, line) => sum + line.netAmount, 0) - neverBilledOf(lines)
  return { invoiced, later: billed.length === 0 || billed.reduce((sum, part) => sum + part.net, 0) < toBill }
}

/** Paid and balance of an order (see the header). */
export function orderMoneyOf(facts: OrderMoneyFacts): OrderMoney {
  const { paid, balance } = orderMoneyPartsOf(facts)
  return { paid, balance }
}
// ── end B-OM-002 ──
