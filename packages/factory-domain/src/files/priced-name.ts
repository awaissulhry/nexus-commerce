/**
 * s3-files (owner round 2026-12-17, Session 3 PR 1, the money wall; review finding 12; contract § 6): the Files screens no longer
 * ask "Does this file show prices?", so the server decides for an OFFICE upload by its name, failing on the safe side: a name that
 * looks like a price paper (price, prices, prezzi, prezzo, listino, offerta, quote, quotation, invoice, fattura, proforma,
 * preventivo — and their plurals and compounds: "Pricelist 2026", "listino_prezzi", "Fatture Q3") is born priced. Papers Nexus
 * makes stay priced by their kind; "Has prices" stays in the card's ⋯ for people with the price right. Pure.
 */

/** The stems a word of the name is searched for (a stem anywhere in one word: "pricelist", "offerte", "preventivi"). */
export const PRICED_NAME_STEMS: readonly string[] = Object.freeze([
  'price', // price, prices, pricelist, pricing
  'prezz', // prezzo, prezzi
  'listino', // listino
  'listini', // listini
  'offert', // offerta, offerte
  'quote', // quote, quotes, quoted
  'quotation', // quotation, quotations
  'quotazion', // quotazione, quotazioni
  'invoice', // invoice, invoices, proforma-invoice
  'fattur', // fattura, fatture
  'proforma', // proforma, proforme (the stem "proform" would match "proforme": both)
  'proforme',
  'preventiv', // preventivo, preventivi
])

/** The words of a file name: its extension left out, accents taken off, lower case, split on anything that is not a letter. */
export function nameWords(name: string): string[] {
  const base = name.split(/[\\/]/).pop() ?? ''
  const dot = base.lastIndexOf('.')
  const stem = dot > 0 ? base.slice(0, dot) : base
  return stem
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((word) => word !== '')
}

/** The name looks like a price paper (an office upload with it is born priced). */
export function looksPriced(name: string): boolean {
  return nameWords(name).some((word) => PRICED_NAME_STEMS.some((stem) => word.includes(stem)))
}
