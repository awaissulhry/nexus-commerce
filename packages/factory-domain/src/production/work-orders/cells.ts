import { inWords, type Issue } from '../../core/errors'
import { sizeFitsStyle } from '../../product/styles/to-measure'
import { sizeShown } from '../../product/sizes/shown'

/**
 * A work order's cells from sales order lines (B-W1-38; features MES-001, MES-002; plan A1 §2.4 E), pure. A work order
 * makes ONE style at ONE site of the order's company, as a size grid: each cell is the pieces of one colourway in one
 * size, from one sales order line of that style (lines of several orders of the company may share a work order, all of
 * ONE customer: B-PR-02). A cell takes at most what is still open on its line for that size: the size's ordered pieces
 * less those already on other work orders that are not CANCELLED (a cancelled work order gives its pieces back). One
 * cell per colourway and size (the table's unique key). Cells change only while the work order is a DRAFT (the
 * …_production_guards trigger).
 *
 * Made-to-measure units (MES-003; B-W2b-368, XF1:01): a unit's order line reads as one piece of its base size (the API's
 * readOrderLines), so these rules make its one cell, once; the API makes it on its own MADE_TO_MEASURE work order with the
 * line's measurement profile revision, never on a size grid's.
 */

/** Order statuses a work order is made for: confirmed, and already in production. */
export const ORDER_STATUSES_FOR_WORK_ORDERS = ['CONFIRMED', 'IN_PRODUCTION'] as const
/** And of an order whose first pieces left before the rest was started: until its papers are printed (print-start/prints). */
export const mayMakeWorkOrders = (order: { readonly status: string; readonly printed?: boolean | undefined }): boolean =>
  (ORDER_STATUSES_FOR_WORK_ORDERS as readonly string[]).includes(order.status) || (order.status === 'PARTLY_SHIPPED' && order.printed === false)

/** Most cells one request names, and one work order holds. */
export const MAX_CELLS = 400
/** Most order lines one work order is made from in one request. */
export const MAX_LINES = 50
/** Most pieces in one cell. */
export const MAX_CELL_PIECES = 100_000

/** A sales order line as the cell rules read it. */
export interface OrderLineFacts {
  readonly id: string
  readonly seq: number
  readonly orderId: string
  readonly orderNumber: string
  readonly orderStatus: string
  /** The order's papers were printed: its work is started. Left out: not read (a part-shipped order then makes no work order). */
  readonly orderPrinted?: boolean | undefined
  readonly companyId: string
  readonly partyId: string
  readonly kind: 'SIZE_GRID' | 'MADE_TO_MEASURE'
  readonly styleId: string
  /** The revision the order fixes for the line, if any. */
  readonly styleRevisionId: string | null
  readonly colourwayId: string
  /** The line's making site; null: not decided. */
  readonly siteId: string | null
  /** The size grid: pieces ordered per size. */
  readonly sizes: readonly { readonly size: string; readonly quantity: number }[]
  /**
   * owr-s2-ov2b (BLOCKS A11, A13): the line's count (SalesOrderLine.quantity) — above its size grid while its sizes are still to follow
   * (factory-domain sales/orders/sizes-to-follow): those pieces make no cell until their sizes come.
   */
  readonly quantity: number
  /** Pieces of each size already on OTHER work orders that are not CANCELLED. */
  readonly onWorkOrders: Readonly<Record<string, number>>
  /**
   * The line is closed: the customer does not want what is left of it, so no more of it is made. Its pieces of each size that the work order
   * read here holds already: they may stay or go down. Absent: it is open. Reopened, all of it counts again.
   */
  readonly closed?: Readonly<Record<string, number>> | undefined
}

/** The work order the cells are for. */
export interface CellTarget {
  readonly companyId: string
  readonly siteId: string
  readonly styleId: string
  /** The style's size range, in order. */
  readonly styleSizes: readonly string[]
  /** The revision chosen for the work order (null: none yet). */
  readonly styleRevisionId: string | null
  /**
   * B-PR-02: the work order's customer (WorkOrder.partyId; a new work order's is its first line's): a line of another
   * customer is refused. null: a work order of no single customer (one that mixes customers, made before the rule, or a
   * sample of no customer), which takes no order line. Left out: not checked (the API passes it from B-PR-03 on).
   */
  readonly partyId?: string | null
  /**
   * vid PR-17 (the override kit's B14 at the print): "Print and start the work" makes a cell of a size its style's range does not hold
   * (the range changed after the order, a customer's own size) all the same — its release then lists SIZE_RANGE, the warning the press
   * passes only with a reason. Left out: such a size is refused here, as before (every other way of making work orders).
   */
  readonly anySize?: boolean
  /** The print of the whole order makes it: it asked first whether the order was printed before, and its own row stands there by now. */
  readonly byPrint?: boolean
}

