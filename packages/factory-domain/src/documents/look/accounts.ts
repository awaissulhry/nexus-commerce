import { IBAN_LENGTHS, ibanRemainder } from '../../purchasing/bank/rules'
import { DOCUMENT_LANGUAGES, type DocumentLanguage } from '../model'
import { PARTS, partRows, rowsOn, type PaperDesign } from './design'
import { PAPERS, type Paper } from './papers'

/**
 * Bank accounts named in a look's own words. A paper says where to pay from the company's own account (compose.ts "How to pay"); words
 * a person writes could name another one over it, and an account changed on a paper is the oldest fraud there is. So whoever keeps
 * the looks needs the right on the company's account to write one that is not the company's, and a look (or the words) of one single
 * invoice never names another. Only IBANs are known for sure; for the rest (an account number, a card, a payment page) the designer
 * says where the company's account stands (`speaksOfPaying`), and stops nobody. Pure; what the API asks is in
 * platform/documents/looks/looks.ts and modules/invoicing/look.ts.
 */

/** The fewest digits in any IBAN after its first four signs: words that begin like one are none. */
const FEWEST_DIGITS = 10

/** The accounts a text names: right IBANs, whatever stands between their signs. */
export function ibansIn(text: string): string[] {
  const found = new Set<string>()
  const run = text.normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g, '')
  for (const { index } of run.matchAll(/(?=[A-Z]{2}\d{2})/g)) {
    const length = IBAN_LENGTHS[run.slice(index, index + 2)]
    const iban = run.slice(index, index + (length ?? 0))
    if (length !== undefined && iban.length === length && iban.slice(4).replace(/\D/g, '').length >= FEWEST_DIGITS && ibanRemainder(iban) === 1) found.add(iban)
  }
  return [...found]
}

/** What a person wrote on one paper in one language, in the order it is read: its texts and what stands under a place to sign, then the names of its columns. */
export function wordsOn(design: PaperDesign, paper: Paper, language: DocumentLanguage): string {
  const texts = PARTS.flatMap((part) => rowsOn(partRows(design, part, paper), paper)).flatMap((row) =>
    [...row.cells].sort((a, b) => a.at - b.at).flatMap(({ thing }) => (thing.kind === 'text' || thing.kind === 'signature' ? [thing.words[language]] : [])),
  )
  return [...texts, ...design.papers[paper].lines.columns.flatMap((column) => (column.label ? [column.label[language]] : []))].join('\n')
}

/** The same for every paper and language: an account cut over two texts stands in one of them whole. */
export const wordsOfDesign = (design: PaperDesign): string[] => [...new Set(PAPERS.flatMap((paper) => DOCUMENT_LANGUAGES.map((language) => wordsOn(design, paper, language))))]

/** The words of a person's own columns (Invoice.paperWords), so that an account cut over two fields stands in one text whole: each line across, each column down. */
export function wordsOfColumns(words: Readonly<Record<string, Readonly<Record<string, string>>>>): string[] {
  const columns = Object.values(words)
  const lines = [...new Set(columns.flatMap((column) => Object.keys(column)))]
  return [...columns.map((column) => Object.values(column).join('\n')), ...lines.map((line) => columns.flatMap((column) => (column[line] ? [column[line]] : [])).join('\n'))]
}

/** The accounts these words name that are neither among `own` (the company's) nor named before by `known`. */
export function strangeAccounts(words: readonly string[], own: readonly (string | null | undefined)[], known: readonly string[] = []): string[] {
  const told = new Set([...own.flatMap((iban) => (iban ? [iban.replace(/\s+/g, '').toUpperCase()] : [])), ...known.flatMap(ibansIn)])
  return [...new Set(words.flatMap(ibansIn))].filter((iban) => !told.has(iban))
}

const PAYING = /\b(pay|pays|paid|paying|payable|payments?|banks?|accounts?|iban|swift|bic|sort code|credit cards?|paypal|satispay|revolut|bank transfers?|wire|conto|conti|banca|banche|bancari[oae]?|bonific[oi]|pagare|pagate|pagament[oi]|pagabil[ei]|versare|versament[oi]|carta di credito)\b/iu

/** Whether words speak of paying (the values they name aside): then the designer says where the company's account stands. */
export const speaksOfPaying = (words: string): boolean => PAYING.test(words.replace(/\{\{[^}]*\}\}/g, ' '))
