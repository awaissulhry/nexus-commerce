import type { Issue } from '../../core/errors'
import type { CheckResult } from '../../core/overrides' // owr-s4-f7
import { businessDate, type BusinessDate } from '../../core/time'
import { canTransition, defineMachine, isState } from '../../state/machine'
import { Dec, ZERO, type Decimal } from '../../tax/decimal'
import type { PriceBasis } from '../../tax/vat-summary'
import { priceBasisOf, type SaleTaxMode, type SalesFeeKind, type SalesLineKind } from '../quotes/quotes'
import { piecesToFollow } from './sizes-to-follow' // owr-s2-ov2b

/**
 * A sales order's life (B-W1-25; SAL-200, SAL-203, SAL-204, SAL-206, SAL-214; plan A1 §2.5 "Sales order", PLAN §4.7
 * "Closing the order"), pure. apps/factory-api's modules/sales/orders moves it, one command per move, and the
 * …_sales_guards trigger holds the frame for every login (CLOSED only from SHIPPED, CANCELLED with its reason only before
 * anything shipped, closedAt exactly when CLOSED or CANCELLED, originalPromiseDate set once).
 *
 *   CONFIRMED → IN_PRODUCTION → READY → PARTLY_SHIPPED → SHIPPED → CLOSED; CANCELLED (with a reason) before anything shipped.
 *
 * W2b-5 (schema wave 39/44, B-W2b-281; SAL-205): an order may be made PENDING_APPROVAL, waiting for a yes before it goes on
 * (PENDING_APPROVAL → CONFIRMED with the yes, CANCELLED with a no: the …_sales_orders_depth_w2b_guards trigger); B-W2b-303
 * writes those moves through the approval engine.
 *
 * W2b-6 (schema wave 51/57, B-W2b-372; LOG-067): DELIVERED, every shipment of a SHIPPED order that left was delivered (the
 * …_delivery_customs_w2b_guards trigger: from SHIPPED only, with deliveredAt, then only CLOSED). B-W2b-398 writes the move
 * from the carrier's delivery: the system, when every shipment that left arrived (followMoves).
 *
 * One writer per move (SAL-204; the design's board: cards never drag, each state changes only through its own action):
 *
 *   IN_PRODUCTION    the system, when the first work order of its lines is released (workorder.released); B-OO-001
 *                    (Owner D2): back from READY by the system ONLY when a quality release is taken back
 *                    (quality.release_reversed: `reversalMoves`), not every piece is released any more and nothing shipped
 *   READY            the system, when quality has released every ordered piece (B-OO-001: quality.garments_released, and
 *                    every follow); B-OO-002 (order overview N13, Owner D1): by hand with a reason (orders.manage) only once
 *                    quality released every piece too — the catch-up before the system's follow. Quality release is always in
 *                    use (no setting turns it off; only released garments ship), so a reason never opens READY on its own
 *   PARTLY_SHIPPED   the system, from the shipped quantities (shipment.status_changed): part of the order left
 *   SHIPPED          the system, from the shipped quantities: every ordered piece left (a returned shipment brings a
 *                    SHIPPED order back to PARTLY_SHIPPED)
 *   CLOSED           the close command: settled (every line shipped, invoiced and paid: the money module's port, its
 *                    order.fully_settled event) by the system or a person; not settled only with a reason, by a person
 *                    with orders.close
 *                    Open again (`openAgainTo`): a person with a reason, or the system when a settled order's money is taken
 *                    back; one a person opened again is closed by a person
 *   CANCELLED        by a person, with a reason, while CONFIRMED, IN_PRODUCTION or READY (B-W2a-30, SAL-211: the cancel
 *                    impact check, ./daily `cancelImpact`): nothing shipped, no draft work order left on its lines, no
 *                    shipment being packed and no invoice of it; released work orders, cut leather, reservations,
 *                    purchase orders and a paid deposit are left behind and named; B-OO-003 (order overview N3): also while
 *                    PENDING_APPROVAL (its requests for a yes, the order's and the credit override's, are withdrawn with it)
 *
 * W2a (B-W2a-30): a line closed short (SAL-210) counts as done in the progress: the pieces that will not be made or
 * shipped are `closedShort`, never "to ship".
 */

export const SALES_ORDER_STATUSES = ['CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED', 'SHIPPED', 'CLOSED', 'CANCELLED', 'PENDING_APPROVAL', 'DELIVERED'] as const
export type SalesOrderStatus = (typeof SALES_ORDER_STATUSES)[number]

export const STATUS_WORDS: Readonly<Record<SalesOrderStatus, string>> = Object.freeze({
  CONFIRMED: 'Confirmed',
  IN_PRODUCTION: 'In production',
  READY: 'Ready',
  PARTLY_SHIPPED: 'Partly shipped',
  SHIPPED: 'Shipped',
  CLOSED: 'Closed',
  CANCELLED: 'Cancelled',
  PENDING_APPROVAL: 'Waiting for a yes',
  DELIVERED: 'Delivered',
})

/** The board's lanes (SAL-214): the open states, then shipped; closed and cancelled are counted beside them. */
// B-SA-012 (sales page plan N8, pick P12): the first lane is "Waiting for approval" — an order waiting for a yes, credit or the
// factory review of a made-to-measure unit (cards never drag: it is decided where it is decided today).
export const BOARD_LANES = ['PENDING_APPROVAL', 'CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED', 'SHIPPED'] as const satisfies readonly SalesOrderStatus[]