// ── B-PR-02 (production plan: one customer per work order) ────────────────────────────────────────────────────────────
type Words = { readonly en: string; readonly it: string }

/**
 * A work order makes the lines of ONE customer (the database's …_production_brand_wall_guards refuse a cell of another),
 * so a brand's figures are always its own and an office person limited to some customers never meets another's work
 * order. The refusal names no customer: not the work order's, not the line's.
 */
export const ONE_CUSTOMER_WORDS: Words = Object.freeze({
  en: 'These order lines are of two customers: one customer per work order.',
  it: "Queste righe d'ordine sono di due clienti: un solo cliente per ordine di lavoro.",
})

/** A work order of no single customer takes no order line (the guards refuse its new or changed cells). */
export const NO_CUSTOMER_WORDS: Words = Object.freeze({
  en: 'This work order is of no single customer, so it takes no order line: make a new work order for these lines.',
  it: "Questo ordine di lavoro non è di un solo cliente, quindi non accetta righe d'ordine: crea un nuovo ordine di lavoro per queste righe.",
})
// ── end B-PR-02 ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** One cell asked for: a line's size and its pieces (0 removes the cell). */
export interface CellRequest {
  readonly salesOrderLineId: string
  readonly size: string
  readonly quantity: number
}

/** One size of a line: ordered, already on other work orders, still open. */
export interface OpenSize {
  readonly size: string
  readonly ordered: number
  readonly onWorkOrders: number
  readonly open: number
}

/** The line's sizes with what is still open on each, in the line's order. */
export function openSizes(line: Pick<OrderLineFacts, 'sizes' | 'onWorkOrders' | 'closed'>): OpenSize[] {
  return line.sizes.map(({ size, quantity }) => {
    const taken = line.onWorkOrders[size] ?? 0
    const open = Math.max(0, quantity - taken)
    return { size, ordered: quantity, onWorkOrders: taken, open: line.closed ? Math.min(open, line.closed[size] ?? 0) : open }
  })
}

const lineLabel = (line: Pick<OrderLineFacts, 'orderNumber' | 'seq'>): string => `${line.orderNumber} line ${line.seq}`

/**
 * Why the line cannot make cells of this work order (empty: it can). A made-to-measure unit's own rules (its own work order,
 * GATE-MTM) are the API's (production/work-orders/mtm-cells).
 */
export function lineProblems(line: OrderLineFacts, target: CellTarget, path: string): Issue[] {
  const problems: Issue[] = []
  const label = lineLabel(line)
  if (!mayMakeWorkOrders({ status: line.orderStatus, printed: target.byPrint ? false : line.orderPrinted })) {
    problems.push({ path, ...inWords(`${label}: the order is ${line.orderStatus}; work orders are made for CONFIRMED or IN_PRODUCTION orders.`, `${label.replace(' line ', ' riga ')}: gli ordini di lavoro si fanno per un ordine confermato o in produzione, e questo ora non lo è.`) })
  }
  if (line.companyId !== target.companyId) problems.push({ path, ...inWords(`${label} is an order of another company than the work order's site.`, `${label.replace(' line ', ' riga ')} è un ordine di un’altra azienda rispetto allo stabilimento dell’ordine di lavoro.`) })
  if (line.styleId !== target.styleId) problems.push({ path, ...inWords(`${label} is another style: a work order makes one style.`, `${label.replace(' line ', ' riga ')} è di un altro modello: un ordine di lavoro fa un solo modello.`) })
  if (line.siteId !== null && line.siteId !== target.siteId) problems.push({ path, ...inWords(`${label} is made at another site.`, `${label.replace(' line ', ' riga ')} si fa in un altro stabilimento.`) })
  if (line.styleRevisionId !== null && target.styleRevisionId !== null && line.styleRevisionId !== target.styleRevisionId) {
    problems.push({ path, ...inWords(`${label} is ordered to another version of the style than the work order's.`, `${label.replace(' line ', ' riga ')} è ordinata con un’altra versione del modello rispetto all’ordine di lavoro.`) })
  }
  // B-PR-02: one customer per work order, in words that name neither customer.
  if (target.partyId === null) problems.push({ path, ...inWords(NO_CUSTOMER_WORDS.en, NO_CUSTOMER_WORDS.it) })
  else if (target.partyId !== undefined && line.partyId !== target.partyId) problems.push({ path, ...inWords(ONE_CUSTOMER_WORDS.en, ONE_CUSTOMER_WORDS.it) })
  return problems
}

