import { said } from '../core/errors'
import { isNumberValue, MAX_NUMBER, MAX_YEAR, MIN_YEAR, type NumberReset } from './kinds'

/**
 * The printed form of a document number (feature PLT-122): a pattern of fixed text and tokens.
 *
 *   {N}      the number, as it is (42)
 *   {N:5}    the number with zeros in front up to 5 digits (00042); a longer number is printed in full
 *   {R:5}    random digits in place of the number (48213): at least 5, one more each time half of them are used
 *   {YYYY}   the series' year (2026)
 *   {YY}     its last two digits (26)
 *
 *   FT-{YYYY}-{N:5}  → FT-2026-00042        {N}/{YYYY}  → 42/2026        {N}/A  → 42/A        LOT-{N:6} → LOT-000042
 *
 * Fixed text is letters, digits and `-` `/` `.` `_`. A pattern holds `{N}` or `{R}` exactly once; the year tokens only in a
 * series that resets yearly, so the year printed is always the series' own. With one series row's `{N}` pattern fixed (the
 * database refuses to change it once a number is issued), the printed number and the value determine each other:
 * `parseNumber` reads a printed number back, and a unique printed number means a unique value.
 *
 * `{R}` is the brand wall (the Owner, 2026-12-16): the office's numbers are one series for every customer, so two running
 * numbers tell a customer how much the factory did for all of them between two days. Random digits tell nothing. The series
 * still counts its value, without a gap, in its ledger; the digits are drawn when the number is issued (apps/factory-api
 * platform/numbering/allocate) and cannot be read back or foretold. Never in a fiscal series: the law wants those progressive.
 */

export const MAX_PATTERN_LENGTH = 40
/** FatturaPA's Numero: at most 20 characters with at least one digit (SDI error 00425). */
export const MAX_FISCAL_NUMBER_LENGTH = 20
const MAX_PAD = 12
/** What a preview prints for a digit nobody knows yet (a typed number never holds it: numbering/override TYPED_NUMBER). */
export const UNKNOWN_DIGIT = '•'

type Part = { readonly text: string } | { readonly token: 'N' | 'R'; readonly pad: number } | { readonly token: 'YYYY' | 'YY' }

export interface Pattern {
  readonly source: string
  readonly parts: readonly Part[]
  readonly usesYear: boolean
  /** It prints random digits ({R}) in place of the number: their least count; null for a running number ({N}). */
  readonly randomDigits: number | null
}

export class PatternError extends Error {
  override name = 'PatternError'
}

const LITERAL = /^[A-Za-z0-9/._-]+$/
const TOKEN = /\{([^{}]*)\}/g

/** Reads a pattern. Throws a PatternError that says what is wrong, for the person who typed it. */
export function parsePattern(source: string): Pattern {
  if (typeof source !== 'string' || source.length === 0) throw new PatternError(said('The pattern is empty.', 'Il formato è vuoto.'))
  if (source.length > MAX_PATTERN_LENGTH) throw new PatternError(said(`The pattern is longer than ${MAX_PATTERN_LENGTH} characters.`, `Il formato ha più di ${MAX_PATTERN_LENGTH} caratteri.`))
  const parts: Part[] = []
  let at = 0
  let numbers = 0
  for (const match of source.matchAll(TOKEN)) {
    if (match.index > at) parts.push(literal(source.slice(at, match.index)))
    const token = match[1] ?? ''
    const counted = /^([NR])(?::(\d{1,2}))?$/.exec(token)
    if (counted) {
      const pad = counted[2] ? Number.parseInt(counted[2], 10) : 1
      if (pad < 1 || pad > MAX_PAD) throw new PatternError(said(`{${token}}: the width is 1 to ${MAX_PAD} digits.`, `{${token}}: la larghezza va da 1 a ${MAX_PAD} cifre.`))
      parts.push({ token: counted[1] as 'N' | 'R', pad })
      numbers++
    } else if (token === 'YYYY' || token === 'YY') {
      parts.push({ token })
    } else {
      throw new PatternError(said(`{${token}} is not a token; use {N}, {N:5}, {R:5}, {YYYY} or {YY}.`, `{${token}} non va bene: usa {N}, {N:5}, {R:5}, {YYYY} o {YY}.`))
    }
    at = match.index + match[0].length
  }
  if (at < source.length) parts.push(literal(source.slice(at)))
  if (numbers !== 1) throw new PatternError(numbers === 0 ? said('The pattern needs {N} or {R:5}, the place of the number.', 'Nel formato manca {N} o {R:5}: è il posto del numero.') : said('The pattern may hold the number, {N} or {R}, only once.', 'Nel formato il numero, {N} o {R}, c’è una volta sola.'))
  const random = parts.find((part) => 'pad' in part && part.token === 'R') as { readonly pad: number } | undefined
  return Object.freeze({ source, parts: Object.freeze(parts), usesYear: parts.some((part) => 'token' in part && !('pad' in part)), randomDigits: random?.pad ?? null })
}

function literal(text: string): Part {
  if (!LITERAL.test(text)) {
    throw new PatternError(said(`"${text}": fixed text may hold letters, digits and - / . _ only (and { } only around a token).`, `«${text}»: il testo fisso ha solo lettere, cifre e - / . _ (e { } solo intorno al posto del numero o dell’anno).`))
  }
  return { text }
}