/** Not shipped yet: a promise date in the past makes them late. */
export const OPEN_STATUSES: readonly SalesOrderStatus[] = Object.freeze(['CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED'])

/** Its lines (and their own dates) change only in these states (the …_sales_guards trigger: nothing shipped yet). */
export const LINE_CHANGE_STATUSES: readonly SalesOrderStatus[] = Object.freeze(['CONFIRMED', 'IN_PRODUCTION', 'READY'])

/** Final: nothing on the order changes any more. */
export const FINAL_STATUSES: readonly SalesOrderStatus[] = Object.freeze(['CLOSED', 'CANCELLED'])

/**
 * B-W2a-30 (SAL-211): an order is cancelled only before anything shipped (the …_sales_guards trigger says so too).
 * B-OO-003 (order overview N3): an order waiting for a yes is cancelled too (the trigger always allowed it; the approver's no
 * used it): ONE rule for orderActions, cancelImpact, the API's cancel blocks and the customer list's row.
 */
export const CANCEL_STATUSES: readonly SalesOrderStatus[] = Object.freeze(['CONFIRMED', 'IN_PRODUCTION', 'READY', /* B-OO-003 */ 'PENDING_APPROVAL'])

export const isSalesOrderStatus = (value: unknown): value is SalesOrderStatus => isState(salesOrderMachine, value)

/** How much of the order left, from the shipped quantities. */
export type ShippedState = 'NONE' | 'PARTLY' | 'ALL'

/** The money module's answer to "is every line shipped, invoiced and paid?" (the close command's port). */
export interface SettlementAnswer {
  readonly settled: boolean
  /** What is missing, in words (empty when settled). */
  readonly missing: readonly { readonly code: string; readonly message: string }[]
  /** Where the answer comes from: the settle events, or the money module's own computation. */
  readonly source: string
}

/** What a move's guard reads. */
export interface SalesOrderFacts {
  /** Work orders of its lines released and not cancelled (released, in progress, completed, closed). */
  readonly releasedWorkOrders?: number
  /** The numbers of the work orders of its lines that are still drafts. */
  readonly draftWorkOrders?: readonly string[]
  /** How much of the order left (shipments SHIPPED or DELIVERED). */
  readonly shipped?: ShippedState
  /** Quality released every ordered piece (releases less their reversals). */
  readonly released?: boolean
  /** B-OO-002: how many of the pieces quality has to release it released (`releasedPiecesOf`): the held words' counts. */
  readonly releasedPieces?: ReleasedPieces
  /** Is it settled? (CLOSED) */
  readonly settlement?: SettlementAnswer
  /** A person opened it again after it was closed: only a person closes it now. */
  readonly openedAgain?: boolean
  /** The reason a person gave: a cancellation, a ready by hand (kept; B-OO-002: it never opens READY), a close while not settled. */
  readonly reason?: string | null
  /**
   * B-W2b-398 (LOG-067): every shipment of the order that left has arrived: at least one DELIVERED and none still travelling
   * (SHIPPED), as the …_delivery_customs_w2b_guards trigger asks for the move SHIPPED → DELIVERED.
   */
  readonly delivered?: boolean
  /**
   * B-W2a-30: what stops a cancellation besides the reason and the drafts, in words (./daily `cancelImpact` blocks: a
   * shipment being packed, an invoice of the order).
   */
  readonly cancelBlocks?: readonly string[]
  /** The start of the work was taken back in this command (the one way from IN_PRODUCTION to CONFIRMED). */
  readonly printTakenBack?: boolean
  /** A shipment of it was taken back ("Undo shipped", "Undo delivered"): the one way back from an order whose goods left. */
  readonly shipmentUndone?: boolean
}

const GOODS_LEFT: readonly SalesOrderStatus[] = ['PARTLY_SHIPPED', 'SHIPPED']
/** What is missing before an order whose goods left goes back to before it: a shipment taken back, and nothing of it still away. */
const undoneMissing = (facts: SalesOrderFacts): string[] => (facts.shipmentUndone === true && (facts.shipped ?? 'NONE') === 'NONE' ? [] : ['every shipment of it taken back'])

const hasReason = (facts: SalesOrderFacts): boolean => typeof facts.reason === 'string' && facts.reason.trim() !== ''

const missingWords = (settlement: SettlementAnswer | undefined): string =>
  settlement && settlement.missing.length > 0 ? settlement.missing.map((entry) => entry.message).join(' ') : 'nothing says so yet'

// ── B-OO-002 (order overview N13, Owner D1): Mark ready only after quality released every piece ───────────────────────────────
/** How many of the pieces quality has to release it released (`releasedPiecesOf`). */
export interface ReleasedPieces {
  readonly released: number
  readonly toRelease: number
}

/**
 * Mark ready waits for quality, in words with the counts (it + en): the API's held words of `markReady` say the English, the
 * office web's `held.readyQuality` says the same in both languages (its catalogue test reads these).
 */
export const READY_QUALITY_WORDS: Readonly<{ readonly en: string; readonly it: string }> = Object.freeze({
  en: 'Quality releases the garments: {n} of {m} released. The order turns Ready by itself when all are.',
  it: "Il rilascio lo fa la qualità: {n} su {m} rilasciati. L'ordine diventa Pronto da solo quando lo sono tutti.",
})

