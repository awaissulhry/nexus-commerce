/**
 * Money a person types in a field: "25,90" and "25.90" are the same amount.
 *
 * A browser's `<input type="number">` drops a decimal comma it does not expect, so "25,90" became 2590 in a refund
 * (2026-12-24). A money field is therefore `type="text" inputMode="decimal"`, and its text is read here with the one
 * number reader of the grids.
 */
import { matrixNumberText, matrixNumberTextAmbiguous } from '@/design-system/grid/renderers/matrixCells'

/** The number; `null` for an empty field; `undefined` when it is no amount, or one that reads two ways ("1.050"). */
export function typedAmount(text: string): number | null | undefined {
  if (text.trim() === '') return null
  const value = matrixNumberText(text)
  return value === undefined || value < 0 ? undefined : value
}

/** The same in whole cents. */
export function typedCents(text: string): number | null | undefined {
  const value = typedAmount(text)
  return typeof value === 'number' ? Math.round(value * 100) : value
}

export const NOT_AN_AMOUNT = 'This is not an amount. Write it like 25,90 or 25.90.'

/**
 * An exchange rate: "1,085" and "1.0850" are the same. It has more digits than money and is never a thousand, so one comma or
 * point is always the decimal mark. The number; `null` for an empty field; `undefined` when it is no rate above 0.
 */
export function typedRate(text: string): number | null | undefined {
  const t = text.trim().replace(',', '.')
  if (t === '') return null
  const value = /^\d+(\.\d*)?$/.test(t) ? Number(t) : Number.NaN
  return value > 0 && value < 100_000 ? value : undefined
}

/** "1.200" is 1200 to one person and 1.2 to another: the two numbers it can be, or null when it reads one way. */
function twoWays(text: string): { whole: string; decimal: string; typeDecimal: string } | null {
  if (!matrixNumberTextAmbiguous(text)) return null
  // A discount keeps its minus: "-1.200" can be -1200 or -1,2.
  const digits = (text.includes('-') ? '-' : '') + text.replace(/[^\d.,]/g, '')
  const value = Number(digits.replace(',', '.'))
  const comma = (n: number) => String(n).replace('.', ',')
  // Two decimals at most: "1,205" typed again would read two ways again.
  return { whole: digits.replace(/[.,]/, ''), decimal: comma(value), typeDecimal: comma(Math.round(value * 100) / 100) }
}

/**
 * What a field says under a text it cannot take; undefined when it is an amount or empty. A number that reads two ways is
 * asked with both numbers: "1.200 can be 1200 or 1,2. Type 1200 or 1,2."
 */
export function amountError(text: string, otherwise: string = NOT_AN_AMOUNT): string | undefined {
  if (typedAmount(text) !== undefined) return undefined
  const two = twoWays(text)
  return two ? `${text.trim()} can be ${two.whole} or ${two.decimal}. Type ${two.whole} or ${two.typeDecimal}.` : otherwise
}

export const NOT_WHOLE = 'Pieces are whole numbers. Write it like 1200 or 1.200.'

/**
 * Pieces: "1200", "1.200", "1,200" and "1 200" are the same. Nobody orders a part of a piece, so a group of three digits is always
 * a thousand and reads one way only (money asks there). `null` for an empty field; `undefined` when it is no whole number ("12,5").
 */
export function typedWhole(text: string): number | null | undefined {
  const t = text.trim()
  if (t === '') return null
  const digits = /^\d{1,3}([.,'\u2019\s]\d{3})+$/.test(t) ? t.replace(/\D/g, '') : /^\d+([.,]0{1,2})?$/.test(t) ? t.replace(/[.,]0+$/, '') : null
  const value = digits === null ? NaN : Number(digits)
  return value <= 9_999_999 ? value : undefined
}
