import { said } from '../core/errors'
import { formatDate } from '../documents/format'
import { fromMinorUnits, type MinorUnits } from '../core/money'
import type { BusinessDate } from '../core/time'
import { depositDocumentFor, type DepositDocumentDecision } from '../tax/deposit-rule'
import { TaxRuleError } from '../tax/rules'
import { goodsVatFor } from '../tax/goods-vat'
import type { CustomerTaxProfile, VatTreatment } from '../tax/vat-treatment'
import { customerNumberOf } from '../sales/customer-numbers' // owr-s3-11
import { formatDateIt } from './fatturapa/format'
import type { CoreLine } from './invoices'

/**
 * The deposit invoice (TD02) of a deposit request (B-W1-28; FIN-066, GAP-001; Q12: the deposit is an acconto, paid by
 * bank transfer; stage 06b-deposit), pure.
 *
 * When one is due (DPR 633/1972 art. 6 c.4): a payment received BEFORE the goods are delivered makes the sale happen,
 * for the amount paid, on the day of the payment, so an invoice is due for that amount. The request says whether the
 * rule for the party issues one at all (its `fiscalDocument`, decided by the VAT rules of B-W1-05 when it was asked
 * for: tax/deposit-rule depositDocumentFor; NONE e.g. for an EU business buying goods with a valid VIES number, when
 * the setting says so). A payment that arrives after the goods left settles the sale's own invoice: no TD02. A part
 * payment gets a TD02 for the part (the request's TD02s never pass its amount).
 *
 * What it says: one line per payment, VAT-inclusive (GROSS basis: the amount transferred is the total of the invoice,
 * Codice del Consumo art. 51 for consumers), taxed as the goods it pays for are, from the customer's tax profile at
 * the payment's date (decideVatTreatment, the ordinary 22% rate of garments; N3.2 for an EU business with a VIES proof;
 * N3.1 for an export), and a causale naming the payment.
 */

/**
 * How long the app waits, after the money of a deposit was written down, before the deposit's invoice takes its number: an invoice is final,
 * and a mistake in the money (the wrong customer, the wrong amount) is seen and taken back in these minutes. The day of the invoice may be
 * the day after when the money is written down just before midnight: well inside the twelve days the law gives.
 */
export const DEPOSIT_INVOICE_WAIT_MINUTES = 10
export const depositInvoiceWaitMs = (writtenAt: Date | string, now: Date): number => Math.max(0, new Date(writtenAt).getTime() + DEPOSIT_INVOICE_WAIT_MINUTES * 60_000 - now.getTime())

export interface DepositInvoiceDecisionInput {
  readonly fiscalDocument: 'TD02' | 'NONE'
  /** The rule code the request recorded (its fiscalRule). */
  readonly fiscalRule: string
  /** The gross this payment pays on the request (its allocation), minor units. */
  readonly paidAmount: MinorUnits
  /** The payment's value date. */
  readonly paidOn: BusinessDate
  /** The day the order's first goods left (a shipment SHIPPED), or null while nothing left. */
  readonly goodsLeftOn: BusinessDate | null
  /**
   * They left after this money was written down: it was paid before them, whatever the day of the bank says. The invoice of a deposit waits
   * some minutes, and goods paid before shipping leave in them.
   */
  readonly writtenBeforeTheyLeft?: boolean
  /** The issued invoices of the goods, when any stands. */
  readonly goods?: GoodsInvoiced | null
}

export interface DepositInvoiceDecision {
  readonly required: boolean
  /** What the deposit invoice is for: the payment less what goes onto an invoice of the goods (0: none is due). */
  readonly amount: MinorUnits
  readonly reason: string
}

export function depositInvoiceDecision(input: DepositInvoiceDecisionInput): DepositInvoiceDecision {
  if (input.fiscalDocument === 'NONE') {
    return { required: false, amount: 0, reason: `The deposit request needs no deposit invoice (rule ${input.fiscalRule}): the payment is recorded, the final invoice carries the whole price.` }
  }
  if (input.paidAmount <= 0) return { required: false, amount: 0, reason: said('Nothing of this payment went to the deposit request: no deposit invoice.', 'Di questo pagamento niente è andato sull’acconto: non c’è una fattura di acconto.') }
  if (input.goodsLeftOn !== null && input.goodsLeftOn <= input.paidOn && input.writtenBeforeTheyLeft !== true) {
    return {
      required: false,
      amount: 0,
      reason: `The goods left on ${formatDateIt(input.goodsLeftOn)}, before this payment: it settles the sale's invoice, not an advance (DPR 633/1972 art. 6 c.4 is for payments before delivery).`,
    }
  }
  const parts = depositMoneyParts({ amount: input.paidAmount, due: true, goods: input.goods ?? null })
  const own = parts.find((part) => part.goes === 'OWN_INVOICE')
  if (own) return { required: true, amount: own.amount, reason: 'Paid before the goods ship: a deposit invoice (TD02) is due for the amount paid (DPR 633/1972 art. 6 c.4).' }
  if (parts.some((part) => part.goes === 'GOODS_INVOICE')) return { required: false, amount: 0, reason: said('The goods are invoiced already and that invoice did not take this money off: the money goes onto it. An invoice of the deposit would ask for it twice.', 'La merce ha già la sua fattura, e questi soldi non sono detratti lì: vanno su quella. Una fattura di acconto li chiederebbe due volte.') }
  return { required: false, amount: 0, reason: said('The goods are invoiced already and nothing is open on their invoice: no deposit invoice is due. Place the money by hand.', 'La merce ha già la sua fattura, e lì non c’è niente di aperto: la fattura di acconto non serve. Metti tu questi soldi al loro posto.') }
}

