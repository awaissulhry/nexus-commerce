import type { Order } from '../../api'
import type { Leg } from './legs/api'
import type { OrderWarningKind } from '@nexus/factory-domain/sales/warnings/kinds'
import { legAsks, type LegAct } from './legs/model'
import type { RowAct } from './doors'
import { madeElsewhereChip } from './elsewhere/model'
import { customerNameOf } from '../../../../../lib/order-cells/customer-name' // owr-s2-39a step 2: the customer's short name (the ONE rule)
import { goodsOf, type AtWarehouse, type Received, type ShipmentRow, type WhereModel } from './where'
import type { LineLabels } from '../../../../../lib/order-lines/line-label' // owr-a-f15b (W10): a line's name
import type { BasketCard } from '../../../../../lib/production/baskets-board' // owr-buildc-f6 (W17): the order's baskets
import type { Department } from '../../../../../lib/department/model'
import { basketNameOf } from '../../../../../lib/production/basket-name'
import { basketsWhereOf } from '../overview/lines-progress' // owr-buildc-f6 (W17): the ONE rule of the basket furthest behind (the lead's row 4)

/**
 * owb-ss-lm1d (look match, ship.js `shipmentsTab`; the S3 lead's yes 2026-11-28: "the full copy … nothing is lost") — the order's
 * Shipments tab as the prototype draws it, pure:
 *
 *   Where every garment is   ONE bar that adds up to what was ordered, the chips under it that filter (Ordered · each part), and the
 *                            piece table: Piece · Where it is · Shipment · Parcel (one row per style · colour · size and place).
 *   Shipments                ONE line per shipment ("SH-… · 4 pieces · 1 parcel" / "To … · carrier · Also carries … · Left …"), its
 *                            state chip, its next step, and the door that opens it (Warehouse's shipment page: the parcels, the size
 *                            grids, the dates, the DDT, every act of the old row ⋯). A shipment that sits at our warehouse gets its
 *                            note under the line ("It waits at Milan warehouse for the customer's label." + Send on to the customer).
 *
 * The numbers are the section's own (whereOf: the order read's counts, never typed); the bar splits Shipped into Delivered and Shipped
 * by what each shipment carries (when every contents is read).
 */

/** The parts of the bar, in its order (the prototype's WHERE: delivered · shipped · at our warehouse · packed · draft · ready · making). */
export const PARTS = ['delivered', 'shipped', 'atWarehouse', 'packed', 'draft', 'planned', 'back', 'ready', 'making', 'closed'] as const
export type Part = (typeof PARTS)[number]

/** A part's tone (the DS grid tones) and its strength (three greens of one family say how far a piece is: delivered full · shipped · ready light). */
export const PART_LOOK: Readonly<Record<Part, { readonly tone: 'emerald' | 'slate' | 'violet' | 'purple' | 'orange' | 'yellow'; readonly strength: 1 | 2 | 3 }>> = Object.freeze({
  delivered: { tone: 'emerald', strength: 1 },
  shipped: { tone: 'emerald', strength: 2 },
  atWarehouse: { tone: 'slate', strength: 1 },
  packed: { tone: 'violet', strength: 1 },
  draft: { tone: 'purple', strength: 1 },
  planned: { tone: 'violet', strength: 2 },
  back: { tone: 'yellow', strength: 1 },
  ready: { tone: 'emerald', strength: 3 },
  making: { tone: 'orange', strength: 1 },
  closed: { tone: 'slate', strength: 3 },
})

export interface BarPart {
  readonly part: Part
  readonly n: number
}

const sumOf = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0)

/** The pieces of this order on the DELIVERED shipments (each contents read; never more than what left). */
function deliveredOf(rows: readonly ShipmentRow[], shipped: number, split: boolean): number {
  if (!split) return 0
  const delivered = sumOf(rows.filter((row) => row.status === 'DELIVERED').map((row) => sumOf((row.contents ?? []).map((entry) => entry.pieces))))
  return Math.min(delivered, shipped)
}

