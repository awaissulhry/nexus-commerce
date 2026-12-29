/**
 * A SIZE AS THE SHOP WRITES IT. A size is kept by a short safe code, because a SKU and a label are cut at "-" and "/": "39-42" is kept as 39_42, "S/M"
 * as S_M, "W32 L34" as W32_L34 (product/commerce-import/size-lists.ts `sizeCodeOf`). Nobody reads such a code: wherever a size is SHOWN (a page, the
 * floor, a paper, a mail, a label) it goes through here. What is kept, compared, scanned or sent back stays the code.
 *
 *   turned back by rule   a pair of numbers, a pair of letters, waist and leg, a country's number, with its unit ("55-56 cm", "6-8 anni")
 *   left as it is         everything else: a SKU (SOCK-BLK-39_42), the name of a file, a code somebody typed (W_38), a long word that was cut short
 *                         (its word stands on the size list alone)
 *
 * It takes a whole sentence too ("39_42, 43_46"), and what was said once is not changed again. Pure.
 */
/** `any`: nobody knows who reads it (a paper's own door, a label without a language): the years are said in both. */
export type SizeLocale = 'it' | 'en' | 'ur' | 'de' | 'fr' | 'es' | 'any'

const NUMBER = '\\d{1,3}(?:\\.\\d)?'
const LETTER = '(?:\\d{1,2}X|X{0,4})[SL]|M'
const UNIT = 'CM|MM|ML|KG|Y'
const COUNTRY = 'IT|UK|GB|USA?|FR|DE|ES|JP|AU'
// What stands before it is taken along (and put back): a look behind would be younger than the oldest tablet.
const CODE = new RegExp(
  `(^|[^A-Za-z0-9_./-])(?:(${NUMBER})_(${NUMBER})(${UNIT})?|(${LETTER})_(${LETTER})|(W\\d{2})_(L\\d{2})|(${COUNTRY})_(${NUMBER})(?:_(${NUMBER}))?)(?![A-Za-z0-9_-]|\\.[A-Za-z0-9])`,
  'g',
)
const YEARS: Readonly<Record<SizeLocale, string>> = { it: 'anni', en: 'years', ur: 'سال', de: 'Jahre', fr: 'ans', es: 'años', any: 'anni/years' }

/** The language of a paper that may be in any language of the union: its own words where they are known, else both that every shop here reads. */
export const sizeLocaleOf = (language: string): SizeLocale => (language !== 'any' && Object.hasOwn(YEARS, language) ? (language as SizeLocale) : 'any')

/** `text`: a size's code, or words with such codes in them; no size stays no size. */
export function sizeShown(text: string, locale?: SizeLocale): string
export function sizeShown<Text extends string | null | undefined>(text: Text, locale?: SizeLocale): Text
export function sizeShown(text: string | null | undefined, locale: SizeLocale = 'any'): string | null | undefined {
  if (!text?.includes('_')) return text
  return text.replace(CODE, (_whole, before: string, from?: string, to?: string, unit?: string, small?: string, large?: string, waist?: string, leg?: string, country?: string, first?: string, last?: string) => {
    if (small) return `${before}${small}/${large}`
    if (waist) return `${before}${waist} ${leg}`
    if (country) return `${before}${country} ${first}${last ? `-${last}` : ''}`
    return `${before}${from}-${to}${unit === undefined ? '' : ` ${unit === 'Y' ? YEARS[locale] : unit.toLowerCase()}`}`
  })
}

/**
 * A size alone in a cell of a CSV: a spreadsheet takes "6-8" for the 6th of August and "10-12" for the 10th of December, and keeps the date. With the long
 * dash it stays what it is, looks the same, and our own import reads it as the same size. Only for a cell that IS a size: a lot 6-8 is no size. An Excel
 * file says of itself that the cell is text and needs none of this.
 */
export const sizeInCsv = (shown: string): string => shown.replace(/^(\d{1,2})-(\d{1,4})$/, '$1–$2')

/**
 * The word a size list keeps for a size it was given in words: the same that every page says by rule, so nobody ever reads two words for one size
 * ("39/42" stands as "39-42" on the list too). None where the rule says it in the reader's language ("6-8 years" / "6-8 anni") or it is its own code;
 * the words themselves where no rule knows them ("Extra large tall").
 */
export function sizeListWord(code: string, words: string): string | null {
  const said = sizeShown(code)
  if (said === code) return code === words ? null : words
  return /_\d[\d.]*Y$/.test(code) ? null : said
}
