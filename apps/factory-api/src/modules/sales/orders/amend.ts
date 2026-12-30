import { lineWordsMoved } from '../../../platform/portal/product-name'
import { secondAnswersFirst, yesOnNewSumInCommand } from '../order-price/after-yes'
import type { Prisma } from '@nexus/factory-db'
import { hasNoSku } from '../../product/styles/skus'
import { asksToChangeStyles, customSizesFor, type OrderLineSizes } from '../line-checks/target-overrides' // owr-s4-ov4b (A20), s2-lines-tabs
import { piecesKept } from '@nexus/factory-domain/sales/orders/orders'
import { piecesToFollow } from '@nexus/factory-domain/sales/orders/sizes-to-follow'
import { noteWithoutSizeAsked, noteWithSizeAsked, sizeAskedIn, sizeWordsStay, type CustomSizeRow } from '@nexus/factory-domain/sales/other-products/custom-size' // s2-lines-tabs
import { said, saidAlways, inWords, ConflictError, InvalidStateError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors' // B-CP-024: + ConflictError; B-OL-033: NotFoundError moved to ./pricing.ts
import { newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { asMoney, markMoney } from '@nexus/factory-domain/money/marked'
import { isToMeasureOnly, TO_MEASURE_SIZE } from '@nexus/factory-domain/product/styles/to-measure'
import { amendmentDiff, amendmentProblems, amendStateProblem, amendStateSaid, amountMoves, changeOfMoney, customerAsked, leftOutOf, nextRevision, snapshotOf, stillToAccept, totalGoesUp, type AmendableLine, type AmendLineInput, type AmendmentDiff, type LineChange, type LineChangeKind, type OrderSnapshot, type SnapshotHeader, type SnapshotLine } from '@nexus/factory-domain/sales/amendments/amendments' // B-OL-005: + amountMoves, customerAsked, totalGoesUp
import type { QuietLineKey } from '@nexus/factory-domain/threads/quiet-lines'
import { writeQuietLine } from '../../../platform/threads/quiet-lines' // owb-of-f1a (S1's ask, po2.3): the office Lines save's quiet lines
import { reasonHandedOn, reasonOr } from '@nexus/factory-domain/sales/amendments/reasons' // B-OL-004
import { ORDERS_FREEZE_OVERRIDE, ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { isGoodsLine, isIssueList, MAX_TEXT, priceBasisOf, priceText, sizeGrid, type SizeRow } from '@nexus/factory-domain/sales/quotes/quotes'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { lockOrderLines } from '../../production/work-orders/store'
import { movedLabelsDue } from '../../shipping/mark-values/store'
import { shipmentsOfOrderWhere } from '../../shipping/shipments/orders-of'
import type { SheetCache } from '../quotes/pricing'
import { storedVat, treatmentOfStored } from '../quotes/store'
import { mayOn, officeContextOf } from './access' // owr-s2-9: + mayOn (G2's button state)
import { askAcceptanceStateOf } from './acceptance-state' // owr-s2-9 G2 (the leaf: never the command)
import { officeOrder, recordAfter } from './moves'
import { newLineDraft, stillToFollow, orderPriceChain, priceLines, scaledCost, snapshotLine, type LineDraft, type PricedLines } from './pricing' // B-OL-033: + orderPriceChain
import { lockStepRequests, remakeScheduleInCommand } from './schedule'
import { asDay, dayOrNull, lockOrder, readOrder, readOrderFacts, type LineRecord, type OrderFacts, type OrderRow, type Reader } from './store'
import type { OrderView } from './views'
// B-W2b-303 (SO1:02): the line rules on an amendment's lines.
import { amendedLineProblems } from '../orders-depth/line-rules'
// B-W2b-309 (SAL-218, SAL-219, SAL-221, SAL-190, SAL-306): the freeze rules, the priced change, its extra deposit (B-OP-010: no yes).
import type { TypedPrices } from '@nexus/factory-domain/sales/order-price/typed'
import { typedPricesOf } from '../order-price/with-vat'
import { feeMinorOf, type PricedInput } from '@nexus/factory-domain/sales/order-changes/priced' // B-OL-005: + feeMinorOf
import { afterAmendment, amendmentExtras, beforeAmendmentWrites, type ChangeOptions } from '../order-changes/apply'
import { previewFrozen } from '../order-changes/freeze'
import { can } from '@nexus/factory-domain/core/permissions' // owr-ov-b2 (B45)
import { actorOf, type OfficeContext } from '../../../core/context' // owr-ov-b2 (B45)
import { MONEY_CHANGE_COLUMNS, reasonFor } from '../../../platform/audit/money-changes'
import { readsPriceWords } from './money-waits'
// B-W2b-374 (XF3:02): a new line's options.
import { entryOptionsAudit, planEntryOptions, writeEntryOptions, type EntryOptions } from './lines/options-entry'
// owr-s4-1 (step 1.3): the ONE price function prices a new line (the agreed price of its product + leather before the list).
import { agreedOrListPrices, leathersOfPicks, orderLineLeathers } from '../../pricing/agreed-or-list'
// B-SA-042 (P6', R1): an amendment under what work orders make proposes the gap to them in its command; extra pieces need an outcome.
import { chargeFeeOf, extraOf as extraOfPlanned, type ExtraOutcome, type ExtraPieces, type PlannedChange, type PricedSize, type WorkCell } from '@nexus/factory-domain/order-apply/rules'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import { proposeGapsInCommand, type GapLine } from '../../production/work-order-changes/propose'
// B-OP-013 (order page plan N2): the previews say what the work orders will do, read as the command reads it.
import { plannedChangesOf, workOrderPreviewOf } from './work-order-plan'
// B-OP-014 (order page plan N1), R6: a line left out is closed in the same command (as a close of lines), never deleted.
import { closeShortPlan } from '@nexus/factory-domain/sales/orders/daily'
// s2-lines-tabs (plan item 8; review 17): a line's own words and address beside the amendment; a line with an open ask is a warning.
import { openAskCheck, planLineDetails, writeLineDetails, type LineDetailsBody, type PlannedDetails } from './line-details'
import { samePrice } from '@nexus/factory-domain/pricing/agreed' // s2-lines-tabs: a price typed on the Lines tab
import { reducesDoneInCommand, shortLinesOf } from './close-lines'
// B-OP-012 (order page plan N2, D1): the work orders follow the amendment in its command where the person may.
import { withAutoApply, type AutoApply, type FollowedWorkOrders } from '../../production/work-order-changes/auto'
// B-OP-015 (order page plan N1): the delivery address changes with the amendment, by the rule of an accepted request's.
import { moveShipTo, shipToProblem } from '../change-requests/office'
// B-CP-024 (customer page plan C3; review G5): a line a split moved whole leaves no customer's price behind.
import { removeBrandPricesOfLines } from '../brand-prices/store'
import type { CheckResult, OverrideInput } from '@nexus/factory-domain/core/overrides' // owr-ov-b2 (B45); owr-ov-a5 (A40): + CheckResult
import { passChecks, passPlanOverrides, planRefusal } from '../../../platform/overrides/overrides' // owr-s4-ov4c (A19)
import { PRICE_TO_FOLLOW } from './pricing' // owr-s4-ov4c (A19)
import { eachToMeasureApart } from './amendments/to-measure'
import { keptCount, keptPieces } from './amendments/sizes-to-follow' // owr-s2-ov2b (BLOCKS A11, A13): a line whose sizes follow keeps its count
import { companyDay } from '../../../core/zones'

/**
 * Order amendments (B-W2a-30; SAL-209, SAL-217; the design's "Amend order" → "Review amendment" → Changes tab). A
 * confirmed order's lines change only here (W1's promise change writes only dates): ONE command on the order
 * (orders.manage; a reason, B-OL-004: else the automatic words) —
 *
 *   1. the lines' work-order locks (no work order is made for them meanwhile), the money locks of the open
 *      before-shipping steps' deposit requests (B-W2a-F2), then the order's row FOR UPDATE at the version read;
 *      CONFIRMED, IN_PRODUCTION or READY (the …_sales_guards triggers say so too);
 *   2. the order as it is (the snapshot before: header and lines with sizes and prices, never a cost), the lines as they
 *      will be (factory-domain sales/amendments `amendmentProblems`: never under what work orders make; a new line's
 *      style, colourway, sizes and list price as for a quote line), priced again on the order's basis and VAT (an
 *      existing line keeps its cost per piece, a new one is costed from today's sheet);
 *   3. the lines written (R6, B-OP-014: a line left out is TAKEN OUT — closed, never deleted, its gap proposed to the work
 *      orders that make it — and comes back with "Put it back", Reopen lines; only a split's line that moved whole to its
 *      new order, `leftOutMoved`, is gone from here), the order's totals, reapprovalNeededAt when the customer is
 *      asked (B-OL-005: the office's tick, else a total that goes up; the re-acceptance link, SAL-190), the SalesOrderAmendment with the next revision
 *      and both snapshots (append-only), the OPEN payment steps made again for the new total, an audit row and
 *      sales_order.amended.
 *
 * The preview runs steps 1–2 without writing and answers the review dialog: lines old → new by size, the money change,
 * whether the amount moves (B-OL-005: `amountChanges`; which way, `totalUp`, with the price grain only), and the problems in words.
 * B-OL-020: with no lines sent every goods line is kept as it is (the order's own fields alone).
 */

const blankToNull = (value: string | null | undefined): string | null => (value === undefined || value === null || value.trim() === '' ? null : value.trim())

export interface AmendBody {
  readonly version?: number | undefined
  readonly reason?: string | undefined
  readonly customerRef?: string | null | undefined
  readonly requestedDate?: BusinessDate | null | undefined
  /** B-OL-020 (order lines plan D7): left out — every goods line as it is (the order's fields alone: its PO, its delivery address). */
  readonly lines?: readonly AmendLineInput[] | undefined
  /** B-OL-005 (order lines plan D3): ask the customer to accept the new order again; left out: only when the total goes up. */
  readonly askCustomer?: boolean | undefined
  /** B-SA-042 (R1): what happens to pieces already cut beyond the new figures (CHARGE · LEFTOVER · SCRAP); required when there are some. */
  readonly extraOutcome?: ExtraOutcome | null | undefined
  /** B-OP-015: a new delivery address (an ACTIVE one of the order's customer); none: the order's own stays. */
  readonly shipToAddressId?: string | null | undefined
  /** owr-ov-b2 (BLOCKS B45; the override kit): "Change anyway" past a freeze rule's lock for good (FROZEN), with a reason. */
  readonly override?: OverrideInput | undefined
  /**
   * owr-s4-2 (S4, lead 68's yes: price parts of orders/**): where a kept line's new price came from — the office's price typed on the
   * Prices sheet (HAND, with the agreed price it knew) or "Back to the agreed price" (AGREED). Only the pricing module passes it (never
   * an HTTP body: the amendment routes' contracts refuse unknown keys); a line it names is written with these two columns.
   */
  readonly linePrices?: Readonly<Record<string, { readonly priceSource: 'AGREED' | 'HAND'; readonly agreedUnitPrice: string | null }>> | undefined
  /**
   * owr-s2-9b G3 (walk 42 "Add a charge"; ./add-charge.ts only — never an HTTP body: the amendment routes' contracts refuse unknown
   * keys): a new charge line (kind FEE, fee kind CHARGE) of `label` at `amount` (net on the order's basis, major units), priced with
   * the order's VAT, one piece, named on the order's first goods line's product (a fee line names a product; its words are the label).
   */
  readonly charge?: { readonly label: string; readonly amount: string } | undefined
  /**
   * owr-s2-ov2b (BLOCKS A11, A13; ../orders-depth/split.ts only — never an HTTP body: the amendment routes' contracts refuse unknown
   * keys): a line whose sizes are still to follow, some of its sizes split off to a new order — the pieces it keeps here (its sizes left
   * and every piece still to follow); `noSizes`: every known size moved (the line keeps only its pieces to follow, no size row).
   */
  readonly keptCounts?: Readonly<Record<string, { readonly pieces: number; readonly noSizes: boolean }>> | undefined
  /** s2-lines-tabs (session 2 PR 3, plan item 8): the customer's note, the material in words and the own address of lines (./line-details.ts). */
  readonly lineDetails?: readonly LineDetailsBody[] | undefined
}

/** owr-s2-9b G3: the words of an order with no goods line (a charge names the order's first product). */
export const CHARGE_NEEDS_A_LINE = saidAlways('An order with no lines takes no charge: add a line first.', 'Un ordine senza righe non prende un costo aggiuntivo: prima aggiungi una riga.')
/** owr-s2-9b G3: the new charge's id in a plan (before it is written). */
const CHARGE_PLACEHOLDER = '00000000-0000-4000-8000-0000c4a26e00'

/** The plan's words when nothing changes. */
const NOTHING_CHANGES = saidAlways('Nothing changes: the order already looks like this.', 'Non cambia niente: l’ordine è già così.')
/** B-OP-015: the plan says only that nothing changes — with a new delivery address, the address is the whole change (no amendment). */
const onlyTheAddress = (plan: AmendmentPlan | Issue[]): boolean => isIssueList(plan) && plan.length === 1 && plan[0]!.message === NOTHING_CHANGES

const priceOf = (value: { toString(): string } | null): string | null => (value === null ? null : priceText(value.toString()))

/** A new line's id in a plan (before it is written): the applied snapshot names the id it got. */
const placeholderId = (index: number): string => `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`

// ── B-SA-042: the gap an amendment leaves on the order's work orders, read from its plan (before anything is written) ──
/**
 * The lines after the amendment as the gap reads them (a line closed short does not change through an amendment). B-OP-014: one
 * the amendment closes short (`closing`, with what shipped of it per size) wants what shipped of it, as a close of lines reads it.
 */
function gapLinesAfter(after: OrderSnapshot, stored: readonly LineRecord[], closing: ReadonlyMap<string, AmendmentPlan['closing'][number]['shipped']> = new Map()): GapLine[] {
  return after.lines.flatMap((line) => {
    if (line.kind !== 'SIZE_GRID' && line.kind !== 'MADE_TO_MEASURE') return []
    if (line.closedShortQuantity !== null && !closing.has(line.id)) return []
    const own = stored.find((entry) => entry.id === line.id)
    const unit = line.kind === 'MADE_TO_MEASURE'
    const shipped = closing.get(line.id)
    if (shipped) return [{ id: line.id, styleId: line.styleId, siteId: own?.siteId ?? null, madeToMeasure: unit, sizes: new Map(line.sizes.map((size) => [size.size, shipped.find((entry) => entry.size === size.size)?.quantity ?? 0])) }]
    if (unit && !own?.baseSize) return [] // its one piece stays, whatever its size is called (production/work-order-changes)
    const sizes = new Map<string, number>(unit ? [[own!.baseSize!, 1]] : line.sizes.map((size) => [size.size, size.quantity]))
    return [{ id: line.id, styleId: line.styleId, siteId: own?.siteId ?? null, madeToMeasure: unit, sizes }]
  })
}

/** The sizes of the snapshot's lines (before the amendment), by line. */
const sizesOf = (snapshot: OrderSnapshot): Map<string, Map<string, number>> => new Map(snapshot.lines.map((line) => [line.id, new Map(line.sizes.map((size) => [size.size, size.quantity]))]))

/** Each size's unit price after the amendment (its own, else the line's): what CHARGE asks for an extra piece, without VAT as every change fee: its invoice puts it on top. */
const pricesOf = (after: OrderSnapshot, prices: TypedPrices): PricedSize[] => after.lines.flatMap((line) => line.sizes.map((size) => ({ lineId: line.id, size: size.size, unitPrice: prices.shown(size.unitPrice ?? line.unitPrice) })))

const pricesTypedOn = (db: Reader, order: Pick<OrderRow, 'id' | 'taxMode'>): Promise<TypedPrices> => typedPricesOf(db, { id: order.id, withVat: priceBasisOf(order.taxMode) === 'GROSS' })

/** The extra pieces an amendment's plan would leave (cut beyond the new figures), with the order's work orders as they are. */
export async function plannedExtra(db: Reader, tenantId: string, order: Pick<OrderRow, 'id' | 'status'>, plan: Pick<AmendmentPlan, 'before' | 'after' | 'diff' | 'closing'>, stored: readonly LineRecord[]): Promise<ExtraPieces[]> {
  return extraOfPlanned((await plannedGap(db, tenantId, order, plan, stored)).changes)
}

/**
 * B-SA-045: the work-order changes an amendment's plan would propose (the apply plan shows them before Accept), with the order's
 * work orders as they are; `closing` replaces the plan's own line of the same id (a colourway change's old line, closed short after).
 * B-OP-013: read as the command proposes them — the lines the amendment changes (the diff's), the waiting changes they replace with
 * theirs (./work-order-plan.ts plannedChangesOf) — and with the cells read (what is cut), for the plan rows.
 */
export async function plannedGap(db: Reader, tenantId: string, order: Pick<OrderRow, 'id' | 'status'>, plan: Pick<AmendmentPlan, 'before' | 'after' | 'diff' | 'closing'>, stored: readonly LineRecord[], closing: readonly GapLine[] = []): Promise<{ changes: PlannedChange[]; cells: WorkCell[] }> {
  const replaced = new Set(closing.map((line) => line.id))
  const changed = new Set(plan.diff.lines.map((line) => line.lineId))
  const lines = [...gapLinesAfter(plan.after, stored, new Map(plan.closing.map((line) => [line.id, line.shipped]))).filter((line) => changed.has(line.id) && !replaced.has(line.id)), ...closing]
  return plannedChangesOf(db, tenantId, order, lines, sizesOf(plan.before))
}

/** A fee in major units plus another (either may be absent), 2 places. */
const addFee = (a: string | null | undefined, b: string): string => (a ? new Dec(a).plus(b).toFixed(2) : b)
// ── end B-SA-042 ──

function headerOf(order: OrderRow, money: { netAmount: number; vatAmount: number; grossAmount: number }, change: { customerRef?: string | null; requestedDate?: string | null } = {}): SnapshotHeader {
  return {
    customerRef: change.customerRef !== undefined ? change.customerRef : order.customerRef,
    requestedDate: change.requestedDate !== undefined ? change.requestedDate : dayOrNull(order.requestedDate),
    promiseDate: dayOrNull(order.promiseDate),
    paymentTerms: order.paymentTerms,
    currency: order.currency,
    taxMode: order.taxMode,
    netAmount: money.netAmount,
    vatAmount: money.vatAmount,
    grossAmount: money.grossAmount,
  }
}

const lineSnapshot = (line: LineRecord): SnapshotLine => ({
  id: line.id,
  seq: line.seq,
  kind: line.kind,
  styleId: line.styleId,
  colourwayId: line.colourwayId,
  description: line.description,
  note: line.note,
  quantity: line.quantity,
  unitPrice: priceText(line.unitPrice.toString()),
  ...(line.priceToFollow ? { priceToFollow: true as const } : {}),
  netAmount: line.netAmount,
  vatRatePct: line.vatRatePct?.toFixed(2) ?? null,
  vatAmount: line.vatAmount,
  closedShortQuantity: line.closedShortQuantity,
  sizes: line.sizes.map((size) => ({ size: size.size, quantity: size.quantity, unitPrice: priceOf(size.unitPrice) })),
})

// ── B-CP-024 (customer page plan C3; review G5) ──
/** The words of a line the customer's price still holds (a price given between the plan and the delete). */
export const LINE_HAS_BRAND_PRICE = (seq: number | null): string => said(`${seq === null ? 'This line' : `Line ${seq}`} has the customer's price: it was given while the line was being moved. Read the order again, then split it.`, `${seq === null ? 'Questa riga' : `La riga ${seq}`} ha il prezzo del cliente: è arrivato mentre la spostavi. Rileggi l’ordine, poi dividilo.`)

// B-OF-031 (order files tab): the words of a line a file ask lands on (an ask is never deleted, so the line stays).
export const LINE_HAS_FILE_ASK = (seq: number | null): string => said(`${seq === null ? 'This line' : `Line ${seq}`} has a file ask: it stays on this order.`, `${seq === null ? 'Questa riga' : `La riga ${seq}`} ha una richiesta di file: resta su questo ordine.`)

/** A line deleted; the customer's price that still holds it (the foreign key is Restrict) is a 409 in words, never a 500. */
async function deleteLine(tx: CommandTools['tx'], lineId: string, seq: number | null): Promise<void> {
  try {
    await tx.salesOrderLine.delete({ where: { id: lineId }, select: { id: true } })
  } catch (error) {
    const found = error as { code?: unknown; message?: unknown; meta?: unknown } | null
    if (found?.code === 'P2003' && `${String(found.message)} ${JSON.stringify(found.meta ?? {})}`.includes('OrderBrandPrice')) throw new ConflictError(LINE_HAS_BRAND_PRICE(seq))
    // B-OF-031 (order files tab): a file ask that lands on the line holds it too (FileAsk's key is Restrict): a backstop of the plan's
    // own refusal (referencesOf below), for an ask made between the plan and the delete.
    if (found?.code === 'P2003' && `${String(found.message)} ${JSON.stringify(found.meta ?? {})}`.includes('FileAsk')) throw new ConflictError(LINE_HAS_FILE_ASK(seq))
    throw error
  }
}
// ── end B-CP-024 ──

/** What refers to each line, by line (a split moves none of these whole: the database keeps the reference). */
async function referencesOf(db: Reader, lineIds: readonly string[]): Promise<Map<string, string[]>> {
  const found = new Map<string, string[]>()
  if (lineIds.length === 0) return found
  const note = (lineId: string | null, what: string) => {
    if (lineId === null) return
    const list = found.get(lineId) ?? []
    if (!list.includes(what)) list.push(what)
    found.set(lineId, list)
  }
  const where = { salesOrderLineId: { in: [...lineIds] } }
  for (const row of await db.workOrderSize.findMany({ where, select: { salesOrderLineId: true } })) note(row.salesOrderLineId, 'a work order')
  for (const row of await db.reservation.findMany({ where, select: { salesOrderLineId: true } })) note(row.salesOrderLineId, 'a reservation')
  for (const row of await db.requirementPegging.findMany({ where, select: { salesOrderLineId: true }, distinct: ['salesOrderLineId'] })) note(row.salesOrderLineId, 'a planning run')
  for (const row of await db.shipmentLine.findMany({ where, select: { salesOrderLineId: true } })) note(row.salesOrderLineId, 'a shipment')
  for (const row of await db.invoiceLine.findMany({ where, select: { salesOrderLineId: true } })) note(row.salesOrderLineId, 'an invoice')
  for (const row of await db.returnLine.findMany({ where, select: { salesOrderLineId: true } })) note(row.salesOrderLineId, 'a return')
  // B-W2b-183: a customer's change or cancel request names the line (OrderChangeRequestLine keeps it).
  for (const row of await db.orderChangeRequestLine.findMany({ where: { orderLineId: { in: [...lineIds] } }, select: { orderLineId: true } })) note(row.orderLineId, "a customer's change request")
  // B-W2b-317 (PLN-173): a line promised is kept with its promise history (append-only PromiseRecord rows refer to it).
  for (const row of await db.promiseRecord.findMany({ where, select: { salesOrderLineId: true }, distinct: ['salesOrderLineId'] })) note(row.salesOrderLineId, 'its promise history')
  // B-OF-031 (order files tab): a file ask that lands on the line (any state: an ask is never deleted, FileAsk's key is Restrict).
  for (const row of await db.fileAsk.findMany({ where, select: { salesOrderLineId: true }, distinct: ['salesOrderLineId'] })) note(row.salesOrderLineId, 'a file ask')
  return found
}

export interface AmendmentPlan {
  readonly before: OrderSnapshot
  readonly after: OrderSnapshot
  readonly diff: AmendmentDiff
  readonly priced: PricedLines
  /** A split's lines moved whole (gone from this order); the new lines' drafts in `priced` have id null. */
  readonly removed: readonly string[]
  /** B-OP-014, R6: the lines left out: closed (what is left of each), never deleted; kept in `priced`. */
  readonly closing: readonly { readonly id: string; readonly seq: number; readonly closedShortQuantity: number; readonly shipped: readonly { readonly size: string; readonly quantity: number }[] }[]
  readonly header: { readonly customerRef: string | null; readonly requestedDate: BusinessDate | null }
  /** B-W2b-374 (XF3:02): the new lines' options by seq (already in their price), written with the lines. */
  readonly options?: ReadonlyMap<number, EntryOptions>
  /**
   * owr-ov-a5 (BLOCKS A40; the override kit): lines whose colour (LINE_OTHER_COLOURWAY) or product (LINE_OTHER_PRODUCT) changes in
   * place before print — passed with the person's reason in the ONE pass of the amendment (order-changes/apply.ts beforeAmendmentWrites).
   */
  readonly checks?: readonly CheckResult[]
  /** owr-s2-9b G3: the new charge line as it will be written (kind FEE, fee kind CHARGE); null: none. */
  readonly charge?: {
    readonly seq: number
    readonly label: string
    readonly unitPrice: string
    readonly styleId: string
    readonly colourwayId: string
    readonly quantity: number
    readonly netAmount: number
    readonly vatAmount: number
    readonly vatRatePct: string | null
    readonly vatNature: string | null
  } | null
}

/** B-OP-014, R6: how an amendment treats a line left out — closed (taken out), never deleted. */
export interface PlanOptions {
  /** A split only (../orders-depth/split.ts): the lines left out moved whole to a new order — removed here, refused while something refers to one. */
  readonly leftOutMoved?: boolean
  /** A put-back of the change that closed these lines short: they read open again (reopened in the same command). */
  readonly reopen?: ReadonlySet<string>
  /** owr-ov-a5 (BLOCKS A40): the office's own amendment — a kept line's colour or product may change in place before print. */
  readonly restyle?: boolean
  /** s2-lines-tabs: false — a person who may not manage the styles: a size the product does not have is asked as a custom size of its line. */
  readonly managesStyles?: boolean | undefined
  /** A change put back: its lines go back to what they were, whatever a new change may not type. */
  readonly putBack?: boolean | undefined
}

/** A stop that several new lines share (a row of several people is a line each) is said once. */
const once = (issues: readonly Issue[]): Issue[] => [...new Map(issues.map((issue) => [`${issue.path}|${issue.message}`, issue])).values()]

/**
 * The amendment as it would be applied, read in `db` (the command's transaction, or a client for the preview), the
 * order at `status`. Returns the plan or the problems (the API's own checks after the domain's).
 */
export async function planAmendment(db: Reader, order: OrderRow, status: OrderRow['status'], facts: OrderFacts, asked: AmendBody, now: Date, /* B-OP-014 */ planOptions: PlanOptions = {}): Promise<AmendmentPlan | Issue[]> {
  const body = planOptions.putBack === true ? asked : eachToMeasureApart(asked)
  const stateProblem = amendStateSaid(status)
  if (stateProblem) return [{ path: 'body', ...stateProblem }]
  const lines = facts.lines.filter(isGoodsLine)
  // B-OL-012 (order lines plan O12): a charge (fee) line no longer blocks the order. It is never named nor left out (it is no goods
  // line), never written: it stays as stored, in both snapshots unchanged, and still counts in the totals (a fixed row of the pricing).
  const fees = facts.lines.filter((line) => line.kind === 'FEE')
  // B-W2b-368 (XF1:01): an order with a made-to-measure unit is amended too; the unit is kept as it was sold (./amendments/mtm).
  const inWorkOrders = new Map<string, Map<string, number>>()
  for (const row of facts.progress.rows) {
    if (row.inWorkOrders === 0) continue
    const map = inWorkOrders.get(row.lineId) ?? new Map<string, number>()
    map.set(row.size ?? '', row.inWorkOrders)
    inWorkOrders.set(row.lineId, map)
  }
  const reopen = planOptions.reopen ?? new Set<string>()
  const current: AmendableLine[] = lines.map((line) => ({ id: line.id, seq: line.seq, kind: line.kind, closedShort: line.closedShortQuantity !== null && !reopen.has(line.id), sizes: line.sizes.map(({ size, quantity }) => ({ size, quantity })), inWorkOrders: inWorkOrders.get(line.id) ?? new Map() }))
  // B-OL-020 (order lines plan D7): no lines sent — every goods line is kept as it is (only the order's own fields change).
  const sent: readonly AmendLineInput[] = body.lines ?? lines.map((line) => ({ id: line.id }))
  const issues = amendmentProblems({ status, reason: body.reason, lines: sent, current, restyle: planOptions.restyle === true /* owr-ov-a5 (A40) */, putBack: planOptions.putBack })
  // owr-ov-a5 (BLOCKS A40): the kept lines named with another style or colourway (the office's own amendment): their target.
  const restyles = new Map<string, { readonly styleId: string; readonly colourwayId: string; readonly product: boolean }>()
  for (const input of planOptions.restyle === true ? sent : []) {
    const line = input.id === undefined || (input.styleId === undefined && input.colourwayId === undefined) ? undefined : lines.find((entry) => entry.id === input.id)
    if (!line) continue
    const styleId = input.styleId ?? line.styleId
    const colourwayId = input.colourwayId ?? line.colourwayId
    if (styleId !== line.styleId || colourwayId !== line.colourwayId) restyles.set(line.id, { styleId, colourwayId, product: styleId !== line.styleId })
  }
  if (body.customerRef !== undefined && body.customerRef !== null && body.customerRef.trim().length > MAX_TEXT.customerRef) issues.push({ path: 'body/customerRef', ...inWords(`At most ${MAX_TEXT.customerRef} characters.`, `Al massimo ${MAX_TEXT.customerRef} caratteri.`) })
  // B-OL-015 (order lines plan §2): checked only when it changes — the order's own requested date, passed since, never blocks a change.
  if (body.requestedDate !== undefined && body.requestedDate !== null && body.requestedDate !== dayOrNull(order.requestedDate) && body.requestedDate < await companyDay(db, order.companyId, now)) issues.push({ path: 'body/requestedDate', ...inWords('A requested date is today or later.', 'La data richiesta è oggi o più avanti.') })
  if (issues.length > 0) return once(issues)

  // B-OP-014, R6: every line left out is closed, work orders make it or not; only a split's moved lines leave this order.
  const leftOut = leftOutOf({ lines: sent, current })
  const removed = planOptions.leftOutMoved ? leftOut : []
  const close = planOptions.leftOutMoved ? [] : leftOut
  const references = await referencesOf(db, removed)
  for (const lineId of removed) {
    const what = references.get(lineId)
    if (what) issues.push({ path: 'body/lines', ...inWords(`Line ${lines.find((line) => line.id === lineId)!.seq} is referred to by ${what.join(', ')}: it cannot move to another order whole.`, `La riga ${lines.find((line) => line.id === lineId)!.seq} è legata ad altre cose (${what.join(', ')}): non può passare tutta a un altro ordine.`) })
  }
  // What is left of each line closed short (nothing has shipped in the states an amendment takes): the close's own plan.
  let closing: AmendmentPlan['closing'] = []
  if (close.length > 0) {
    // s2-lines-tabs (R6): the change's new lines stay on the order, so its last old line may be taken out for a new one (as it was deleted before).
    const added = sent.flatMap((line, index) => (line.id === undefined ? [{ id: `new:${index}`, seq: 0, quantity: 1, shipped: 0, closedShort: false }] : []))
    const closePlan = closeShortPlan(status, [...shortLinesOf(facts), ...added], close)
    if (Array.isArray(closePlan)) issues.push(...closePlan.map((issue) => ({ path: 'body/lines', message: issue.message })))
    else closing = closePlan.close.map((line) => ({ id: line.id, seq: line.seq, closedShortQuantity: line.closedShortQuantity, shipped: facts.progress.rows.flatMap((row) => (row.lineId === line.id && row.size !== null && row.shipped > 0 ? [{ size: row.size, quantity: row.shipped }] : [])) }))
  }

  const newStyles = [...new Set([...sent.flatMap((line) => (line.id === undefined && line.styleId ? [line.styleId] : [])), /* owr-ov-a5 (A40) */ ...[...restyles.values()].map((target) => target.styleId)])]
  // B-OL-033: the order's price chain, read as the style search for the order reads it (./pricing.ts orderPriceChain).
  const { party, chain } = await orderPriceChain(db, order, now, newStyles)
  const cache: SheetCache = new Map()
  const byId = new Map(lines.map((line) => [line.id, line]))
  let nextSeq = Math.max(0, ...lines.map((line) => line.seq)) + 10
  const drafts: LineDraft[] = []
  /** Lines that keep their product, their colour and every piece: only their price or their words move. */
  const sameGoods = new Set<string>()
  const restyled: Restyled[] = [] // owr-ov-a5 (A40)
  // B-W2b-374 (XF3:02): a new line's options, checked and added to its price (written with the line).
  const options = new Map<number, EntryOptions>()
  const vat = lines[0] ? storedVat(treatmentOfStored(lines[0])) : null
  const optionsCtx = { companyId: order.companyId, currency: order.currency, basis: priceBasisOf(order.taxMode), vatRatePct: vat && vat.vatNature === null ? vat.vatRatePct : null }
  // B-OP-014, R6: a line left out stays on the order, closed, with its sizes and its price; the change takes it out of the money
  // (`takenOut`), as the line deleted before R6. One taken out by an earlier change stays out until it is put back.
  const closingIds = new Set(closing.map((line) => line.id))
  const inputs: readonly AmendLineInput[] = [...sent, ...closing.map((line) => ({ id: line.id }))]
  // owr-s4-1 (step 1.3; R16 a, R19 a): the ONE price function for the NEW lines — the agreed (or offered) price of each one's product +
  // leather at the step of ALL pieces of that key on the order after the change (the kept lines' pieces count; their own prices never
  // move: a confirmed line is repriced only by a typed change). The order's chain above stays the fallback.
  const fresh = inputs.flatMap((input, index) => (input.id === undefined && input.styleId && input.colourwayId ? [{ input, index }] : []))
  const keptLines = sent.flatMap((input) => {
    const line = input.id === undefined ? undefined : byId.get(input.id)
    return line && !(line.closedShortQuantity !== null && !reopen.has(line.id)) ? [{ input, line }] : []
  })
  const freshLeathers = await leathersOfPicks(db, fresh.map(({ input }) => ({ styleId: input.styleId!, picks: input.options })))
  const keptLeathers = fresh.length === 0 && restyles.size === 0 ? new Map<string, string | null>() : await orderLineLeathers(db, keptLines.map(({ line }) => line.id))
  const piecesOf = (sizes: readonly { readonly quantity: number }[]): number => sizes.reduce((total, size) => total + size.quantity, 0)
  const agreed: Awaited<ReturnType<typeof agreedOrListPrices>> =
    fresh.length === 0 && restyles.size === 0 /* owr-ov-a5 (A40): a line changed in place is priced as a new one */
      ? new Map()
      : await agreedOrListPrices(db, {
          companyId: order.companyId,
          partyId: order.partyId,
          day: await companyDay(db, order.companyId, now),
          chain: chain.levels,
          lines: [
            ...fresh.map(({ input, index }, place) => ({ id: `new:${index}`, styleId: input.styleId!, colourwayId: input.colourwayId!, materialValueId: freshLeathers[place] ?? null, pieces: piecesOf(input.sizes ?? []) })),
            ...keptLines.map(({ input, line }) => ({ id: `kept:${line.id}`, styleId: restyles.get(line.id)?.styleId ?? line.styleId, colourwayId: restyles.get(line.id)?.colourwayId ?? line.colourwayId, materialValueId: keptLeathers.get(line.id) ?? null, pieces: keptPieces(line, input.sizes ?? line.sizes) /* owr-s2-ov2b: its count */ })),
          ],
        })
  const leatherOfFresh = new Map(fresh.map(({ index }, place) => [index, freshLeathers[place] ?? null]))
  const replaced = inputs.flatMap((input) => (input.comesFrom === undefined ? [] : [input.comesFrom]))
  const pricedFrom = new Map((replaced.length === 0 ? [] : await db.salesOrderLine.findMany({ where: { id: { in: replaced }, orderId: order.id }, select: { id: true, priceToFollow: true, priceSource: true, agreedUnitPrice: true } })).map((row) => [row.id, row]))
  for (const [index, input] of inputs.entries()) {
    const at = `body/lines/${index}`
    if (input.id === undefined) {
      // It takes the place of a line of this order: its price stays what it was, also "still to come".
      const from = input.comesFrom === undefined ? undefined : pricedFrom.get(input.comesFrom)
      const made = await newLineDraft(db, { companyId: order.companyId, language: order.language, taxMode: order.taxMode, party, chain, cache, now, override: body.override /* owr-s4-ov4c (A19) */, managesStyles: planOptions.managesStyles }, { styleId: input.styleId!, colourwayId: input.colourwayId!, sizes: input.sizes ?? [], unitPrice: from?.priceToFollow ? '0' : input.unitPrice, description: input.description, note: input.note, ...(input.madeToMeasure === true ? { madeToMeasure: true } : {}) /* FR-2 (R2 #14) */ }, nextSeq, at, { price: agreed.get(`new:${index}`) ?? null, materialValueId: leatherOfFresh.get(index) ?? null })
      nextSeq += 10
      if (isIssueList(made)) {
        issues.push(...made)
        continue
      }
      const draft: LineDraft = from === undefined ? made : { ...(from.priceToFollow ? stillToFollow(made) : { ...made, priceSource: from.priceSource, agreedUnitPrice: from.agreedUnitPrice === null ? null : from.agreedUnitPrice.toString() }), comesFrom: from.id }
      const entry = await planEntryOptions(db, optionsCtx, draft, input.options, `${at}/options`)
      if (isIssueList(entry)) issues.push(...entry)
      else {
        drafts.push(entry.draft)
        if (entry.options) options.set(entry.draft.seq, entry.options)
      }
      continue
    }
    if (input.options !== undefined && input.options.length > 0) {
      issues.push({ path: `${at}/options`, ...inWords(`Line ${byId.get(input.id)!.seq} keeps its options here: change them in its Options.`, `La riga ${byId.get(input.id)!.seq} tiene qui le sue opzioni: cambiale in Opzioni.`) })
      continue
    }
    const line = byId.get(input.id)!
    // owr-ov-a5 (BLOCKS A40; the override kit): another colour or product for a kept line, in place, before print — priced as a new
    // line of it (its agreed price at the step of the order's pieces, or the price typed) with its sizes checked against the new
    // style and colourway; passed with a reason (LINE_OTHER_COLOURWAY / LINE_OTHER_PRODUCT). It stays a stop once work orders make
    // the line, for a product change while the line has options of its product, while material is reserved for the line, and while a
    // route is picked on it and the product or revision changes.
    const restyle = restyles.get(line.id)
    if (restyle) {
      const another = restyle.product ? 'product' : 'colour'
      if (inWorkOrders.has(line.id)) {
        issues.push({ path: `${at}/colourwayId`, ...inWords(`Work orders already make line ${line.seq}: remove it and add a new line for another ${another}.`, `La riga ${line.seq} è già in lavorazione: toglila e aggiungi una riga nuova con ${restyle.product ? 'un altro prodotto' : 'un altro colore'}.`) })
        continue
      }
      if (restyle.product && (await db.salesOrderLineOption.count({ where: { lineId: line.id } })) > 0) {
        issues.push({ path: `${at}/styleId`, ...inWords(`Line ${line.seq} has options of its product: change its options first, or remove it and add a new line.`, `La riga ${line.seq} ha opzioni del suo prodotto: cambia prima le opzioni, o toglila e aggiungi una riga nuova.`) })
        continue
      }
      // owr-ov-a5 (BLOCKS A40; the lead's decision 12-04): material still held for the line (an ACTIVE reservation, before its work
      // order) is released first — one clear step, no hidden stock move. Released or issued reservations do not stop it.
      if ((await db.reservation.count({ where: { salesOrderLineId: line.id, status: 'ACTIVE' } })) > 0) {
        issues.push({ path: `${at}/colourwayId`, ...inWords(`Line ${line.seq} has material reserved for it: release it first, or remove it and add a new line.`, `La riga ${line.seq} ha materiale riservato: prima liberalo, o togli la riga e aggiungine una nuova.`) })
        continue
      }
      const sizesIn = input.sizes ?? line.sizes.map((size) => ({ size: size.size, quantity: size.quantity }))
      // A price still to come stays to come in the other colour, until somebody types one.
      const later = line.priceToFollow && (input.unitPrice === undefined || input.unitPrice === null)
      // Its words name the new product and colour; what a person wrote stays, and the warning says so.
      const moved = await lineWordsMoved(db, line, { styleId: restyle.styleId, colourwayId: restyle.colourwayId }, order.language)
      const draft = await newLineDraft(
        db,
        { companyId: order.companyId, language: order.language, taxMode: order.taxMode, party, chain, cache, now, managesStyles: planOptions.managesStyles },
        { styleId: restyle.styleId, colourwayId: restyle.colourwayId, sizes: sizesIn, unitPrice: later ? '0' : input.unitPrice, description: input.description !== undefined ? input.description : (moved?.words ?? null), note: noteOfKept(input, line, sizesIn) /* s2-lines-tabs */ },
        line.seq,
        at,
        { price: agreed.get(`kept:${line.id}`) ?? null, materialValueId: keptLeathers.get(line.id) ?? null },
      )
      if (isIssueList(draft)) {
        issues.push(...draft)
        continue
      }
      // owr-ov-a5 (BLOCKS A40; the lead's decision 12-04; data integrity): a route picked on the line is a route of its own product and
      // revision, and its guard checks only the route's own row — so when the product or the revision changes, none is picked first.
      // "Only this order" steps alone (no route picked) do not stop it.
      if ((draft.styleId !== line.styleId || draft.styleRevisionId !== line.styleRevisionId) && (await db.salesOrderLineRoute.count({ where: { salesOrderLineId: line.id, styleRouteId: { not: null } } })) > 0) {
        issues.push({ path: `${at}/styleId`, ...inWords(`Line ${line.seq} has a route picked for its product: pick none first, or remove it and add a new line.`, `La riga ${line.seq} ha un ciclo di lavoro scelto per il suo prodotto: prima toglilo, o togli la riga e aggiungine una nuova.`) })
        continue
      }
      drafts.push({ ...(later ? stillToFollow(draft) : draft), id: line.id, seq: line.seq, changed: true })
      restyled.push({ seq: line.seq, product: restyle.product, stays: input.description === undefined && moved?.look ? moved.words : null })
      continue
    }
    let sizes: SizeRow[] = line.sizes.map((size) => ({ size: size.size, quantity: size.quantity, unitPrice: priceOf(size.unitPrice) }))
    let counted = body.keptCounts?.[line.id]?.pieces
    // One made to measure has no sizes to write: the rules above held that none is changed.
    if (input.sizes !== undefined && line.kind !== 'MADE_TO_MEASURE') {
      const style = await db.style.findUnique({ where: { id: line.styleId }, select: { sizes: true, mtmAllowed: true } })
      const variants = await db.variant.findMany({ where: { styleId: line.styleId, colourwayId: line.colourwayId, status: 'ACTIVE' }, select: { size: true } })
      // The sizes it already has stay valid even if their SKU was archived since (the customer bought them).
      // "To measure" is no size of the product: a piece of one that is made to measure may always say it.
      const measured = style?.mtmAllowed ? [TO_MEASURE_SIZE] : []
      // A new product that nobody made a SKU of yet has every size it was made with, as in an offer (quotes/lines.ts).
      const made = variants.length === 0 && (await hasNoSku(db, line.styleId)) ? (style?.sizes ?? []) : variants.map((variant) => variant.size)
      const offered = new Set([...made, ...line.sizes.map((size) => size.size), ...measured])
      const own = new Map(line.sizes.map((size) => [size.size, priceOf(size.unitPrice)]))
      const grid = sizeGrid(
        input.sizes.map((size) => ({ size: size.size, quantity: size.quantity, unitPrice: size.unitPrice === undefined ? (own.get(size.size) ?? null) : size.unitPrice })),
        { range: [...(style?.sizes ?? []), ...measured], offered },
        `${at}/sizes`,
      )
      if (isIssueList(grid)) {
        issues.push(...grid)
        continue
      }
      sizes = grid
      // A product that is only made to measure has no size that could still follow: the pieces typed are the line's pieces.
      if (counted === undefined && style && isToMeasureOnly(style) && grid.some((size) => size.size === TO_MEASURE_SIZE)) counted = piecesOf(grid)
    }
    const unitPrice = input.unitPrice === undefined || input.unitPrice === null ? priceText(line.unitPrice.toString()) : input.unitPrice
    if (!/^\d+(\.\d{1,6})?$/.test(unitPrice)) {
      issues.push({ path: `${at}/unitPrice`, ...inWords('A unit price of 0 or more with at most 6 decimals.', 'Un prezzo di 0 o più, con al massimo 6 decimali.') })
      continue
    }
    const description = input.description === undefined ? line.description : blankToNull(input.description)
    const note = noteOfKept(input, line, sizes)
    if (body.keptCounts?.[line.id]?.noSizes) sizes = [] // owr-s2-ov2b: a split moved every known size; its pieces to follow stay
    const pieces = keptPieces(line, sizes, counted) // owr-s2-ov2b (BLOCKS A11, A13): a line whose sizes follow keeps its count (its cost scales on it)
    const sameSizes = JSON.stringify(sizes) === JSON.stringify(line.sizes.map((size) => ({ size: size.size, quantity: size.quantity, unitPrice: priceOf(size.unitPrice) })))
    const unitCost = priceOf(line.unitCost)
    if (sameSizes) sameGoods.add(line.id)
    drafts.push({
      id: line.id,
      seq: line.seq,
      kind: line.kind,
      styleId: line.styleId,
      styleRevisionId: line.styleRevisionId,
      colourwayId: line.colourwayId,
      measurementProfileId: line.measurementProfileId,
      baseSize: line.baseSize,
      description,
      note,
      unitPrice: priceText(unitPrice),
      sizes,
      ...keptCount(line, sizes, counted), // owr-s2-ov2b: its count while sizes still follow (priced at its unit price; the sizes added later fill it)
      unitCost,
      costAmount: sameSizes ? line.costAmount : scaledCost(unitCost, pieces, order.currency),
      changed: !sameSizes || priceText(unitPrice) !== priceText(line.unitPrice.toString()) || description !== line.description || note !== line.note,
      ...(closingIds.has(line.id) || (line.takenOut && !reopen.has(line.id)) ? { takenOut: true } : {}), // R6
      ...(line.priceToFollow ? (input.unitPrice === undefined || input.unitPrice === null ? { priceToFollow: true } : { priceToFollow: false, changed: true }) : {}), // owr-s4-ov4c (A19): a typed price ends "to follow"
    })
  }
  // B-W2b-303 (SO1:02): a new or changed line outside the released scope, or another customer's private-label style, is refused. A line that was sold
  // already and keeps its goods is not asked again because its price or its words move.
  if (issues.length === 0) issues.push(...(await amendedLineProblems(db, order, drafts.filter((draft) => draft.changed && !(draft.id !== null && sameGoods.has(draft.id))))))
  if (issues.length > 0) return once(issues)
  drafts.sort((a, b) => a.seq - b.seq)
  const fixed = fees.map((line) => ({ seq: line.seq, unitPrice: priceText(line.unitPrice.toString()), quantity: line.quantity, costAmount: line.costAmount })) // B-OL-012
  // owr-s2-9b G3: a new charge — one fixed row after every line (goods, fees, new), named on the first goods line's product.
  const anchor = lines.find((line) => line.closedShortQuantity === null) ?? lines[0]
  if (body.charge && !anchor) return [{ path: 'body', message: CHARGE_NEEDS_A_LINE }]
  const chargeSeq = Math.max(0, ...facts.lines.map((line) => line.seq), ...drafts.map((draft) => draft.seq)) + 10
  if (body.charge) fixed.push({ seq: chargeSeq, unitPrice: priceText(body.charge.amount), quantity: 1, costAmount: null })
  const priced = priceLines(priceBasisOf(order.taxMode), order.currency, treatmentOfStored(lines[0]!), drafts, fixed)
  const chargePriced = body.charge ? priced.fixed?.find((row) => row.seq === chargeSeq) : undefined
  const charge: AmendmentPlan['charge'] =
    body.charge && anchor && chargePriced
      ? { seq: chargeSeq, label: body.charge.label, unitPrice: priceText(body.charge.amount), styleId: anchor.styleId, colourwayId: anchor.colourwayId, quantity: chargePriced.quantity, netAmount: chargePriced.netAmount, vatAmount: chargePriced.vatAmount, vatRatePct: chargePriced.vatRatePct, vatNature: chargePriced.vatNature }
      : null
  const header = {
    customerRef: body.customerRef === undefined ? order.customerRef : blankToNull(body.customerRef),
    requestedDate: body.requestedDate === undefined ? dayOrNull(order.requestedDate) : body.requestedDate,
  }
  const before = snapshotOf(headerOf(order, order), [...lines, /* B-OL-012 */ ...fees].map(lineSnapshot))
  const closedOf = new Map<string, number | null>([
    ...lines.map((line) => [line.id, reopen.has(line.id) ? null : line.closedShortQuantity] as const),
    /* B-OP-014 */ ...closing.map((line) => [line.id, line.closedShortQuantity] as const),
  ])
  const after = snapshotOf(
    headerOf(order, priced, header),
    [
      ...priced.lines.map((line, index) => snapshotLine({ ...line, id: line.id ?? placeholderId(index), closedShortQuantity: line.id ? (closedOf.get(line.id) ?? null) : null })),
      /* B-OL-012: the charge lines as stored (no change in the diff) */ ...fees.map(lineSnapshot),
      /* owr-s2-9b G3: the new charge (an ADDED line of the diff) */
      ...(charge
        ? [{ id: CHARGE_PLACEHOLDER, seq: charge.seq, kind: 'FEE' as const, styleId: charge.styleId, colourwayId: charge.colourwayId, description: charge.label, note: null, quantity: charge.quantity, unitPrice: charge.unitPrice, netAmount: charge.netAmount, vatRatePct: charge.vatRatePct, vatAmount: charge.vatAmount, closedShortQuantity: null, sizes: [] }]
        : []),
    ],
  )
  const diff = amendmentDiff(before, after)
  if (diff.empty) return [{ path: 'body/lines', message: NOTHING_CHANGES }]
  return { before, after, diff, priced, removed, closing, header, options, charge, ...(restyled.length > 0 ? { checks: restyleChecks(restyled) } : {}) }
}

/** owr-ov-a5 (BLOCKS A40): the kit's codes of a line changed in place before print, one warning per code. */
export const LINE_OTHER_COLOURWAY = 'LINE_OTHER_COLOURWAY'
export const LINE_OTHER_PRODUCT = 'LINE_OTHER_PRODUCT'
interface Restyled {
  readonly seq: number
  readonly product: boolean
  /** The words of the line now, when a person wrote them or a part of them; null: nobody did. */
  readonly stays: string | null
}
function restyleChecks(restyled: readonly Restyled[]): CheckResult[] {
  const check = (code: string, product: boolean, en: string, it: string): CheckResult[] => {
    const lines = restyled.filter((line) => line.product === product)
    if (lines.length === 0) return []
    const seqs = lines.map((line) => line.seq).join(', ')
    // Typed words are the person's: they stay, and may name the colour or the product of before.
    const typed = lines.filter((line) => line.stays !== null)
    const both = {
      en: `Line ${seqs} ${en}${typed.map((line) => ` The words typed on line ${line.seq} stay: "${line.stays}". Look if they are still right.`).join('')}`,
      it: `La riga ${seqs} ${it}${typed.map((line) => ` Le parole scritte sulla riga ${line.seq} restano: "${line.stays}". Guarda se sono ancora giuste.`).join('')}`,
    }
    return [{ code, words: both.en, said: both, overridable: true }]
  }
  return [
    ...check(LINE_OTHER_COLOURWAY, false, 'changes colour in place: nothing is printed for it yet, so no work order changes.', 'cambia colore sul posto: non è ancora stampato niente, quindi nessun ordine di lavoro cambia.'),
    ...check(LINE_OTHER_PRODUCT, true, 'changes product in place: nothing is printed for it yet; it is priced as the new product.', 'cambia prodotto sul posto: non è ancora stampato niente; prende il prezzo del prodotto nuovo.'),
  ]
}

/** The diff as answered: pieces and sizes for everyone with orders.view, prices only with the price grain. */
export function diffView(diff: AmendmentDiff) {
  return {
    lines: diff.lines.map((line) => ({
      change: line.change,
      lineId: line.lineId,
      seq: line.seq,
      styleId: line.styleId,
      colourwayId: line.colourwayId,
      piecesBefore: line.piecesBefore,
      piecesAfter: line.piecesAfter,
      sizes: line.sizes.map((size) => ({ ...size })),
      priceChanged: line.unitPrice !== null,
      textChanged: line.textChanged,
      closedShort: line.closedShort, // B-OP-014
      reopened: line.reopened, // B-OP-014
    })),
    header: diff.header.map((entry) => ({ ...entry })),
    prices: asMoney(
      'price',
      diff.lines.map((line) => ({ lineId: line.lineId, unitPrice: asMoney('price', line.unitPrice), netBefore: line.netBefore, netAfter: line.netAfter })),
    ),
    netAmountBefore: asMoney('price', diff.netBefore),
    netAmountAfter: asMoney('price', diff.netAfter),
    grossAmountBefore: asMoney('price', diff.grossBefore),
    grossAmountAfter: asMoney('price', diff.grossAfter),
    reacceptanceNeeded: diff.reacceptanceNeeded,
  }
}

/** owr-s4-ov4c (A19): the stops the amendment's plan lets pass (the plan's new lines; passed in the command, see apply). */
const PASSED_IN_PLAN: ReadonlySet<string> = new Set([PRICE_TO_FOLLOW])
// owr-s4-ov4c (A19): every problem `override/<CODE>` (a new line's price to follow; S4's A20 stops) → the kit's 409; else as before.
const invalid = (issues: Issue[]): Error => planRefusal(issues, (all) => new ValidationError(all.length === 1 ? all[0]!.message : 'The order cannot be amended like this.', all, all.length === 1 ? undefined : 'L’ordine non si può cambiare così.'))

/**
 * orders.manage: the review of an amendment before it is applied (nothing written). Problems come back as `problems`
 * (the dialog shows them), with `ok` false; a state that takes no amendment is a 409.
 */
export async function previewAmendment(caller: CommandCaller, orderId: string, body: AmendBody) {
  const order = await officeOrder(caller, orderId, ORDERS_MANAGE)
  const now = serverClock.now()
  return caller.withClient(async (client) => {
    const facts = await readOrderFacts(client, order)
    const plan = await planAmendment(client, order, order.status, facts, body, now, { restyle: true /* owr-ov-a5 (A40) */, managesStyles: asksToChangeStyles(officeContextOf(caller), order.companyId) /* s2-lines-tabs */ })
    const revision = nextRevision((await client.salesOrderAmendment.findMany({ where: { orderId: order.id }, select: { revision: true } })).map((row) => row.revision))
    // B-OP-015: a new delivery address, checked as the apply checks it (only the address changing: no amendment is written).
    const address = body.shipToAddressId ? await shipToProblem(client, order, body.shipToAddressId, 'OFFICE') : null
    const addressProblems = address ? [address] : []
    // s2-lines-tabs: the lines' own words and addresses, checked as the apply checks them (alone: no amendment is written).
    const lineDetails = body.lineDetails?.length ? await planLineDetails(client, order, body.lineDetails, body.lines) : null
    addressProblems.push(...(lineDetails?.issues ?? []))
    // Details the lines say already are no change either (a detail that is refused says why).
    const aside = Boolean(body.shipToAddressId) || (lineDetails !== null && lineDetails.details.length + lineDetails.issues.length > 0)
    const shipTo = (amendment: boolean) => (body.shipToAddressId ? { addressId: body.shipToAddressId, amendment } : null)
    // B-OL-005 (order lines plan D3; 18 F10): whether the amount moves (every writer) and whether what the customer pays goes up
    // (the price grain only: Sales never learns the direction) — the Review window's one tick takes its default from them.
    const still = { amountChanges: false, totalUp: asMoney('price', false) }
    if (isIssueList(plan)) {
      if (plan.length === 1 && plan[0]!.path === 'body') throw new InvalidStateError(plan[0]!.message)
      if (aside && onlyTheAddress(plan)) return { ok: addressProblems.length === 0, revision, version: order.version, problems: addressProblems, diff: null, workOrders: null, shipTo: shipTo(false), ...still }
      return { ok: false, revision, version: order.version, problems: [...plan, ...addressProblems], diff: null, workOrders: null, shipTo: shipTo(true), ...still }
    }
    // B-W2b-309 (SAL-218): what the company's freeze rules hold at the stage production reached, said before Apply. owr-ov-b2 (BLOCKS
    // B45): `frozenPassable` — every refused change is locked for good and this reader holds orders.freeze.override (Save asks why).
    const frozenRead = await previewFrozen(client, order, plan.diff, false)
    const frozen = frozenRead.problems
    const frozenPassable = frozenRead.blockedOnly && can(actorOf(officeContextOf(caller)), ORDERS_FREEZE_OVERRIDE, { companyId: order.companyId, partyId: order.partyId })
    // B-SA-042 (R1, Round 4): the extra pieces it would leave, shown before Apply; Apply stays held until their outcome is chosen.
    // B-OP-013: and what each work order will do — in the same click or waiting, and why (the command's own rule).
    const context = officeContextOf(caller)
    const gap = await plannedGap(client, context.tenantId, order, plan, facts.lines)
    const workOrders = await workOrderPreviewOf(client, context, order, gap, { requireOutcome: true, outcomeChosen: Boolean(body.extraOutcome), /* owr-s1-s7-2: an amendment carries a charge */ charges: true })
    // B-OL-005: B-SA-042's CHARGE charges the extra pieces as a fee (each at its size's price), as the apply does.
    const chargeFee = body.extraOutcome === 'CHARGE' ? chargeFeeOf(extraOfPlanned(gap.changes), pricesOf(plan.after, await pricesTypedOn(client, order))) : null
    const money = { netBefore: plan.diff.netBefore, netAfter: plan.diff.netAfter, feeAmount: feeMinorOf(chargeFee, order.currency) }
    const moves = { amountChanges: amountMoves(money), totalUp: asMoney('price', totalGoesUp(money)) }
    if (frozen.length > 0 || addressProblems.length > 0) return { ok: false, ...(frozenPassable && addressProblems.length === 0 ? { frozenPassable: true } : {}), revision, version: order.version, problems: [...frozen, ...addressProblems], diff: diffView(plan.diff), workOrders, shipTo: shipTo(true), ...moves }
    return { ok: !workOrders.needsOutcome, revision, version: order.version, problems: [] as Issue[], diff: diffView(plan.diff), workOrders, shipTo: shipTo(true), ...moves }
  })
}

/** s2-lines-tabs: the line details of the body that change their line, checked in the command (else a 400, each problem by path). */
async function checkedDetails(tools: CommandTools, order: Pick<OrderRow, 'id' | 'partyId'>, body: AmendBody): Promise<PlannedDetails[]> {
  if (!body.lineDetails?.length) return []
  const { details, issues } = await planLineDetails(tools.tx, order, body.lineDetails, body.lines)
  if (issues.length > 0) throw invalid(issues)
  return details
}

/**
 * Review 17: the lines an amendment changes in a way a customer's ask reads (its sizes, its product or colour, taken out) or whose details it
 * writes. A price or a text alone is none: no ask's "before" moves with it.
 */
function askedPartsMoved(plan: AmendmentPlan, details: readonly PlannedDetails[]): string[] {
  const after = new Map(plan.after.lines.map((line) => [line.id, line]))
  const cellsOf = (line: SnapshotLine): string => JSON.stringify([line.styleId, line.colourwayId, line.sizes.map((size) => [size.size, size.quantity]).sort()])
  const moved = plan.before.lines.filter((line) => after.has(line.id) && cellsOf(line) !== cellsOf(after.get(line.id)!)).map((line) => line.id)
  return [...new Set([...moved, ...plan.closing.map((line) => line.id), ...details.flatMap((line) => (line.lineId === null ? [] : [line.lineId]))])]
}

const actorIdOf = (tools: Pick<CommandTools, 'context'>): string | null => (tools.context.audience === 'office' ? tools.context.actorId : null)

/**
 * orders.manage: apply an amendment (ONE command; see the module's head). B-OP-012: its work orders follow in it where the person may.
 * B-OP-015: with a new delivery address it moves in the same command; when only the address changes (the lines and header as they
 * are), it moves alone — no amendment is written (`amendment` null), the order's row locked at the version read.
 * s2-lines-tabs: `by` is what the caller adds: the customer's yes it knows of (pricing/prices-writes.ts), and the customer's ask, prepared
 * before the command with the order as read and run as its last step (./ask-again.ts; never imported here: it reaches approvals-out).
 */
export async function applyAmendment(caller: CommandCaller, orderId: string, body: AmendBody, idempotencyKey?: string, by: { readonly customerSaidYes?: boolean; /** The door asks the customer by itself when a price goes up (order-changes/apply). */ readonly asksItself?: boolean; /** ./amendInCommand's: other lines get their first price in this very press. */ readonly firstPricesFollow?: boolean; readonly asks?: (context: OfficeContext, order: OrderRow) => Promise<((tools: CommandTools) => Promise<void>) | null> } = {}): Promise<{ order: OrderView; amendment: AmendmentView | null; workOrders: FollowedWorkOrders }> {
  const context = officeContextOf(caller)
  const order = await officeOrder(caller, orderId, ORDERS_MANAGE)
  // B-OP-015: read before the command; the version locked in it says nothing changed since.
  // s2-lines-tabs: the lines' own words and addresses go alone the same way.
  const addressOnly = body.shipToAddressId || body.lineDetails?.length ? await caller.withClient(async (client) => onlyTheAddress(await planAmendment(client, order, order.status, await readOrderFacts(client, order), body, serverClock.now()))) : false
  const asks = await by.asks?.(context, order)
  const { result } = await withAutoApply((autoApply) =>
    command(caller, { name: 'orders.amend', idempotencyKey, input: { orderId, ...body } }, async (tools) => {
      if (addressOnly) {
        const locked = await lockOrder(tools.tx, order.id, body.version)
        const state = amendStateProblem(locked.status)
        if (state) throw new InvalidStateError(state)
        const reason = reasonOr('amend', body.reason) /* B-OL-004 */
        if (body.lineDetails?.length) {
          const details = await checkedDetails(tools, order, body)
          // Nothing else in the body and nothing the lines do not say already: said as an amendment that changes nothing is (400).
          if (details.length === 0 && !body.shipToAddressId) throw invalid([{ path: 'body/lineDetails', message: NOTHING_CHANGES }])
          const open = await openAskCheck(tools.tx, order.id, details.flatMap((line) => (line.lineId === null ? [] : [line.lineId])))
          if (open) await passChecks(tools, [open], body.override)
          await writeLineDetails(tools, order, details.flatMap((line) => (line.lineId === null ? [] : [{ ...line, lineId: line.lineId }])), { reason })
        }
        if (body.shipToAddressId) await moveShipTo(tools, (await readOrder(tools.tx, order.id))!, body.shipToAddressId, reason, 'OFFICE')
        const none: FollowedWorkOrders = { applied: [], waiting: [] }
        return { amendmentId: null as string | null, workOrders: none }
      }
      const done = await amendInCommand(tools, context.tenantId, order, body, { autoApply, /* owr-ov-a5 (A40) */ restyle: true, customerSaidYes: by.customerSaidYes === true, asksItself: by.asksItself === true, firstPricesFollow: by.firstPricesFollow === true })
      // owb-of-f1a (S1 po2.3, design § 5zi F): the office's own Lines save says each line added, changed or taken out in one quiet line
      // on the order's thread (its id only, never words, never a figure).
      // A price alone says nothing here: the customer hears of it with the question about it, never before our second person said yes to it.
      for (const line of done.lineChanges) if (!line.priceOnly) await writeQuietLine(tools, { record: { type: 'SalesOrder', id: order.id }, actorId: context.actorId, eventKey: QUIET_OF_CHANGE[line.change], eventArgs: { lineId: line.lineId } })
      await asks?.(tools) // s2-lines-tabs
      return { amendmentId: done.amendmentId as string | null, workOrders: done.workOrders } /* plain JSON: never its `before` Map */
    }),
  )
  const amendmentId = result.amendmentId
  const amendment =
    amendmentId === null
      ? null
      : await caller.withClient(async (client) => {
          const row = await client.salesOrderAmendment.findUniqueOrThrow({ where: { id: amendmentId }, select: AMENDMENT_COLUMNS })
          return amendmentViewOf(row, await namesOf(client, [row.createdById]), true) // their own change
        })
  return { order: await recordAfter(caller, order.id), amendment, workOrders: result.workOrders }
}

/** s2-lines-tabs: a kept line's note. "Size asked: 58" is true of the sizes it was said of: gone with them, unless the change writes the note itself. */
function noteOfKept(input: AmendLineInput, line: LineRecord, sizes: readonly { readonly size: string; readonly quantity: number }[]): string | null {
  if (input.note !== undefined) return blankToNull(input.note)
  return line.sizeText === null || sizeWordsStay(line.sizeText, line.sizes, sizes, piecesToFollow(line) > 0) ? line.note : noteWithoutSizeAsked(line.note)
}

/** The product a line of the change is made of with its sizes: a new line, or one that changes its product or colour in place; null: as it was. */
function madeOf(line: AmendLineInput, stored: readonly LineRecord[], restyle: boolean): OrderLineSizes<CustomSizeRow> | null {
  // FR-2 (R2 #14): a new made-to-measure line keeps its base size (customSizesFor leaves it as it is).
  if (line.id === undefined) return line.styleId && line.colourwayId ? { styleId: line.styleId, colourwayId: line.colourwayId, sizes: line.sizes ?? [], ...(line.madeToMeasure === true ? { madeToMeasure: true } : {}) } : null
  const was = restyle ? stored.find((entry) => entry.id === line.id) : undefined
  const [styleId, colourwayId] = [line.styleId ?? was?.styleId, line.colourwayId ?? was?.colourwayId]
  if (!was || !styleId || !colourwayId || (styleId === was.styleId && colourwayId === was.colourwayId)) return null
  return { styleId, colourwayId, sizes: line.sizes ?? was.sizes.map((size) => ({ size: size.size, quantity: size.quantity })) }
}

/**
 * The amendment's work inside a command that is already open (steps 1–3 of the module's head): the order applyAmendment's
 * own command amends, and B-W2b-183's accepted change request (modules/sales/change-requests) in the same command that
 * answers the request. The caller checked orders.manage over `order`.
 */
export async function amendInCommand(
  tools: CommandTools,
  tenantId: string,
  order: OrderRow,
  asked: AmendBody,
  options: {
    readonly reacceptance?: boolean
    /* B-W2b-309 */ readonly priced?: PricedInput
    readonly putBack?: boolean
    /** B-SA-042: the customer's request it carries out; `later`: the caller proposes the gap once at its end (Accept). */
    readonly requestId?: string | null
    readonly workOrders?: 'now' | 'later'
    /** B-OP-012: the office routes' runner (../../production/work-order-changes/auto.ts); left out: every change waits. */
    readonly autoApply?: AutoApply
    /** A split: the lines left out moved whole to a new order (PlanOptions); else a line left out is closed (B-OP-014, R6). */
    readonly leftOutMoved?: boolean
    /** B-OP-014: a put-back of a change that closed these lines short reopens them (as Reopen lines does). */
    readonly reopen?: readonly string[]
    /** owr-s3-asks (D3): the customer said yes to this change already (its own request: ../change-requests/office.ts). */
    readonly customerSaidYes?: boolean
    /** applyAmendment's: the door asks the customer by itself when a price goes up. */
    readonly asksItself?: boolean
    /** owr-ov-a5 (BLOCKS A40): the office's own amendment (applyAmendment) — a kept line's colour or product may change in place. */
    readonly restyle?: boolean
    /** The first prices of other lines follow in this very press (./first-price): the second person, the deposit and the steps are asked there, once, on the whole sum. */
    readonly firstPricesFollow?: boolean
  } = {} /* B-W2b-303: a split asks no re-acceptance */,
): Promise<{ amendmentId: string; /** The reason as it goes on to what the change changes with it. */ handedOn: string; /* B-SA-042 */ changedLineIds: string[]; /* owb-of-f1a */ lineChanges: { change: LineChangeKind; lineId: string; /** Its pieces, its product and its words are as they were. */ priceOnly: boolean }[]; before: Map<string, Map<string, number>>; /* B-OP-012 */ workOrders: FollowedWorkOrders; /* owr-s2-9b G3 */ chargeLineId: string | null }> {
  const sent = options.putBack === true ? asked : eachToMeasureApart(asked)
  const { tx, now } = tools
  // B-OL-004 (order lines plan D2): the reason typed, else the automatic words (stored as they are; the screen translates them).
  const reason = reasonOr('amend', sent.reason)
  const lineIds = (await tx.salesOrderLine.findMany({ where: { orderId: order.id }, select: { id: true } })).map((line) => line.id)
  await lockOrderLines(tx, tenantId, lineIds)
  // B-W2a-F2: the deposit requests of the open before-shipping steps, before the order's row (a payment takes a
  // request's lock, then the order's row).
  await lockStepRequests(tools, order.id)
  const locked = await lockOrder(tx, order.id, sent.version)
  const fresh = (await readOrder(tx, order.id))!
  const facts = await readOrderFacts(tx, fresh)
  // B-OP-014: only lines still closed short are reopened (one reopened since by hand stays as it is).
  const reopening = new Set(facts.lines.filter((line) => line.closedShortQuantity !== null && (options.reopen ?? []).includes(line.id)).map((line) => line.id))
  // owr-s4-ov4b (A20; S2's yes): the product of a new line fixed first, and of one that changes its product or colour in place. s2-lines-tabs:
  // or, by a person who may not change products, a custom size on its line only.
  const custom = await customSizesFor(tools, fresh.companyId, (sent.lines ?? []).map((line) => madeOf(line, facts.lines, options.restyle === true)), sent.override)
  const inCustomSizes = (line: AmendLineInput, index: number): AmendLineInput => {
    const own = custom.get(index)
    if (!own) return line
    const was = facts.lines.find((entry) => entry.id === line.id)
    return { ...line, sizes: own.sizes, note: noteWithSizeAsked(was ? noteOfKept(line, was, line.sizes ?? was.sizes) : line.note, own.words) }
  }
  const body: AmendBody = custom.size === 0 ? sent : { ...sent, lines: (sent.lines ?? []).map(inCustomSizes) }
  const plan = await planAmendment(tx, fresh, locked.status, facts, body, now, { leftOutMoved: options.leftOutMoved === true, putBack: options.putBack === true, reopen: reopening, restyle: options.restyle === true, managesStyles: asksToChangeStyles(tools.context, fresh.companyId) })
  if (isIssueList(plan)) {
    if (plan.length === 1 && plan[0]!.path === 'body') throw new InvalidStateError(plan[0]!.message)
    throw invalid(plan)
  }
  await passPlanOverrides(tools, body.override, PASSED_IN_PLAN) // owr-s4-ov4c (A19): a new line's price to follow, in the audit and the database
  // B-SA-042 (R1): pieces already cut beyond the new figures are extra pieces; "keep and charge the customer" makes the amendment
  // a priced change (its fee: each extra piece at its size's price). The outcome is checked when the gap is proposed.
  let priced = options.priced ?? null
  if (body.extraOutcome === 'CHARGE' && options.reacceptance !== false && options.putBack !== true) {
    const fee = chargeFeeOf(await plannedExtra(tx, tenantId, { id: fresh.id, status: locked.status }, plan, facts.lines), pricesOf(plan.after, await pricesTypedOn(tx, fresh)))
    if (fee) priced = { ...(priced ?? {}), fee: addFee(priced?.fee, fee) }
  }
  // B-W2b-309: one change at a time, the freeze rules, the customer's materials of removed lines (before any write).
  const changeOptions: ChangeOptions = { split: options.reacceptance === false, priced, putBack: options.putBack === true, asksItself: options.asksItself === true, override: body.override ?? null /* owr-ov-b2 (B45) */ }
  // s2-lines-tabs (review 17): the office changes a line the customer's ask waits on — a warning in the SAME pass ("Save anyway").
  const details = await checkedDetails(tools, fresh, body)
  const open = (options.requestId ?? null) === null && options.leftOutMoved !== true && options.putBack !== true ? await openAskCheck(tx, fresh.id, askedPartsMoved(plan, details)) : null
  await beforeAmendmentWrites(tools, fresh, open ? { ...plan, checks: [...(plan.checks ?? []), open] } : plan, changeOptions)
  // What goes on to the lines, the address and the work orders: of a change about money not the words that were typed.
  const handedOn = changeOfMoney({ before: plan.before, after: plan.after, priceDeltaLines: priced, feeAmount: null }) ? reasonHandedOn(reason) : reason
  // B-OP-015: a new delivery address with the amendment (an ACTIVE one of the customer; refused while a shipment is being prepared).
  if (body.shipToAddressId) await moveShipTo(tools, fresh, body.shipToAddressId, handedOn, 'OFFICE')
  const actorId = actorIdOf(tools)
  // A split's lines that moved whole (nothing refers to them: planAmendment checked).
  // B-CP-024: their customer's prices go first, audited (the foreign key is Restrict); one given meanwhile is named in words.
  await removeBrandPricesOfLines(tools, order, plan.removed)
  for (const lineId of plan.removed) {
    await tx.salesOrderLineSize.deleteMany({ where: { lineId } })
    await deleteLine(tx, lineId, plan.before.lines.find((line) => line.id === lineId)?.seq ?? null) // B-CP-024
  }
  // s2-lines-tabs (plan item 9, O2): a price typed on the Lines tab is the office's hand price — said on the line as the Prices sheet says it
  // (the same price as the customer's agreed one is the agreed price). A put-back restores figures; its source stays as it is.
  const typedIds = options.putBack === true ? [] : plan.priced.lines.flatMap((line) => {
    const typed = line.id === null ? undefined : body.lines?.find((entry) => entry.id === line.id)?.unitPrice
    return line.id !== null && typed !== undefined && typed !== null && !samePrice(plan.before.lines.find((entry) => entry.id === line.id)!.unitPrice, line.unitPrice) ? [line.id] : []
  })
  const agreedKnown = new Map((typedIds.length > 0 ? await tx.salesOrderLine.findMany({ where: { id: { in: typedIds } }, select: { id: true, agreedUnitPrice: true } }) : []).map((row) => [row.id, row.agreedUnitPrice?.toString() ?? null]))
  // B-OP-014: a put-back reopens the lines its change closed short, as Reopen lines does (the four columns and the code cleared). R6: first,
  // so the lines below take their money again.
  const reopenedIds = [...reopening]
  for (const lineId of reopenedIds) {
    await tx.salesOrderLine.update({ where: { id: lineId }, data: { closedShortQuantity: null, closedShortAt: null, closedShortById: null, closeShortReason: null, closedShortReasonCode: null, takenOut: false, updatedAt: now, version: { increment: 1 } }, select: { id: true } })
  }
  const closedIds = plan.closing.map((line) => line.id)
  const finalIds: string[] = []
  // s2-lines-tabs: a new line's place in the body, by its number (the plan numbers them in that order).
  const placesOfNew = (body.lines ?? []).flatMap((line, index) => (line.id === undefined ? [index] : []))
  const newPlaces = new Map(plan.priced.lines.flatMap((line) => (line.id === null ? [line.seq] : [])).sort((a, b) => a - b).map((seq, index) => [seq, placesOfNew[index]!]))
  const optionsWritten: { lineId: string; options: EntryOptions }[] = []
  /** Each new line that takes the place of another: the story of its price goes with it (order-price/facts). */
  const lineFrom: { readonly from: string; readonly to: string }[] = []
  // The database marks a new line "to follow" only with its reason; this one is the same pieces, and their price was to follow already.
  if (plan.priced.lines.some((line) => line.comesFrom !== undefined && line.priceToFollow === true)) await tx.$queryRaw`SELECT "factory_override_allow"(ARRAY[${PRICE_TO_FOLLOW}]::text[], ${'The same pieces in another colour: their price is still to come.'}) AS ok`
  for (const [index, line] of plan.priced.lines.entries()) {
    const sizesOf = (lineId: string) => line.sizes.map((size) => ({ id: newId(), lineId, partyId: order.partyId, size: size.size, quantity: size.quantity, unitPrice: size.unitPrice, createdAt: now, updatedAt: now, createdById: actorId }))
    if (line.id !== null) {
      finalIds[index] = line.id
      if (closedIds.includes(line.id)) continue // R6: taken out below, its sizes and price as they are
      if (!line.changed && plan.before.lines.find((entry) => entry.id === line.id)!.netAmount === line.netAmount) continue
      if (line.priceToFollow !== true && facts.lines.find((entry) => entry.id === line.id)?.priceToFollow) await tx.salesOrderLine.update({ where: { id: line.id }, data: { priceToFollow: false }, select: { id: true } }) // owr-s4-ov4c (A19): its price is typed now (or it took another product's price, A40) — the mark goes first (the guard: a marked line stays at 0)
      // owr-s4-2: a price typed on the Prices sheet (HAND) or taken back to the agreed price (AGREED) says so on the line.
      const priceFrom = body.linePrices?.[line.id]
      const typedSource = agreedKnown.has(line.id) ? { priceSource: samePrice(agreedKnown.get(line.id), line.unitPrice) ? ('AGREED' as const) : ('HAND' as const) } : {} // s2-lines-tabs
      // owr-ov-a5 (BLOCKS A40): a line whose colour or product changed in place takes its new style, revision, colourway, cost and
      // price source (priced as a new line of it).
      const was = plan.before.lines.find((entry) => entry.id === line.id)!
      const restyled = was.styleId !== line.styleId || was.colourwayId !== line.colourwayId
      // s2-lines-tabs: the size asked in words is said of these sizes: made in another one, the line says its new custom size, or none. A
      // put-back brings the note back as it was, and the words with it.
      const stored = facts.lines.find((entry) => entry.id === line.id)
      const customNow = custom.has((body.lines ?? []).findIndex((entry) => entry.id === line.id))
      const words = customNow ? { sizeText: sizeAskedIn(line.note) } : sizeWordsStay(stored?.sizeText ?? '', was.sizes, line.sizes, stored !== undefined && piecesToFollow(stored) > 0) ? {} : { sizeText: options.putBack === true ? sizeAskedIn(line.note) : null }
      await tx.salesOrderLine.update({
        where: { id: line.id },
        data: { quantity: line.quantity, unitPrice: line.unitPrice, netAmount: line.netAmount, vatAmount: line.vatAmount, vatRatePct: line.vatRatePct, vatNature: line.vatNature, costAmount: line.costAmount, description: line.description, note: line.note, ...words, ...(priceFrom ? { priceSource: priceFrom.priceSource, agreedUnitPrice: priceFrom.agreedUnitPrice } : typedSource), ...(restyled ? { styleId: line.styleId, styleRevisionId: line.styleRevisionId, colourwayId: line.colourwayId, unitCost: line.unitCost, ...(priceFrom ? {} : { priceSource: line.priceSource ?? null, agreedUnitPrice: line.agreedUnitPrice ?? null }) } : {}), updatedAt: now, version: { increment: 1 } },
        select: { id: true },
      })
      await tx.salesOrderLineSize.deleteMany({ where: { lineId: line.id } })
      await tx.salesOrderLineSize.createMany({ data: sizesOf(line.id) })
      continue
    }
    const id = newId()
    finalIds[index] = id
    if (line.comesFrom !== undefined) lineFrom.push({ from: line.comesFrom, to: id })
    if (plan.options?.has(line.seq)) optionsWritten.push({ lineId: id, options: plan.options.get(line.seq)! })
    await tx.salesOrderLine.create({
      data: {
        id,
        companyId: order.companyId,
        orderId: order.id,
        partyId: order.partyId,
        seq: line.seq,
        kind: line.kind,
        styleId: line.styleId,
        styleRevisionId: line.styleRevisionId,
        colourwayId: line.colourwayId,
        description: line.description,
        note: line.note,
        sizeText: custom.has(newPlaces.get(line.seq) ?? -1) ? sizeAskedIn(line.note) : null, // s2-lines-tabs: the size asked, made in another
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        netAmount: line.netAmount,
        vatRatePct: line.vatRatePct,
        vatNature: line.vatNature,
        vatAmount: line.vatAmount,
        unitCost: line.unitCost,
        costAmount: line.costAmount,
        // owr-s4-1 (step 1.3): a new line says where its price came from and keeps the agreed price it knew.
        priceSource: line.priceSource ?? null,
        agreedUnitPrice: line.agreedUnitPrice ?? null,
        priceToFollow: line.priceToFollow === true, // owr-s4-ov4c (A19): a new line saved with its price to follow
        createdAt: now,
        updatedAt: now,
        createdById: actorId,
      },
      select: { id: true },
    })
    await tx.salesOrderLineSize.createMany({ data: sizesOf(id) })
  }
  // B-OP-014 (order page plan N1), R6: the lines left out, closed as a close of lines closes them (never deleted) with the
  // amendment's reason — and out of the order's money and counts (`takenOut`: net and VAT 0; its sizes, unit price and cost stay for "Put
  // it back"); an APPROVED reduction of their cells is done with it.
  for (const line of plan.closing) {
    await tx.salesOrderLine.update({ where: { id: line.id }, data: { closedShortQuantity: line.closedShortQuantity, closedShortAt: now, closedShortById: actorId, closeShortReason: handedOn, takenOut: true, netAmount: 0, vatAmount: 0, updatedAt: now, version: { increment: 1 } }, select: { id: true } })
  }
  const reducesDone = closedIds.length > 0 ? await reducesDoneInCommand(tools, order, closedIds) : []
  // B-W2b-374 (XF3:02): the new lines' options (the order is CONFIRMED, IN_PRODUCTION or READY: amendStateProblem).
  const optionLineIds = await writeEntryOptions(tools, order.partyId, optionsWritten)
  // owr-s2-9b G3: the new charge line (FEE, CHARGE; one piece at its amount, the order's VAT; no sizes, no cost).
  const chargeLineId = plan.charge ? newId() : null
  if (plan.charge && chargeLineId) {
    await tx.salesOrderLine.create({
      data: {
        id: chargeLineId,
        companyId: order.companyId,
        orderId: order.id,
        partyId: order.partyId,
        seq: plan.charge.seq,
        kind: 'FEE',
        feeKind: 'CHARGE',
        styleId: plan.charge.styleId,
        colourwayId: plan.charge.colourwayId,
        description: plan.charge.label,
        quantity: plan.charge.quantity,
        unitPrice: plan.charge.unitPrice,
        netAmount: plan.charge.netAmount,
        vatRatePct: plan.charge.vatRatePct,
        vatNature: plan.charge.vatNature,
        vatAmount: plan.charge.vatAmount,
        createdAt: now,
        updatedAt: now,
        createdById: actorId,
      },
      select: { id: true },
    })
  }
  // The snapshot after names the new lines by the ids they got.
  const newIds = new Map([
    ...plan.priced.lines.flatMap((line, index) => (line.id === null ? [[placeholderId(index), finalIds[index]!] as const] : [])),
    ...(chargeLineId ? [[CHARGE_PLACEHOLDER, chargeLineId] as const] : []), // owr-s2-9b G3
  ])
  const after: OrderSnapshot = { header: plan.after.header, lines: plan.after.lines.map((line) => (newIds.has(line.id) ? { ...line, id: newIds.get(line.id)! } : line)) }
  // B-W2b-303: a split moves lines to new orders of the same customer and quote: the customer accepts nothing again; a put-back
  // restores what was accepted. B-OL-005 (order lines plan D3; 18 F10): else the office's tick, `askCustomer`; not said, only when
  // what the customer pays goes up — a higher net, or a fee (a priced change's, B-SA-042's CHARGE too). It used to ask on every
  // change of the net, a lower one too, and on every priced change (a priced change of nothing now asks only when ticked).
  const reacceptanceNeeded = options.reacceptance === false || options.putBack === true ? false : stillToAccept(customerAsked(body.askCustomer, { netBefore: plan.diff.netBefore, netAfter: plan.diff.netAfter, feeAmount: feeMinorOf(priced?.fee, order.currency) }), options.customerSaidYes === true /* owr-s3-asks (D3) */, feeMinorOf(priced?.fee, order.currency))
  await tx.salesOrder.update({
    where: { id: order.id },
    data: {
      netAmount: plan.priced.netAmount,
      vatAmount: plan.priced.vatAmount,
      grossAmount: plan.priced.grossAmount,
      costAmount: plan.priced.costAmount,
      customerRef: plan.header.customerRef,
      requestedDate: plan.header.requestedDate === null ? null : asDay(plan.header.requestedDate),
      ...(reacceptanceNeeded ? { reapprovalNeededAt: now } : {}),
      updatedAt: now,
      version: { increment: 1 },
    },
    select: { id: true },
  })
  // The customer's own order number stands on the box labels: one that is printed is not true any more.
  if ((plan.before.header.customerRef ?? null) !== (plan.header.customerRef ?? null)) await movedLabelsDue(tx, shipmentsOfOrderWhere(order.id), 'CUSTOMER_ORDER')
  const revision = nextRevision((await tx.salesOrderAmendment.findMany({ where: { orderId: order.id }, select: { revision: true } })).map((row) => row.revision))
  const amendmentId = newId()
  // B-W2b-309: the priced parts and fee and the extra deposit the row names (append-only: named at insert). B-OP-010: no yes.
  // Our second person answers about the new sum first: until then the customer is asked for no money of this change. A split moves no money.
  const sumChange = { was: { orderId: order.id, netAmount: plan.before.header.netAmount, lines: plan.before.lines } }
  const secondFirst = options.leftOutMoved !== true && (options.firstPricesFollow === true || (await secondAnswersFirst(tools, order.id, sumChange)))
  const extras = await amendmentExtras(tools, fresh, { revision, before: plan.before, after }, { ...changeOptions, secondFirst })
  await tx.salesOrderAmendment.create({
    data: {
      id: amendmentId,
      companyId: order.companyId,
      orderId: order.id,
      partyId: order.partyId,
      revision,
      reason,
      before: plan.before as unknown as Prisma.InputJsonValue,
      after: after as unknown as Prisma.InputJsonValue,
      netAmountBefore: plan.diff.netBefore,
      netAmountAfter: plan.diff.netAfter,
      grossAmountBefore: plan.diff.grossBefore,
      grossAmountAfter: plan.diff.grossAfter,
      reacceptanceNeeded,
      // B-W2b-309
      ...(extras.priceDeltaLines !== undefined ? { priceDeltaLines: extras.priceDeltaLines } : {}),
      feeAmount: extras.feeAmount,
      depositRequestId: extras.depositRequestId,
      requestId: tools.context.requestId,
      createdAt: now,
      createdById: actorId,
    },
    select: { id: true },
  })
  const schedule = secondFirst ? { cancelled: [], inserted: [] } : await remakeScheduleInCommand(tools, fresh, plan.priced.grossAmount, revision)
  // s2-lines-tabs: the lines' own words and addresses, a new line's by its place in the body.
  if (details.length > 0) {
    const made = plan.priced.lines.flatMap((line, index) => (line.id === null ? [{ seq: line.seq, id: finalIds[index]! }] : []))
    const idOf = new Map(made.map((line) => [newPlaces.get(line.seq)!, line.id]))
    const written = details.flatMap((line) => {
      const lineId = line.lineId ?? idOf.get(line.newLine!)
      return lineId ? [{ ...line, lineId }] : []
    })
    await writeLineDetails(tools, order, written, { reason: handedOn, quiet: new Set(made.map((line) => line.id)) })
  }
  const changedLineIds = [...new Set([...plan.diff.lines.map((line) => newIds.get(line.lineId) ?? line.lineId)])]
  tools.audit({
    action: 'orders.amend',
    recordType: 'SalesOrder',
    recordId: order.id,
    companyId: order.companyId,
    before: { netAmount: markMoney('price', plan.diff.netBefore), grossAmount: markMoney('price', plan.diff.grossBefore), lines: plan.before.lines.length },
    after: {
      amendmentId,
      revision,
      changes: plan.diff.lines.map((line) => ({ change: line.change, lineId: newIds.get(line.lineId) ?? line.lineId, seq: line.seq, piecesBefore: line.piecesBefore, piecesAfter: line.piecesAfter })),
      // The order's pieces before and after (a charge has none; less what was closed short), so the history says "12 → 15" for many lines.
      pieces: { before: orderPiecesOf(plan.before), after: orderPiecesOf(after) },
      removedLineIds: plan.removed,
      // B-OP-014
      ...(plan.closing.length > 0 ? { closedLines: plan.closing.map((line) => ({ lineId: line.id, seq: line.seq, closedShortQuantity: line.closedShortQuantity })), reducesDone } : {}),
      ...(reopenedIds.length > 0 ? { reopenedLineIds: reopenedIds } : {}),
      netAmount: markMoney('price', plan.diff.netAfter),
      grossAmount: markMoney('price', plan.diff.grossAfter),
      reacceptanceNeeded,
      // Its own change, or its own price: the customer's yes was there before (order-price/facts reads it).
      ...(options.customerSaidYes === true ? { customerSaidYes: true } : {}),
      ...(lineFrom.length > 0 ? { lineFrom } : {}),
      // B-OL-016: a priced change of nothing (no part, no fee) is "no charge".
      ...(extras.noCharge ? { noCharge: true } : {}),
      scheduleRemade: schedule.inserted.length > 0 || schedule.cancelled.length > 0,
      // B-W2b-374
      ...(optionsWritten.length > 0 ? { options: entryOptionsAudit(optionsWritten) } : {}),
    },
    reason,
  })
  // B-SA-001: both name the order's customer (the order row's own, read on the server).
  if (optionLineIds.length > 0) tools.emit({ type: 'sales_order.options_changed', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, number: order.number, lineIds: optionLineIds, change: 'CHOSEN', partyId: order.partyId } })
  tools.emit({ type: 'sales_order.amended', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, number: order.number, amendmentId, revision, reacceptanceNeeded, lineIds: changedLineIds, partyId: order.partyId } })
  // B-OP-014: the lines closed short, as a close of lines announces them (the floor's note, the settlement, the keeper).
  if (closedIds.length > 0) tools.emit({ type: 'sales_order.lines_closed', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, number: order.number, change: 'CLOSED', lineIds: closedIds, partyId: order.partyId } })
  if (reopenedIds.length > 0) tools.emit({ type: 'sales_order.lines_closed', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, number: order.number, change: 'REOPENED', lineIds: reopenedIds, partyId: order.partyId } })
  // What the second person is asked, or said yes to, is another sum now: they are asked first, the customer after them. A split moves the same
  // pieces at the same prices to another order: it asks nothing.
  if (options.leftOutMoved !== true && options.firstPricesFollow !== true) {
    await yesOnNewSumInCommand(tools, order.id, sumChange)
  }
  // B-W2b-309: sales_order.change_priced; the customer's materials of the changed lines follow their sizes.
  await afterAmendment(tools, fresh, { amendmentId, revision, changedLineIds, extras })
  // B-SA-042: the gap to the order's work orders, proposed in this command (Accept proposes once at its own end). B-OP-012: and
  // carried out where the person may (a put-back's extra pieces stay production's, as before).
  const before = sizesOf(plan.before)
  let workOrders: FollowedWorkOrders = { applied: [], waiting: [] }
  if (options.workOrders !== 'later') {
    const gap = await proposeGapsInCommand(tools, { order: { ...fresh, status: locked.status }, requestId: options.requestId ?? null, amendmentId, reason: handedOn, extraOutcome: body.extraOutcome ?? null, requireOutcome: options.putBack !== true /* a put-back leaves them to production */, lineIds: changedLineIds, before }, options.autoApply)
    workOrders = { applied: gap.applied, waiting: gap.waiting }
  }
  // owb-of-f1a: each line's change by the id it has now (a new line: the id it got), for the office save's quiet lines.
  const lineChanges = plan.diff.lines.map((line) => ({ change: line.change, lineId: newIds.get(line.lineId) ?? line.lineId, priceOnly: priceOnlyOf(line, plan.before) }))
  return { amendmentId, changedLineIds, lineChanges, before, workOrders, chargeLineId, handedOn }
}

