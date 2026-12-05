import type { Department } from '../../../../../lib/department/model'
import type { BasketCard } from '../../../../../lib/production/baskets-board'
import type { Order } from '../../api'
import type { LineLabels } from '../../../../../lib/order-lines/line-label' // owr-a-f15b (W10)
import { basketNameOf } from '../../../../../lib/production/basket-name' // owr-a-f8b (W9): the basket's name, "B-0405"

/**
 * owr-ord-fin1 (prototype rec.js:103 `progress` + rec.js:71 whereTable, rec.js:48-51 pieceWhere, rec.js:38 qworker) — the Overview's
 * "Progress by line" while the order is in production, pure: ONE row a line — its picture, its name and pieces, where its pieces are, its
 * basket and its worker — and the card's answer ("N lines, N pieces."). Every fact comes from a read the page holds: the order's lines
 * (name, pieces, picture, shipped) and S5's baskets of the order (the board read: each card names the order line of its cell, its
 * department, its steps done and the worker the office may see). No price.
 *
 *   where    some pieces shipped: every one → Shipped, else "k of n shipped" · no basket of the line → the order's life · else the
 *            department of the line's basket furthest behind (the fewest steps done), or Ready to ship when none is left at a department
 *   basket   the line's first basket (the board's order) by its NAME, as the floor and the printed card say it ("B-0405"; owr-a-f8b, W9 —
 *            never its raw card code); none: "—"
 *   worker   that basket's worker, as the office read names it; none: "—"
 */

type Baskets = readonly { readonly card: BasketCard; readonly dept: Department | null }[]

export type LineWhere =
  | { readonly kind: 'shipped' }
  | { readonly kind: 'partlyShipped'; readonly shipped: number; readonly total: number }
  | { readonly kind: 'life' }
  | { readonly kind: 'dept'; readonly dept: Department }
  | { readonly kind: 'ready' }

export interface LineProgressRow {
  readonly id: string
  readonly name: string
  readonly pieces: number
  readonly picture: string | null
  readonly where: LineWhere
  /** The name of the line's first basket ("B-0405", basketNameOf); null: none. */
  readonly basket: string | null
  /** The worker of that basket, as the office read names him; null: nobody, or nobody named. */
  readonly worker: string | null
}

export interface LinesProgress {
  readonly rows: readonly LineProgressRow[]
  readonly lines: number
  readonly pieces: number
}

type Line = Pick<Order['lines'][number], 'id' | 'kind' | 'description' | 'style' | 'colourway' | 'quantity' | 'picture' | 'progress' | 'feeKind'>

/** A line's name as the Overview says it (the same words as the lines in "Where it is now"): the style's name · the colourway's. */
export const lineNameOf = (line: Pick<Line, 'style' | 'description' | 'kind' | 'colourway'>): string => [line.style?.name ?? line.description ?? line.kind, line.colourway?.name].filter(Boolean).join(' · ')

/** Where a line's pieces are (prototype rec.js:48-51 pieceWhere, the office door of an order in production). */
export function lineWhereOf(line: Pick<Line, 'progress'>, baskets: Baskets): LineWhere {
  const total = Math.max(0, line.progress.ordered - line.progress.closedShort)
  if (line.progress.shipped > 0) return line.progress.shipped >= total ? { kind: 'shipped' } : { kind: 'partlyShipped', shipped: line.progress.shipped, total }
  if (baskets.length === 0) return { kind: 'life' }
  const open = baskets.filter((entry) => entry.dept !== null)
  if (open.length === 0) return { kind: 'ready' }
  const done = (entry: (typeof open)[number]) => entry.card.progress?.done ?? 0
  const lead = open.reduce((a, b) => (done(b) < done(a) ? b : a))
  return { kind: 'dept', dept: lead.dept! }
}

/**
 * The card's rows and its answer's numbers: every goods line (a fee line is no piece), its baskets found by the card's order line.
 * owr-a-f15b (F15 W10; P rec.js:72 `lineLabel(it, i)`): a row's name is the line's label ("Race suit 1", lib/order-lines/line-label) when
 * `labels` names it; else the words it said before (the style's name · the colourway's).
 */
export function linesProgressOf(lines: readonly Line[], baskets: Baskets | null | undefined, labels?: LineLabels): LinesProgress {
  const goods = lines.filter((line) => !line.feeKind)
  const rows = goods.map((line): LineProgressRow => {
    const mine = (baskets ?? []).filter((entry) => entry.card.salesOrderLineId === line.id)
    const first = mine[0]?.card ?? null
    return { id: line.id, name: labels?.get(line.id) ?? lineNameOf(line), pieces: line.quantity, picture: line.picture?.small?.url ?? null, where: lineWhereOf(line, mine), basket: first?.code ? basketNameOf(first.code) : null, worker: first?.worker?.name ?? null }
  })
  return { rows, lines: rows.length, pieces: goods.reduce((sum, line) => sum + line.quantity, 0) }
}