const countsIn = (words: string, pieces: ReleasedPieces): string => words.replace('{n}', String(pieces.released)).replace('{m}', String(pieces.toRelease))

/** markReady's held words: with the counts when the caller read them (the API always does). */
const readyHeldWords = (pieces: ReleasedPieces | undefined): string =>
  pieces ? countsIn(READY_QUALITY_WORDS.en, pieces) : 'Quality releases the garments. The order turns Ready by itself when all are.'

/** What the READY guard misses (the 409's words). */
const readyMissingWords = (pieces: ReleasedPieces | undefined): string =>
  pieces ? `every piece still to ship released by quality (${pieces.released} of ${pieces.toRelease} released)` : 'every piece still to ship released by quality'
// ── end B-OO-002 ──

export const salesOrderMachine = defineMachine<SalesOrderStatus, SalesOrderFacts>({
  name: 'sales order',
  states: SALES_ORDER_STATUSES,
  transitions: {
    CONFIRMED: ['IN_PRODUCTION', 'PARTLY_SHIPPED', 'SHIPPED', 'CANCELLED'],
    // Back to CONFIRMED only with the start of the work taken back (production/print-start/take-back), never planned by a follow.
    IN_PRODUCTION: ['CONFIRMED', 'READY', 'PARTLY_SHIPPED', 'SHIPPED', 'CANCELLED'],
    // B-OO-001 (Owner D2): back to IN_PRODUCTION only when a quality release is taken back (`reversalMoves`; the guard).
    READY: ['IN_PRODUCTION', 'PARTLY_SHIPPED', 'SHIPPED', 'CANCELLED'],
    // Back when "Undo shipped" brought all its goods back (`undoneMoves`; the guards).
    PARTLY_SHIPPED: ['SHIPPED', 'READY', 'IN_PRODUCTION', 'CONFIRMED'],
    // B-W2b-398 (LOG-067): a shipped order whose shipments all arrived is DELIVERED (the system, from the carrier's delivery).
    SHIPPED: ['PARTLY_SHIPPED', 'CLOSED', 'DELIVERED', 'READY', 'IN_PRODUCTION', 'CONFIRMED'],
    PENDING_APPROVAL: ['CONFIRMED', 'CANCELLED'],
    // W2b-6 (B-W2b-372): a delivered order is closed (the close command's guard).
    // Back to SHIPPED when "Undo delivered" sent its shipment on the way again.
    DELIVERED: ['CLOSED', 'SHIPPED'],
  },
  guards: {
    CONFIRMED: (facts, move) =>
      GOODS_LEFT.includes(move.from) ? undoneMissing(facts) : move.from !== 'IN_PRODUCTION' || facts.printTakenBack === true ? [] : ['the start of the work taken back'],
    IN_PRODUCTION: (facts, move) =>
      GOODS_LEFT.includes(move.from)
        ? undoneMissing(facts)
        :
      // B-OO-001 (Owner D2): from READY only as a taken-back release leaves it: not every piece released any more, nothing shipped.
      move.from === 'READY'
        ? facts.released !== true && (facts.shipped ?? 'NONE') === 'NONE'
          ? []
          : ['a quality release taken back, so not every piece is released any more, and nothing shipped yet']
        : (facts.releasedWorkOrders ?? 0) > 0
          ? []
          : ['a released work order of its lines'],
    // B-OO-002 (Owner D1): quality's release only — a person's reason never opens it (quality release is always in use).
    READY: (facts, move) => [...(GOODS_LEFT.includes(move.from) ? undoneMissing(facts) : []), ...(facts.released === true ? [] : [readyMissingWords(facts.releasedPieces)])],
    PARTLY_SHIPPED: (facts) => (facts.shipped === 'PARTLY' ? [] : ['part of the order shipped and part not']),
    SHIPPED: (facts, move) =>
      move.from === 'DELIVERED' ? (facts.shipmentUndone === true ? [] : ['its delivery taken back']) : facts.shipped === 'ALL' ? [] : ['every ordered piece shipped'],
    // B-W2b-398 (LOG-067)
    DELIVERED: (facts) => (facts.shipped === 'ALL' && facts.delivered === true ? [] : ['every ordered piece shipped and every shipment that left delivered']),
    CLOSED: (facts) =>
      facts.settlement?.settled === true || hasReason(facts) ? [] : [`every line shipped, invoiced and paid (${missingWords(facts.settlement)}), or a reason to close it anyway`],
    // B-W2a-30 (SAL-211): released work orders no longer stop it; they are left behind and named by the impact check.
    CANCELLED: (facts) => [
      ...(hasReason(facts) ? [] : ['a reason for the cancellation']),
      ...((facts.draftWorkOrders ?? []).length > 0 ? [`its draft work orders cancelled first (${(facts.draftWorkOrders ?? []).join(', ')})`] : []),
      ...(facts.cancelBlocks ?? []),
    ],
  },
})

/**
 * The moves the facts ask the system to make now, in order (the worker's handlers on workorder.released,
 * shipment.status_changed, B-OO-001 quality.garments_released / quality.release_reversed, and the settle events):
 * production started, quality released everything, the shipped quantities, and the close of a settled order that left in
 * full. A person's reason never takes part (the system moves on facts only). Empty: nothing to do. It never moves an order
 * back to IN_PRODUCTION: only a release taken back does (`reversalMoves`), so a later partial release or a work order
 * released never undoes a READY. READY is skipped once anything shipped.
 */
