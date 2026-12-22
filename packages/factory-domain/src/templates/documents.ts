import { formatDate } from '../documents/format'
// B-W2b-F60: the destination country as the commercial invoice prints it.
import { countryName } from '../documents/i18n'
import type { DocumentInput, DocumentType } from '../documents/model'
import type { PlaceholderValues } from './placeholders'

/**
 * What a document says to the words written on it (B-W2b-422; PLT-231): the values each kind of document offers (`{{…}}`) and what
 * they are on one paper. Read by a company's document templates — its words for one kind in one language, written before there were
 * looks, still printed on a paper no look dresses (documents/layouts.ts layoutFor) — and by the words of a look
 * (documents/look/design.ts). Pure.
 */

/**
 * What a document template is for: every document the code prints (documents/model.ts DOCUMENT_TYPES), in the order the
 * screens list them, and the database's DocumentTemplateKind, value for value. B-W2b-F60: the proforma and the commercial
 * invoice take a company's words too; factory-db src/domain-mirrors.ts fails the typecheck when this list, DOCUMENT_TYPES and
 * the enum part.
 */
export const DOCUMENT_TEMPLATE_KINDS = ['QUOTE', 'ORDER_CONFIRMATION', 'PURCHASE_ORDER', 'DDT', 'INVOICE_COPY', 'PACKING_LIST', 'PROFORMA', 'COMMERCIAL_INVOICE'] as const satisfies readonly DocumentType[]
export type DocumentTemplateKind = (typeof DOCUMENT_TEMPLATE_KINDS)[number]

const COMMON = ['document.number', 'document.date', 'document.paymentTerms', 'document.deliveryTerms', 'party.name', 'company.name', 'company.legalName'] as const

/** The placeholders each kind's words may use: the document's own, then its kind's names for them. */
export const DOCUMENT_PLACEHOLDERS: Readonly<Record<DocumentTemplateKind, readonly string[]>> = Object.freeze({
  QUOTE: [...COMMON, 'quote.number', 'quote.date', 'quote.validUntil'],
  ORDER_CONFIRMATION: [...COMMON, 'order.number', 'order.date', 'order.promiseDate'],
  PURCHASE_ORDER: [...COMMON, 'order.number', 'order.date', 'order.deliveryDate'],
  DDT: [...COMMON, 'ddt.number', 'ddt.date'],
  INVOICE_COPY: [...COMMON, 'invoice.number', 'invoice.date', 'invoice.dueDate'],
  PACKING_LIST: [...COMMON, 'packingList.number', 'packingList.date', 'packingList.packages'],
  // B-W2b-F60: a prepayment proforma's due day; a commercial invoice's destination country, in the document's language.
  PROFORMA: [...COMMON, 'proforma.number', 'proforma.date', 'proforma.dueDate'],
  COMMERCIAL_INVOICE: [...COMMON, 'commercialInvoice.number', 'commercialInvoice.date', 'commercialInvoice.destination'],
})

/** What a document prints for each placeholder of its kind, in its language (dates as the document prints them). */
export function documentPlaceholderValues(input: DocumentInput): PlaceholderValues {
  const language = input.language
  const day = (value: string | null | undefined): string | null => (value ? formatDate(value, language) : null)
  const number = input.number.trim()
  const date = day(input.date)
  const common: Record<string, string | null> = {
    'document.number': number,
    'document.date': date,
    'document.paymentTerms': input.paymentTerms?.trim() || null,
    'document.deliveryTerms': input.deliveryTerms?.trim() || null,
    'party.name': input.party.name.trim(),
    'company.name': input.company.tradeName?.trim() || input.company.legalName.trim(),
    'company.legalName': input.company.legalName.trim(),
  }
  switch (input.type) {
    case 'QUOTE':
      return { ...common, 'quote.number': number, 'quote.date': date, 'quote.validUntil': day(input.validUntil) }
    case 'ORDER_CONFIRMATION':
      return { ...common, 'order.number': number, 'order.date': date, 'order.promiseDate': day(input.deliveryDate) }
    case 'PURCHASE_ORDER':
      return { ...common, 'order.number': number, 'order.date': date, 'order.deliveryDate': day(input.deliveryDate) }
    case 'DDT':
      return { ...common, 'ddt.number': number, 'ddt.date': date }
    case 'INVOICE_COPY':
      return {
        ...common,
        'invoice.number': number,
        'invoice.date': date,
        'invoice.dueDate': day(input.invoice?.dueDate),
        // For the words of a look (documents/look/design.ts BILL_PLACEHOLDERS): the customer's order, how the goods were sent.
        'order.yours': (input.references ?? []).filter((reference) => reference.kind === 'CUSTOMER_ORDER').map((reference) => reference.number.trim()).join(', ') || null,
        'shipping.day': day(input.sent?.day),
        'shipping.courier': input.sent?.courier?.trim() || null,
        'shipping.tracking': input.sent?.tracking?.trim() || null,
      }
    case 'PACKING_LIST':
      return { ...common, 'packingList.number': number, 'packingList.date': date, 'packingList.packages': input.packing ? String(input.packing.packages) : null }
    // B-W2b-F60: the proforma and the commercial invoice are template kinds too.
    case 'PROFORMA':
      return { ...common, 'proforma.number': number, 'proforma.date': date, 'proforma.dueDate': day(input.proforma?.dueDate) }
    case 'COMMERCIAL_INVOICE':
      return { ...common, 'commercialInvoice.number': number, 'commercialInvoice.date': date, 'commercialInvoice.destination': input.customs ? countryName(input.customs.destinationCountry, language) : null }
  }
}
