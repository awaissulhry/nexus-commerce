import { inWords } from '../core/errors'
import type { Decimal } from 'decimal.js'
import type { BusinessDate } from '../core/time'
import type { BomLineData } from '../product/bom/rules'
import { colourIn, exactRequirements, netQuantity } from '../product/bom/requirements'
import { baseFactor, convert, decimalOf, QUANTITY_SCALE, roundTo, type ItemUnits, type Uom } from '../product/units/units'
import { NO_SUPPLY_RULES, suggestionFor, type Suggestion, type SupplyRulesOf } from './buy'
import type { LotFacts, OpenPurchase, StockEntry } from './netting'
// B-W2a-22 (MRP every day): the netting part by part, with reservations and firm planned orders (./mrp/net).
import { pegMaterial, type DemandPart, type FirmSupply, type MaterialPegging, type PlanReservation } from './mrp/net'
// B-W2b-318 (PLN-006, PLN-081): lot sizing, and scrap and yield on top of the BOM's wastage.
import { nextLotOf, type LotRule } from './lot-sizing/lots'
import { withScrapYield, type ScrapYield } from './lot-sizing/scrap'
import type { PlanLevel } from './lot-sizing/parameters'
import { sizeShown } from '../product/sizes/shown'

/**
 * One planning run of a site, pure (PLN-062, PLN-063, PLN-064, PLN-065, PLN-066; design 02 "What to buy & make"):
 * explode the open orders through their BOMs per size and colour, take off what their work orders already hold, net
 * against usable stock and open purchase orders (./netting), and suggest what to buy or make (./buy).
 *
 * Demand. Every size-grid line (and made-to-measure unit) of a CONFIRMED, IN_PRODUCTION or PARTLY_SHIPPED order planned at
 * the site (B-OO-016: a partly shipped order's open work still needs its material) is exploded through ONE revision: the
 * line's own (the order fixes it), else the style's RELEASED one; a line with neither is not planned (warning
 * NO_RELEASED_BOM). Per garment of each size in the line's colourway the BOM math is the
 * product module's (product/bom/requirements `exactRequirements`: quantity per size × (1 + wastage), in each material's
 * base unit, exact); times the pieces, rounded UP to four decimals once per order line and size (never plan less).
 *
 * Work orders (W1-23). A work order makes cells (colourway × size) of order lines:
 *   - COMPLETED or CLOSED: its pieces are made; they need nothing more (taken off the pieces);
 *   - DRAFT, RELEASED or IN_PROGRESS: its pieces still count, but what was already ISSUED to it (the ledger's net
 *     issues, less returns, per material and colour) has left stock: it is shared out over the work order's cells
 *     (oldest due first, each up to what the cell needs) and taken off those cells' need, so issued material is never
 *     counted twice (once gone from stock, once still needed). More issued than the cells need stays with the work
 *     order and helps no other order;
 *   - CANCELLED: ignored (its order lines are demand again).
 * So the stored gross quantity is what the orders still need to be issued; each source (MaterialRequirement.sources)
 * keeps the split: the quantity for its pieces and what is already issued.
 *
 * Make or buy. An item sourced MAKE is a MAKE line (a part we make; W1 has no BOM per item, so it is not exploded
 * further); BUY a BUY line; MAKE_OR_BUY a BUY line when a supplier is known, else MAKE. The supplier: the one every
 * contributing BOM line names (its own, else the item's default); when they differ, the item's default (warning).
 *
 * B-W2a-22 (MRP every day; PLN-071, PLN-075). Each source is split into PARTS: the pieces each open work order makes
 * (its share of the issued material) and the pieces no work order makes yet, so the netting (./mrp/net `pegMaterial`)
 * says which supply covers which part: reservations of the part's own work order or order line, free stock, open
 * purchase lines, the firm planned order the run carries (`firmSupply`), and the rest planned. The numbers stay W1's
 * when there is no reservation and no firm planned order. A carried line keeps its firm columns (the buyer buys the firm
 * quantity, B-W2a-10) and still says the plan's own suggestion for the whole net need (in the firm order's unit), so
 * making it planned again needs no new run; what the firm order does not cover is a SHORT exception. `buying` lets the run choose the supplier and the suggestion
 * from the approved sources and the site's item parameters (B-W2a-10, B-W2a-16); without it, W1's terms. A firm planned
 * order whose material has no demand any more is still carried, as a line of its own with nothing needed.
 */

// B-OO-016 (Owner pick A): PARTLY_SHIPPED too. Its open work orders still need material (the release check counts it as
// promised), so the plan buys for them. A shipped piece is not bought again: a finished work order made it (taken off the
// pieces), or it was cut from material issued to its open work order (taken off the need). READY stays out: its pieces are made.
export const PLANNED_ORDER_STATUSES = ['CONFIRMED', 'IN_PRODUCTION', 'PARTLY_SHIPPED'] as const
// W2a wave 5 (factory-db production.prisma): ON_HOLD.
export const WORK_ORDER_STATUSES = ['DRAFT', 'RELEASED', 'IN_PROGRESS', 'COMPLETED', 'CLOSED', 'CANCELLED', 'ON_HOLD'] as const
export type WorkOrderStatus = (typeof WORK_ORDER_STATUSES)[number]
/** Work orders whose pieces are made: they need nothing more. */
export const MADE_WORK_ORDER_STATUSES: readonly WorkOrderStatus[] = Object.freeze(['COMPLETED', 'CLOSED'])
/** Work orders that still need material: what was issued to them is taken off their cells. */
// W2a wave 5: a held work order still needs its material (the hold is lifted back to where it was).
export const OPEN_WORK_ORDER_STATUSES: readonly WorkOrderStatus[] = Object.freeze(['DRAFT', 'RELEASED', 'IN_PROGRESS', 'ON_HOLD'])

export const ITEM_SOURCINGS = ['BUY', 'MAKE', 'MAKE_OR_BUY'] as const
export type ItemSourcing = (typeof ITEM_SOURCINGS)[number]
export const REQUIREMENT_ACTIONS = ['BUY', 'MAKE'] as const
export type RequirementAction = (typeof REQUIREMENT_ACTIONS)[number]

