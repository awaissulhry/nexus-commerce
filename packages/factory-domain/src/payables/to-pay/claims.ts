import { minorOf } from '../../costing/ledger/entries'
import { HUNDRED, toDecimal } from '../../tax/decimal'

/**
 * A claim asks the goods' price without VAT; the supplier's credit note gives it back with VAT, at the rate of those goods. `rates`: the VAT rates
 * of their lines on the invoice. null: they are not one rate, and no average is told for it.
 */
export function claimWithVat(net: number, rates: readonly string[]): number | null {
  const [rate, ...others] = [...new Set(rates)]
  if (rate === undefined || others.length > 0) return null
  return minorOf(toDecimal(String(net)).times(HUNDRED.plus(rate)).div(HUNDRED))
}

/** Two sums of the same thing: the supplier rounds its lines, we ours. */
const ROUNDING = 2
export const creditSettles = (credit: number, asked: number): boolean => Math.abs(credit - asked) <= ROUNDING
