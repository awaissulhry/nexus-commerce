/**
 * The weight a label is bought with: what the scale said, else the products of the parcel, else 1.5 kg. The price is asked for the
 * same weight (06-12): before, the price was read for 1.5 kg and the purchase counted the products, so a heavy parcel that nobody
 * weighed yet could never get its label ("not offered now", again and again).
 */
import { gramsOf } from './row-display.js'

export const NO_WEIGHT_GRAMS = 1500
export interface WeighedLine { quantity: number; product?: { weightValue?: unknown; weightUnit?: string | null } | null }

export const pieceGrams = (product: WeighedLine['product']): number | null => {
  const grams = product?.weightValue == null ? null : gramsOf(Number(product.weightValue), product.weightUnit)
  return grams && grams > 0 ? grams : null
}
export function parcelWeightGrams(weighed: number | null | undefined, lines: readonly WeighedLine[]): number {
  if (weighed && weighed > 0) return weighed
  const sum = lines.reduce((grams, line) => grams + (pieceGrams(line.product) ?? 0) * line.quantity, 0)
  return sum > 0 ? sum : NO_WEIGHT_GRAMS
}
