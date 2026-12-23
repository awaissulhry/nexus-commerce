import { ZERO, type Decimal } from '../../tax/decimal'

/**
 * Which returns the garments that lie on a hold place may be of. The ledger counts pieces, it does not know one from another: when two returns
 * brought the same garment and one piece left again, nobody can say from the ledger which one still lies there. So all that came since the place
 * was last empty of it are named, and `sure` says if it can only be them.
 */
export interface PlaceMove {
  readonly id: string
  readonly at: Date
  /** What it brought (more than 0) or took away (less than 0), in the garment's unit. */
  readonly change: Decimal
  /** The line of the return that brought it. */
  readonly returnLineId: string | null
  readonly reversalOfId: string | null
}

export interface WhoBrought {
  /** Since when some of it lies there without a break; null: no move is known. */
  readonly since: Date | null
  /** The oldest first, each once. */
  readonly returnLineIds: readonly string[]
  /** Nothing left since, and returns brought every piece: it is they. */
  readonly sure: boolean
  /** The moves do not reach back to when the place was empty: another return may have brought some, too. */
  readonly more: boolean
}

/** `moves`: the garment's moves at the place, the newest first (all, or the last ones: then it is not sure); `onHand`: what lies there now. */
export function whoBrought(moves: readonly PlaceMove[], onHand: Decimal): WhoBrought {
  // A move and its way back are as if they never were.
  const ids = new Set(moves.map((move) => move.id))
  const undone = new Set(moves.flatMap((move) => (move.reversalOfId && ids.has(move.reversalOfId) ? [move.id, move.reversalOfId] : [])))
  let left: Decimal = onHand
  let since: Date | null = null
  let sure = true
  const lines: string[] = []
  for (const move of moves) {
    if (left.lte(ZERO)) break
    if (undone.has(move.id)) continue
    left = left.minus(move.change)
    since = move.at
    if (move.change.lt(ZERO) || move.returnLineId === null) sure = false
    if (move.change.gt(ZERO) && move.returnLineId !== null && !lines.includes(move.returnLineId)) lines.unshift(move.returnLineId)
  }
  return { since, returnLineIds: lines, sure: sure && lines.length > 0 && left.lte(ZERO), more: left.gt(ZERO) }
}

/** Do only pieces lie there that came straight from goods-in (a receipt of a supplier or a workshop, a report of the work)? `moves` as above. */
export function onlyGoodsIn(moves: readonly (Pick<PlaceMove, 'change'> & { readonly goodsIn: boolean })[], onHand: Decimal): boolean {
  let left: Decimal = onHand
  if (left.lte(ZERO)) return false
  for (const move of moves) {
    if (left.lte(ZERO)) break
    if (move.change.gt(ZERO) && !move.goodsIn) return false
    left = left.minus(move.change)
  }
  return left.lte(ZERO)
}