/** What is wrong with a pattern for a series with this reset, or null when it is fine. */
export function patternProblem(source: string, reset: NumberReset, fiscal: boolean): string | null {
  let pattern: Pattern
  try {
    pattern = parsePattern(source)
  } catch (error) {
    if (error instanceof PatternError) return error.message
    throw error
  }
  if (pattern.usesYear && reset !== 'YEARLY') return said('The year tokens fit only a series that starts again every year.', 'L’anno va solo in una serie che riparte ogni anno.')
  if (fiscal) {
    if (pattern.randomDigits !== null) return said('A fiscal series counts 1, 2, 3 without a gap: use {N}, never {R}.', 'Una serie fiscale conta 1, 2, 3 senza buchi: usa {N}, mai {R}.')
    // The shortest number decides whether the pattern can fit at all; each issued number is checked again.
    const first = renderParts(pattern, 1, 2026)
    if (first.length > MAX_FISCAL_NUMBER_LENGTH) return said(`A fiscal number has at most ${MAX_FISCAL_NUMBER_LENGTH} characters; this pattern prints ${first} (${first.length}).`, `Un numero fiscale ha al massimo ${MAX_FISCAL_NUMBER_LENGTH} caratteri; questo formato stampa ${first} (${first.length}).`)
  }
  return null
}

function renderParts(pattern: Pattern, value: number, year: number | null, digits: string | null = null): string {
  return pattern.parts
    .map((part) => {
      if ('text' in part) return part.text
      if (part.token === 'N') return String(value).padStart(part.pad, '0')
      if (part.token === 'R') {
        if (digits === null) throw new PatternError(said('This pattern prints random digits: they are drawn when the number is issued.', 'Questo formato ha cifre a caso: si scelgono quando il numero nasce.'))
        return digits
      }
      if (year === null) throw new PatternError(said('This pattern prints the year, but the series has none.', 'Questo formato ha l’anno, ma la serie no.'))
      return part.token === 'YYYY' ? String(year) : String(year % 100).padStart(2, '0')
    })
    .join('')
}

export interface NumberParts {
  /** The number: 1 to 2,147,483,647. */
  readonly value: number
  /** The series' year; required when the pattern prints it. */
  readonly year?: number | null
  /** The random digits drawn for it; required when the pattern prints them ({R}), not read otherwise. */
  readonly digits?: string | null
}

/** The printed number. Throws a RangeError for a value, year or digits out of range, a PatternError for a bad pattern. */
export function formatNumber(pattern: string | Pattern, { value, year = null, digits = null }: NumberParts): string {
  const parsed = typeof pattern === 'string' ? parsePattern(pattern) : pattern
  if (!isNumberValue(value)) throw new RangeError(`a number is a whole number from 1 to ${MAX_NUMBER}, not ${String(value)}`)
  if (year !== null && (!Number.isSafeInteger(year) || year < MIN_YEAR || year > MAX_YEAR)) throw new RangeError(`not a year: ${String(year)}`)
  if (digits !== null && !/^\d+$/.test(digits)) throw new RangeError(`not digits: ${digits}`)
  return renderParts(parsed, value, year, digits)
}

/**
 * The next number as a screen may show it before it is issued: the number itself for a running series; for a random one its
 * shape (`SO-2026-•••••`), the same text every time, because nobody knows the digits before they are drawn.
 */
export function previewNumber(pattern: string | Pattern, { value, year = null }: Omit<NumberParts, 'digits'>): string {
  const parsed = typeof pattern === 'string' ? parsePattern(pattern) : pattern
  if (parsed.randomDigits === null) return formatNumber(parsed, { value, year })
  if (!isNumberValue(value)) throw new RangeError(`a number is a whole number from 1 to ${MAX_NUMBER}, not ${String(value)}`)
  return renderParts(parsed, value, year, UNKNOWN_DIGIT.repeat(parsed.randomDigits))
}

/** Whether a previewed number is only a shape: its digits are drawn when the document is saved. */
export const drawnLater = (number: string): boolean => number.includes(UNKNOWN_DIGIT)

/** How many random digits the `value`th number of a series takes: its pattern's, one more each time half of them are used. */
export function randomWidth(least: number, value: number): number {
  let width = least
  while (width < MAX_PAD && value * 2 > 10 ** width) width++
  return width
}

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')

/**
 * The value of a printed number of a series with this pattern and year, or null when the text is not one: other fixed
 * text, another year, or a number written another way (missing or extra leading zeros). Letters are compared as typed.
 * Always null for random digits ({R}): they hold no value.
 */
export function parseNumber(pattern: string | Pattern, text: string, year: number | null = null): number | null {
  const parsed = typeof pattern === 'string' ? parsePattern(pattern) : pattern
  if (typeof text !== 'string') return null
  if (parsed.randomDigits !== null) return null
  if (parsed.usesYear && year === null) throw new PatternError(said('This pattern prints the year: name the series\' year.', 'Questo formato ha l’anno: scrivi l’anno della serie.'))
  let pad = 1
  const source = parsed.parts
    .map((part) => {
      if ('text' in part) return escape(part.text)
      if (part.token === 'N') {
        pad = part.pad
        return '(\\d+)'
      }
      return escape(part.token === 'YYYY' ? String(year) : String((year as number) % 100).padStart(2, '0'))
    })
    .join('')
  const match = new RegExp(`^${source}$`).exec(text)
  if (!match) return null
  const digits = match[1]!
  const value = Number.parseInt(digits, 10)
  if (!isNumberValue(value)) return null
  // Only the form formatNumber prints: "00042" for {N:5}, never "042" or "000042".
  return String(value).padStart(pad, '0') === digits ? value : null
}
