import { said } from '../../core/errors'
/**
 * owr-s2-ov2b (design/finish-audit-2026-12-03 BLOCKS A11, A13 "Sizes to follow"; plan-S2-ov3.md row ov2b; the prototype office.js:149
 * "Line N: sizes come later") — an order line may keep its COUNT (SalesOrderLine.quantity) with only the sizes known so far as its
 * size rows: the database allows a count above the sum of a line's size rows (no schema change). The pieces without a size "follow":
 *
 *   taken     the office Confirm of a draft row with its count (its people, or its total) and not every size, and the typed New order
 *             line with its pieces and not every size: SIZES_TO_FOLLOW, a warning passed with a reason (orders.manage; the override
 *             kit). A row with no count at all stays a hard hold (a line has at least one piece: the database's integrity).
 *   money     the count is priced at the line's unit price (sales/quotes priceVersion); its cost counts the pieces without a size at
 *             the style's base size (apps/factory-api orders/pricing, by S4's rule).
 *   later     READY and SHIPPED count the count (sales/orders orderProgress: the pieces to follow are a row of their own, never
 *             released or shipped); "Print and start" prints the KNOWN sizes with a warning "Line N: N pieces still follow" (the
 *             Owner, via the S2 lead 2026-12-04: print anyway); the amendment adds the sizes (the count carried) and the same line
 *             takes a later work order for them — its MAKE_MORE change, or Make work orders, which names the pieces still to follow
 *             (a line may be on several work orders: production/work-orders/cells openSizes, "already on other work orders").
 *
 * Pure.
 */
export const SIZES_TO_FOLLOW = 'SIZES_TO_FOLLOW'

/** The pieces of a size grid line still without a size: its count less its size rows (0: none; a fee, a made-to-measure unit or a closed line: 0). */
export function piecesToFollow(line: { readonly kind?: string | undefined; readonly closed?: unknown; readonly quantity: number; readonly sizes: readonly { readonly quantity: number }[] }): number {
  if ((line.kind !== undefined && line.kind !== 'SIZE_GRID') || line.closed) return 0
  return Math.max(0, line.quantity - line.sizes.reduce((sum, row) => sum + row.quantity, 0))
}

const linesNamed = (seqs: readonly number[]): string => (seqs.length === 1 ? `Line ${seqs[0]}` : `Lines ${seqs.join(', ')}`)

export const SIZES_TO_FOLLOW_WORDS = Object.freeze({
  /** The warning of the office Confirm and the typed order (P office.js:149). */
  confirm: (seqs: readonly number[]): string => said(`${linesNamed(seqs)}: sizes come later.`, `${linesNamed(seqs)}: le taglie arrivano dopo.`),
  /** Print and start's warning: its known sizes print now, the rest when their sizes come. */
  print: (seq: number, pieces: number): string => said(`Line ${seq}: ${pieces} ${pieces === 1 ? 'piece still follows' : 'pieces still follow'}.`, `Riga ${seq}: ${pieces === 1 ? 'manca ancora' : 'mancano ancora'} ${pieces} ${pieces === 1 ? 'pezzo' : 'pezzi'}.`),
  /** A typed line's pieces under the pieces of its own sizes. */
  piecesUnder: (sized: number): string => said(`At least the pieces of its sizes (${sized}).`, `Almeno i pezzi delle sue taglie (${sized}).`),
})