// ---- the deposit's invoice goes before the invoice of its goods ----------------------------------------------------------------------

/**
 * Goods are invoiced while money of their deposit has no invoice of its own yet: that one goes first, in the same act, and the goods' invoice
 * takes it off. When it cannot go first, the goods' invoice waits: else the deposit is invoiced twice, or lies on no invoice at all.
 */
export type DepositFirstHeld = 'DEPOSIT_INVOICE_WAITS' | 'DEPOSIT_INVOICE_DRAFT' | 'DEPOSIT_INVOICE_FIRST'
export function depositFirstWords(code: DepositFirstHeld, facts: { readonly minutes?: number; readonly why?: string } = {}): { readonly en: string; readonly it: string } {
  if (code === 'DEPOSIT_INVOICE_DRAFT') return { en: "A draft of the deposit's own invoice waits: issue it or delete it first. Then this invoice takes the deposit off.", it: "C'è una bozza della fattura d'acconto: prima emettila o eliminala. Poi questa fattura toglie l'acconto." }
  if (code === 'DEPOSIT_INVOICE_FIRST') return { en: `The deposit's own invoice goes first, and it cannot be made now: ${facts.why ?? ''}`.trim(), it: `La fattura d'acconto va prima, e ora non si può fare: ${facts.why ?? ''}`.trim() }
  const minutes = facts.minutes ?? 0
  return minutes > 0
    ? { en: `The deposit's own invoice goes first, by itself, in about ${minutes} minutes. Make this one after it, or ask somebody who may issue invoices.`, it: `La fattura d'acconto va prima, da sola, fra circa ${minutes} minuti. Fai questa dopo, o chiedi a chi può emettere fatture.` }
    : { en: "The deposit's own invoice goes first and is not made yet: ask somebody who may issue invoices.", it: "La fattura d'acconto va prima e non è ancora fatta: chiedi a chi può emettere fatture." }
}

/** Money of a deposit that is on no invoice of its own yet, and one is due for it. */
export interface WaitingDepositMoney {
  readonly paymentId: string
  readonly paidOn: BusinessDate
  readonly writtenAt: Date
  readonly amount: MinorUnits
}

/** How far the goods of an order are invoiced. No such facts: no invoice of its goods stands. */
export interface GoodsInvoiced {
  /** What each issued invoice of its goods is still open for, oldest first. */
  readonly open: readonly MinorUnits[]
  /** What of the order no invoice asks for yet, VAT included: a deposit's own invoice can only be taken off that. */
  readonly stillToInvoice: MinorUnits
  /** The same before the deposits' own invoices come off: more than 0 means that goods are still to come. */
  readonly left?: MinorUnits
  /** One of them was refused by the tax office: it is not paid, and takes no money until it goes again. */
  readonly refused?: boolean
}

export interface OrderLineBilled {
  readonly quantity: number
  /** Pieces that will never be made or sent (the line was closed short). */
  readonly closedShort: number
  /** A fee given back: it is never invoiced. */
  readonly feeCredited: boolean
  readonly netAmount: MinorUnits
  /** Pieces (a fee: its times) on issued invoices, without what a credit note says was a wrong invoice. */
  readonly billed: number
}
/**
 * What of an order no invoice asks for yet, VAT included. Counted by the pieces of each line, not by their money: a price changed on the
 * invoice leaves nothing open. `byHand`: goods an invoice names without a line of the order, net.
 */
export function stillToInvoiceOf(order: { readonly netAmount: MinorUnits; readonly grossAmount: MinorUnits }, lines: readonly OrderLineBilled[], byHand: MinorUnits = 0): MinorUnits {
  if (order.netAmount <= 0) return 0
  const net = lines.reduce((sum, line) => {
    if (line.feeCredited || line.quantity <= 0) return sum
    return sum + (line.netAmount * Math.max(0, line.quantity - line.closedShort - line.billed)) / line.quantity
  }, 0)
  return Math.round((order.grossAmount * Math.max(0, net - byHand)) / order.netAmount)
}