/** The bar: every part that holds a piece, in the bar's order; the parts add up to what was ordered. */
export function barOf(where: Pick<WhereModel, 'totals' | 'split'>, rows: readonly ShipmentRow[]): BarPart[] {
  const delivered = deliveredOf(rows, where.totals.shipped, where.split)
  const counts: Record<Part, number> = { ...where.totals, delivered, shipped: where.totals.shipped - delivered }
  return PARTS.filter((part) => counts[part] > 0).map((part) => ({ part, n: counts[part] }))
}

/** Making: before the print the prototype says "Waits for the print"; after it, "In production". */
export const makingWordOf = (order: Pick<Order, 'status'>): 'making' | 'waits' => (order.status === 'CONFIRMED' ? 'waits' : 'making')

// ---- the piece table -------------------------------------------------------------------------------------------------------------

export interface PieceRow {
  readonly key: string
  readonly lineId: string
  /** owr-a-f15b (F15 W10): the line's name, "Race suit 1" (lib/order-lines/line-label); a line whose kind is not known: "DEMO-JKT-01 · Nero" (a made-to-measure line: its style alone). */
  readonly label: string
  readonly size: string | null
  readonly pieces: number
  readonly part: Part
  readonly shipment: { readonly id: string; readonly number: string } | null
  readonly parcel: { readonly seq: number; readonly number: string | null } | null
  /** The line's picture (the order read's small preview); null: none. */
  readonly picture: { readonly url: string; readonly expiresAt: string } | null
}

type Line = Order['lines'][number]

const labelOf = (line: Line): string => [line.style?.code ?? line.style?.name ?? '—', line.colourway?.name ?? line.colourway?.code ?? null].filter((part): part is string => !!part).join(' · ')

/** Where a shipment's pieces are, by its state (a returned shipment received back: none — they count as ready again). */
function partOfShipment(row: ShipmentRow, atWarehouse: AtWarehouse | null, received: Received | null): Part | null {
  if (row.status === 'DELIVERED') return 'delivered'
  if (row.status === 'SHIPPED') return atWarehouse?.has(row.id) ? 'atWarehouse' : 'shipped'
  if (row.status === 'PACKED') return 'packed'
  if (row.status === 'DRAFT') return 'draft'
  if (row.status === 'RETURNED') return received?.get(row.id) === false ? 'back' : null
  return null
}

/**
 * Every piece of the order in one row per style · colour · size and place: what each shipment carries (by its parcels: "Parcel 2 ·
 * number"), then what is ready, still to make, or closed short (the section's counted cells). The prototype's rows are one basket
 * each; here a row is a size of a colour line with its pieces ("· 4 pieces").
 */
export function pieceRowsOf(order: Pick<Order, 'lines' | 'chain'>, where: Pick<WhereModel, 'mode' | 'split'>, cells: readonly { readonly lineId: string; readonly size: string | null; readonly buckets: Readonly<Record<'ready' | 'making' | 'closed' | 'planned', number>> }[], atWarehouse: AtWarehouse | null, received: Received | null, labels?: LineLabels): PieceRow[] {
  const lines = new Map(goodsOf(order).map((line) => [line.id, line]))
  const out: PieceRow[] = []
  const push = (lineId: string, size: string | null, pieces: number, part: Part, shipment: PieceRow['shipment'], parcel: PieceRow['parcel']) => {
    const line = lines.get(lineId)
    if (!line || pieces <= 0) return
    out.push({ key: `${part}:${shipment?.id ?? '-'}:${parcel?.seq ?? '-'}:${lineId}:${size ?? '-'}`, lineId, label: labels?.get(lineId) ?? labelOf(line), size, pieces, part, shipment, parcel, picture: line.picture?.small ?? null })
  }
  for (const row of order.chain.shipments) {
    if (row.status === 'CANCELLED' || !row.contents) continue
    const part = partOfShipment(row, atWarehouse, received)
    if (!part) continue
    // Not told apart (some contents unread): a draft's and a packed one's pieces come from the counted cells instead ("On a shipment").
    if (!where.split && (part === 'draft' || part === 'packed')) continue
    const ref = { id: row.id, number: row.number }
    for (const entry of row.contents) {
      let left = entry.pieces
      for (const parcel of row.parcels ?? []) {
        const inside = sumOf((parcel.contents ?? []).filter((item) => item.lineId === entry.lineId && item.size === entry.size).map((item) => item.pieces))
        const here = Math.min(inside, left)
        if (here <= 0) continue
        push(entry.lineId, entry.size, here, part, ref, { seq: parcel.seq, number: parcel.number })
        left -= here
      }
      push(entry.lineId, entry.size, left, part, ref, null)
    }
  }
  if (where.mode === 'counted') {
    for (const cell of cells) {
      if (!where.split) push(cell.lineId, cell.size, cell.buckets.planned, 'planned', null, null)
      push(cell.lineId, cell.size, cell.buckets.ready, 'ready', null, null)
      push(cell.lineId, cell.size, cell.buckets.making, 'making', null, null)
    }
  }
  for (const cell of cells) push(cell.lineId, cell.size, cell.buckets.closed, 'closed', null, null)
  return out
}