/** An order line to plan, as the store reads it. */
export interface PlanOrderLine {
  readonly orderId: string
  readonly orderNumber: string
  readonly orderLineId: string
  readonly lineSeq: number
  readonly styleId: string
  readonly colourwayId: string
  /** The revision to explode: the line's own, else the style's RELEASED one; null: none. */
  readonly revisionId: string | null
  /** The pieces per size (a made-to-measure unit: its base size, 1 piece); empty: nothing to plan (warning). */
  readonly sizes: readonly { readonly size: string; readonly pieces: number }[]
  /** The day it is due: the line's promise date, else its requested date, else the order's; null: none. */
  readonly dueDate: BusinessDate | null
  /** B-W2a-22: the line's party (the pegging names the line with it), and whether it is a made-to-measure unit. */
  readonly partyId?: string | null
  readonly madeToMeasure?: boolean
  /** B-W2b-318 (PLN-088): the order's backlog rank (SalesOrder.backlogRank, 1 first); left out or null: not ranked. */
  readonly backlogRank?: number | null
  /** B-W2b-318 (PLN-008): the plan level of the line's style-colourway (its finished garments at the site); none: the site's size-run rule. */
  readonly planLevel?: PlanLevel | null
  /** B-W2b-GB29 (G222): the stand-in line of a sample work order of no order line (`sampleOrderLines`); left out: an order line. */
  readonly sample?: SampleRef | null
}

// ---- B-W2b-GB29 (G222, B-W2b-284's gap): the sample work orders of no order line ---------------------------------------

/** Which sample work order a stand-in line, a source or a demand part is (never an order). */
export interface SampleRef {
  readonly workOrderId: string
  readonly workOrderNumber: string
  readonly roundId: string | null
  readonly roundNumber: string | null
}

/**
 * An open SAMPLE work order of the site whose cells name no order line (an internal or uncharged round, B-W2b-284): its
 * material is planned like an order's. Its cells' pieces in the work order's revision (its own, else the style's RELEASED
 * one), needed on its scheduled start when it is on the board (`workOrderStarts`), else its due day; what was issued to it
 * is taken off (`workOrderIssues`, as for any open work order).
 */
export interface PlanSampleWorkOrder {
  readonly workOrderId: string
  readonly workOrderNumber: string
  readonly status: WorkOrderStatus
  readonly roundId: string | null
  readonly roundNumber: string | null
  readonly styleId: string
  readonly revisionId: string | null
  readonly dueDate: BusinessDate | null
  /** Each cell (its id names the stand-in line of its colourway: the first cell's). */
  readonly cells: readonly { readonly id: string; readonly colourwayId: string; readonly size: string; readonly pieces: number }[]
}

/**
 * The stand-in order lines (one per sample work order and colourway) and their cells, so the explosion, the netting and
 * the pegging treat a sample work order exactly as the open work order of an order line: `orderId` is its round (else the
 * work order), `orderNumber` the work order's number, no party (pegged to the work order only: WORK_ORDER, no order line).
 */
export function sampleOrderLines(samples: readonly PlanSampleWorkOrder[]): { lines: PlanOrderLine[]; cells: PlanWorkOrderCell[] } {
  const lines: PlanOrderLine[] = []
  const cells: PlanWorkOrderCell[] = []
  for (const sample of samples) {
    const byColourway = new Map<string, PlanSampleWorkOrder['cells'][number][]>()
    for (const cell of sample.cells) if (cell.pieces > 0) byColourway.set(cell.colourwayId, [...(byColourway.get(cell.colourwayId) ?? []), cell])
    let seq = 0
    for (const [colourwayId, group] of byColourway) {
      seq += 1
      const orderLineId = group[0]!.id
      const sizes = new Map<string, number>()
      for (const cell of group) sizes.set(cell.size, (sizes.get(cell.size) ?? 0) + cell.pieces)
      lines.push({
        orderId: sample.roundId ?? sample.workOrderId,
        orderNumber: sample.workOrderNumber,
        orderLineId,
        lineSeq: seq,
        styleId: sample.styleId,
        colourwayId,
        revisionId: sample.revisionId,
        sizes: [...sizes.entries()].map(([size, pieces]) => ({ size, pieces })),
        dueDate: sample.dueDate,
        partyId: null,
        madeToMeasure: false,
        sample: { workOrderId: sample.workOrderId, workOrderNumber: sample.workOrderNumber, roundId: sample.roundId, roundNumber: sample.roundNumber },
      })
      for (const [size, pieces] of sizes) cells.push({ workOrderId: sample.workOrderId, workOrderNumber: sample.workOrderNumber, status: sample.status, orderLineId, size, pieces })
    }
  }
  return { lines, cells }
}

export interface PlanRevision {
  readonly id: string
  readonly lines: readonly BomLineData[]
}

export interface PlanItem {
  readonly id: string
  readonly code: string
  readonly sourcing: ItemSourcing
  readonly units: ItemUnits
  readonly defaultSupplierId: string | null
}

/** One cell of a work order that makes an order line of the plan. */
export interface PlanWorkOrderCell {
  readonly workOrderId: string
  readonly workOrderNumber: string
  readonly status: WorkOrderStatus
  readonly orderLineId: string
  readonly size: string
  readonly pieces: number
}

/** What the ledger issued to a work order, net of returns, per material and colour (base unit). */
export interface WorkOrderIssue {
  readonly workOrderId: string
  readonly itemId: string
  readonly itemColourId: string | null
  readonly quantity: string
}

/** The site's stock of a material, per colour and lot. */
export interface PlanStock extends StockEntry {
  readonly itemId: string
}

/** An open purchase line of the site. */
export interface PlanPurchase extends OpenPurchase {
  readonly itemId: string
  readonly itemColourId: string | null
}

