import type { OrderWarningKind } from '@nexus/factory-domain/sales/warnings/kinds'
import { titleOf } from '../../../sales/orders/record/shipments/ways/model'
import type { ReadyOrder, Shipment, ShipmentStatus } from '../api'
import type { Transport } from '../booking/api'
import type { CreditYes, Holds } from '../holds/api'
import type { MoveTargets } from '../queue/move/api'
import { sized } from '../../../../lib/size'

/**
 * owr-s3-5 step 2 (plan.md § 1 "the design's shipment window as a second door"; PL-review OVR B4; R6 B4; prototype `ship.js:173-187`
 * shipModal) — THE SHIPMENT WINDOW, pure: where it goes and who carries it, the parcels with their pieces and tracking numbers, what may
 * still go on it, the hold and the cancel, and the ONE next step in the foot. It is a second DOOR onto the SAME Warehouse commands as the
 * shipment's page (pack, unpack, ship, the parcels, the carrier, the expected day, holds, split, merge, add lines): one legal path stays —
 * the DDT, the labels and the papers are issued on the shipment's page in Warehouse (law: ONE DDT), and the window links there.
 *
 * Who: PLAN (shipping.plan or shipping.manage) changes a draft — parcels, pieces, what goes on it, the carrier, the hold, the cancel; PACK
 * AND SEND (shipping.manage) packs, unpacks, ships, and says it arrived / was delivered (ship.js mayShip / maySend).
 */

/** The design's carriers (ship.js CARRIERS): four by name, our own driver, the customer's carrier. */
export const CARRIER_CHIPS = ['DHL', 'UPS', 'FedEx', 'GLS', 'OWN', 'CUSTOMER'] as const
export type CarrierChip = (typeof CARRIER_CHIPS)[number]
const NAMED: readonly CarrierChip[] = ['DHL', 'UPS', 'FedEx', 'GLS']

/** The window's state: a draft (a plan), packed, on its way, or done (delivered, came back, cancelled). */
export type Phase = 'draft' | 'packed' | 'shipped' | 'done'

export const phaseOf = (status: ShipmentStatus): Phase => (status === 'DRAFT' ? 'draft' : status === 'PACKED' ? 'packed' : status === 'SHIPPED' ? 'shipped' : 'done')

/** The head's tile (ship.js SH_STATE: draft slate file · packed violet package · shipped emerald truck · delivered emerald checks · cancelled slate x). */
export function headOf(status: ShipmentStatus, atOurWarehouse: boolean): { readonly tone: 'slate' | 'violet' | 'emerald'; readonly icon: 'draft' | 'packed' | 'shipped' | 'delivered' | 'warehouse' | 'cancelled' | 'returned' } {
  if (status === 'DRAFT') return { tone: 'slate', icon: 'draft' }
  if (status === 'PACKED') return { tone: 'violet', icon: 'packed' }
  if (status === 'SHIPPED') return atOurWarehouse ? { tone: 'slate', icon: 'warehouse' } : { tone: 'emerald', icon: 'shipped' }
  if (status === 'DELIVERED') return { tone: 'emerald', icon: 'delivered' }
  if (status === 'RETURNED') return { tone: 'slate', icon: 'returned' }
  return { tone: 'slate', icon: 'cancelled' }
}

/** The lives a shipment that left shares with its orders (the order's life chip says them: ONE chip for one status in every door). */
export type ShipmentLife = 'SHIPPED' | 'AT_OUR_WAREHOUSE' | 'DELIVERED'

/**
 * owr-s3-15 (look re-shoot 3, D1; prototype ship.js:29 shChip) — which chip the head wears. A shipment that left wears the ORDER's life
 * chip: At our warehouse (the warehouse leg holds it), Shipped, Delivered (ui.js:29 lifeChip). null: a state only a shipment has —
 * Draft, Packed, Returned, Cancelled — the design's line chip in the head tile's tone (rec.js:30 qline).
 */
export function chipLifeOf(status: ShipmentStatus, atOurWarehouse: boolean): ShipmentLife | null {
  if (atOurWarehouse) return 'AT_OUR_WAREHOUSE'
  return status === 'SHIPPED' ? 'SHIPPED' : status === 'DELIVERED' ? 'DELIVERED' : null
}

