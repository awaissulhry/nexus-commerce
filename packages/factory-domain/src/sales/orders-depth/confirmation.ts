import { createHash } from 'node:crypto'
import { canonicalJson } from '../../accounting/manifest'
import type { CurrencyCode, MinorUnits } from '../../core/money'
import type { BusinessDate } from '../../core/time'
import { formatDate } from '../../documents/format'
import type { DocumentInput, DocumentLanguage, DocumentLine, DocumentReference, PostalAddress } from '../../documents/model'
import type { PrintedOption } from '../../documents/options-block'
import { decimalText, roundTo } from '../../product/units/units'
import { Dec, HUNDRED } from '../../tax/decimal'
import type { PriceBasis } from '../../tax/vat-summary'
import { customerOrderRefOf } from '../customer-numbers'
import { customerPaperNumber, lineAmountOf, sizesText, type CustomerSize } from '../quotes/document'

/**
 * The order confirmation (B-W2b-303; SAL-208; design order.docs.confirmation "The confirmation PDF with lines, sizes, prices,
 * dates, terms and certificate class per style"), pure: one model of a confirmed order — its lines with their size grids,
 * prices on the order's basis, the delivery schedule, the PPE class each style is made for, the totals, the terms — from
 * which the PDF of the fixed ORDER_CONFIRMATION layout is made. Prices only: no cost, margin or internal note reaches it, nor a
 * line's floor note (owr-s2-fx4: SalesOrderLine.note is the office's "For the floor — no prices", office only; the customer's
 * own words on a line are its `description`, printed).
 *
 * A version per order: 1, 2, … (GeneratedDocument kind ORDER_CONFIRMATION). Its fingerprint is the contents without the
 * day it was made and without the version number (`confirmationFingerprint`): the same order prints the same, so asking
 * for a confirmation of an unchanged order gives the newest version back instead of a new one.
 *
 * Q2b = A (next round PR-12, D6; the Owner's answer of 2026-12-18): the paper names the order by the customer's OWN number and the
 * version ("#12 v2", sales/quotes/document customerPaperNumber), its quote likewise ("#3 v1"), and the order as the customer names it
 * (its PO, else "#12", with the order's date); never the office's SO-… or QT-…: the model holds no office number. Its office record
 * (GeneratedDocument.number, the office's versions list) keeps the office's ("SO-2026-0012 v2", confirmationNumber). A version
 * printed before with the office's number no longer prints the same, so it reads out of date once and the next one is made.
 */

export const CONFIRMATION_KIND = 'ORDER_CONFIRMATION' as const

export interface ConfirmationLine {
  readonly seq: number
  /** The style's code and the colourway's (`JKT-01 BLK`). */
  readonly code: string
  /** The customer's words on the line (SalesOrderLine.description, else the style's name). owr-s2-fx4: no `note` here — the
   *  line's note is the office's floor note, never printed for the customer. */
  readonly description: string
  /** The PPE category, standard and class the style is made for, in words ("PPE cat. II · EN 17092-4 · class AA"); null: none. */
  readonly ppe: string | null
  readonly quantity: number
  /** On the order's price basis. */
  readonly unitPrice: string
  /** Its price is still to come: the paper says so, and prints no 0. */
  readonly priceToFollow?: true | undefined
  /** The list price the line's waterfall starts from (shown only when the price list shows the discount). */
  readonly listUnitPrice: string | null
  readonly netAmount: MinorUnits
  readonly vatAmount: MinorUnits
  readonly sizes: readonly CustomerSize[]
  /** The size in the customer's own words, of a line whose sizes are still to come; left out when it has sizes, or no words. */
  readonly sizeAsked?: string
  /** The line's delivery schedule (B-W2b-294): a day and the pieces then. */
  readonly deliveries: readonly { readonly date: BusinessDate; readonly quantity: number }[]
  /** B-W2b-374 (XF3:03): the options chosen on the line, as printed; left out when none (the fingerprint stays as it was). */
  readonly options?: readonly PrintedOption[]
}