export const WARNING_CODES = [
  /** An order line of the company with no making site while the company has several plants (the store finds it). */
  'NO_SITE',
  'NO_RELEASED_BOM',
  'NO_SIZE',
  'NO_DATE',
  'SIZE_NOT_IN_BOM',
  'COLOURWAY_NOT_IN_BOM',
  'UNCONVERTIBLE_UNIT',
  'SEVERAL_SUPPLIERS',
  /** B-W2b-293: a sub-assembly below the order line's revision cannot be walked (its size, colourway, unit, a circle). */
  'SUB_ASSEMBLY',
  /** B-W2b-306 (PLN-083): an order line due before the run's day, or one its planned work cannot be ready for: planned from today. */
  'LATE',
] as const
export type WarningCode = (typeof WARNING_CODES)[number]

/** Something the run could not plan, or planned on an assumption, in words (PlanningRun.warnings: the lead's schema step). */
export interface PlanWarning {
  readonly code: WarningCode
  readonly message: string
  readonly orderId?: string
  readonly orderLineId?: string
  readonly itemId?: string
  readonly size?: string
}

/** The demand behind a requirement: one order line in one size (MaterialRequirement.sources, decimals as strings). */
export interface RequirementSource {
  readonly orderId: string
  readonly orderNumber: string
  readonly orderLineId: string
  readonly lineSeq: number
  readonly size: string
  /** Pieces still to make (made pieces of finished work orders left out). */
  readonly pieces: number
  /** Pieces finished work orders already made. */
  readonly made: number
  /** What the pieces take, base unit, four decimals (rounded up). */
  readonly quantity: string
  /** Of it, already issued to their open work orders. */
  readonly issued: string
  readonly dueDate: BusinessDate | null
  /** The open work orders making these pieces (numbers). */
  readonly workOrders: readonly string[]
  /** B-W2b-GB29 (G222): the sample work order of no order line these pieces are (its round is `orderId`); left out: an order line. */
  readonly sample?: SampleRef
}

export interface PlannedRequirement {
  readonly seq: number
  readonly itemId: string
  readonly itemColourId: string | null
  readonly action: RequirementAction
  readonly uom: Uom
  readonly grossQuantity: string
  readonly usableStock: string
  readonly heldStock: string
  readonly onOrder: string
  readonly netQuantity: string
  readonly suggestedQuantity: string
  readonly suggestedUom: Uom
  readonly needDate: BusinessDate
  readonly supplierId: string | null
  readonly sources: readonly RequirementSource[]
  /** B-W2b-306 (PLN-072): the order line this line's supply is for alone (hard-pegged); null or left out: for every order. */
  readonly reservedFor?: OrderSpecificLine | null
}

/** B-W2b-306 (PLN-072): the order line (and its party) an order-specific requirement is for. */
export interface OrderSpecificLine {
  readonly orderLineId: string
  readonly partyId: string | null
}

/**
 * B-W2b-306 (PLN-072, order-specific supply): the order lines whose need of a material is planned on a line of its own
 * (the planner's hard pegs, carried run to run), and the open purchase lines bought for one order line alone.
 */
export interface OrderSpecificInput {
  readonly pegs: readonly { readonly itemId: string; readonly itemColourId: string | null; readonly orderLineId: string }[]
  /** purchaseOrderLineId → the order line it was bought for. */
  readonly purchaseFor: ReadonlyMap<string, string>
}

export interface PlanResult {
  /** Order lines exploded. */
  readonly orderLines: number
  readonly requirements: readonly PlannedRequirement[]
  readonly warnings: readonly PlanWarning[]
  /** B-W2a-22: per requirement (same order), how its parts were covered, and the firm planned order it carries. */
  readonly netting: readonly RequirementNetting[]
  /** The things of the order lines that are not counted for orders (PlanInput.uncounted): on no requirement above. */
  readonly uncounted: readonly { readonly orderLineId: string; readonly itemId: string }[]
}

/** B-W2a-22: how one requirement was netted, part by part (./mrp/net), and the firm planned order it carries. */
export interface RequirementNetting {
  readonly seq: number
  readonly itemId: string
  readonly itemColourId: string | null
  readonly pegging: MaterialPegging
  /** The firm planned order of the earlier run this line carries; null: none. */
  readonly carried: FirmSupply | null
}

/** B-W2a-22: who a buy goes to and what it suggests, chosen by the run (approved sources, the site's parameters). */
export interface BuyChoice {
  readonly action: RequirementAction
  readonly supplierId: string | null
  /** null: W1's suggestion with the chosen supplier's terms. */
  readonly suggestion: Suggestion | null
}

/** Asked once per material with what is still to bring (base unit); null: W1's terms decide. */
export type BuyingRule = (material: {
  readonly item: PlanItem
  readonly itemColourId: string | null
  readonly action: RequirementAction
  readonly supplierId: string | null
  readonly quantity: string
}) => BuyChoice | null