/**
 * Where money of a deposit goes that is on no invoice yet:
 *   GOODS_INVOICE        onto the issued invoices of the goods that did not take it off, as far as they are open: another invoice would ask the
 *                        same money twice
 *   OWN_INVOICE          an invoice of its own (TD02), for goods still to come
 *   LATER_GOODS_INVOICE  onto the next invoice of the goods, once it is issued
 *   BY_HAND              no invoice takes it (more was paid than is asked): a person decides
 */
export type DepositMoneyGoes = 'OWN_INVOICE' | 'GOODS_INVOICE' | 'LATER_GOODS_INVOICE' | 'BY_HAND'
export interface DepositMoneyPart {
  readonly goes: DepositMoneyGoes
  readonly amount: MinorUnits
}
/** The money in its parts, in that order: the first part delivery is paid from the deposit as far as its invoice goes, the rest stays for the next ones. */
export function depositMoneyParts(input: { readonly amount: MinorUnits; /** An invoice of its own is due by the day it was paid. */ readonly due: boolean; readonly goods: GoodsInvoiced | null }): DepositMoneyPart[] {
  const next: DepositMoneyGoes = input.due ? 'OWN_INVOICE' : 'LATER_GOODS_INVOICE'
  if (!input.goods) return [{ goes: next, amount: input.amount }]
  const onto = Math.min(input.amount, input.goods.open.reduce((sum, open) => sum + Math.max(0, open), 0))
  const later = Math.min(input.amount - onto, Math.max(0, input.goods.stillToInvoice))
  const parts: DepositMoneyPart[] = [{ goes: 'GOODS_INVOICE', amount: onto }, { goes: next, amount: later }, { goes: 'BY_HAND', amount: input.amount - onto - later }]
  return parts.filter((part) => part.amount > 0)
}

export interface DepositMoneyFacts {
  readonly fiscalDocument: 'TD02' | 'NONE'
  readonly fiscalRule: string
  /** What each payment has on the request now (or each placing of it, named by `allocationId`). */
  readonly payments: readonly { readonly paymentId: string; readonly allocationId?: string; readonly paidOn: BusinessDate; readonly writtenAt: Date; readonly amount: MinorUnits }[]
  /**
   * Its issued deposit invoices, their credit notes NOT taken off: money that was invoiced once does not wait. What a credit note opened
   * again is a person's business (they invoice it by hand, or give it back).
   */
  readonly invoicedOnce: MinorUnits
  readonly goodsLeftAt: { readonly at: Date; readonly on: BusinessDate } | null
  readonly goods?: GoodsInvoiced | null
  /** By the customer's tax details of today a deposit has no invoice of its own (a business of the EU whose number is checked). */
  readonly noneNow?: boolean
}

export interface DepositMoneyPlace extends WaitingDepositMoney {
  readonly allocationId: string | null
  readonly goes: DepositMoneyGoes
}

/** Where the money of a deposit goes that is on no invoice yet, oldest first, each payment in its parts: what was invoiced already is taken from the oldest. */
export function depositMoneyPlaces(facts: DepositMoneyFacts): DepositMoneyPlace[] {
  if (facts.fiscalDocument === 'NONE') return []
  let covered = Math.max(0, facts.invoicedOnce)
  let open = (facts.goods?.open ?? []).reduce((sum, left) => sum + Math.max(0, left), 0)
  let still = facts.goods?.stillToInvoice ?? 0
  const places: DepositMoneyPlace[] = []
  for (const payment of [...facts.payments].filter((row) => row.amount > 0).sort((a, b) => a.writtenAt.getTime() - b.writtenAt.getTime() || a.paymentId.localeCompare(b.paymentId))) {
    const taken = Math.min(covered, payment.amount)
    covered -= taken
    const amount = payment.amount - taken
    if (amount <= 0) continue
    const decision = depositInvoiceDecision({
      fiscalDocument: facts.fiscalDocument,
      fiscalRule: facts.fiscalRule,
      paidAmount: amount,
      paidOn: payment.paidOn,
      goodsLeftOn: facts.goodsLeftAt?.on ?? null,
      writtenBeforeTheyLeft: facts.goodsLeftAt !== null && facts.goodsLeftAt.at > payment.writtenAt,
    })
    for (const part of depositMoneyParts({ amount, due: decision.required && facts.noneNow !== true, goods: facts.goods ? { open: [open], stillToInvoice: still } : null })) {
      if (part.goes === 'GOODS_INVOICE') open -= part.amount
      else if (part.goes !== 'BY_HAND') still -= part.amount
      places.push({ paymentId: payment.paymentId, allocationId: payment.allocationId ?? null, paidOn: payment.paidOn, writtenAt: payment.writtenAt, amount: part.amount, goes: part.goes })
    }
  }
  return places
}

