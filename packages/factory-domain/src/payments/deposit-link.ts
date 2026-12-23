import { formatExpiry } from '../email/compose'
import type { Locale } from '../email/rules'
import { customerOrderRefOf } from '../sales/customer-numbers'
import { customerPaperNumber } from '../sales/quotes/document'

/**
 * The mail that brings the customer its deposit page (DEPOSIT_INFO link; Q12 (a): an acconto paid by bank transfer;
 * design: the deposit request's "bank details page sent to the customer", the bank-transfer part of Pay online), pure:
 * its subject and text, in Italian or English. The text is a message on the quote's thread, so the stored text never
 * holds the link (a bearer key): `url` null writes the line the thread keeps. The mail with the link is composed in
 * memory and sent at once.
 *
 * Q2 = A (next round PR-12, D6; the Owner's answer of 2026-12-18): the mail names the quote and the order as the customer knows
 * them — the quote by its own number and version ("#3 v1", sales/quotes/document customerPaperNumber), the order by its PO, else
 * its own number ("#12", sales/customer-numbers customerOrderRefOf: the rule of every paper and mail to a customer) — never the
 * office's QT-… or SO-…: the input holds no office number. The bank's reference on the page keeps the office number (unique),
 * with the deposit's own code (sales/deposits depositReference).
 */

/** The customer's own facts of a quote version: its running number (Quote.customerSeq) and the version. */
export interface CustomerQuoteRef {
  readonly customerSeq: number | null
  readonly revision: number
}

/** The customer's own facts of an order: its PO (SalesOrder.customerRef) and its running number (SalesOrder.customerSeq). */
export interface CustomerOrderFacts {
  readonly customerRef: string | null
  readonly customerSeq: number | null
}

/** The quote as the deposit page and its mail name it ("#3 v1"); null for none. */
export const depositQuoteWords = (quote: CustomerQuoteRef | null): string | null => (quote ? customerPaperNumber('QUOTE', quote.customerSeq, quote.revision) : null)

/** The order as the deposit page and its mail name it (its PO, else "#12", else "—"); null for none. */
export const depositOrderWords = (order: CustomerOrderFacts | null): string | null => (order ? (customerOrderRefOf(order) ?? '—') : null)

export interface DepositLinkMail {
  readonly locale: Locale
  /** The quote version the deposit is asked for; null (B-W2b-16) for a request made on an order. */
  readonly quote: CustomerQuoteRef | null
  /** The sales order the acceptance made (or the request was made on), when there is one. */
  readonly order: CustomerOrderFacts | null
  readonly expiresAt: Date
  /** The clock of the company that sends it. */
  readonly timeZone: string
  /** A note of the sender, after the standard text. */
  readonly message: string | null
}

const TEXT = {
  it: {
    subject: (quote: string) => `Acconto per l'offerta ${quote}: importo e coordinate per il bonifico`,
    hello: 'Buongiorno,',
    body: (quote: string, order: string) => `ecco la pagina dell'acconto richiesto per l'offerta ${quote}${order}: importo, scadenza, causale e coordinate bancarie per il bonifico.`,
    order: (number: string) => ` (ordine ${number})`,
    kept: 'Link personale inviato solo per e-mail: non è conservato qui.',
    expires: (when: string) => `Il link funziona fino al ${when}.`,
    orderSubject: (order: string) => `Pagamento anticipato per l'ordine ${order}: importo e coordinate per il bonifico`,
    orderBody: (order: string) => `ecco la pagina del pagamento anticipato richiesto per l'ordine ${order}: importo, scadenza, causale e coordinate bancarie per il bonifico.`,
  },
  en: {
    subject: (quote: string) => `Deposit for quote ${quote}: amount and bank details`,
    hello: 'Hello,',
    body: (quote: string, order: string) => `here is the page of the deposit asked for quote ${quote}${order}: the amount, the due date, the payment reference and the bank details for the transfer.`,
    order: (number: string) => ` (order ${number})`,
    kept: 'A personal link, sent by e-mail only: it is not kept here.',
    expires: (when: string) => `The link works until ${when}.`,
    orderSubject: (order: string) => `Advance payment for order ${order}: amount and bank details`,
    orderBody: (order: string) => `here is the page of the advance payment asked for order ${order}: the amount, the due date, the payment reference and the bank details for the transfer.`,
  },
} as const

/** The subject and text; `url` null gives the text the thread keeps (no link). */
export function depositLinkMail(input: DepositLinkMail, url: string | null): { readonly subject: string; readonly body: string } {
  const words = TEXT[input.locale]
  const note = input.message?.trim() ?? ''
  const quote = depositQuoteWords(input.quote)
  const order = depositOrderWords(input.order)
  // B-W2b-16: a request made on an order without a quote (a typed order's deposit, a balance before shipping).
  const typed = quote === null && order !== null
  const lead = typed ? words.orderBody(order) : words.body(quote ?? '', order ? words.order(order) : '')
  const body = [words.hello, `${lead}\n${url ?? `[${words.kept}]`}`, words.expires(formatExpiry(input.expiresAt, input.locale, input.timeZone)), note].filter((part) => part !== '').join('\n\n')
  return { subject: typed ? words.orderSubject(order) : words.subject(quote ?? ''), body }
}
