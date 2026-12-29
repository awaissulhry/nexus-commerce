/**
 * Each customer's own running number, in words (B-TH-105; Owner decision PR-06, planned as the lead's pick A; factory-db
 * customerSeq on Inquiry, Quote and SalesOrder, B-TH-104; on ReturnAuthorisation and Complaint, the brand wall), pure: "Your request 7", "Your quote 3", "Your order 12" beside the
 * office number, so a customer reads its own count and never the shared series' (plan §0.5). Fiscal numbers (invoices, DDTs)
 * are never renumbered. Null: the record has no number of its own yet (a row made before the number was given, never shown).
 */

export const CUSTOMER_NUMBER_KINDS = ['REQUEST', 'QUOTE', 'ORDER', 'RETURN', 'COMPLAINT', 'REPAIR'] as const
export type CustomerNumberKind = (typeof CUSTOMER_NUMBER_KINDS)[number]

const WORDS: Readonly<Record<CustomerNumberKind, { readonly en: string; readonly it: string }>> = Object.freeze({
  REQUEST: { en: 'Your request', it: 'La vostra richiesta' },
  QUOTE: { en: 'Your quote', it: 'La vostra offerta' },
  ORDER: { en: 'Your order', it: 'Il vostro ordine' },
  RETURN: { en: 'Your return', it: 'Il vostro reso' },
  COMPLAINT: { en: 'Your complaint', it: 'Il vostro reclamo' },
  // Counted, not kept: modules/sales/repairs-depth/their-number.
  REPAIR: { en: 'Your repair', it: 'La vostra riparazione' },
})

export interface CustomerNumber {
  readonly seq: number
  readonly words: { readonly en: string; readonly it: string }
}

/** The customer's own number of a record and its words in both languages, or null. */
export function customerNumberOf(kind: CustomerNumberKind, seq: number | null | undefined): CustomerNumber | null {
  if (seq === null || seq === undefined || !Number.isInteger(seq) || seq < 1) return null
  return { seq, words: { en: `${WORDS[kind].en} ${seq}`, it: `${WORDS[kind].it} ${seq}` } }
}

// ---- B-TH-105 follow-up (threads plan §0.5, "counts do not leak"; th2-backend step 7) ------------------------------------------

/**
 * The customer's own reference of a record where one short, language-free text is needed — a notice's record chip, the portal
 * search's "ours", a portal thread's header: "#7". Never the office's series (INQ-…, QT-…, SO-…, RMA-…, CMP-…): a customer reads only its own
 * count. Null when the record has no number of its own yet.
 */
export function customerRefOf(kind: CustomerNumberKind, seq: number | null | undefined): string | null {
  const own = customerNumberOf(kind, seq)
  return own ? `#${own.seq}` : null
}

/**
 * An order as its customer names it on a paper or a mail to it: its PO, else its own number ("#12"), else null — the paper then
 * names no order, never the office's number. The invoice's DatiOrdineAcquisto is the PO alone (invoicing), never this.
 */
export const customerOrderRefOf = (order: { readonly customerRef: string | null; readonly customerSeq: number | null }): string | null =>
  order.customerRef?.trim() || customerRefOf('ORDER', order.customerSeq)

/** The same where a text is always shown: a record without a number of its own reads "—", never the office's series. */
export const customerRefOrDash = (kind: CustomerNumberKind, seq: number | null | undefined): string => customerRefOf(kind, seq) ?? '—'
