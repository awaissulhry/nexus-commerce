/**
 * Buying — does every line of an order have a price? One rule for every door an order can leave by: the page, the link, a
 * robot, Claude, a saved list, the yes of an approver, a change of a sent order.
 *
 * A stored price of 0 means "not known". Only a line a person marked "Free of charge" costs 0 on purpose. (Until 2026-12-24 an
 * order with an unknown price went out at 0.00, counted as 0 for the approval limit, and its goods came in at a cost of 0.) Pure.
 */
import { BuyingError } from './buying-error.js'

export interface PricedLine { sku: string; quantityOrdered: number; unitCostCents: number; freeOfCharge?: boolean | null }

export const priceMissing = (l: PricedLine): boolean => l.quantityOrdered > 0 && l.unitCostCents <= 0 && l.freeOfCharge !== true
export const unpriced = <T extends PricedLine>(lines: readonly T[]): T[] => lines.filter(priceMissing)

/** What a page shows: 0 only when it is meant, else null ("Not known"). */
export const shownPrice = (l: Pick<PricedLine, 'unitCostCents' | 'freeOfCharge'>): number | null => (l.freeOfCharge ? 0 : l.unitCostCents > 0 ? l.unitCostCents : null)

/** The total of an order; null while a price is not known. */
export const shownTotal = (totalCents: number, lines: readonly PricedLine[]): number | null => (unpriced(lines).length ? null : totalCents)

/** Refuses an order with a line nobody knows the price of. */
export function assertPriced(number: string, lines: readonly PricedLine[]): void {
  const missing = [...new Set(unpriced(lines).map((l) => l.sku))]
  if (!missing.length) return
  const names = `${missing.slice(0, 3).join(', ')}${missing.length > 3 ? ` and ${missing.length - 3} more` : ''}`
  throw new BuyingError('NO_PRICE', `${number} stays here: there is no price for ${names}. Type the price, or mark the line "Free of charge".`, 409, { skus: missing })
}