export function followMoves(status: SalesOrderStatus, facts: SalesOrderFacts): SalesOrderStatus[] {
  const systemFacts: SalesOrderFacts = { ...facts, reason: null }
  const moves: SalesOrderStatus[] = []
  let current = status
  const step = (to: SalesOrderStatus): void => {
    if (current !== to && canTransition(salesOrderMachine, current, to, systemFacts).ok) {
      moves.push(to)
      current = to
    }
  }
  const shipped = facts.shipped ?? 'NONE'
  if (current === 'CONFIRMED' && (facts.releasedWorkOrders ?? 0) > 0) step('IN_PRODUCTION')
  if (current === 'IN_PRODUCTION' && facts.released === true && shipped === 'NONE') step('READY')
  if (shipped === 'ALL') step('SHIPPED')
  else if (shipped === 'PARTLY') step('PARTLY_SHIPPED')
  // B-W2b-398 (LOG-067): delivered before it closes, so the delivery time (and the terms that run from it) is kept.
  if (current === 'SHIPPED' && facts.delivered === true) step('DELIVERED')
  // An order a person opened again is closed by a person: what they opened it for is not in these facts.
  if ((current === 'SHIPPED' || current === 'DELIVERED') && facts.settlement?.settled === true && facts.openedAgain !== true) step('CLOSED')
  return moves
}

/**
 * Where a closed order goes when it is open again: to where it was closed from. No move of the machine (CLOSED stays its end: nothing of a
 * closed order changes by itself), but an act of its own: a person's, with why; or the app's, when the money of an order it had closed as
 * settled was taken back.
 */
export const openAgainTo = (order: { readonly deliveredAt: Date | string | null }): 'DELIVERED' | 'SHIPPED' => (order.deliveredAt === null ? 'SHIPPED' : 'DELIVERED')

/**
 * B-OO-001 (order overview N4, Owner D2): the one move back, planned ONLY when quality takes a release back
 * (quality.release_reversed): a READY order whose pieces are not all released any more, and of which nothing shipped yet,
 * goes back to IN_PRODUCTION (the system; the customer's "Ready" un-ticks, with no message). Every other follow uses
 * `followMoves` alone, which never plans it. A person's reason never takes part. Empty: nothing to move back.
 */
export function reversalMoves(status: SalesOrderStatus, facts: SalesOrderFacts): SalesOrderStatus[] {
  if (status !== 'READY' || facts.released === true || (facts.shipped ?? 'NONE') !== 'NONE') return []
  return canTransition(salesOrderMachine, 'READY', 'IN_PRODUCTION', { ...facts, reason: null }).ok ? ['IN_PRODUCTION'] : []
}

/** The name the database asks for before a move back of `undoneMoves` (202612231414). */
export const SHIPMENT_UNDONE = 'SHIPMENT_UNDONE'
/**
 * The moves back when a shipment of the order was taken back ("Undo delivered", "Undo shipped"), planned ONLY then: a delivered order whose
 * goods travel again is SHIPPED; one of which nothing is away any more is where its work stands (ready, in production, confirmed). One that
 * still has a part away stays partly shipped (`followMoves` says so). A closed order never moves. The customer reads the same step.
 */
export function undoneMoves(status: SalesOrderStatus, facts: SalesOrderFacts): SalesOrderStatus[] {
  const undone: SalesOrderFacts = { ...facts, reason: null, shipmentUndone: true }
  const moves: SalesOrderStatus[] = []
  // Its shipment went back to packed at once: it passes "shipped" on the way.
  if (status === 'DELIVERED' && facts.delivered !== true) moves.push('SHIPPED')
  const now = moves.at(-1) ?? status
  if (!GOODS_LEFT.includes(now) || (facts.shipped ?? 'NONE') !== 'NONE') return moves
  const to: SalesOrderStatus = facts.released === true ? 'READY' : (facts.releasedWorkOrders ?? 0) > 0 ? 'IN_PRODUCTION' : 'CONFIRMED'
  return canTransition(salesOrderMachine, now, to, undone).ok ? [...moves, to] : moves
}

// ---- per line × size progress -------------------------------------------------------------------------------------------

/** Pieces of one order line and size (size null: a made-to-measure unit, counted by its line). */
export interface PieceCount {
  readonly lineId: string
  readonly size: string | null
  readonly quantity: number
}

export interface ProgressLine {
  readonly id: string
  readonly seq: number
  /** The line's pieces (a made-to-measure unit: 1). owr-s2-ov2b: its count — above its size rows while its sizes are still to follow. */
  readonly quantity: number
  /** Its size grid as ordered; empty for a made-to-measure unit. */
  readonly sizes: readonly { readonly size: string; readonly quantity: number }[]
}