/**
 * The carrier chip the shipment has now: the customer collects · our own van · a carrier by name (a carrier booked through the label
 * service keeps its own name: `other`). None chosen: null (ship.js "Carrier not chosen" / "No carrier yet").
 */
export function carrierOf(shipment: Pick<Shipment, 'transportBy' | 'carrierName' | 'carrierCode'>, transport: Pick<Transport, 'arrangement'> | null): { readonly chip: CarrierChip | null; readonly other: string | null } {
  if (shipment.transportBy === 'RECIPIENT' || transport?.arrangement === 'CUSTOMER_COLLECTS') return { chip: 'CUSTOMER', other: null }
  if (shipment.transportBy === 'SENDER' || transport?.arrangement === 'OWN_VAN') return { chip: 'OWN', other: null }
  const name = (shipment.carrierName ?? shipment.carrierCode ?? '').trim()
  if (!name) return { chip: null, other: null }
  const named = NAMED.find((chip) => chip.toLowerCase() === name.toLowerCase())
  return named ? { chip: named, other: null } : { chip: null, other: name }
}

/** What a carrier chip writes, on the Warehouse's own commands (own transport: our van or a carrier by hand; the customer collects). */
export type CarrierWrite = { readonly kind: 'arrange'; readonly mode: 'OWN_VAN'; readonly carrierName: null } | { readonly kind: 'arrange'; readonly mode: 'MANUAL_CARRIER'; readonly carrierName: string } | { readonly kind: 'recipient' }

export function carrierWriteOf(chip: CarrierChip): CarrierWrite {
  if (chip === 'OWN') return { kind: 'arrange', mode: 'OWN_VAN', carrierName: null }
  if (chip === 'CUSTOMER') return { kind: 'recipient' }
  return { kind: 'arrange', mode: 'MANUAL_CARRIER', carrierName: chip }
}

// ---- the parcels ---------------------------------------------------------------------------------------------------------------

export interface PieceRow {
  readonly lineId: string
  /** The order it belongs to ("SO-2026-0041"); null: not said. */
  readonly order: string | null
  /** "DEMO-JKT-01 · Nero · size 50". */
  readonly label: string
  readonly quantity: number
}

export interface ParcelBox {
  /** null: the pieces not in a parcel yet. */
  readonly id: string | null
  readonly seq: number | null
  readonly pieces: number
  readonly orders: number
  /** The number typed for it, else its label's (read only). */
  readonly tracking: string
  /** A number may be typed now (no carrier label on it; the server's answer). */
  readonly trackingMay: boolean
  readonly rows: readonly PieceRow[]
}

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0)

/** Each parcel with its pieces, by its number; the pieces in no parcel yet last (the design: every piece sits in a parcel). */
export function parcelsOf(shipment: Pick<Shipment, 'parcels' | 'lines' | 'salesOrders' | 'salesOrder' | 'salesOrderId'>, transport: Pick<Transport, 'parcels'> | null): ParcelBox[] {
  const numbers = new Map<string, string>([[shipment.salesOrderId, shipment.salesOrder.number], ...(shipment.salesOrders ?? []).map((order): [string, string] => [order.id, order.number])])
  const rowOf = (line: Shipment['lines'][number]): PieceRow => ({ lineId: line.id, order: numbers.get(line.salesOrderId ?? '') ?? null, label: [line.styleCode, line.colourwayName, sized(line.size)].filter(Boolean).join(' · '), quantity: line.quantity })
  const box = (id: string | null, seq: number | null, lines: Shipment['lines'], tracking: string, trackingMay: boolean): ParcelBox => ({
    id,
    seq,
    pieces: sum(lines.map((line) => line.quantity)),
    orders: new Set(lines.map((line) => line.salesOrderId ?? '')).size,
    tracking,
    trackingMay,
    rows: lines.map(rowOf),
  })
  const read = new Map((transport?.parcels ?? []).map((parcel) => [parcel.id, parcel]))
  const out = [...shipment.parcels]
    .sort((a, b) => a.seq - b.seq)
    .map((parcel) => {
      const told = read.get(parcel.id)
      const tracking = told?.typed?.number ?? told?.label?.number ?? parcel.trackingNumber ?? ''
      return box(parcel.id, parcel.seq, shipment.lines.filter((line) => line.parcelId === parcel.id), tracking, told?.may.allowed === true)
    })
  const loose = shipment.lines.filter((line) => line.parcelId === null || !shipment.parcels.some((parcel) => parcel.id === line.parcelId))
  if (loose.length > 0 || out.length === 0) out.push(box(null, null, loose, '', false))
  return out
}