export interface PlanInput {
  readonly runDate: BusinessDate
  readonly orderLines: readonly PlanOrderLine[]
  readonly revisions: readonly PlanRevision[]
  readonly items: readonly PlanItem[]
  readonly workOrderCells: readonly PlanWorkOrderCell[]
  readonly workOrderIssues: readonly WorkOrderIssue[]
  readonly stock: readonly PlanStock[]
  readonly lots: readonly LotFacts[]
  readonly purchases: readonly PlanPurchase[]
  /** The supplier's terms (lead time, minimum, multiple): ./buy SupplyRulesOf. */
  readonly supplyRulesOf?: SupplyRulesOf
  /** B-W2a-22: ACTIVE reservations of the site's materials (B-W2a-11). */
  readonly reservations?: readonly PlanReservation[]
  /** B-W2a-22: the firm planned orders of the run this one supersedes (OPEN lines), carried. */
  readonly firmSupply?: readonly FirmSupply[]
  /** B-W2a-22: the run's supplier and suggestion choice; none: W1's. */
  readonly buying?: BuyingRule
  /**
   * B-W2b-318 (PLN-006): the material's lot sizing at the site (./lot-sizing/lots; ORDERS rows only): the suggestion is
   * the next order under it, then the supplier's rounding; null or left out: lot for lot (W1).
   */
  readonly lotSizing?: (itemId: string, itemColourId: string | null) => LotRule | null
  /** B-W2b-318 (PLN-081): scrap and yield on top of the BOM's wastage (./lot-sizing/scrap); left out: none. */
  readonly scrapYield?: ScrapYield
  /**
   * B-W2b-20: the day each open work order starts on the site's working plan (its first bar or part on the planning
   * board), when it has one: its material is needed then (pegging, readiness, the need date), not on its order line's
   * date. A work order not on the board keeps its order line's date.
   */
  readonly workOrderStarts?: ReadonlyMap<string, BusinessDate>
  /**
   * B-W2b-GB29 (G218, B-W2b-20's gap): the day each operation of an open work order starts on the working plan, keyed
   * `<workOrderId>|<routingSeq>` (its earliest bar there). A material whose BOM lines are all tied to a routing step
   * (BomLine.routingSeq) that is on the board is needed when the first of those steps starts, not on the work order's start;
   * a line tied to no step, or to a step not on the board, keeps the work order's start. Left out: the work order's start.
   */
  readonly operationStarts?: ReadonlyMap<string, BusinessDate>
  /**
   * B-W2b-293 (MR1:01, MR1:02, PLN-079): what one garment of an order line's size takes, from the multi-level explosion
   * with the line's options, phantoms passed through and customer-supplied lines left out (./planned-orders/explosion);
   * null or left out: W1's one level of the revision's lines.
   */
  readonly perGarment?: (line: PlanOrderLine, size: string) => readonly GarmentNeed[] | null
  /** B-W2b-293: the supplier of the BOM lines below the revision's own (its sub-assemblies' lines), by line id. */
  readonly lineSuppliers?: ReadonlyMap<string, string | null>
  /**
   * B-W2b-306 (PLN-072): hard-pegged supply. A pegged order line's need of the material is a line of its own, netted only
   * against what is its own (its reservations, the purchase lines bought for it, its firm planned order), never free stock
   * or another order's purchase lines; the other orders' line never counts what is bought for it. A pegged purchase line
   * whose order line no longer needs the material is free supply again. Left out: W2a's netting exactly.
   */
  readonly orderSpecific?: OrderSpecificInput
  /** The materials that are not counted for orders (./mrp/counted): no order needs them here, so none is short of them. Left out: none. */
  readonly uncounted?: ReadonlySet<string>
  /** B-W2b-GB29 (G222): the open sample work orders of no order line (`sampleOrderLines`); left out: none. */
  readonly sampleWorkOrders?: readonly PlanSampleWorkOrder[]
}

const UP = { scale: QUANTITY_SCALE, rounding: 'UP' } as const
const ZERO = decimalOf('0')
const q = (value: Decimal): string => value.toFixed(QUANTITY_SCALE)
const materialKey = (itemId: string, itemColourId: string | null): string => `${itemId}|${itemColourId ?? '-'}`
const cellKey = (orderLineId: string, size: string): string => `${orderLineId}|${size}`
const least = (...values: Decimal[]): Decimal => values.reduce((a, b) => (b.lt(a) ? b : a))

/** Per garment of one size in one colourway: each material colour with its exact base quantity and BOM lines. */
export interface GarmentNeed {
  readonly itemId: string
  readonly itemColourId: string | null
  readonly quantity: Decimal
  readonly lineIds: readonly string[]
}

interface SourceDraft {
  readonly line: PlanOrderLine
  readonly size: string
  readonly sizeIndex: number
  readonly ordered: number
  made: number
  readonly perPiece: readonly GarmentNeed[]
  readonly openCells: PlanWorkOrderCell[]
}

const compareSources = (a: SourceDraft, b: SourceDraft): number => {
  const da = a.line.dueDate ?? '9999-12-31'
  const db = b.line.dueDate ?? '9999-12-31'
  if (da !== db) return da < db ? -1 : 1
  if (a.line.orderNumber !== b.line.orderNumber) return a.line.orderNumber < b.line.orderNumber ? -1 : 1
  return a.line.lineSeq - b.line.lineSeq || a.sizeIndex - b.sizeIndex
}