export interface ProgressFacts {
  readonly lines: readonly ProgressLine[]
  /** Pieces in work orders that are not cancelled. */
  readonly inWorkOrders: readonly PieceCount[]
  /** Released by quality, less the reversals. */
  readonly released: readonly PieceCount[]
  /** On shipments that left (SHIPPED or DELIVERED). */
  readonly shipped: readonly PieceCount[]
  /** Billed by issued invoices (TD01, TD24) less issued credit notes (TD04): Decimal(18,4) strings. */
  readonly invoiced: readonly { readonly lineId: string; readonly size: string | null; readonly quantity: string }[]
  /** B-W2a-30 (SAL-210): the lines closed short (what was left of them will not be made or shipped). */
  readonly closedShort?: ReadonlySet<string>
  /**
   * B-W2b-330 (SAL-181): the FEE lines (a development, sample or tooling fee): never made, released or shipped, so
   * nothing of them is to ship and the order's shipped and released states and totals count the goods only.
   */
  readonly fees?: ReadonlySet<string>
  /**
   * s2-lines-tabs (R6): the lines a change of the order TOOK OUT (SalesOrderLine.takenOut). They keep their own rows (the Lines tab shows
   * them, "Put it back"), and count in no total and no state of the order, as the line deleted before R6.
   */
  readonly takenOut?: ReadonlySet<string>
}

/** The numbers of one size of one line (or of a made-to-measure unit). */
export interface Progress {
  readonly ordered: number
  readonly inWorkOrders: number
  /** Counted from the floor's scans (B-W1-42): null until they exist, never a made-up 0. */
  readonly made: null
  readonly released: number
  readonly shipped: number
  /** A decimal string (an invoice line may bill part of a piece only in theory: FatturaPA quantities have 4 places). */
  readonly invoiced: string
  /** Ordered and not shipped yet (never below 0); 0 once the line is closed short. */
  readonly toShip: number
  /** B-W2a-30: pieces closed short (the line's remaining pieces that will not be made or shipped); 0 while open. */
  readonly closedShort: number
}

export interface ProgressRow extends Progress {
  readonly lineId: string
  readonly seq: number
  readonly size: string | null
}

export interface OrderProgress {
  readonly rows: readonly ProgressRow[]
  readonly lines: readonly ({ readonly lineId: string; readonly seq: number } & Progress)[]
  readonly totals: Progress
  readonly shipped: ShippedState
  /** Quality released every ordered piece. */
  readonly released: boolean
}

const keyOf = (lineId: string, size: string | null): string => `${lineId}|${size ?? ''}`
const decimalText = (value: Decimal): string => value.toFixed()

function add(rows: Progress[]): Progress {
  const invoiced = rows.reduce((total, row) => total.plus(new Dec(row.invoiced)), ZERO as Decimal)
  return {
    ordered: rows.reduce((total, row) => total + row.ordered, 0),
    inWorkOrders: rows.reduce((total, row) => total + row.inWorkOrders, 0),
    made: null,
    released: rows.reduce((total, row) => total + row.released, 0),
    shipped: rows.reduce((total, row) => total + row.shipped, 0),
    invoiced: decimalText(invoiced),
    toShip: rows.reduce((total, row) => total + row.toShip, 0),
    closedShort: rows.reduce((total, row) => total + row.closedShort, 0),
  }
}

/**
 * Per line × size: ordered, in work orders, made (null until scans), released, shipped, invoiced, still to ship; the
 * totals per line and for the order; how much left (ALL when every size shipped as ordered, PARTLY when anything left);
 * whether quality released everything. A made-to-measure line (no size rows) counts every piece of its line. A line
 * closed short (B-W2a-30) counts as done: its sizes' remaining pieces are `closedShort`, nothing of it is to ship; ALL
 * then means every size shipped or closed, and something shipped. owr-s2-ov2b (BLOCKS A11, A13): a line whose count is above its
 * size rows (its sizes still to follow) has a row of size null for the pieces without a size — never made, released or shipped
 * (a cell names a size of the line), so the order is neither READY nor SHIPPED before its sizes come and are made.
 */