// ---- what may still go on it (ship.js "Put more on this shipment") -------------------------------------------------------------

export interface MoreOrder {
  readonly salesOrderId: string
  readonly number: string
  /** owr-s3-fin2 (audit row 27; ship.js:180 "SO · subject"): the order in a few words, as Ready to ship names it (its first style, "+N"). */
  readonly title: string
  readonly pieces: number
  /** This order is on the shipment already (more of its pieces are ready). */
  readonly onIt: boolean
  readonly cells: readonly { readonly workOrderSizeId: string; readonly quantity: number }[]
}

/** The same customer's orders with released pieces in no shipment that may join this one (the read's verdict), each with what it adds. */
export function moreOrdersOf(shipment: Pick<Shipment, 'partyId' | 'salesOrderId' | 'salesOrders'>, ready: readonly ReadyOrder[]): MoreOrder[] {
  const on = new Set([shipment.salesOrderId, ...(shipment.salesOrders ?? []).map((order) => order.id)])
  return ready
    .filter((order) => order.partyId === shipment.partyId && (order.shipsWith == null || order.shipsWith.allowed))
    .map((order) => {
      const cells = order.cells.filter((cell) => cell.shippable > 0).map((cell) => ({ workOrderSizeId: cell.workOrderSizeId, quantity: cell.shippable }))
      return { salesOrderId: order.salesOrderId, number: order.number, title: titleOf(order), pieces: sum(cells.map((cell) => cell.quantity)), onIt: on.has(order.salesOrderId), cells }
    })
    .filter((order) => order.pieces > 0)
}

/** The same customer's other drafts this one may take in ("Merge into this one"). */
export const draftsOf = (targets: Pick<MoveTargets, 'targets'> | null): MoveTargets['targets'] => [...(targets?.targets ?? [])]

/** What a read gave: its answer, or why it failed (the caller's words for a failed read — here a key of `shipments`). */
export type ReadAnswer<T> = { readonly value: T } | { readonly failed: string }

/** A read with its failure KEPT as the reason, never thrown away: the caller can then say it. */
export const answered = <T>(read: Promise<T>, problemOf: (error: unknown) => string): Promise<ReadAnswer<T>> =>
  read.then(
    (value): ReadAnswer<T> => ({ value }),
    (error: unknown): ReadAnswer<T> => ({ failed: problemOf(error) }),
  )

/** What the read gave; null when it failed — a null that is NEVER drawn alone: `failedOf` says the failure beside it. */
export const valueOf = <T>(read: ReadAnswer<T>): T | null => ('value' in read ? read.value : null)

/** Why the read failed (the reason to say in its section's place); null: it answered. */
export const failedOf = (read: ReadAnswer<unknown>): string | null => ('failed' in read ? read.failed : null)

/** What "Put more on this shipment" read: the ready orders, the other drafts, and — when a read failed — its reason. */
export interface MoreRead {
  readonly ready: readonly ReadyOrder[]
  readonly targets: MoveTargets | null
  /** A read behind the group failed: the reason (a key of `shipments`); null: both answered, or neither was asked. */
  readonly failed: string | null
}

/** A reader who may not plan, or a shipment that is no draft: the two reads are not made, and nothing failed. */
export const MORE_NOT_ASKED: MoreRead = Object.freeze({ ready: [], targets: null, failed: null })

/**
 * owr-s3-17 (honest UI; look/S3.md re-shoot 4 "seen in the round": the copy answered "Too many requests" and the window drew no "Put
 * more on this shipment", with no word) — the two reads behind the group: the customer's ready orders and its other drafts. A read
 * that failed is SAID in the group's place, with its reason and Try again; it is never an empty list, which reads "there is nothing
 * to add". What the other read gave is still drawn. Two failures: the first one's reason.
 */
export function moreReadOf(ready: ReadAnswer<readonly ReadyOrder[]>, targets: ReadAnswer<MoveTargets>): MoreRead {
  return { ready: valueOf(ready) ?? [], targets: valueOf(targets), failed: failedOf(ready) ?? failedOf(targets) }
}

