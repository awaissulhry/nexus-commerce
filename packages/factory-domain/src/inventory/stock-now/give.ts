import { Dec, ZERO, type Decimal } from '../../tax/decimal'
import { QUANTITY_SCALE } from '../ledger/moves'

/**
 * "GIVE TO AN ORDER": so much of a material leaves the stock for an order's work, in one press. The order may be made by several work
 * orders and the material may lie in several lots, so the press is shared out: the work order that is due first gets what it needs, and the
 * oldest lot goes first. Stock on hold, or with a test that is not good, is no part of it (the caller leaves it out). Pure; quantities in
 * the material's base unit.
 */

export interface GiveTarget {
  readonly workOrderId: string
  /** What it still needs: its list of materials less what it got. */
  readonly toIssue: string
}
export interface GiveStock {
  /** Null: the material is counted without lots. */
  readonly lotId: string | null
  /** What of it this order may take: usable, and not held for other work. */
  readonly free: string
}
export interface GivePart {
  readonly workOrderId: string
  readonly lotId: string | null
  readonly quantity: string
  /** More than its list of materials says: the person said why. */
  readonly over: boolean
}
export interface GiveShares {
  readonly parts: readonly GivePart[]
  /** What of the asked quantity the stock could not give. */
  readonly short: string
  /** What goes beyond the lists of materials. */
  readonly over: string
}

const q = (value: Decimal): string => value.toFixed(QUANTITY_SCALE)
const positive = (value: Decimal): Decimal => (value.gt(0) ? value : ZERO)

/** The targets in the order they are due, the stock with the oldest lot first. */
export function shareGive(asked: string, targets: readonly GiveTarget[], stock: readonly GiveStock[]): GiveShares {
  let left = new Dec(asked)
  const lots = stock.map((lot) => ({ lotId: lot.lotId, free: positive(new Dec(lot.free)) }))
  const parts: GivePart[] = []
  let over = ZERO
  const take = (workOrderId: string, wanted: Decimal, isOver: boolean): Decimal => {
    let open = wanted
    for (const lot of lots) {
      if (!open.gt(0)) break
      const quantity = Dec.min(open, lot.free)
      if (!quantity.gt(0)) continue
      lot.free = lot.free.minus(quantity)
      open = open.minus(quantity)
      parts.push({ workOrderId, lotId: lot.lotId, quantity: q(quantity), over: isOver })
    }
    return wanted.minus(open)
  }
  for (const target of targets) {
    if (!left.gt(0)) break
    const needs = positive(new Dec(target.toIssue))
    if (needs.gt(0)) left = left.minus(take(target.workOrderId, Dec.min(left, needs), false))
  }
  const last = targets.at(-1)
  // Beyond what every work order needs: it goes to the last one, where a second cut is made.
  if (left.gt(0) && last && lots.some((lot) => lot.free.gt(0))) {
    over = take(last.workOrderId, left, true)
    left = left.minus(over)
  }
  return { parts, short: q(positive(left)), over: q(over) }
}
