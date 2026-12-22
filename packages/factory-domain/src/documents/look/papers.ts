import type { ColumnKey } from '../layouts'
import type { DocumentInput, DocumentType } from '../model'

/**
 * The nine papers a look dresses (design.ts), as people name them: the document types (documents/model.ts), with the credit note
 * apart from the invoice (one type in the code, two papers on the desk). Pure.
 */
export const PAPERS = ['INVOICE', 'CREDIT_NOTE', 'PROFORMA', 'QUOTE', 'ORDER_CONFIRMATION', 'DDT', 'PACKING_LIST', 'COMMERCIAL_INVOICE', 'PURCHASE_ORDER'] as const
export type Paper = (typeof PAPERS)[number]

const TYPE_OF: Readonly<Record<Paper, DocumentType>> = Object.freeze({
  INVOICE: 'INVOICE_COPY',
  CREDIT_NOTE: 'INVOICE_COPY',
  PROFORMA: 'PROFORMA',
  QUOTE: 'QUOTE',
  ORDER_CONFIRMATION: 'ORDER_CONFIRMATION',
  DDT: 'DDT',
  PACKING_LIST: 'PACKING_LIST',
  COMMERCIAL_INVOICE: 'COMMERCIAL_INVOICE',
  PURCHASE_ORDER: 'PURCHASE_ORDER',
})

export const documentTypeOf = (paper: Paper): DocumentType => TYPE_OF[paper]
export const isPaper = (value: unknown): value is Paper => typeof value === 'string' && (PAPERS as readonly string[]).includes(value)

/** The paper a document is: its type's; an invoice of kind TD04 is the credit note. */
export function paperOf(input: Pick<DocumentInput, 'type' | 'invoice'>): Paper {
  if (input.type === 'INVOICE_COPY') return input.invoice?.kind === 'TD04' ? 'CREDIT_NOTE' : 'INVOICE'
  return input.type
}

/** A column a person fills in by hand, one value for each line of the paper: `own:` and its id in the look. */
export type OwnColumnKey = `own:${string}`
export const isOwnColumn = (key: string): key is OwnColumnKey => /^own:[a-z0-9]{1,12}$/.test(key)
export type LookColumnKey = ColumnKey | OwnColumnKey

/**
 * The columns a look may put on each paper, in the order the designer offers them: only what the paper really knows of its lines
 * (an invoice knows the size, the colour, the delivery note and the customs code of what it bills; the others print what their
 * own layout has).
 */
export const OFFERED_COLUMNS: Readonly<Record<Paper, readonly ColumnKey[]>> = Object.freeze({
  INVOICE: ['no', 'code', 'description', 'size', 'quantity', 'uom', 'unitPrice', 'discount', 'vat', 'amount', 'colour', 'ddt', 'hs'],
  CREDIT_NOTE: ['no', 'code', 'description', 'size', 'quantity', 'uom', 'unitPrice', 'discount', 'vat', 'amount', 'colour', 'ddt', 'hs'],
  PROFORMA: ['no', 'code', 'description', 'quantity', 'uom', 'unitPrice', 'vat', 'amount'],
  QUOTE: ['no', 'code', 'description', 'quantity', 'uom', 'unitPrice', 'discount', 'amount'],
  ORDER_CONFIRMATION: ['no', 'code', 'description', 'quantity', 'uom', 'unitPrice', 'discount', 'amount'],
  DDT: ['no', 'code', 'goods', 'quantity', 'uom'],
  PACKING_LIST: ['no', 'parcel', 'code', 'goods', 'quantity', 'uom'],
  COMMERCIAL_INVOICE: ['no', 'code', 'description', 'quantity', 'uom', 'unitPrice', 'amount'],
  PURCHASE_ORDER: ['no', 'code', 'description', 'quantity', 'uom', 'unitPrice', 'delivery', 'amount'],
})

/** The papers whose lines take columns of a person's own words (their values are kept with the invoice). */
export const takesOwnColumns = (paper: Paper): boolean => paper === 'INVOICE' || paper === 'CREDIT_NOTE'

/** The papers whose lines can be summed for each order or each delivery note: a bill of several of them. */
export const takesSums = (paper: Paper): boolean => paper === 'INVOICE' || paper === 'CREDIT_NOTE'

/** The column that says what a line is: it takes the width another one leaves. */
export const mainColumnOf = (paper: Paper): 'description' | 'goods' => (paper === 'DDT' || paper === 'PACKING_LIST' ? 'goods' : 'description')

/** A line of an invoice as its own words are kept: what it bills, and which one of the same (lines are written again on every change of a draft). */
export function ownWordKeys(lines: readonly { readonly code?: string | null; readonly description: string; readonly size?: string | null }[]): string[] {
  const seen = new Map<string, number>()
  return lines.map((line) => {
    const base = [line.code?.trim() ?? '', line.size?.trim() ?? '', line.description.trim()].join('|').slice(0, 300)
    const count = (seen.get(base) ?? 0) + 1
    seen.set(base, count)
    return count === 1 ? base : `${base}|#${count}`
  })
}

/**
 * A person's own words after the lines of a draft were written again: a line that is the same keeps them; one whose text or code was
 * changed takes them along, when it is plainly that line (as many lines went as came, it has the same size, and the same code or the
 * same text). Another size is another garment, maybe another rider's: its place is empty and asks for new words. Words of a line that
 * is gone go with it.
 */
export function carriedWords(words: Readonly<Record<string, Readonly<Record<string, string>>>>, before: readonly string[], after: readonly string[]): Record<string, Record<string, string>> {
  const gone = before.filter((key) => !after.includes(key))
  const fresh = after.filter((key) => !before.includes(key))
  const alike = (a: string, b: string): boolean => {
    const [codeA = '', sizeA, ...textA] = a.split('|')
    const [codeB = '', sizeB, ...textB] = b.split('|')
    return sizeA === sizeB && ((codeA !== '' && codeA === codeB) || textA.join('|') === textB.join('|'))
  }
  const now = new Map(after.filter((key) => before.includes(key)).map((key) => [key, key]))
  if (gone.length === fresh.length) gone.forEach((key, index) => (alike(key, fresh[index]!) ? now.set(key, fresh[index]!) : undefined))
  return Object.fromEntries(Object.entries(words).map(([column, lines]) => [column, Object.fromEntries(Object.entries(lines).flatMap(([key, said]) => (now.has(key) ? [[now.get(key)!, said]] : [])))]))
}