/** The pieces a snapshot of the order still asks for. */
const orderPiecesOf = (snapshot: OrderSnapshot): number => snapshot.lines.reduce((sum, line) => (isGoodsLine(line) ? sum + piecesKept(line.quantity, line.closedShortQuantity) : sum), 0)

/** Only its price moved. */
const priceOnlyOf = (line: LineChange, before: OrderSnapshot): boolean => {
  const was = before.lines.find((one) => one.id === line.lineId)
  return line.change === 'CHANGED' && line.unitPrice !== null && !line.reopened && !line.textChanged && line.sizes.length === 0 && line.piecesBefore === line.piecesAfter && was?.styleId === line.styleId && was.colourwayId === line.colourwayId
}

/** owb-of-f1a: the quiet line of each kind of line change (factory-domain threads/quiet-lines QUIET_LINE_KEYS). */
const QUIET_OF_CHANGE: Readonly<Record<LineChangeKind, QuietLineKey>> = Object.freeze({ ADDED: 'quiet.lineAdded', CHANGED: 'quiet.lineChanged', REMOVED: 'quiet.lineTakenOut' })

// ---- the Changes tab ------------------------------------------------------------------------------------------------------

const AMENDMENT_COLUMNS = {
  id: true,
  revision: true,
  reason: true,
  ...MONEY_CHANGE_COLUMNS,
  netAmountBefore: true,
  netAmountAfter: true,
  grossAmountBefore: true,
  grossAmountAfter: true,
  reacceptanceNeeded: true,
  createdAt: true,
  createdById: true,
} as const satisfies Prisma.SalesOrderAmendmentSelect
type AmendmentRow = Prisma.SalesOrderAmendmentGetPayload<{ select: typeof AMENDMENT_COLUMNS }>