export function orderProgress(facts: ProgressFacts): OrderProgress {
  const sizeless = new Set(facts.lines.filter((line) => line.sizes.length === 0).map((line) => line.id))
  const keyFor = (lineId: string, size: string | null): string => (sizeless.has(lineId) ? keyOf(lineId, null) : keyOf(lineId, size))
  const tally = (counts: readonly PieceCount[]): Map<string, number> => {
    const map = new Map<string, number>()
    for (const count of counts) map.set(keyFor(count.lineId, count.size), (map.get(keyFor(count.lineId, count.size)) ?? 0) + count.quantity)
    return map
  }
  const work = tally(facts.inWorkOrders)
  const released = tally(facts.released)
  const shipped = tally(facts.shipped)
  const invoiced = new Map<string, Decimal>()
  for (const row of facts.invoiced) invoiced.set(keyFor(row.lineId, row.size), (invoiced.get(keyFor(row.lineId, row.size)) ?? ZERO).plus(new Dec(row.quantity)))

  const closed = facts.closedShort ?? new Set<string>()
  const fees = facts.fees ?? new Set<string>()
  const takenOut = facts.takenOut ?? new Set<string>()
  const rows: ProgressRow[] = []
  for (const line of [...facts.lines].sort((a, b) => a.seq - b.seq)) {
    const sizes = line.sizes.length > 0 ? line.sizes.map((entry) => ({ size: entry.size as string | null, ordered: entry.quantity })) : [{ size: null, ordered: line.quantity }]
    const toFollow = line.sizes.length > 0 ? piecesToFollow(line) : 0 // owr-s2-ov2b: the pieces whose sizes follow
    if (toFollow > 0) sizes.push({ size: null, ordered: toFollow })
    for (const entry of sizes) {
      const key = keyFor(line.id, entry.size)
      const out = shipped.get(key) ?? 0
      const short = closed.has(line.id) ? Math.max(0, entry.ordered - out) : 0
      rows.push({
        lineId: line.id,
        seq: line.seq,
        size: entry.size,
        ordered: entry.ordered,
        inWorkOrders: work.get(key) ?? 0,
        made: null,
        released: Math.max(0, released.get(key) ?? 0),
        shipped: out,
        invoiced: decimalText(invoiced.get(key) ?? ZERO),
        toShip: short > 0 || fees.has(line.id) ? 0 : Math.max(0, entry.ordered - out),
        closedShort: short,
      })
    }
  }
  const lines = facts.lines
    .map((line) => ({ lineId: line.id, seq: line.seq, ...add(rows.filter((row) => row.lineId === line.id)) }))
    .sort((a, b) => a.seq - b.seq)
  // B-W2b-330: the goods (a fee line is not shipped: it never holds the order back).
  // s2-lines-tabs: nor a line a change of the order took out.
  const goods = rows.filter((row) => !fees.has(row.lineId) && !takenOut.has(row.lineId))
  const any = goods.some((row) => row.shipped > 0)
  const all = any && goods.every((row) => row.shipped + row.closedShort >= row.ordered)
  return {
    rows,
    lines,
    totals: add(goods),
    shipped: all ? 'ALL' : any ? 'PARTLY' : 'NONE',
    released: goods.length > 0 && goods.every((row) => row.released + row.closedShort >= row.ordered),
  }
}

/** One line as `releasedPiecesOf` reads it: its kind and its sizes' numbers (the API's progress rows, the web's line sizes). */
export interface ReleaseLine {
  readonly kind: string
  readonly rows: readonly Pick<Progress, 'ordered' | 'released' | 'closedShort'>[]
}

/**
 * B-OO-002 (order overview N13, Owner D1): how many of the pieces quality has to release it released — Mark ready's held words
 * ("2 of 4 released"), the same at both ends (the API from its progress rows, the office web from the order read's line sizes).
 * Each size counts up to what it has to release (ordered less closed short): a size released beyond its order never makes up for
 * another, so `released === toRelease` exactly when `orderProgress` says `released` (an order with goods). A FEE line is never
 * made or released (B-W2b-330): left out. Pure.
 */
export function releasedPiecesOf(lines: readonly ReleaseLine[]): ReleasedPieces {
  let released = 0
  let toRelease = 0
  for (const line of lines) {
    if (line.kind === 'FEE') continue
    for (const row of line.rows) {
      const target = Math.max(0, row.ordered - row.closedShort)
      toRelease += target
      released += Math.min(Math.max(0, row.released), target)
    }
  }
  return { released, toRelease }
}

/**
 * Next round 2026-12-18 (B11): the PIECES of an order or a line as they will be made — ordered less what was closed short. A customer's
 * cancel closes the line short (its quantity stays), so the plain count would still say the cancelled pieces. The ONE rule of PIECES on
 * the office's order list, the office's order page (Order facts) and the customer's order page (Overview). Pure.
 */
export const piecesKept = (ordered: number, closedShort: number | null | undefined): number => Math.max(0, ordered - Math.max(0, closedShort ?? 0))

// ---- dates ------------------------------------------------------------------------------------------------------------

const dayNumber = (day: BusinessDate): number => Date.parse(`${day}T00:00:00.000Z`) / 86_400_000

/** Whole days past the promise date of an order not shipped yet (0 on time; null without a promise or once shipped). */
export function daysLate(status: SalesOrderStatus, promiseDate: BusinessDate | null, today: BusinessDate): number | null {
  if (promiseDate === null || !OPEN_STATUSES.includes(status)) return null
  return today <= promiseDate ? 0 : Math.round(dayNumber(today) - dayNumber(promiseDate))
}

export const MAX_REASON = 1000

export interface PromiseChange {
  readonly status: SalesOrderStatus
  /** The order's promise now. */
  readonly current: BusinessDate | null
  readonly promiseDate: BusinessDate
  readonly reason: string | null | undefined
  /** The lines asked for (empty: the whole order). */
  readonly lineIds: readonly string[]
  /** The order's lines. */
  readonly knownLineIds: readonly string[]
  readonly today: BusinessDate
}

/**
 * What stops a promise change (SAL-206; the design's "Change promise date" dialog): a reason too long (B-OL-004: none is fine), a
 * different day for the whole order, lines of this order (each once). owr-s4-f7 (OFFICE-ORDERS row 33): a day in the past is no longer a
 * stop here — it is the override kit's warning PROMISE_DAY_PAST (promiseDayChecks). The first promise is never overwritten (the
 * caller keeps originalPromiseDate; a first promise sets it). A final order and a line change after shipping started are
 * state refusals the caller makes (`promiseStateProblem`).
 */
