/**
 * What is ordered only whole: nobody sells half a hide, half a zip or half a pair. A length, an area, a weight and a roll cut to size have parts.
 */
const WHOLE: readonly string[] = ['PCS', 'PAIR', 'SET', 'HIDE', 'SIDE']

/** The two whole numbers around a number that has a part where none can be ("3.5" hides → 3 and 4); null: it can be ordered so. */
export function wholeAround(quantity: string, uom: string): { readonly less: number; readonly more: number } | null {
  const value = Number(quantity)
  if (!WHOLE.includes(uom) || !Number.isFinite(value) || Number.isInteger(value)) return null
  return { less: Math.floor(value), more: Math.ceil(value) }
}