async function namesOf(db: Reader, ids: readonly (string | null)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null))]
  if (wanted.length === 0) return new Map()
  return new Map((await db.user.findMany({ where: { id: { in: wanted } }, select: { id: true, displayName: true } })).map((row) => [row.id, row.displayName]))
}

function amendmentViewOf(row: AmendmentRow, names: Map<string, string>, /** They read what is typed about prices, or typed it. */ readsWhy: boolean) {
  const before = row.before as unknown as OrderSnapshot
  const after = row.after as unknown as OrderSnapshot
  return {
    id: row.id,
    revision: row.revision,
    ...reasonFor(row, readsWhy),
    createdAt: toUtcIso(row.createdAt),
    createdById: row.createdById,
    createdBy: row.createdById ? (names.get(row.createdById) ?? null) : null,
    /** SAL-190 (the customer's re-acceptance link) is W2b: NEEDED says the customer must accept again. */
    reacceptance: row.reacceptanceNeeded ? ('NEEDED' as const) : ('NOT_NEEDED' as const),
    diff: diffView(amendmentDiff(before, after)),
    before: asMoney('price', before as unknown as Record<string, unknown>),
    after: asMoney('price', after as unknown as Record<string, unknown>),
  }
}

export type AmendmentView = ReturnType<typeof amendmentViewOf>

