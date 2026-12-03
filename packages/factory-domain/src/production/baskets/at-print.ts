import type { WorkOrderKind, WorkOrderStatus } from '../work-orders/machine'

/**
 * The baskets "Print and start the work" makes (owb- order workflow, plan.md § 5 G; PL-schema § 1; PL-review § 4 guards 1-6;
 * base settles 2 + data pick "basket = Bundle"). A basket is a Bundle; at print it is made BEFORE cutting, behind the site's
 * switch `ProductionSettings.basketsAtPrint` (default off: a site without it keeps today's bundles made at cutting). Pure: S3's
 * print command reads the facts inside its transaction (after today's release), calls this, takes codes from the BUNDLE
 * allocator, and writes each Bundle with `cutLogIds = []`, `part = null`, `madeAtPrint = true` — the OrderPrint row first.
 *
 *   one garment, one basket   per cell (WorkOrderSize) `quantity` baskets of ONE garment each: one suit = one basket
 *   small parts               a small-parts line (gloves, parts) makes ONE basket per cell holding all of the cell's pieces
 *                             (a basket never spans two cells: Bundle.workOrderSizeId)
 *   made-to-measure           always one garment a basket (the bundle guard: 1 for a made-to-measure unit)
 *
 * Refusals, as codes (S3 says them in words):
 *   SWITCH_OFF     the site does not make baskets at print (its cutting makes them, as today)
 *   NOT_RELEASED   a work order is not RELEASED or IN_PROGRESS (the bundle guard needs one of them): run the release first
 *   ALREADY_MADE   a cell already has ACTIVE bundles (made at an earlier print, or at cutting): "Print again" reprints them
 *   TOO_MANY       more than MAX_BASKETS_AT_PRINT baskets in one print — its own limit, NOT the cutting bench's
 *                  MAX_BUNDLES_PER_MAKE (100): a 114-piece order makes 114 baskets
 */

/**
 * The most baskets one "Print and start the work" makes (the cutting bench's 100 is for a bench's request, not a print).
 * owr-ov-b1 (BLOCKS B27): 2000 → 10000 — the print writes them in blocks (MAX_BASKET_BLOCK rows, codes in blocks of 1000), so a big
 * order of 2400 suits is one print; the preview says it before the press when an order is larger still (tooManyBasketsWords).
 */
export const MAX_BASKETS_AT_PRINT = 10_000

/** owr-ov-b1: the baskets one write of the print makes at once. */
export const MAX_BASKET_BLOCK = 1000

/**
 * owr-ov-b1 (BLOCKS B27): the words of a print with more baskets than one print makes — the preview's BASKETS problem and the press's
 * refusal. Before, they named "Make the work orders in parts", which did not help (the print makes every missing work order again).
 */
export const tooManyBasketsWords = (count: number): string =>
  `This print would make ${count} baskets; one print makes at most ${MAX_BASKETS_AT_PRINT}. Turn baskets at print off for this site (its cutting then makes the baskets), or move some lines to another order, then print.`

/** The work order states a basket may be made in (the bundle guard's). */
export const BASKET_WORK_ORDER_STATUSES = ['RELEASED', 'IN_PROGRESS'] as const satisfies readonly WorkOrderStatus[]

/**
 * The product types whose lines are small parts: one basket per cell, not per piece.
 * owr-s5-2 step 5b (R6 C13; the build plan § 5 G; BASE owr-b-1's ProductTypeProfile.smallParts): a style whose product type PROFILE
 * is marked small parts (a molded part: ProductType OTHER with its profile) is small parts too — the caller passes the profile's mark
 * (`profileSmallParts`; the office reads the profile, the floor role reads none). A basket never spans two cells (KEEP:
 * Bundle.workOrderSizeId): a molded part is one basket per SIZE CELL, not one per line.
 */
export const SMALL_PARTS_PRODUCT_TYPES: readonly string[] = Object.freeze(['GLOVES'])
export const isSmallPartsType = (productType: string | null | undefined, profileSmallParts?: boolean | null): boolean =>
  profileSmallParts === true || (productType !== null && productType !== undefined && SMALL_PARTS_PRODUCT_TYPES.includes(productType))

export const BASKETS_AT_PRINT_REFUSALS = ['SWITCH_OFF', 'NOT_RELEASED', 'ALREADY_MADE', 'TOO_MANY'] as const
export type BasketsAtPrintRefusalCode = (typeof BASKETS_AT_PRINT_REFUSALS)[number]

