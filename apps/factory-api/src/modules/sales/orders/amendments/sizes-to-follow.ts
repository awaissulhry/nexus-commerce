import { piecesToFollow } from '@nexus/factory-domain/sales/orders/sizes-to-follow'
import type { LineRecord } from '../store'

/**
 * owr-s2-ov2b (design/finish-audit-2026-12-03 BLOCKS A11, A13 "Sizes to follow"): the amendment of an order line whose sizes are still
 * to follow — its count (SalesOrderLine.quantity) above its size rows (factory-domain sales/orders/sizes-to-follow). The amendment
 * carries the count (else it would drop the pieces without a size and change the money) and takes the sizes later: sizes that add up
 * to the count or less keep it (the rest still follow, or none); more raise it, as any amendment that adds pieces (priced again; the
 * customer is asked when the total goes up). A line whose size rows are its pieces changes as before. A split (../orders-depth/split.ts)
 * names the pieces a line keeps (`kept`): its sizes left and every piece still to follow — they stay on the order split.
 */

type CountedLine = Pick<LineRecord, 'kind' | 'quantity' | 'sizes'>

const piecesOf = (sizes: readonly { readonly quantity: number }[]): number => sizes.reduce((sum, row) => sum + row.quantity, 0)

/** A kept line's pieces after the amendment, with these size rows: its count while its sizes follow (or what a split keeps), else its size rows. */
export function keptPieces(line: CountedLine, sizes: readonly { readonly quantity: number }[], kept?: number): number {
  if (kept !== undefined) return Math.max(kept, piecesOf(sizes))
  return piecesToFollow(line) > 0 ? Math.max(line.quantity, piecesOf(sizes)) : piecesOf(sizes)
}

/** The kept line's count for its draft (orders/pricing LineDraft `pieces`) while some of its sizes still follow; none: its size rows are its pieces. */
export function keptCount(line: CountedLine, sizes: readonly { readonly quantity: number }[], kept?: number): { readonly pieces?: number } {
  const pieces = keptPieces(line, sizes, kept)
  return pieces > piecesOf(sizes) ? { pieces } : {}
}
