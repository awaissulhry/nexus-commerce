import { normaliseBodyMeasures, type BodyMeasure, type BodyMeasures } from './rules'

/**
 * The two size lists most clothes are made in: suits and jackets by number, shirts and knitwear by letter. "Fill in the usual things"
 * (platform/admin/setup) makes them for a factory that has no size list at all; every other one is typed under Products › Sizes.
 * The codes are the sizes as they are said.
 *
 * Each size comes with the body it is usually made for, because the label of a protective garment must say it and prints nothing without
 * it. These numbers are a start value for MEN's clothes, not the maker's own: the list says so (`SizeScale.usualMeasures`) until somebody
 * of the maker looked at them. Until then a label with them waits, and whether a certificate covers a garment made to measure is not
 * answered from them (`waitsForALook`). Where they come from:
 *
 *   chest    a size by number is half the chest it is for (50: 100 cm), in steps of 4 cm, so 2 cm to each side
 *   waist    12 cm less than the chest: the usual difference in the European size tables for men (EN 13402-3)
 *   height   the usual height of a man of that chest, on the 4 cm steps of the same tables
 *   letters  a letter is two sizes by number (M: 48 and 50), from the smallest of the first to the largest of the second
 *
 * Pure.
 */
export interface UsualScale {
  readonly code: string
  readonly name: string
  /** Its name in a factory that works in Italian: the list is the company's own thing, so it is made in the company's language. */
  readonly nameIt: string
  readonly sizes: readonly string[]
}

export const USUAL_SCALES: readonly UsualScale[] = Object.freeze([
  { code: 'EU-44-60', name: '44 to 60', nameIt: 'Da 44 a 60', sizes: Object.freeze(['44', '46', '48', '50', '52', '54', '56', '58', '60']) },
  { code: 'S-XXL', name: 'S to XXL', nameIt: 'Da S a XXL', sizes: Object.freeze(['S', 'M', 'L', 'XL', 'XXL']) },
])

const HEIGHT: Readonly<Record<number, number>> = Object.freeze({ 44: 168, 46: 172, 48: 172, 50: 176, 52: 180, 54: 180, 56: 184, 58: 184, 60: 188, 62: 188 })
const LETTERS: Readonly<Record<string, readonly [number, number]>> = Object.freeze({ S: [44, 46], M: [48, 50], L: [52, 54], XL: [56, 58], XXL: [60, 62] })
const WAIST_LESS = 12
/** To each side of the middle: a step of 4 cm. */
const HALF = 2

const range = (from: number, to: number): BodyMeasure => ({ min: String(from - HALF), max: String(to + HALF), unit: 'cm' })

/** The body a size is usually made for; null: a size these tables do not know ("7.5", "ONE"). */
export function usualMeasuresOf(size: string): BodyMeasures | null {
  const pair = Object.hasOwn(LETTERS, size) ? LETTERS[size]! : /^\d{2}$/.test(size) && Object.hasOwn(HEIGHT, Number(size)) ? ([Number(size), Number(size)] as const) : null
  if (!pair) return null
  const [first, last] = pair
  return { chest: range(first * 2, last * 2), height: range(HEIGHT[first]!, HEIGHT[last]!), waist: range(first * 2 - WAIST_LESS, last * 2 - WAIST_LESS) }
}

/**
 * This size of a list that nobody looked at yet still says the usual numbers of a man. A size with its own numbers is the maker's word at
 * once, also in such a list.
 */
export function waitsForALook(scale: { readonly usualMeasures: boolean }, size: { readonly code: string; readonly bodyMeasures: BodyMeasures | null }): boolean {
  const usual = scale.usualMeasures ? usualMeasuresOf(size.code) : null
  return usual !== null && JSON.stringify(normaliseBodyMeasures(size.bodyMeasures)) === JSON.stringify(normaliseBodyMeasures(usual))
}