export interface CustomerOrder {
  /** Q2b = A: the customer's own running number of the order (SalesOrder.customerSeq, "Your order 12"); null: none yet. */
  readonly customerSeq: number | null
  readonly version: number
  /** The day it is made: the document's date (not in the fingerprint). */
  readonly date: BusinessDate
  readonly language: DocumentLanguage
  readonly currency: CurrencyCode
  readonly priceBasis: PriceBasis
  readonly orderDate: BusinessDate
  readonly customerRef: string | null
  /** Q2b = A: the accepted quote version it was made from, by the customer's own quote number and the version; null: none. */
  readonly quote: { readonly customerSeq: number | null; readonly revision: number } | null
  readonly promiseDate: BusinessDate | null
  readonly paymentTerms: string | null
  /** The Incoterm and its place in words ("DAP Milano (Delivered at place)"); null: none. */
  readonly deliveryTerms: string | null
  readonly shipComplete: boolean
  readonly season: { readonly code: string; readonly name: string } | null
  readonly party: { readonly name: string; readonly address: PostalAddress | null; readonly vatNumber: string | null; readonly fiscalCode: string | null; readonly email: string | null }
  readonly shipTo: (PostalAddress & { readonly name?: string | null }) | null
  readonly lines: readonly ConfirmationLine[]
  readonly totals: { readonly net: MinorUnits; readonly vat: readonly { readonly rate: string | null; readonly nature: string | null; readonly taxable: MinorUnits; readonly vat: MinorUnits }[]; readonly gross: MinorUnits; /** The VAT is undecided (no tax details yet): the paper says that it is added later. */ readonly vatLater?: boolean }
  readonly deposit: { readonly amount: MinorUnits; readonly kind: string } | null
}

/**
 * The office's number of a version ("SO-2026-0012 v2"): its record (GeneratedDocument.number) and the office's versions list only.
 * Q2b = A: the paper and its mail print the customer's own (customerPaperNumber('ORDER', …): "#12 v2").
 */
export const confirmationNumber = (number: string, version: number): string => `${number} v${version}`

const WORDS = {
  it: {
    sizes: 'Taglie',
    sizeAsked: 'Taglia richiesta',
    pieces: 'pz',
    deliveries: 'Consegne',
    season: (code: string, name: string) => `Stagione: ${code} - ${name}.`,
    complete: 'Spedizione completa: tutto parte insieme.',
    deposit: (amount: string) => `Acconto richiesto: ${amount}.`,
    later: 'prezzo da definire',
    laterNote: 'Una riga il cui prezzo è da definire non è compresa nel totale: vi comunichiamo il prezzo appena c’è.',
    confirm: "Con questo documento confermiamo l'ordine alle condizioni indicate. Vi preghiamo di segnalarci subito ogni differenza.",
  },
  en: {
    sizes: 'Sizes',
    sizeAsked: 'Size asked',
    pieces: 'pcs',
    deliveries: 'Deliveries',
    season: (code: string, name: string) => `Season: ${code} - ${name}.`,
    complete: 'Ship complete: everything leaves together.',
    deposit: (amount: string) => `Deposit asked: ${amount}.`,
    later: 'price to follow',
    laterNote: 'A line whose price is to follow is not in the total: we tell you the price as soon as it is there.',
    confirm: 'With this document we confirm the order on the terms shown. Please tell us at once of any difference.',
  },
} as const

const discountOf = (line: Pick<ConfirmationLine, 'unitPrice' | 'listUnitPrice'>): string | null => {
  if (line.listUnitPrice === null) return null
  const list = new Dec(line.listUnitPrice)
  const price = new Dec(line.unitPrice)
  if (!list.gt(0) || !price.lt(list)) return null
  return decimalText(roundTo(list.minus(price).dividedBy(list).times(HUNDRED), { scale: 2, rounding: 'HALF_UP' }))
}