/** A cell of a work order, as the print reads it. */
export interface PrintCellFacts {
  readonly workOrderSizeId: string
  /** The garments (or pieces) the work order makes in the cell (WorkOrderSize.quantity). */
  readonly quantity: number
  /** Its ACTIVE bundles now (any part); above 0 refuses ALREADY_MADE. */
  readonly activeBundles: number
}

/** A work order of the order, after today's release. */
export interface PrintWorkOrderFacts {
  readonly workOrderId: string
  readonly status: WorkOrderStatus
  readonly kind: WorkOrderKind
  /** Its line is small parts (isSmallPartsType of the style's product type and its profile's mark). */
  readonly smallParts: boolean
  readonly cells: readonly PrintCellFacts[]
}

export interface BasketsAtPrintFacts {
  /** ProductionSettings.basketsAtPrint of the site that makes the order. */
  readonly switchOn: boolean
  readonly workOrders: readonly PrintWorkOrderFacts[]
}

/** One basket to make: its work order, its cell, how many garments (pieces) it carries. */
export interface BasketToMake {
  readonly workOrderId: string
  readonly workOrderSizeId: string
  readonly quantity: number
}

export interface BasketsAtPrintRefusal {
  readonly code: BasketsAtPrintRefusalCode
  readonly workOrderId: string | null
  readonly workOrderSizeId: string | null
  /** TOO_MANY: the baskets the print would make, and the limit. */
  readonly count: number | null
  readonly limit: number | null
}

export type BasketsAtPrintAnswer = { readonly ok: true; readonly baskets: readonly BasketToMake[] } | { readonly ok: false; readonly refusal: BasketsAtPrintRefusal }

const refused = (code: BasketsAtPrintRefusalCode, at: { workOrderId?: string; workOrderSizeId?: string; count?: number; limit?: number } = {}): BasketsAtPrintAnswer => ({
  ok: false,
  refusal: { code, workOrderId: at.workOrderId ?? null, workOrderSizeId: at.workOrderSizeId ?? null, count: at.count ?? null, limit: at.limit ?? null },
})

/** The baskets one print makes, in work order and cell order, or the first refusal. */
export function basketsAtPrint(facts: BasketsAtPrintFacts): BasketsAtPrintAnswer {
  if (!facts.switchOn) return refused('SWITCH_OFF')
  for (const workOrder of facts.workOrders) {
    if (!(BASKET_WORK_ORDER_STATUSES as readonly string[]).includes(workOrder.status)) return refused('NOT_RELEASED', { workOrderId: workOrder.workOrderId })
    const made = workOrder.cells.find((cell) => cell.activeBundles > 0)
    if (made) return refused('ALREADY_MADE', { workOrderId: workOrder.workOrderId, workOrderSizeId: made.workOrderSizeId })
  }
  const count = facts.workOrders.reduce((sum, workOrder) => sum + workOrder.cells.reduce((cells, cell) => cells + basketsOfCell(workOrder, cell), 0), 0)
  if (count > MAX_BASKETS_AT_PRINT) return refused('TOO_MANY', { count, limit: MAX_BASKETS_AT_PRINT })
  const baskets: BasketToMake[] = []
  for (const workOrder of facts.workOrders) {
    for (const cell of workOrder.cells) {
      if (cell.quantity < 1) continue
      if (onePerCell(workOrder)) baskets.push({ workOrderId: workOrder.workOrderId, workOrderSizeId: cell.workOrderSizeId, quantity: cell.quantity })
      else for (let piece = 0; piece < cell.quantity; piece++) baskets.push({ workOrderId: workOrder.workOrderId, workOrderSizeId: cell.workOrderSizeId, quantity: 1 })
    }
  }
  return { ok: true, baskets }
}

/** A small-parts line makes one basket a cell — never a made-to-measure one (one garment a basket, always). */
const onePerCell = (workOrder: PrintWorkOrderFacts): boolean => workOrder.smallParts && workOrder.kind !== 'MADE_TO_MEASURE'

function basketsOfCell(workOrder: PrintWorkOrderFacts, cell: PrintCellFacts): number {
  if (cell.quantity < 1) return 0
  return onePerCell(workOrder) ? 1 : cell.quantity
}
