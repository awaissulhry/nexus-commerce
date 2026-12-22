import { IBAN_LENGTHS, ibanRemainder } from '../../purchasing/bank/rules'
import { PAPERS } from './papers'
import type { PaperDesign } from './design'

/**
 * Bank accounts named in a look's own words. A paper says where to pay from the company's own account (compose.ts "How to pay"); words
 * a person writes could name another one over it, and an account changed on a paper is the oldest fraud there is. So whoever keeps
 * the looks needs the right on the company's account to write one that is not the company's, and a look (or the words) of one single
 * invoice never names another. Pure; what the API asks is in platform/documents/looks/looks.ts and modules/invoicing/look.ts.
 */

/** The accounts a text names: right IBANs, however they are spaced, dotted or broken over lines. */
export function ibansIn(text: string): string[] {
  const found = new Set<string>()
  const said = text.toUpperCase()
  for (const start of said.matchAll(/[A-Z][^A-Z0-9]?[A-Z][^A-Z0-9]?\d[^A-Z0-9]?\d/g)) {
    const run = said.slice(start.index).replace(/[^A-Z0-9]/g, '')
    const iban = run.slice(0, IBAN_LENGTHS[run.slice(0, 2)] ?? 0)
    if (iban !== '' && iban.length === IBAN_LENGTHS[iban.slice(0, 2)] && ibanRemainder(iban) === 1) found.add(iban)
  }
  return [...found]
}

/** Every word a person wrote into a design: its texts, what stands under a place to sign, the names of columns. */
export const wordsOfDesign = (design: PaperDesign): string[] => {
  const rows = [...design.top, ...design.foot, ...PAPERS.flatMap((paper) => design.papers[paper].after)]
  return [
    ...rows.flatMap((row) => row.cells.flatMap(({ thing }) => (thing.kind === 'text' || thing.kind === 'signature' ? [thing.words.it, thing.words.en] : []))),
    ...PAPERS.flatMap((paper) => design.papers[paper].lines.columns.flatMap((column) => (column.label ? [column.label.it, column.label.en] : []))),
  ]
}

/** The accounts these words name that are neither among `own` (the company's) nor named before by `known`. */
export function strangeAccounts(words: readonly string[], own: readonly (string | null | undefined)[], known: readonly string[] = []): string[] {
  const told = new Set([...own.flatMap((iban) => (iban ? [iban.replace(/\s+/g, '').toUpperCase()] : [])), ...known.flatMap(ibansIn)])
  return [...new Set(words.flatMap(ibansIn))].filter((iban) => !told.has(iban))
}