// ---- owr-buildc-f6 (W17; P ship.js:25-28 whereChip, ship.js:157 the basket id): what S5's baskets add to a piece row ---------------------

/** The order's baskets as the page reads them (S5's board: the card names its order line; `outside`: at an outside step, never ready). */
type RowBaskets = readonly { readonly card: BasketCard; readonly dept: Department | null; readonly outside?: boolean }[] | null | undefined

export interface RowBasketFacts {
  /** A row still in work: the department of the line's basket furthest behind (the lead's row-4 rule); null: today's chip. */
  readonly dept: Department | null
  /** The baskets' names ("B-0405") after the label; empty: none said. */
  readonly names: readonly string[]
}

/**
 * owr-buildc-f6 (W17; P ship.js:25-28 whereChip, ship.js:157) — per piece row, what the order's baskets say: a row in work ("making") of a
 * line with a basket at a department wears that department (lines-progress basketsWhereOf: the basket furthest behind); the baskets'
 * names follow the label only when the row is the line's ONLY row of its place (in work: its baskets at a department; ready: its ready
 * baskets) — a board card names no size, so on a line split over sizes no basket is given to a row. No basket (before the print, a chain
 * order, a reader the board refuses) or only an outside step: nothing (today's chip). Shipped, delivered, at our warehouse, packed and
 * draft rows: nothing. Keyed by the row's key.
 */
export function rowBasketsOf(rows: readonly Pick<PieceRow, 'key' | 'lineId' | 'part'>[], baskets: RowBaskets): ReadonlyMap<string, RowBasketFacts> {
  const out = new Map<string, RowBasketFacts>()
  if (!baskets || baskets.length === 0) return out
  const only = (row: Pick<PieceRow, 'lineId' | 'part'>) => rows.filter((other) => other.lineId === row.lineId && other.part === row.part).length === 1
  for (const row of rows) {
    if (row.part !== 'making' && row.part !== 'ready') continue
    const mine = baskets.filter((entry) => entry.card.salesOrderLineId === row.lineId)
    const atDept = mine.filter((entry) => entry.dept !== null)
    const lead = row.part === 'making' ? basketsWhereOf(atDept) : null
    const named = row.part === 'making' ? atDept : mine.filter((entry) => entry.dept === null && entry.outside !== true)
    const names = only(row) ? named.flatMap((entry) => (entry.card.code ? [basketNameOf(entry.card.code)] : [])) : []
    const dept = lead?.kind === 'dept' ? lead.dept : null
    if (dept || names.length > 0) out.set(row.key, { dept, names })
  }
  return out
}
// ---- end owr-buildc-f6 (W17)

/** The chip's filter: Ordered (every row) or one part. */
export type PieceFilter = 'all' | Part
export const filteredRows = (rows: readonly PieceRow[], filter: PieceFilter): PieceRow[] => (filter === 'all' ? [...rows] : rows.filter((row) => row.part === filter))