/** orders.view: the order's amendments, newest first (the design's Changes tab; the snapshots and money by grain). */
export async function listAmendments(caller: CommandCaller, orderId: string, query: { readonly amendmentId?: string | undefined; readonly only?: 'askAcceptance' | undefined } = {}) {
  const order = await officeOrder(caller, orderId)
  const context = officeContextOf(caller)
  return caller.withClient(async (client) => {
    // gh-s1-reads (F15, B13): the one asked, or none when only the ask's state is wanted.
    const rows = query.only === 'askAcceptance' ? [] : await client.salesOrderAmendment.findMany({ where: { orderId: order.id, ...(query.amendmentId ? { id: query.amendmentId } : {}) }, select: AMENDMENT_COLUMNS, orderBy: { revision: 'desc' } })
    const names = await namesOf(client, rows.map((row) => row.createdById))
    const readsWhy = readsPriceWords(actorOf(context), { companyId: order.companyId, partyId: order.partyId })
    // owr-s2-9 G2: whether "Ask <customer> to accept" applies now (orders.manage over the order), else why not (./ask-acceptance.ts).
    const askAcceptance = await askAcceptanceStateOf(client, mayOn(context, ORDERS_MANAGE, order), context.tenantId, order, new Date())
    return { orderId: order.id, number: order.number, reapprovalNeededAt: order.reapprovalNeededAt === null ? null : toUtcIso(order.reapprovalNeededAt), amendments: rows.map((row) => amendmentViewOf(row, names, readsWhy || row.createdById === context.actorId)), askAcceptance }
  })
}