/** The whole run: requirements in their list order (BUY first, then by item code and colour), with the warnings. */
export function planRequirements(input: PlanInput): PlanResult {
  const warnings: PlanWarning[] = []
  const seen = new Set<string>()
  const warn = (warning: PlanWarning) => {
    const key = [warning.code, warning.orderLineId ?? '', warning.itemId ?? '', warning.size ?? ''].join('|')
    if (seen.has(key)) return
    seen.add(key)
    warnings.push(warning)
  }
  const revisions = new Map(input.revisions.map((revision) => [revision.id, revision]))
  const items = new Map(input.items.map((item) => [item.id, item]))
  const unitsOf = (itemId: string): ItemUnits | undefined => items.get(itemId)?.units
  const supplyRulesOf = input.supplyRulesOf ?? (() => NO_SUPPLY_RULES)

  // ---- demand: each order line and size, per garment ----------------------------------------------------------------
  const drafts: SourceDraft[] = []
  const draftOf = new Map<string, SourceDraft>()
  const bomLineSupplier = new Map<string, string | null>()
  const uncounted = new Map<string, { readonly orderLineId: string; readonly itemId: string }>()
  let planned = 0
  // B-W2b-GB29 (G222): the sample work orders of no order line, as stand-in lines and cells after the orders.
  const samples = sampleOrderLines(input.sampleWorkOrders ?? [])
  for (const line of [...input.orderLines, ...samples.lines]) {
    const label = line.sample ? `Sample work order ${line.orderNumber}` : `${line.orderNumber} line ${line.lineSeq}`
    const revision = line.revisionId ? revisions.get(line.revisionId) : undefined
    if (!revision) {
      warn({ code: 'NO_RELEASED_BOM', ...inWords(`${label} is not planned: its style has no released BOM.`, `${label} non è pianificata: il suo modello non ha una distinta rilasciata.`), orderId: line.orderId, orderLineId: line.orderLineId })
      continue
    }
    const sizes = line.sizes.filter((row) => row.pieces > 0)
    if (sizes.length === 0) {
      warn({ code: 'NO_SIZE', ...inWords(`${label} is not planned: it has no size to make (a made-to-measure unit needs its base size).`, `${label} non è pianificata: non ha una taglia da fare (un capo su misura ha bisogno della taglia base).`), orderId: line.orderId, orderLineId: line.orderLineId })
      continue
    }
    if (!line.sample) planned++ // B-W2b-GB29 (G222): `orderLines` counts order lines only
    if (line.dueDate === null) warn({ code: 'NO_DATE', ...inWords(`${label} has no date: its material is planned as needed today.`, `${label} non ha una data: il suo materiale si pianifica come se servisse oggi.`), orderId: line.orderId, orderLineId: line.orderLineId })
    for (const bomLine of revision.lines) bomLineSupplier.set(bomLine.id, bomLine.supplierId)
    // B-W2b-293: the sub-assemblies' lines name their supplier too.
    for (const [lineId, supplierId] of input.lineSuppliers ?? []) if (!bomLineSupplier.has(lineId)) bomLineSupplier.set(lineId, supplierId)
    sizes.forEach((row, sizeIndex) => {
      for (const bomLine of revision.lines) {
        if (bomLine.colourwayId !== null && bomLine.colourwayId !== line.colourwayId) continue
        const units = unitsOf(bomLine.itemId)
        const code = items.get(bomLine.itemId)?.code ?? 'a material'
        if (colourIn(bomLine, line.colourwayId) === undefined) {
          warn({ code: 'COLOURWAY_NOT_IN_BOM', ...inWords(`${label}: BOM line ${bomLine.seq} (${code}) names no colour for this colourway; it is not planned.`, `${label}: la riga ${bomLine.seq} della distinta (${code}) non ha un colore per questa variante; non è pianificata.`), orderLineId: line.orderLineId, itemId: bomLine.itemId })
        } else if (input.uncounted?.has(bomLine.itemId)) {
          continue // no order is short of it; only a colour nobody chose is still said
        } else if (netQuantity(bomLine, row.size) === null) {
          warn({ code: 'SIZE_NOT_IN_BOM', ...inWords(`${label}: size ${sizeShown(row.size)} has no quantity on BOM line ${bomLine.seq} (${code}); it is not planned.`, `${label}: la taglia ${sizeShown(row.size)} non ha una quantità sulla riga ${bomLine.seq} della distinta (${code}); non è pianificata.`), orderLineId: line.orderLineId, itemId: bomLine.itemId, size: row.size })
        } else if (!units || baseFactor(bomLine.uom, units) === null) {
          warn({ code: 'UNCONVERTIBLE_UNIT', ...inWords(`${label}: BOM line ${bomLine.seq} (${code}) is in a unit its material does not convert; it is not planned.`, `${label}: la riga ${bomLine.seq} della distinta (${code}) è in un’unità che il suo materiale non conosce; non è pianificata.`), orderLineId: line.orderLineId, itemId: bomLine.itemId })
        }
      }
      // B-W2b-293: the multi-level explosion when the run gives it, else W1's one level.
      const all = input.perGarment?.(line, row.size) ?? exactRequirements(revision.lines, { sizes: [row.size], colourwayIds: [line.colourwayId] }, unitsOf).map((need) => ({
        itemId: need.itemId,
        itemColourId: need.itemColourId,
        quantity: need.quantity,
        lineIds: need.lineIds,
      }))
      // B-W2b-318 (PLN-081): the material's and the garment's scrap and yield.
      const exploded = input.uncounted?.size ? all.filter((need) => !input.uncounted!.has(need.itemId)) : all
      for (const need of all) if (input.uncounted?.has(need.itemId)) uncounted.set(`${line.orderLineId}|${need.itemId}`, { orderLineId: line.orderLineId, itemId: need.itemId })
      const perPiece = withScrapYield(input.scrapYield, line, row.size, exploded)
      const draft: SourceDraft = { line, size: row.size, sizeIndex, ordered: row.pieces, made: 0, perPiece, openCells: [] }
      drafts.push(draft)
      draftOf.set(cellKey(line.orderLineId, row.size), draft)
    })
  }

  // ---- work orders: made pieces, and what open ones already hold ----------------------------------------------------
  for (const cell of [...input.workOrderCells, ...samples.cells]) { // B-W2b-GB29 (G222)
    const draft = draftOf.get(cellKey(cell.orderLineId, cell.size))
    if (!draft) continue
    if (MADE_WORK_ORDER_STATUSES.includes(cell.status)) draft.made = Math.min(draft.ordered, draft.made + cell.pieces)
    else if (OPEN_WORK_ORDER_STATUSES.includes(cell.status)) draft.openCells.push(cell)
  }
  const piecesOf = (draft: SourceDraft): number => Math.max(0, draft.ordered - draft.made)
  const perPieceOf = (draft: SourceDraft, key: string): Decimal | null => draft.perPiece.find((entry) => materialKey(entry.itemId, entry.itemColourId) === key)?.quantity ?? null
  const needOf = (draft: SourceDraft, key: string, pieces: number): Decimal => {
    const per = perPieceOf(draft, key)
    return per ? roundTo(per.times(pieces), UP) : ZERO
  }
  /** Issued material shared out per order line, size and material: cellKey|materialKey → quantity. */
  const issuedTo = new Map<string, Decimal>()
  /** B-W2a-22: the same, per work order that took it: cellKey|materialKey|workOrderId → quantity. */
  const issuedBy = new Map<string, Decimal>()
  const issuesByWorkOrder = new Map<string, WorkOrderIssue[]>()
  for (const issue of input.workOrderIssues) issuesByWorkOrder.set(issue.workOrderId, [...(issuesByWorkOrder.get(issue.workOrderId) ?? []), issue])
  const cellsByWorkOrder = new Map<string, SourceDraft[]>()
  for (const draft of [...drafts].sort(compareSources)) {
    for (const cell of draft.openCells) cellsByWorkOrder.set(cell.workOrderId, [...new Set([...(cellsByWorkOrder.get(cell.workOrderId) ?? []), draft])])
  }
  for (const [workOrderId, cells] of cellsByWorkOrder) {
    for (const issue of issuesByWorkOrder.get(workOrderId) ?? []) {
      const key = materialKey(issue.itemId, issue.itemColourId)
      let left = decimalOf(issue.quantity)
      for (const draft of cells) {
        if (left.lte(0)) break
        const pieces = Math.min(
          piecesOf(draft),
          draft.openCells.filter((cell) => cell.workOrderId === workOrderId).reduce((sum, cell) => sum + cell.pieces, 0),
        )
        const slot = `${cellKey(draft.line.orderLineId, draft.size)}|${key}`
        const room = needOf(draft, key, pieces).minus(issuedTo.get(slot) ?? ZERO)
        if (room.lte(0)) continue
        const take = left.lt(room) ? left : room
        issuedTo.set(slot, (issuedTo.get(slot) ?? ZERO).plus(take))
        issuedBy.set(`${slot}|${workOrderId}`, (issuedBy.get(`${slot}|${workOrderId}`) ?? ZERO).plus(take))
        left = left.minus(take)
      }
    }
  }

  /**
   * B-W2a-22: the parts of one source: the pieces of each open work order (by number, as many as the source still
   * needs), then the pieces no work order makes. Quantities by cumulative rounding up, so the parts add up to the
   * source exactly; the source's issued material goes to the work orders that took it, capped at each part.
   */
  // B-W2b-GB29 (G218): the routing step each BOM line of the plan's revisions is used at.
  const routingSeqOfLine = new Map<string, number | null>()
  for (const revision of input.revisions) for (const bomLine of revision.lines) routingSeqOfLine.set(bomLine.id, bomLine.routingSeq ?? null)
  /** B-W2b-GB29 (G218): the day a work order needs a material: the start of the first operation that uses it, else its own start. */
  const startOf = (workOrderId: string, draft: SourceDraft, key: string): BusinessDate | undefined => {
    const start = input.workOrderStarts?.get(workOrderId)
    const lineIds = draft.perPiece.find((entry) => materialKey(entry.itemId, entry.itemColourId) === key)?.lineIds ?? []
    if (!input.operationStarts || input.operationStarts.size === 0 || lineIds.length === 0) return start
    let first: BusinessDate | undefined
    for (const lineId of lineIds) {
      const seq = routingSeqOfLine.get(lineId) ?? null
      const day = (seq === null ? undefined : input.operationStarts.get(`${workOrderId}|${seq}`)) ?? start
      // A line with no day at all (not on the board): the work order's start, else the order line's date, decides.
      if (day === undefined) return start
      if (first === undefined || day < first) first = day
    }
    return first ?? start
  }
  const partsOf = (draft: SourceDraft, key: string, source: RequirementSource): DemandPart[] => {
    const per = perPieceOf(draft, key)
    const byWorkOrder = new Map<string, { number: string; pieces: number }>()
    for (const cell of draft.openCells) {
      const entry = byWorkOrder.get(cell.workOrderId) ?? { number: cell.workOrderNumber, pieces: 0 }
      byWorkOrder.set(cell.workOrderId, { ...entry, pieces: entry.pieces + cell.pieces })
    }
    const slot = `${cellKey(draft.line.orderLineId, draft.size)}|${key}`
    const size = draft.line.madeToMeasure ? null : draft.size
    const base = { orderId: draft.line.orderId, orderNumber: draft.line.orderNumber, orderLineId: draft.line.orderLineId, lineSeq: draft.line.lineSeq, partyId: draft.line.partyId ?? null, size, dueDate: draft.line.dueDate }
    // B-W2b-318 (PLN-088): the order's backlog rank rides on its parts (the netting shares scarce material by it).
    if (typeof draft.line.backlogRank === 'number') Object.assign(base, { rank: draft.line.backlogRank })
    // B-W2b-GB29 (G222): a sample work order's parts say so (its words name the work order, never an order line).
    if (draft.line.sample) Object.assign(base, { sample: draft.line.sample })
    const parts: { part: Omit<DemandPart, 'issued'>; own: Decimal }[] = []
    let piecesLeft = source.pieces
    let cumulative = 0
    let before = ZERO
    for (const [workOrderId, entry] of [...byWorkOrder.entries()].sort(([, a], [, b]) => (a.number < b.number ? -1 : a.number > b.number ? 1 : 0))) {
      const pieces = Math.min(piecesLeft, entry.pieces)
      if (pieces <= 0 || !per) continue
      piecesLeft -= pieces
      cumulative += pieces
      const upTo = roundTo(per.times(cumulative), UP)
      parts.push({
        // B-W2b-20: a work order on the planning board needs its material on its scheduled start.
        // B-W2b-GB29 (G218): …on the start of the first of its operations that uses the material.
        part: { ...base, dueDate: startOf(workOrderId, draft, key) ?? base.dueDate, key: `${draft.line.orderLineId}|${draft.size}|${workOrderId}`, workOrderId, workOrderNumber: entry.number, pieces, quantity: q(upTo.minus(before)) },
        own: issuedBy.get(`${slot}|${workOrderId}`) ?? ZERO,
      })
      before = upTo
    }
    const rest = decimalOf(source.quantity).minus(before)
    if (piecesLeft > 0 || rest.gt(0)) parts.push({ part: { ...base, key: `${draft.line.orderLineId}|${draft.size}|-`, workOrderId: null, workOrderNumber: null, pieces: piecesLeft, quantity: q(rest.isNegative() ? ZERO : rest) }, own: ZERO })
    // The source's issued material: first to the work order that took it, then to any part with room.
    let toGive = decimalOf(source.issued)
    const given = parts.map((entry) => {
      const take = least(entry.own, decimalOf(entry.part.quantity), toGive)
      toGive = toGive.minus(take)
      return take
    })
    parts.forEach((entry, index) => {
      if (toGive.lte(0)) return
      const room = decimalOf(entry.part.quantity).minus(given[index]!)
      const take = least(room, toGive)
      given[index] = given[index]!.plus(take)
      toGive = toGive.minus(take)
    })
    return parts.map((entry, index) => ({ ...entry.part, issued: q(given[index]!) }))
  }

  // ---- per material and colour: the sources ------------------------------------------------------------------------
  interface Material {
    readonly itemId: string
    readonly itemColourId: string | null
    readonly sources: RequirementSource[]
    readonly parts: DemandPart[]
    readonly suppliers: Set<string | null>
    /** B-W2b-306 (PLN-072): the order line it is planned for alone; null: every order's. */
    readonly reservedFor: OrderSpecificLine | null
  }
  // B-W2b-306 (PLN-072): the hard pegs (material|order line).
  const pegged = new Set((input.orderSpecific?.pegs ?? []).map((peg) => `${materialKey(peg.itemId, peg.itemColourId)}|${peg.orderLineId}`))
  const materials = new Map<string, Material>()
  for (const draft of [...drafts].sort(compareSources)) {
    const pieces = piecesOf(draft)
    if (pieces === 0) continue
    for (const per of draft.perPiece) {
      const key = materialKey(per.itemId, per.itemColourId)
      const quantity = needOf(draft, key, pieces)
      if (quantity.isZero()) continue
      const issued = issuedTo.get(`${cellKey(draft.line.orderLineId, draft.size)}|${key}`) ?? ZERO
      // B-W2b-306 (PLN-072): a hard-pegged order line's need is a material line of its own.
      const reservedFor = pegged.has(`${key}|${draft.line.orderLineId}`) ? { orderLineId: draft.line.orderLineId, partyId: draft.line.partyId ?? null } : null
      const mapKey = reservedFor ? `${key}|OL:${reservedFor.orderLineId}` : key
      const material = materials.get(mapKey) ?? { itemId: per.itemId, itemColourId: per.itemColourId, sources: [], parts: [], suppliers: new Set<string | null>(), reservedFor }
      const source: RequirementSource = {
        orderId: draft.line.orderId,
        orderNumber: draft.line.orderNumber,
        orderLineId: draft.line.orderLineId,
        lineSeq: draft.line.lineSeq,
        size: draft.size,
        pieces,
        made: draft.made,
        quantity: q(quantity),
        issued: q(issued.gt(quantity) ? quantity : issued),
        dueDate: draft.line.dueDate,
        workOrders: [...new Set(draft.openCells.map((cell) => cell.workOrderNumber))].sort(),
        ...(draft.line.sample ? { sample: draft.line.sample } : {}), // B-W2b-GB29 (G222)
      }
      material.sources.push(source)
      material.parts.push(...partsOf(draft, key, source))
      const item = items.get(per.itemId)
      for (const lineId of per.lineIds) material.suppliers.add(bomLineSupplier.get(lineId) ?? item?.defaultSupplierId ?? null)
      materials.set(mapKey, material)
    }
  }
  // B-W2b-306 (PLN-072): the purchase lines bought for one order line serve its own line only while it needs the material.
  const ownLines = new Set([...materials.values()].flatMap((material) => (material.reservedFor ? [`${materialKey(material.itemId, material.itemColourId)}|${material.reservedFor.orderLineId}`] : [])))
  const purchaseFor = input.orderSpecific?.purchaseFor ?? new Map<string, string>()
  const boughtFor = (line: PlanPurchase): string | null => {
    const orderLineId = purchaseFor.get(line.purchaseOrderLineId)
    return orderLineId && ownLines.has(`${materialKey(line.itemId, line.itemColourId)}|${orderLineId}`) ? orderLineId : null
  }

  // ---- netting and suggestion -----------------------------------------------------------------------------------------
  const lots = new Map(input.lots.map((lot) => [lot.id, lot]))
  // B-W2b-306 (PLN-072): a firm line pegged to an order line is carried into that order line's own line.
  const firmKey = (itemId: string, itemColourId: string | null, action: RequirementAction, orderLineId: string | null | undefined) => `${materialKey(itemId, itemColourId)}|${action}${orderLineId ? `|OL:${orderLineId}` : ''}`
  const firmOf = new Map<string, FirmSupply>()
  for (const firm of input.firmSupply ?? []) firmOf.set(firmKey(firm.itemId, firm.itemColourId, firm.action, firm.orderLineId), firm)
  const carriedFirms = new Set<FirmSupply>()
  const rows: (Omit<PlannedRequirement, 'seq'> & { readonly netting: Omit<RequirementNetting, 'seq' | 'itemId' | 'itemColourId'> })[] = []
  const pegOf = (itemId: string, itemColourId: string | null, parts: readonly DemandPart[], firm: FirmSupply | null, reservedFor: OrderSpecificLine | null = null) =>
    pegMaterial({
      itemColourId,
      parts,
      stock: input.stock.filter((entry) => entry.itemId === itemId),
      lotOf: (lotId) => lots.get(lotId),
      reservations: (input.reservations ?? []).filter((reservation) => reservation.itemId === itemId),
      // B-W2b-306 (PLN-072): an order-specific line counts the purchase lines bought for its order line; the others never do.
      purchases: input.purchases.filter((line) => line.itemId === itemId && line.itemColourId === itemColourId && boughtFor(line) === (reservedFor?.orderLineId ?? null)),
      firm,
      runDate: input.runDate,
      ...(reservedFor ? { ownOnly: true } : {}),
    })
  for (const material of materials.values()) {
    const item = items.get(material.itemId)
    if (!item) continue
    if (material.parts.every((part) => decimalOf(part.quantity).minus(decimalOf(part.issued)).lte(0))) continue
    const named = [...material.suppliers].filter((supplier): supplier is string => supplier !== null)
    let supplierId: string | null = named.length === 1 && !material.suppliers.has(null) ? named[0]! : (item.defaultSupplierId ?? named[0] ?? null)
    if (new Set(named).size > 1) {
      warn({ code: 'SEVERAL_SUPPLIERS', ...inWords(`${item.code}: the BOM lines name different suppliers; the plan suggests the material's default.`, `${item.code}: le righe della distinta hanno fornitori diversi; il piano propone quello predefinito del materiale.`), itemId: item.id })
      supplierId = item.defaultSupplierId ?? null
    }
    let action: RequirementAction = item.sourcing === 'MAKE' || (item.sourcing === 'MAKE_OR_BUY' && supplierId === null) ? 'MAKE' : 'BUY'
    if (action === 'MAKE') supplierId = null
    // The firm planned order the earlier run fixed for this material and action (B-W2a-22, PLN-075).
    // B-W2b-306 (PLN-072): a firm line kept for an order line that has no line of its own this run (its need ended, or its
    // order is not planned) is carried by every order's line, as before the peg.
    const firm =
      firmOf.get(firmKey(material.itemId, material.itemColourId, action, material.reservedFor?.orderLineId)) ??
      (material.reservedFor
        ? null
        : ((input.firmSupply ?? []).find((entry) => entry.orderLineId && !carriedFirms.has(entry) && entry.itemId === material.itemId && entry.itemColourId === material.itemColourId && entry.action === action && !ownLines.has(`${materialKey(entry.itemId, entry.itemColourId)}|${entry.orderLineId}`)) ?? null))
    if (firm) carriedFirms.add(firm)
    const netting = pegOf(material.itemId, material.itemColourId, material.parts, firm, material.reservedFor)
    const chosen = input.buying?.({ item, itemColourId: material.itemColourId, action, supplierId, quantity: netting.net }) ?? null
    if (chosen) {
      action = chosen.action
      supplierId = chosen.action === 'MAKE' ? null : chosen.supplierId
    }
    // B-W2b-318 (PLN-006): the item's lot sizing sizes the next order (./lot-sizing/lots); lot for lot: the whole net need.
    const lot = nextLotOf(input.lotSizing?.(item.id, material.itemColourId) ?? null, netting)
    const sized = lot === null ? chosen : (input.buying?.({ item, itemColourId: material.itemColourId, action, supplierId, quantity: lot }) ?? null)
    const computed = sized?.suggestion ?? suggestionFor(lot ?? netting.net, action, item.units, action === 'BUY' ? supplyRulesOf(item.id, supplierId) : NO_SUPPLY_RULES)
    // A carried firm planned order keeps its unit: the line's suggestion is said in it too (rounded up).
    const firmUom = firm ? (firm.uom as Uom) : null
    const suggestion =
      firmUom && firmUom !== computed.uom && baseFactor(firmUom, item.units) !== null
        ? { quantity: q(convert(computed.quantity, computed.uom, firmUom, item.units, UP)), uom: firmUom }
        : { quantity: computed.quantity, uom: computed.uom }
    rows.push({
      itemId: material.itemId,
      itemColourId: material.itemColourId,
      action,
      uom: item.units.baseUom,
      grossQuantity: netting.gross,
      usableStock: netting.usable,
      heldStock: netting.held,
      onOrder: netting.onOrder,
      netQuantity: netting.net,
      suggestedQuantity: suggestion.quantity,
      suggestedUom: suggestion.uom,
      needDate: netting.needDate,
      supplierId,
      sources: material.sources,
      // B-W2b-306 (PLN-072).
      ...(material.reservedFor ? { reservedFor: material.reservedFor } : {}),
      netting: { pegging: netting, carried: firm },
    })
  }
  // A firm planned order whose material (and action) no longer has any demand is carried all the same: nothing needs it.
  for (const firm of input.firmSupply ?? []) {
    if (carriedFirms.has(firm)) continue
    const item = items.get(firm.itemId)
    if (!item) continue
    const netting = pegOf(firm.itemId, firm.itemColourId, [], firm)
    rows.push({
      itemId: firm.itemId,
      itemColourId: firm.itemColourId,
      action: firm.action,
      uom: item.units.baseUom,
      grossQuantity: netting.gross,
      usableStock: netting.usable,
      heldStock: netting.held,
      onOrder: netting.onOrder,
      netQuantity: netting.net,
      suggestedQuantity: q(ZERO),
      suggestedUom: firm.uom as Uom,
      needDate: firm.date,
      supplierId: firm.action === 'BUY' ? firm.supplierId : null,
      sources: [],
      netting: { pegging: netting, carried: firm },
    })
  }
  const codeOf = (itemId: string) => items.get(itemId)?.code ?? ''
  rows.sort((a, b) =>
    a.action !== b.action
      ? a.action === 'BUY'
        ? -1
        : 1
      : codeOf(a.itemId) !== codeOf(b.itemId)
        ? codeOf(a.itemId) < codeOf(b.itemId)
          ? -1
          : 1
        : (a.itemColourId ?? '') < (b.itemColourId ?? '')
          ? -1
          : (a.itemColourId ?? '') > (b.itemColourId ?? '')
            ? 1
            : // B-W2b-306 (PLN-072): every order's line first, then the order-specific ones by order line.
              (a.reservedFor ? 1 : 0) - (b.reservedFor ? 1 : 0) || ((a.reservedFor?.orderLineId ?? '') < (b.reservedFor?.orderLineId ?? '') ? -1 : (a.reservedFor?.orderLineId ?? '') > (b.reservedFor?.orderLineId ?? '') ? 1 : 0),
  )
  const requirements = rows.map(({ netting: _netting, ...row }, index) => ({ seq: index + 1, ...row }))
  const netting = rows.map((row, index) => ({ seq: index + 1, itemId: row.itemId, itemColourId: row.itemColourId, ...row.netting }))
  return { orderLines: planned, requirements, warnings, netting, uncounted: [...uncounted.values()] }
}