// ---- one line per shipment -------------------------------------------------------------------------------------------------------

export interface ShipLine {
  readonly id: string
  readonly number: string
  readonly status: string
  /** This order's pieces on it (null: its contents are not read), and every piece it carries (with the other orders'). */
  readonly mine: number | null
  readonly all: number | null
  readonly parcels: number | null
  /** Where it goes: our warehouse first (its name), else the customer. */
  readonly to: { readonly kind: 'warehouse'; readonly name: string } | { readonly kind: 'customer'; readonly name: string }
  readonly sentOn: boolean
  /** Pieces of it left our warehouse on their own: each arrives by itself. */
  readonly apart: boolean
  readonly carrier: string | null
  readonly transportBy: 'CARRIER' | 'SENDER' | 'RECIPIENT' | null
  readonly others: readonly string[]
  readonly leftAt: string | null
  readonly expectedAt: string | null
  readonly deliveredAt: string | null
  /** Arrived at our warehouse (the leg). */
  readonly arrivedAt: string | null
  readonly tracking: readonly string[]
  readonly held: boolean
  readonly atWarehouse: boolean
  /** Where it came from or went (the old row's chips, kept as words): split from SH-…, merged into SH-…. */
  readonly splitFrom: string | null
  readonly mergedInto: string | null
  /** Its paper: the live DDT's number, "Made elsewhere · DDT …" (F-OP-123), or it travels without a DDT (set by hand). */
  readonly ddt: string | null
  readonly elsewhere: ReturnType<typeof madeElsewhereChip>
  readonly noDdt: boolean
}

export function shipLineOf(row: ShipmentRow, order: Pick<Order, 'id' | 'party'>, leg: Pick<Leg, 'state' | 'warehouse' | 'arrivedAt' | 'gone'> | null): ShipLine {
  const mine = row.contents ? sumOf(row.contents.map((entry) => entry.pieces)) : null
  // The tracking: the number typed for it, else its parcels' (the tracking read's, else the parcels' own numbers).
  const tracking = row.tracking ? (row.tracking.number ? [row.tracking.number] : row.tracking.parcels.map((parcel) => parcel.number)) : (row.parcels ?? []).flatMap((parcel) => (parcel.number ? [parcel.number] : []))
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    mine,
    all: mine === null ? null : mine + (row.otherPieces ?? 0),
    parcels: row.parcels ? row.parcels.length : null,
    // owr-s2-39a step 2 (look round 7 W-14f "C-name"; P/ship.js:148 `cn = esc(custOf(o).name)`): "To Seed Racing", the short name.
    to: leg ? { kind: 'warehouse', name: leg.warehouse.name } : { kind: 'customer', name: order.party ? customerNameOf(order.party) : '' },
    sentOn: leg?.state === 'SENT_ON',
    apart: (leg?.gone ?? 0) > 0,
    carrier: row.carrier?.name ?? row.carrier?.code ?? null,
    transportBy: row.transportBy ?? null,
    others: (row.orders ?? []).filter((entry) => entry.id !== order.id).map((entry) => entry.number),
    leftAt: row.shippedAt,
    expectedAt: row.status === 'DELIVERED' ? null : (row.expectedDeliveryAt ?? null),
    deliveredAt: row.deliveredAt,
    arrivedAt: leg?.arrivedAt ?? null,
    tracking: [...new Set(tracking)],
    held: (row.holds ?? []).length > 0,
    atWarehouse: leg?.state === 'AT_OUR_WAREHOUSE',
    splitFrom: row.splitFrom?.number ?? null,
    mergedInto: row.mergedInto?.number ?? null,
    ddt: row.ddt?.number ?? null,
    elsewhere: madeElsewhereChip(row),
    noDdt: madeElsewhereChip(row) === null && row.ddtRequired === false && row.status !== 'CANCELLED',
  }
}