// ---- the notes and the foot ----------------------------------------------------------------------------------------------------

export interface Rights {
  readonly plan: boolean
  readonly send: boolean
}

/** The hold in force (the first), who placed it and why, and whether this reader may lift it (a money hold: finance only). */
export function holdOf(holds: Pick<Holds, 'holds'> | null): { readonly id: string; readonly by: string | null; readonly why: string | null; readonly mayLift: boolean; /** The app's own for the credit: it goes with a yes. */ readonly yes: CreditYes | null } | null {
  const hold = (holds?.holds ?? []).find((entry) => entry.inForce)
  return hold ? { id: hold.id, by: hold.placedBy, why: hold.words, mayLift: hold.mayRelease, yes: hold.yes } : null
}

/**
 * owr-s3-fin1 (finish audit row 26, DEAD; prototype ship.js:185 + :112 shCancel) — "Cancel the shipment" asks nothing: the design's button
 * works on a draft or packed shipment, also one ON HOLD (where the hold's field is not drawn). The Warehouse keeps a reason with every
 * cancel, so the window sends what the person typed in the hold's field (not on hold), else the design's own history note for a cancel
 * ("The pieces are free again", ship.js:112).
 */
export const cancelReasonOf = (held: boolean, typed: string, note: string): string => (!held && typed.trim()) || note

/** "No carrier yet" (ship.js): before it leaves — you can ship, choose it now or after; after it left — choose it: the customer sees it. */
export function noCarrierOf(phase: Phase, carrier: { readonly chip: CarrierChip | null; readonly other: string | null }, rights: Rights): 'before' | 'after' | null {
  if (!rights.send || carrier.chip !== null || carrier.other !== null) return null
  if (phase === 'draft' || phase === 'packed') return 'before'
  if (phase === 'shipped') return 'after'
  return null
}

export type FootAct = { readonly kind: 'pack' | 'paper' } | { readonly kind: 'ship'; readonly words: 'shipNow' | 'ship' | 'anyway' } | { readonly kind: 'arrived' } | { readonly kind: 'delivered' } | null

/** The door beside the foot's act (owr-b-69: + Undo delivered… / Undo returned… on a delivered or returned shipment). */
export type FootMore = 'pack' | 'unpack' | 'undoDelivered' | 'undoReturned' | null

/** owr-b-69 (BLOCKS D47): the undo the window may offer — the status it undoes; null: none. */
export type UndoMay = 'DELIVERED' | 'RETURNED' | null

/** owr-b-69 (BLOCKS D47): the right of Undo delivered / returned (factory-domain shipping/overrides/permissions SHIPPING_DELIVERY_UNDO). */
export const DELIVERY_UNDO_RIGHT = 'shipping.delivery.undo'

/**
 * owr-b-69 (BLOCKS D47): Undo delivered / returned… in the window — a delivered or returned shipment, for who holds its right (the person's
 * rights, as the window's other acts: no read before, so nothing that may fail is hidden). Its stops (a carrier return received) are the
 * API's: said in the window after the press, as any refusal.
 */
export const undoMayOf = (status: ShipmentStatus, permissions: readonly string[]): UndoMay => (permissions.includes(DELIVERY_UNDO_RIGHT) && (status === 'DELIVERED' || status === 'RETURNED') ? status : null)

/**
 * The foot (ship.js shipModal): a draft → **Pack…** (who packs), else Mark as packed + **Ship it now** · packed → Unpack + **Ship it** · shipped → Close + **It
 * arrived at the warehouse** (our warehouse first) or **Mark delivered** · else Close. A hold, or no pack-and-send right: Close only (a
 * planner reads "The shipping person packs and sends it."). After a 409 of warnings, the ship act says "Ship it anyway".
 * owr-s3-17 (honest UI): `legUnknown` — the read of the leg to our warehouse failed. A shipment that left then offers NEITHER act: which
 * one is right depends on that leg (to our warehouse first, or to the customer), no server check stands between "Mark delivered" and a
 * leg that is on its way, and delivered is taken back only with a reason (owr-b-69). The foot says Close; "Where it goes" says the failed
 * read with Try again.
 * owr-b-69 (BLOCKS D47): delivered or returned → Close + **Undo delivered…** / **Undo returned…** beside it, for who may (`undo`).
 */
