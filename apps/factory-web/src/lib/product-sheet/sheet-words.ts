import type { SheetFact, SheetPart } from '@nexus/factory-domain/product/sheet/paper'
import { useT } from '../i18n/provider'

/**
 * owr-s4-20c (look round 4 SP-5 / W67 d: the customer's product page drew a sheet of its own words while "Download the sheet" gave the PDF;
 * design prod.js:142-143 ONE paper, for the office AND the customer) — the product sheet's words, ONE place for both doors: each row of the
 * domain's ONE facts function (factory-domain product/sheet/paper `sheetFactsOf`, the rows the PDF prints in English) said in the page's
 * language, its label, and the foot "<company> · no price on this page". Moved here from the office's sheet model (owr-s4-15b): a portal
 * page may not import an office file (scripts/factory/check-view-boundaries rule 3), and the customer's page says the SAME parts.
 * The words live in `products` (the kinds, the families, "One size", the revisions) and `products-overview` (the sheet's own words): a
 * page that draws the sheet loads both (SHEET_NAMESPACES).
 */

/** A key of the products-overview catalogue (or of the products one, by its first part: `useSheetSay`) and its params. */
export interface SheetWords {
  key: string
  params?: Record<string, string | number>
}

/** A fact's value: words, a plain text, or several words joined by " · " ("CE class AA · EN 17092", "Rev 1 released · Rev 2 draft"). */
export type SheetValue = SheetWords | { text: string } | { all: Array<SheetWords | { text: string }> }

/** The catalogues the sheet's words live in. */
export const SHEET_NAMESPACES = ['products', 'products-overview'] as const

/** The page's labels of the facts function's rows (products-overview `sheet.*`). */
export const SHEET_LABEL: Readonly<Record<SheetFact['label'], string>> = { type: 'sheet.type', family: 'sheet.family', sizes: 'sheet.sizes', material: 'sheet.material', protection: 'sheet.protection', revision: 'sheet.revisionLabel' }

/** One part of the facts function in the page's words (the PDF says the same part in English, sheet/paper englishPart). */
export function sheetPartWords(part: SheetPart): SheetWords | { text: string } {
  if ('text' in part) return { text: part.text }
  switch (part.word) {
    case 'kind':
      return { key: `productType.${part.kind}` }
    case 'madeFor':
      return { key: 'family.madeFor', params: { customer: part.customer } }
    case 'ceClass':
      return { key: 'sheet.ceClass', params: { class: part.ppeClass } }
    case 'released':
      return { key: 'list.rev.released', params: { revision: part.revision } }
    case 'draft':
      return { key: 'list.rev.draft', params: { revision: part.revision } }
    case 'ourRange':
      return { key: 'family.ourRange' }
    case 'factoryRange':
      return { key: 'sheet.factoryRange' }
    case 'yourDesign':
      return { key: 'sheet.yourDesign' }
    case 'madeToMeasure':
      return { key: 'sheet.mtm' }
    case 'oneSize':
      return { key: 'list.oneSize' }
    case 'noSizes':
      return { key: 'sheet.noSizes' }
    case 'noMaterial':
      return { key: 'sheet.noMaterial' }
    case 'fabric':
      return { key: 'sheet.fabric' }
    case 'noClass':
      return { key: 'sheet.noProtection' }
    case 'noRevision':
      return { key: 'sheet.noRevision' }
  }
}

/** The rows of the facts function as the page says them: each label's key, its value (one part, or several joined " · "). */
export function sheetRowsOf(facts: readonly SheetFact[]): Array<{ label: string; value: SheetValue }> {
  return facts.map((fact) => ({ label: SHEET_LABEL[fact.label], value: fact.parts.length === 1 ? sheetPartWords(fact.parts[0]!) : { all: fact.parts.map(sheetPartWords) } }))
}

/** The foot, as the PDF's: "<company> · no price on this page", or "No price on this page" with no company known. */
export const sheetFootOf = (company: string | null): SheetWords => (company ? { key: 'sheet.foot', params: { company } } : { key: 'sheet.noPrice' })

/** The kinds, the families, "One size" and the revisions are the `products` catalogue's; every other sheet word is `products-overview`'s. */
const IN_PRODUCTS = /^(productType|family|list)\./

/** Says a sheet value in the page's language (the page loads SHEET_NAMESPACES). */
export function useSheetSay(): (value: SheetValue) => string {
  const tp = useT('products')
  const to = useT('products-overview')
  const one = (words: SheetWords | { text: string }) => ('text' in words ? words.text : (IN_PRODUCTS.test(words.key) ? tp : to)(words.key, words.params))
  return (value) => ('all' in value ? value.all.map(one).join(' · ') : one(value))
}
