import { parseDecimal } from '../../tax/decimal'

/**
 * What is ordered only whole: nobody sells half a hide, half a zip or half a pair. A length, an area, a weight and a roll cut to size have parts.
 */
const WHOLE: readonly string[] = ['PCS', 'PAIR', 'SET', 'HIDE', 'SIDE']

/** The two whole numbers around a number that has a part where none can be ("3.5" hides → 3 and 4); null: it can be ordered so. */
export function wholeAround(quantity: string, uom: string): { readonly less: string; readonly more: string } | null {
  const value = WHOLE.includes(uom) ? parseDecimal(quantity) : null
  return value === null || value.isInteger() ? null : { less: value.floor().toFixed(0), more: value.ceil().toFixed(0) }
}
