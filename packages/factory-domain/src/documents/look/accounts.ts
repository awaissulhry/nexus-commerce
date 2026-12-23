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

/**
 * How an IBAN of each country is built after its first four signs: n digits, a letters, c either (the structures of the IBAN registry, release 101,
 * as python-stdnum publishes them; Luxembourg stands in no line there: its length alone is known). Words that only begin like an IBAN are none.
 */
const IBAN_SHAPES: Readonly<Record<string, string>> = Object.freeze({
  AD: 'n8c12', AE: 'n19', AL: 'n8c16', AT: 'n16', AZ: 'a4c20', BA: 'n16', BE: 'n12', BG: 'a4n6c8', BH: 'a4c14', BR: 'n23a1c1', BY:
  'c4n4c16', CH: 'n5c12', CR: 'n18', CY: 'n8c16', CZ: 'n20', DE: 'n18', DK: 'n14', DO: 'c4n20', EE: 'n16', EG: 'n25', ES: 'n20', FI:
  'n14', FO: 'n14', FR: 'n10c11n2', GB: 'a4n14', GE: 'a2n16', GI: 'a4c15', GL: 'n14', GR: 'n7c16', GT: 'c24', HR: 'n17', HU: 'n24', IE:
  'a4n14', IL: 'n19', IQ: 'a4n15', IS: 'n22', IT: 'a1n10c12', JO: 'a4n4c18', KW: 'a4c22', KZ: 'n3c13', LB: 'n4c20', LC: 'a4c24', LI:
  'n5c12', LT: 'n16', LV: 'a4c13', MC: 'n10c11n2', MD: 'c20', ME: 'n18', MK: 'n3c10n2', MR: 'n23', MT: 'a4n5c18', MU: 'a4n19a3', NL:
  'a4n10', NO: 'n11', PK: 'a4c16', PL: 'n24', PS: 'a4c21', PT: 'n21', QA: 'a4c21', RO: 'a4c16', RS: 'n18', SA: 'n2c18', SC: 'a4n20a3', SE:
  'n20', SI: 'n15', SK: 'n20', SM: 'a1n10c12', ST: 'n21', SV: 'a4n20', TL: 'n19', TN: 'n20', TR: 'n6c16', UA: 'n6c19', VA: 'n18', VG:
  'a4n16', XK: 'n16',
})
const SIGNS: Readonly<Record<string, string>> = { n: '[0-9]', a: '[A-Z]', c: '[A-Z0-9]' }
const SHAPES = new Map(Object.entries(IBAN_SHAPES).map(([country, shape]) => [country, new RegExp(`^${shape.replace(/([nac])(\d+)/g, (_, kind: string, count: string) => `${SIGNS[kind]}{${count}}`)}$`)]))
/** The fewest digits in any IBAN after its first four signs, where its country's shape is not known. */
const FEWEST_DIGITS = 10
const builtRight = (country: string, rest: string): boolean => SHAPES.get(country)?.test(rest) ?? rest.replace(/\D/g, '').length >= FEWEST_DIGITS

/** A number of 13 or 14 digits on its own whose last digit is right for the others is a bar code (GS1): no part of an account beside a size "DE 56". */
const holdsBarCode = (written: string): boolean =>
  [...written.matchAll(/(?<![A-Z0-9])\d{13,14}(?![A-Z0-9])/g)].some(([code]) => [...code].reverse().reduce((sum, digit, at) => sum + Number(digit) * (at % 2 === 0 ? 1 : 3), 0) % 10 === 0)

/**
 * The accounts a text names: right IBANs, whatever stands between their signs. The "de" of "verde 56" is no Germany.
 */
export function ibansIn(text: string): string[] {
  const found = new Set<string>()
  const raw = text.normalize('NFKC').toUpperCase()
  const signs = [...raw.matchAll(/[A-Z0-9]/g)]
  const run = signs.map((sign) => sign[0]).join('')
  for (const { index } of run.matchAll(/(?=[A-Z]{2}\d{2})/g)) {
    const country = run.slice(index, index + 2)
    const length = IBAN_LENGTHS[country]
    const iban = run.slice(index, index + (length ?? 0))
    if (length === undefined || iban.length !== length || !builtRight(country, iban.slice(4)) || ibanRemainder(iban) !== 1) continue
    const before = raw.slice(0, signs[index]!.index)
    // Country and check digits written together ("KontoDE89") are read as such; apart, a letter in front makes them part of a word ("verde 56").
    const together = signs[index + 2]!.index === signs[index + 1]!.index + 1
    // A bar code stands behind the first four signs, and is looked at to its own end.
    const four = signs[index + 3]!.index + 1
    let end = signs[index + length - 1]!.index + 1
    while (/[0-9]/.test(raw[end] ?? '')) end++
    const behind = (/[A-Z0-9]/.test(raw[four] ?? '') ? 'X' : ' ') + raw.slice(four, end)
    if ((together || !/\p{L}$/u.test(before) || /IBAN$/.test(before)) && !holdsBarCode(behind)) found.add(iban)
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