/** Why `quantity` pieces of `size` cannot be a cell from this line (empty: they can). */
export function cellProblems(line: OrderLineFacts, target: Pick<CellTarget, 'styleSizes' | 'anySize'>, size: string, quantity: number, path: string): Issue[] {
  const label = lineLabel(line)
  if (!Number.isSafeInteger(quantity) || quantity < 0 || quantity > MAX_CELL_PIECES) {
    return [{ path: `${path}/quantity`, ...inWords(`Expected whole pieces from 0 (0 removes the cell) to ${MAX_CELL_PIECES}.`, `Pezzi interi, da 0 (0 toglie la cella) a ${MAX_CELL_PIECES}.`) }]
  }
  if (!target.anySize && !sizeFitsStyle(size, { sizes: target.styleSizes })) return [{ path: `${path}/size`, ...inWords(`Size ${sizeShown(size)} is not in the style's size range.`, `La taglia ${sizeShown(size)} non è nella gamma taglie del modello.`) }]
  const open = openSizes(line).find((entry) => entry.size === size)
  if (!open) return [{ path: `${path}/size`, ...inWords(`${label} orders no size ${sizeShown(size)}.`, `${label.replace(' line ', ' riga ')} non ordina la taglia ${sizeShown(size)}.`) }]
  if (quantity > open.open && line.closed) return [{ path: `${path}/quantity`, ...inWords(`${label} is closed: no more of it is made. Reopen the line first.`, `${label.replace(' line ', ' riga ')} è chiusa: non se ne fa più. Prima riapri la riga.`) }]
  if (quantity > open.open) {
    return [
      {
        path: `${path}/quantity`,
        ...inWords(`${label} size ${sizeShown(size)}: ${open.ordered} ordered, ${open.onWorkOrders} already on other work orders, so ${open.open} can still be made; ${quantity} asked.`, `${label.replace(' line ', ' riga ')}, taglia ${sizeShown(size)}: ${open.ordered} ordinati, ${open.onWorkOrders} già su altri ordini di lavoro, quindi se ne possono ancora fare ${open.open}; richiesti ${quantity}.`),
      },
    ]
  }
  return []
}

/** A cell as the work order holds it (for the uniqueness of colourway × size); B-W2b-275: a SAMPLE cell may name no order line. */
export interface HeldCell {
  readonly salesOrderLineId: string | null
  readonly colourwayId: string
  readonly size: string
}

/**
 * Two cells of one colourway and size from different lines (the work order holds one per colourway and size): the
 * requests that clash with a held cell or with each other.
 */
export function clashProblems(
  requests: readonly (CellRequest & { readonly colourwayId: string })[],
  held: readonly HeldCell[],
  path: string,
): Issue[] {
  const owner = new Map(held.map((cell) => [`${cell.colourwayId}\u0000${cell.size}`, cell.salesOrderLineId]))
  const problems: Issue[] = []
  requests.forEach((request, index) => {
    if (request.quantity === 0) return
    const key = `${request.colourwayId}\u0000${request.size}`
    const current = owner.get(key)
    if (current !== undefined && current !== request.salesOrderLineId) {
      problems.push({ path: `${path}/${index}`, ...inWords(`Size ${sizeShown(request.size)} of this colourway is already made for another order line on this work order: one cell per colourway and size.`, `La taglia ${sizeShown(request.size)} di questa variante si fa già per un’altra riga d’ordine su questo ordine di lavoro: una cella per variante e taglia.`) })
    } else {
      owner.set(key, request.salesOrderLineId)
    }
  })
  return problems
}

/** The cells to ask for a line when none are named: every size with pieces still open. */
export function allOpenCells(line: OrderLineFacts): CellRequest[] {
  return openSizes(line)
    .filter((entry) => entry.open > 0)
    .map((entry) => ({ salesOrderLineId: line.id, size: entry.size, quantity: entry.open }))
}

/** A request's cells per line and size: a size named twice for one line is refused (the caller says which). */
export function duplicateRequests(requests: readonly CellRequest[], path: string): Issue[] {
  const seen = new Set<string>()
  const problems: Issue[] = []
  requests.forEach((request, index) => {
    const key = `${request.salesOrderLineId}\u0000${request.size}`
    if (seen.has(key)) problems.push({ path: `${path}/${index}`, ...inWords(`Size ${sizeShown(request.size)} of this order line is named twice.`, `La taglia ${sizeShown(request.size)} di questa riga d’ordine è indicata due volte.`) })
    seen.add(key)
  })
  return problems
}

/** The revision a new work order is made to: the one asked, else the one its lines fix, else the style's released one. */
export function revisionFor(asked: string | null, lines: readonly Pick<OrderLineFacts, 'styleRevisionId'>[], released: string | null): { readonly revisionId: string | null; readonly problem: string | null } {
  const fixed = [...new Set(lines.map((line) => line.styleRevisionId).filter((id): id is string => id !== null))]
  if (fixed.length > 1) return { revisionId: null, problem: 'These order lines are ordered to different versions of the style: make one work order per version.' }
  if (asked !== null && fixed.length === 1 && fixed[0] !== asked) return { revisionId: null, problem: 'These order lines are ordered to another version of the style than the one asked.' }
  return { revisionId: asked ?? fixed[0] ?? released, problem: null }
}