/**
 * The line's ONE next step (the prototype's: Pack it… · Ship it · It arrived at the warehouse · Mark delivered), the real app's legal
 * steps kept: a draft → **Pack it…** (pack and send) or **Open the plan…** (plan only); packed → **Ship it** once its papers are done
 * (owr-s3-5: the row ships at once, ship.js shRow `shShip`), else Warehouse's own next legal step there ("Next: issue the DDT ›" — law:
 * the DDT is ONE path, in Warehouse); on its way to our warehouse → **It arrived at the warehouse** (at once, owr-s3-5); on its way to
 * the customer → **Mark delivered…** (Warehouse's window, held with why); never while it lies in our warehouse, nor of the whole once pieces of it
 * left there on their own (the row's menu still has it, and the server asks). A held shipment, or none to do: nothing (packed goods held for the
 * credit limit alone: ./rows.ts nextOf says that the press asks for the yes).
 *
 * owr-s3-5 step 2 (plan.md § 1 "a second door"): Pack it… / Open the plan… and the row's expand button open the shipment WINDOW
 * (warehouse/shipments/window) on the same Warehouse commands; its page stays one click away from the window.
 */
export type NextAct =
  | { readonly kind: 'open'; readonly word: 'pack' | 'plan' }
  | { readonly kind: 'ship' }
  | { readonly kind: 'step'; readonly step: 'pack' | 'ddt' | 'hand'; readonly tab: 'lines' | 'documents' | 'carrier' }
  | { readonly kind: 'leg'; readonly act: LegAct }
  | { readonly kind: 'row'; readonly act: RowAct }
  | null

export function nextActOf(line: Pick<ShipLine, 'status' | 'held'> & Partial<Pick<ShipLine, 'to' | 'sentOn' | 'apart'>>, input: { readonly plan: boolean; readonly send: boolean; readonly legActs: readonly LegAct[]; readonly rowActs: readonly RowAct[]; readonly step: { readonly kind: 'step'; readonly step: 'pack' | 'ddt' | 'hand'; readonly tab: 'lines' | 'documents' | 'carrier' } | { readonly kind: 'held' } | null }): NextAct {
  if (line.held && line.status !== 'PACKED') return null
  if (line.status === 'DRAFT') return input.send ? { kind: 'open', word: 'pack' } : input.plan ? { kind: 'open', word: 'plan' } : null
  if (line.status === 'PACKED') {
    if (!input.send || !input.step || input.step.kind !== 'step') return null
    // owr-s3-5: the papers are done (only the hand-over is left) → Ship it, at once; else Warehouse's next legal step (one DDT path).
    return input.step.step === 'hand' ? { kind: 'ship' } : input.step
  }
  if (input.legActs.includes('ARRIVED')) return { kind: 'leg', act: 'ARRIVED' }
  if (line.status === 'SHIPPED') {
    if (line.apart || (line.to?.kind === 'warehouse' && !line.sentOn)) return null
    const delivered = input.rowActs.find((act) => act.id === 'delivered' && act.held === null)
    return delivered ? { kind: 'row', act: delivered } : null
  }
  return null
}

/**
 * The note under a shipment that sits at our warehouse: it waits for the customer's label, or the label is here (send it on). owr-s3-5
 * (R6 B3): a payment that is due is said here BEFORE Send on (the legs read's paymentDue): a yellow line; the press goes on with it.
 */
export interface WarehouseNote {
  readonly kind: 'waits' | 'label'
  readonly place: string
  readonly paymentDue: boolean
  /** What else is open about it, said here before Send on too. */
  readonly asks: readonly OrderWarningKind[]
}

export function warehouseNoteOf(leg: Pick<Leg, 'state' | 'warehouse' | 'label' | 'paymentDue' | 'leavingAsks'> | null): WarehouseNote | null {
  if (!leg || leg.state !== 'AT_OUR_WAREHOUSE') return null
  return { kind: leg.label ? 'label' : 'waits', place: leg.warehouse.name, paymentDue: leg.paymentDue, asks: legAsks(leg).filter((kind) => kind !== 'PAYMENT_DUE_AT_SHIP') }
}