export function footOf(phase: Phase, input: { readonly held: boolean; readonly rights: Rights; readonly toOurWarehouse: boolean; readonly arrivedMay: boolean; readonly deliveredMay: boolean; readonly warnings: readonly OrderWarningKind[] | null; readonly legUnknown?: boolean; /* owr-b-69 */ readonly undo?: UndoMay; /** The window "Pack…" is there for this person (shipping.pack); packed, its delivery note is missing. */ readonly packs?: boolean; readonly noPaper?: boolean }): { readonly act: FootAct; readonly more: FootMore; readonly planner: boolean } {
  const planner = input.rights.plan && !input.rights.send && phase !== 'done'
  // owr-b-69 (BLOCKS D47): delivered or returned — Close · Undo delivered… / Undo returned… beside it, for who holds its OWN right (not pack
  // and send); its stops are the API's, said after the press.
  if (phase === 'done') return { act: null, more: input.undo === 'DELIVERED' ? 'undoDelivered' : input.undo === 'RETURNED' ? 'undoReturned' : null, planner }
  if (!input.rights.send) return { act: null, more: null, planner }
  const anyway = (input.warnings ?? []).length > 0
  // Who packs has ONE way from here to the paper and the label: the window "Pack…" (pieces, weights, who brings it, "It leaves now").
  if (!input.held && input.packs && phase === 'draft') return { act: { kind: 'pack' }, more: null, planner }
  if (!input.held && input.packs && phase === 'packed' && input.noPaper) return { act: { kind: 'paper' }, more: 'unpack', planner }
  if (!input.held && phase === 'draft') return { act: { kind: 'ship', words: anyway ? 'anyway' : 'shipNow' }, more: 'pack', planner }
  if (!input.held && phase === 'packed') return { act: { kind: 'ship', words: anyway ? 'anyway' : 'ship' }, more: 'unpack', planner }
  if (phase === 'shipped') {
    if (input.legUnknown) return { act: null, more: null, planner }
    if (input.toOurWarehouse) return { act: input.arrivedMay ? { kind: 'arrived' } : null, more: null, planner }
    return { act: input.deliveredMay ? { kind: 'delivered' } : null, more: null, planner }
  }
  return { act: null, more: null, planner }
}

/** What leaving asks about it, as the read says it (an older answer: the payment only). */
export const leavingAsksOf = (shipment: { readonly paymentDue?: boolean | undefined; readonly leavingAsks?: readonly OrderWarningKind[] | undefined }): readonly OrderWarningKind[] => shipment.leavingAsks ?? (shipment.paymentDue === true ? ['PAYMENT_DUE_AT_SHIP'] : [])

/** ship.js shipModal `payWarn`: the payment that is due is said on a draft or a packed shipment BEFORE the press (the read's paymentDue). */
export const dueSeenOf = (phase: Phase, paymentDue: boolean | undefined): boolean => (phase === 'draft' || phase === 'packed') && paymentDue === true

/** What the window may change now (ship.js shEdit / shOpen): a draft not held → its pieces and parcels; draft or packed → the carrier, the hold, the cancel. */
export function mayOf(phase: Phase, held: boolean, rights: Rights): { readonly edit: boolean; readonly open: boolean; readonly track: boolean } {
  return {
    edit: rights.plan && phase === 'draft' && !held,
    open: rights.plan && (phase === 'draft' || phase === 'packed'),
    // a tracking number and the expected day may be typed until it is delivered (pack and send)
    track: rights.send && phase !== 'done',
  }
}

/** The day typed in the window's date field, as the expected arrival's instant (noon UTC: the same day in every zone of Europe); blank clears it. */
export const etaOf = (day: string): string | null => (/^\d{4}-\d{2}-\d{2}$/.test(day) ? `${day}T12:00:00.000Z` : null)

/** The expected arrival as the date field shows it (YYYY-MM-DD); none: blank. */
export const dayOf = (instant: string | null | undefined): string => (instant ? instant.slice(0, 10) : '')

/** The lines picked for "Move to a new shipment": some, never all (a split leaves at least one piece behind). */
export const splitOk = (picked: ReadonlySet<string>, lines: number): boolean => picked.size > 0 && picked.size < lines