export function promiseProblems(change: PromiseChange): Issue[] {
  const issues: Issue[] = []
  // B-OO-009: the reason is the picked code and/or the office's note (portal-orders/promise `promiseReasonText`).
  // B-OL-004 (order lines plan D2): neither is fine — the API then stores amendments/reasons AUTOMATIC_REASONS.promise; typed, it fits.
  if (typeof change.reason === 'string' && change.reason.trim().length > MAX_REASON) issues.push({ path: 'body/reason', message: `At most ${MAX_REASON} characters.` })
  if (change.lineIds.length === 0 && change.current === change.promiseDate) issues.push({ path: 'body/promiseDate', message: `The order is already promised for ${change.promiseDate}.` })
  const seen = new Set<string>()
  change.lineIds.forEach((lineId, index) => {
    if (!change.knownLineIds.includes(lineId)) issues.push({ path: `body/lineIds/${index}`, message: 'Not a line of this order.' })
    else if (seen.has(lineId)) issues.push({ path: `body/lineIds/${index}`, message: 'This line is named twice.' })
    seen.add(lineId)
  })
  return issues
}

/** owr-s4-f7 (OFFICE-ORDERS row 33): the override kit's code for a promise day in the past. */
export const PROMISE_DAY_PAST = 'PROMISE_DAY_PAST'

/**
 * owr-s4-f7 (OFFICE-ORDERS row 33; P rec.js:425 "WARN, DON'T STOP", :484 the words; the Owner 2026-12-04: everything overridable) — a
 * promise day before today is a WARNING the office may pass with a reason (the kit's 409 `override/PROMISE_DAY_PAST`, then the
 * window's "Save it anyway" with its Why): the order says "Late" at once, and the customer sees the day. None from today on.
 */
export function promiseDayChecks(change: { readonly promiseDate: BusinessDate; readonly today: BusinessDate }): CheckResult[] {
  return change.promiseDate < change.today ? [{ code: PROMISE_DAY_PAST, words: `${change.promiseDate} is in the past: the order says "Late" at once, and the customer sees this date.`, overridable: true }] : []
}

/**
 * owr-s4-f7b (the lead's pick A, 2026-12-05): THE rule of "past" for a promise day, on a clock — the order's business day (Europe/Rome:
 * the promise command's own), never a site's day. The promise command asks it, and every caller of the command asks it BEFORE it calls
 * (fittings' alteration, re-promise's line date), so ONE rule decides everywhere: a site west of Rome in its evening (already the next
 * day in Rome) cannot pass a caller's check and then meet the command's 409.
 */
export function promiseDayChecksAt(now: Date, promiseDate: BusinessDate): CheckResult[] {
  return promiseDayChecks({ promiseDate, today: businessDate(now) })
}

/** Why the order's promise (or its lines' promises) cannot change in this state; null when it can. */
export function promiseStateProblem(status: SalesOrderStatus, lines: boolean): string | null {
  if (FINAL_STATUSES.includes(status)) return `The order is ${status}; its dates no longer change.`
  if (lines && !LINE_CHANGE_STATUSES.includes(status)) return `The order is ${status}: its lines are fixed once anything shipped; change the order's promise instead.`
  return null
}

// ---- the order of an accepted version ---------------------------------------------------------------------------------

/** The accepted version, as the order copies it. */
export interface AcceptedVersion {
  /** Null: undecided — the customer had no tax details when it accepted; the invoice decides the VAT. */
  readonly taxMode: SaleTaxMode
  readonly currency: string
  readonly language: string
  readonly billTo: unknown
  readonly shipTo: unknown
  readonly paymentTerms: string | null
  readonly promiseDate: BusinessDate | null
  readonly noWithdrawal: boolean
  readonly depositAmount: number | null
  readonly netAmount: number
  readonly vatAmount: number
  readonly grossAmount: number
  readonly costAmount: number | null
  /** The quote's: the party's own reference. */
  readonly customerRef: string | null
  /** The acceptance's day (Europe/Rome): the order's date. */
  readonly acceptedOn: BusinessDate
}

/** One line of the accepted version with its sizes (prices on the version's basis, decimals as strings). */
export interface AcceptedLine {
  readonly id: string
  readonly seq: number
  readonly kind: SalesLineKind
  /** W2b-5 (B-W2b-280): what a FEE line charges for, copied with it; null (or absent) on a line of goods. */
  readonly feeKind?: SalesFeeKind | null
  readonly styleId: string
  readonly styleRevisionId: string | null
  /** The line's revision is the style's RELEASED one now (only then the order fixes it; else the work order picks it). */
  readonly revisionReleased: boolean
  readonly colourwayId: string
  readonly measurementProfileId: string | null
  readonly baseSize: string | null
  readonly description: string | null
  readonly note: string | null
  readonly quantity: number
  readonly unitPrice: string
  readonly netAmount: number
  readonly vatRatePct: string | null
  readonly vatNature: string | null
  readonly vatAmount: number
  readonly unitCost: string | null
  readonly costAmount: number | null
  readonly sizes: readonly { readonly size: string; readonly quantity: number; readonly unitPrice: string | null }[]
}