export const waitingDepositMoney = (facts: DepositMoneyFacts): WaitingDepositMoney[] => ownInvoicesDue(depositMoneyPlaces(facts))

/** What waits for an invoice of its own, one sum for each payment. */
export function ownInvoicesDue(places: readonly DepositMoneyPlace[]): WaitingDepositMoney[] {
  const waiting = new Map<string, WaitingDepositMoney>()
  for (const { paymentId, paidOn, writtenAt, amount, goes } of places) {
    if (goes === 'OWN_INVOICE') waiting.set(paymentId, { paymentId, paidOn, writtenAt, amount: (waiting.get(paymentId)?.amount ?? 0) + amount })
  }
  return [...waiting.values()]
}

/** What the VAT rules of B-W1-05 say for this customer now (shown beside the request's own decision). */
export function depositRuleNow(profile: CustomerTaxProfile): DepositDocumentDecision | { readonly documentType: null; readonly ruleId: null; readonly reason: string } {
  try {
    return depositDocumentFor(profile)
  } catch (error) {
    if (error instanceof TaxRuleError) return { documentType: null, ruleId: null, reason: error.message }
    throw error
  }
}

/** The VAT of a deposit: the goods' treatment for this customer (exports assumed: goods paid in advance are shipped). */
export const depositTreatment = goodsVatFor

export interface DepositDraftInput {
  readonly amount: MinorUnits
  readonly currency: string
  readonly treatment: VatTreatment
  readonly paidOn: BusinessDate
  /** The percent of the order's total it came from, as the request says ("30.0000"). */
  readonly depositPct: string | null
  /** owr-s3-11: the order as the customer knows it (its PO, its own number) and its date; never the office's number. */
  readonly order: ({ readonly date: BusinessDate } & CustomerOrderRef) | null
}

/** The customer's own ways to name an order: its purchase order reference (SalesOrder.customerRef) and its own running number. */
export interface CustomerOrderRef {
  readonly customerRef: string | null
  readonly customerSeq: number | null
}

/**
 * owr-s3-11 (lead decision, 2026-11-30): how a new invoice's words cite the customer's order — the CUSTOMER's reference ("vostro
 * ordine PO-123") when the order has one, else the customer's own number ("vostro ordine n. 12", sales/customer-numbers
 * customerNumberOf); never the office's series (SO-…), which a customer never reads (the portal's wall). An Italian invoice may
 * cite the buyer's order reference. Null: the order has neither (the words then name no number). Issued documents never change.
 */
export function customerOrderCitation(order: CustomerOrderRef): string | null {
  const ref = order.customerRef?.trim() ?? ''
  if (ref !== '') return `vostro ordine ${ref}`
  const own = customerNumberOf('ORDER', order.customerSeq)
  return own ? `vostro ordine n. ${own.seq}` : null
}

/** The TD02 draft's line and causale (GROSS basis). */
export function depositInvoiceDraft(input: DepositDraftInput): { readonly priceBasis: 'GROSS'; readonly lines: readonly CoreLine[]; readonly causale: string } {
  const pct = input.depositPct === null ? '' : ` ${trimPercent(input.depositPct)}%`
  // owr-s3-11: "Acconto 30% sul vostro ordine PO-123 del 01/10/2026" (the customer's reference), never the office's number.
  const amount = { kind: 'GOODS', quantity: '1', unitPrice: fromMinorUnits(input.amount, input.currency).toFixed(6), vat: input.treatment } as const
  // From a company outside Italy, without the Italian law.
  if (input.treatment.kind === 'ABROAD') {
    const ref = input.order?.customerRef?.trim()
    const words = `Deposit${pct} on your ${input.order ? `order${ref ? ` ${ref}` : ''} of ${formatDate(input.order.date, 'en')}` : 'accepted quotation'}`
    return { priceBasis: 'GROSS', lines: [{ ...amount, description: words }], causale: `Deposit received on ${formatDate(input.paidOn, 'en')}` }
  }
  const description = input.order ? `Acconto${pct} sul ${customerOrderCitation(input.order) ?? 'vostro ordine'} del ${formatDateIt(input.order.date)}` : `Acconto${pct} su offerta accettata`
  return {
    priceBasis: 'GROSS',
    lines: [{ ...amount, description }],
    causale: `Fattura di acconto: pagamento ricevuto il ${formatDateIt(input.paidOn)} (art. 6 c.4 DPR 633/1972)`,
  }
}

/** "30.0000" → "30", "12.5000" → "12.5". */
function trimPercent(value: string): string {
  return value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value
}
