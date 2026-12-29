import { sizeCodeOf } from '../commerce-import/size-lists'
import { sizeShown } from './shown'

/** A paper that nobody's language is known of says "6-8 anni/years" (./shown): typed again it is the same size. */
const oneLanguage = (text: string): string => text.replace(/\banni\/years\b/i, 'anni')

/** A pair is a pair with any sign between its ends: "39-42", "39 – 42", "39/42", 39_42. */
const plain = (text: string): string => oneLanguage(text).trim().toUpperCase().replace(/\s*[-–—/_]\s*|\s+/g, '_')

/**
 * WHICH SIZE SOMEBODY MEANS. Pages and papers say "39-42" (./shown), so that is what people type, paste and put in their files; the list keeps 39_42.
 * `codes`: the sizes there are. The code as typed first; then the same size in the shop's writing. Null: none of them, and nobody guesses.
 */
export function sizeRead(typed: string, codes: readonly string[]): string | null {
  const text = typed.trim()
  if (text === '') return null
  if (codes.includes(text)) return text
  const [asked, made] = [plain(text), sizeCodeOf(oneLanguage(text))]
  const found = codes.filter((code) => plain(code) === asked)
  if (found.length > 0) return found.length === 1 ? found[0]! : null
  return made !== null && codes.includes(made) ? made : null
}

/**
 * What a product's size list would keep for a size as typed, where the list is not at hand: a code never has "-", "/" or a blank, so such a word is
 * the shop's writing. Two numbers with nothing but a blank between them ("5 2") are no pair: they stay as typed, and are refused.
 */
export function sizeKept(typed: string): string {
  const text = typed.trim()
  if (!/[-–—/\s]/.test(text)) return text
  const code = sizeCodeOf(oneLanguage(text))
  return code === null || (/^\d+(?:[.,]\d+)?\s+\d/.test(text) && !/[-–—/]/.test(text)) ? text : code
}

const PAIR_AT_THE_END = /^(.+-)([A-Z0-9.]+)[-–/]([A-Z0-9.]+)$/i
/** The codes a scan or a typed SKU may mean: itself, and the SKU whose size is written as the shop writes it ("SOCK-BLK-39-42" is SOCK-BLK-39_42). */
export function skusMeant(code: string): string[] {
  const found = PAIR_AT_THE_END.exec(code.trim())
  if (!found) return [code]
  const pair = `${found[2]}_${found[3]}`
  return sizeShown(pair) === pair ? [code] : [code, `${found[1]}${pair}`]
}

/** What to look for when somebody types a size into a search: the words, and the code that such words are kept by. */
export const sizeSought = (typed: string): string[] => {
  const text = typed.trim()
  const kept = sizeKept(text)
  return [...new Set([text, text.replace(/\s*[-–—/]\s*/g, '_'), ...(sizeShown(kept) === kept ? [] : [kept]), ...skusMeant(text)])]
}