export interface OrderDraft {
  readonly header: {
    readonly status: 'CONFIRMED'
    readonly orderDate: BusinessDate
    readonly currency: string
    readonly language: string
    readonly taxMode: SaleTaxMode
    readonly billTo: unknown
    readonly shipTo: unknown
    readonly paymentTerms: string | null
    readonly customerRef: string | null
    readonly requestedDate: null
    readonly promiseDate: BusinessDate | null
    /** The first promise: the accepted version's delivery date, set once here and never overwritten. */
    readonly originalPromiseDate: BusinessDate | null
    readonly priority: 0
    readonly noWithdrawal: boolean
    /** The version asks a deposit: production waits for it (the work orders' deposit gate). */
    readonly depositRequired: boolean
    readonly netAmount: number
    readonly vatAmount: number
    readonly grossAmount: number
    readonly costAmount: number | null
  }
  readonly lines: readonly (Omit<AcceptedLine, 'id' | 'revisionReleased' | 'styleRevisionId'> & { readonly quoteLineId: string; readonly styleRevisionId: string | null })[]
  /** The basis the copied unit prices are on (the order's tax mode says it again: priceBasisOf). */
  readonly priceBasis: PriceBasis
}

/**
 * The order of an accepted version (SAL-200 "quote to order in one step", SAL-203): its lines and size grids as
 * accepted, unit prices on the version's basis (net for a business, VAT included for a consumer) with the VAT and the
 * costs, the version's totals, tax mode, currency, language, buyer and delivery address, payment terms and promise date
 * (also the first promise). A line's style revision is fixed only when it is the style's RELEASED one (a quote may be
 * priced on a draft revision: the work order chooses then).
 */
export function orderFromVersion(version: AcceptedVersion, lines: readonly AcceptedLine[]): OrderDraft {
  return {
    header: {
      status: 'CONFIRMED',
      orderDate: version.acceptedOn,
      currency: version.currency,
      language: version.language,
      taxMode: version.taxMode,
      billTo: version.billTo,
      shipTo: version.shipTo,
      paymentTerms: version.paymentTerms,
      customerRef: version.customerRef,
      requestedDate: null,
      promiseDate: version.promiseDate,
      originalPromiseDate: version.promiseDate,
      priority: 0,
      noWithdrawal: version.noWithdrawal,
      depositRequired: (version.depositAmount ?? 0) > 0,
      netAmount: version.netAmount,
      vatAmount: version.vatAmount,
      grossAmount: version.grossAmount,
      costAmount: version.costAmount,
    },
    lines: [...lines]
      .sort((a, b) => a.seq - b.seq)
      .map((line) => ({
        quoteLineId: line.id,
        seq: line.seq,
        kind: line.kind,
        feeKind: line.feeKind ?? null,
        styleId: line.styleId,
        styleRevisionId: line.revisionReleased ? line.styleRevisionId : null,
        colourwayId: line.colourwayId,
        measurementProfileId: line.measurementProfileId,
        baseSize: line.baseSize,
        description: line.description,
        note: line.note,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        netAmount: line.netAmount,
        vatRatePct: line.vatRatePct,
        vatNature: line.vatNature,
        vatAmount: line.vatAmount,
        unitCost: line.unitCost,
        costAmount: line.costAmount,
        sizes: line.sizes.map((size) => ({ size: size.size, quantity: size.quantity, unitPrice: size.unitPrice })),
      })),
    priceBasis: priceBasisOf(version.taxMode),
  }
}

// ---- what a person may do next --------------------------------------------------------------------------------------

export const ORDER_ACTIONS = ['changePromise', 'markReady', 'cancel', 'close', 'openAgain'] as const
export type OrderAction = (typeof ORDER_ACTIONS)[number]

export interface ActionView {
  readonly action: OrderAction
  /** It can run now (a reason may still be asked: `needsReason`). */
  readonly allowed: boolean
  readonly needsReason: boolean
  /** Why it is held, in words (null when allowed). */
  readonly held: string | null
}

/**
 * The record's actions by state (the design's band: the next step by state, held with its first blocking reason). Who
 * may run them is the API's (orders.manage; closing an order that is not settled also orders.close).
 */
export function orderActions(status: SalesOrderStatus, facts: SalesOrderFacts): ActionView[] {
  const actions: ActionView[] = []
  if (!FINAL_STATUSES.includes(status)) actions.push({ action: 'changePromise', allowed: true, needsReason: true, held: null })
  // B-OO-002 (order overview N13, Owner D1): listed while in production, allowed only once quality released every piece (the
  // catch-up before the system's own follow); held with the counts, so a person never tells the customer "Ready" while nothing may ship.
  if (status === 'IN_PRODUCTION') {
    const released = facts.released === true
    actions.push({ action: 'markReady', allowed: released, needsReason: true, held: released ? null : readyHeldWords(facts.releasedPieces) })
  }
  if (CANCEL_STATUSES.includes(status)) {
    const check = canTransition(salesOrderMachine, status, 'CANCELLED', { ...facts, reason: 'asked' })
    actions.push({ action: 'cancel', allowed: check.ok, needsReason: true, held: check.ok ? null : `Cancelling needs ${check.missing.join(' and ')}.` })
  }
  // F-SA-201: a delivered order closes as a shipped one does (DELIVERED → CLOSED; the close command's guard).
  if (status === 'SHIPPED' || status === 'DELIVERED') {
    const settled = facts.settlement?.settled === true
    actions.push({
      action: 'close',
      allowed: true,
      needsReason: !settled,
      held: settled ? null : `Not settled: ${missingWords(facts.settlement)} Closing it anyway needs a reason and the right to close unsettled orders.`,
    })
  }
  if (status === 'CLOSED') actions.push({ action: 'openAgain', allowed: true, needsReason: true, held: null })
  return actions
}
