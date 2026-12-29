import { sizeCodeOf } from '../commerce-import/size-lists'
import { sizeShown } from './shown'

/** A paper that nobody's language is known of says "6-8 anni/years" (./shown): typed again it is the same size. A comma inside a number is a decimal sign. */
const plainly = (text: string): string => text.trim().replace(/\banni\/years\b/i, 'anni').replace(/(\d),(?=\d)/g, '$1.').replace(/\s+/g, ' ')

const PART = '[\\p{L}\\d]+(?:\\.\\d+)?\\p{L}*'
/** Letters, digits, a decimal sign inside a number, blanks, and at most ONE sign between two ends. */
const ONE_SIZE = new RegExp(`^${PART}(?: ${PART})*(?: ?[-–—/_] ?${PART}(?: ${PART})*)?$`, 'u')

/** A pair is a pair with any sign between its ends: "39-42", "39 – 42", "39/42", 39_42. */
const folded = (text: string): string => text.toUpperCase().replace(/ ?[-–—/_] ?| /g, '_')

/** The code of words that are written as ONE size and nothing else; null: they say more, or something else ("XL+", "M?", "39, 42", "S + M"), and nobody may guess. */
const codeOfOne = (text: string): string | null => (ONE_SIZE.test(text) ? sizeCodeOf(text) : null)

/**
 * WHICH SIZE SOMEBODY MEANS. Pages and papers say "39-42" (./shown), so that is what people type, paste and put in their files; the list keeps 39_42.
 * `codes`: the sizes there are. The code as typed first; then the same size in the shop's writing. Null: none of them, and nobody guesses: the words stay as
 * they were typed, and the page asks. "39 42" is two sizes where the list has a 39 or a 42.
 */
export function sizeRead(typed: string, codes: readonly string[]): string | null {
  if (typed.trim() === '') return null
  if (codes.includes(typed.trim())) return typed.trim()
  const text = plainly(typed)
  const made = codeOfOne(text)
  if (made === null) return null
  // "US 8" and "W32 L34" are written so by every shop; any other blank may stand between two sizes.
  if (!/[-–—/_]/.test(text) && text.includes(' ') && sizeShown(made).toUpperCase() !== text.toUpperCase() && text.split(' ').some((end) => codes.some((code) => folded(code) === folded(end)))) return null
  const found = codes.filter((code) => folded(code) === folded(text))
  if (found.length > 0) return found.length === 1 ? found[0]! : null
  return codes.includes(made) ? made : null
}

/**
 * What a product's size list would keep for a size as typed, where the list is not at hand. Only a writing that the rule itself says back is turned ("39-42",
 * "S/M", "W32 L34", "6-8 anni"); all else stays as typed ("5 2", "S M", "39, 42", "XL+"), and is refused or asked as such words are.
 */
export function sizeKept(typed: string): string {
  const text = plainly(typed)
  const code = /[-–—/ ]/.test(text) ? codeOfOne(text) : null
  if (code === null) return typed.trim()
  // A number and its unit ("85 cm" is 85CM).
  if (!code.includes('_')) return code
  const shown = sizeShown(code)
  // With nothing but a blank between them only a writing that has no other sign is one size ("W32 L34", "US 8").
  return shown !== code && (/[-–—/_]/.test(text) || shown === text.toUpperCase()) ? code : typed.trim()
}

/** The SKUs that a scan or a typed SKU may mean when no SKU is exactly it: the size at its end written as the shop writes it ("SOCK-BLK-39-42" is SOCK-BLK-39_42). */
export function skusMeant(sku: string): string[] {
  const text = sku.trim()
  // The longest end that is a size: of "…-55-56 cm" the pair, never "56 cm" alone.
  for (const { index } of text.matchAll(/-/g)) {
    const size = text.slice(index + 1)
    const code = sizeKept(size)
    if (code !== size.trim()) return [`${text.slice(0, index + 1)}${code}`]
  }
  return []
}

/** What to look for when somebody types a size into a search: the words, and the code that such words are kept by. */
export const sizeSought = (typed: string): string[] => {
  const text = typed.trim()
  return [...new Set([text, text.replace(/\s*[-–—/]\s*/g, '_'), sizeKept(text), ...skusMeant(text)])]
}
