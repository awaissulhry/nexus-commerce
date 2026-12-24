/**
 * Money a person types in a field: "25,90" and "25.90" are the same amount.
 *
 * A browser's `<input type="number">` drops a decimal comma it does not expect, so "25,90" became 2590 in a refund
 * (2026-12-24). A money field is therefore `type="text" inputMode="decimal"`, and its text is read here with the one
 * number reader of the grids.
 */
import { matrixNumberText } from '@/design-system/grid/renderers/matrixCells'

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