/** The document of the fixed ORDER_CONFIRMATION layout (documents/compose), without the company's letterhead. */
export function confirmationDocument(order: CustomerOrder, money: (minor: MinorUnits) => string): Omit<DocumentInput, 'company' | 'sample'> {
  const words = WORDS[order.language]
  const lines: DocumentLine[] = order.lines.map((line) => ({
    code: line.code,
    description: [
      line.description,
      ...(line.sizes.length > 0 ? [`${words.sizes}: ${sizesText(line.sizes, order.currency, order.language)}`] : line.sizeAsked ? [`${words.sizeAsked}: ${line.sizeAsked}`] : []),
      ...(line.ppe ? [line.ppe] : []),
      ...(line.priceToFollow ? [words.later] : []),
      ...(line.deliveries.length > 0 ? [`${words.deliveries}: ${line.deliveries.map((delivery) => `${formatDate(delivery.date, order.language)} × ${delivery.quantity}`).join(' · ')}`] : []),
    ].join(' — '),
    quantity: String(line.quantity),
    uom: words.pieces,
    ...(line.priceToFollow ? { priceToFollow: true as const } : {}),
    unitPrice: line.priceToFollow ? null : line.unitPrice,
    discountPercent: line.priceToFollow ? null : discountOf(line),
    amountMinor: line.priceToFollow ? null : lineAmountOf(line, order.priceBasis),
    // B-W2b-374: printed after the description (layout ORDER_CONFIRMATION/2).
    options: line.options ?? null,
  }))
  // Q2b = A: the order as its customer names it (its PO, else its own "#12") with the order's date, as a DDT does; the quote by its
  // own number and version. Never the office's SO-… or QT-… (no SALES_ORDER reference: it named the office's number).
  const own = customerOrderRefOf(order)
  const references: DocumentReference[] = [
    ...(own ? [{ kind: 'CUSTOMER_ORDER' as const, number: own, date: order.orderDate }] : []),
    ...(order.quote ? [{ kind: 'QUOTE' as const, number: customerPaperNumber('QUOTE', order.quote.customerSeq, order.quote.revision) }] : []),
  ]
  const notes = [
    ...(order.season ? [words.season(order.season.code, order.season.name)] : []),
    ...(order.shipComplete ? [words.complete] : []),
    ...(order.deposit ? [words.deposit(money(order.deposit.amount))] : []),
    ...(order.lines.some((line) => line.priceToFollow) ? [words.laterNote] : []),
    words.confirm,
  ].join('\n')
  return {
    type: 'ORDER_CONFIRMATION',
    language: order.language,
    number: customerPaperNumber('ORDER', order.customerSeq, order.version), // Q2b = A: "#12 v2"
    date: order.date,
    currency: order.currency,
    party: { name: order.party.name, address: order.party.address, vatNumber: order.party.vatNumber, fiscalCode: order.party.fiscalCode, email: order.party.email },
    references,
    lines,
    totals: {
      netMinor: order.totals.net,
      vat: order.totals.vat.map((entry) => ({ rate: entry.rate ?? '0', nature: entry.nature, taxableMinor: entry.taxable, vatMinor: entry.vat })),
      grossMinor: order.totals.gross,
      ...(order.totals.vatLater ? { vatLater: true } : {}),
    },
    deliveryDate: order.promiseDate,
    deliverTo: order.shipTo,
    paymentTerms: order.paymentTerms,
    deliveryTerms: order.deliveryTerms,
    notes,
  }
}

/** The contents' fingerprint (SHA-256 hex): the order as printed, without the day and the version number. */
export function confirmationFingerprint(order: CustomerOrder): string {
  const { date: _date, version: _version, ...contents } = order
  return createHash('sha256').update(`order-confirmation/1 ${canonicalJson(contents)}`).digest('hex')
}

/**
 * The mail that carries a confirmation, in the order's language (the office may write its own words). `number`: the paper's number
 * as the customer reads it (customerPaperNumber('ORDER', …): "#12 v2"), never the office's SO-… (Q2b = A). `theirs`: the number they gave the order
 * themselves, which is what they look for in their mailbox.
 */
export function confirmationMail(input: { readonly language: DocumentLanguage; readonly number: string; readonly theirs?: string | null; readonly recipientName: string | null; readonly message: string | null }): { readonly subject: string; readonly body: string } {
  const theirs = input.theirs?.replace(/\s+/g, ' ').trim()
  const number = theirs ? `${input.number} (${theirs})` : input.number
  if (input.language === 'it') {
    const opening = input.message?.trim() ? input.message.trim() : `${input.recipientName ? `Gentile ${input.recipientName},` : 'Buongiorno,'}\n\nin allegato la conferma del vostro ordine ${number}. Vi preghiamo di controllarla e di segnalarci subito ogni differenza.`
    return { subject: `Conferma d'ordine ${number}`, body: opening }
  }
  const opening = input.message?.trim() ? input.message.trim() : `${input.recipientName ? `Dear ${input.recipientName},` : 'Hello,'}\n\nplease find attached the confirmation of your order ${number}. Please check it and tell us at once of any difference.`
  return { subject: `Order confirmation ${number}`, body: opening }
}

/** The PPE words of a style ("PPE cat. II · EN 17092-4 · class AA"); null for a garment that is not PPE, or while nobody said yet if it is. */
export function ppeWords(style: { readonly ppeCategory: string; readonly protectionSaid?: boolean; readonly ppeStandard: string | null; readonly ppeClass: string | null }, language: DocumentLanguage): string | null {
  const category = { CATEGORY_I: 'I', CATEGORY_II: 'II', CATEGORY_III: 'III' }[style.ppeCategory as 'CATEGORY_I' | 'CATEGORY_II' | 'CATEGORY_III']
  if (!category || style.protectionSaid === false) return null
  const parts = [language === 'it' ? `DPI cat. ${category}` : `PPE cat. ${category}`, ...(style.ppeStandard ? [style.ppeStandard] : []), ...(style.ppeClass ? [language === 'it' ? `classe ${style.ppeClass}` : `class ${style.ppeClass}`] : [])]
  return parts.join(' · ')
}
