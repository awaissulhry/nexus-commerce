import { ORDER_WARNING_KINDS, ORDER_WARNING_WORD_KEYS, type OrderWarningKind } from '@nexus/factory-domain/sales/warnings/kinds'
import { isApiError, issuePath } from '../../../../../../lib/api/errors'
import type { Leg } from './api'

/**
 * owb-ss3 (S3 web A; design plan § 7, § 5n; ship.js `arrive`, `sendOn`, `payWarn`, `mayShip`, `maySend`; settles L2, L3, L5) — "to our
 * warehouse first", pure: who may do what (TWO rights: **plan** a shipment = shipping.plan OR shipping.manage; **pack and send** =
 * shipping.manage — sales that only plans never sends on), which act a leg offers now (**It arrived at the warehouse** while it is on
 * its way, once; **Send on to the customer** once it is at our warehouse, once), the leg's chip, the form of Send on (carrier and
 * tracking, both optional; "No label from the customer yet" when the customer sent none: it goes on, and the history keeps it) and the
 * 409 WARNINGS of the base helper (a payment due before shipping is still open: a yellow line in words, no amount; "Send it anyway"
 * sends the same act again with `overrides`). The words are `ship-ways` (the views say them).
 *
 * owr-s3-5 (R6 B2, B3): ONE press — It arrived and Send on act at once when one shipment fits (a window only when several fit, or when
 * the act was refused or warned); Send on asks no carrier and no tracking (the design asks none) and shows the payment that is due
 * BEFORE the press (`paymentDue` on the legs read, owr-s3-4); no sale DDT yet → its own words and a link to Warehouse.
 */

/** The two rights of shipping (R38): plan a shipment · pack and send. */
export interface ShipRights {
  /** Plan: which orders go together, where it goes, the carrier, hold, cancel (shipping.plan OR shipping.manage). */
  readonly plan: boolean
  /** Pack and send: packed, it left, it arrived, Send on (shipping.manage). */
  readonly send: boolean
}

export function shipRightsOf(permissions: readonly string[]): ShipRights {
  const held = new Set(permissions)
  const send = held.has('shipping.manage')
  return { plan: send || held.has('shipping.plan'), send }
}

export type LegAct = 'ARRIVED' | 'SEND_ON'

/** The acts a leg offers this reader now: the server's `may` AND the reader's send right (a planner never sees them). */
export function legActsOf(leg: Pick<Leg, 'state' | 'may'>, rights: Pick<ShipRights, 'send'>): readonly LegAct[] {
  if (!rights.send) return []
  if (leg.state === 'ON_THE_WAY' && leg.may.arrived) return ['ARRIVED']
  if (leg.state === 'AT_OUR_WAREHOUSE' && leg.may.sendOn) return ['SEND_ON']
  return []
}

/** The legs an act fits (the window "It arrived at the warehouse" lists those on the way; "Send on" those at our warehouse). */
export function legsForAct(legs: readonly Leg[], act: LegAct, rights: Pick<ShipRights, 'send'>): Leg[] {
  return legs.filter((leg) => legActsOf(leg, rights).includes(act))
}

/** The leg of each shipment (one leg per shipment). */
export const legByShipment = (legs: readonly Leg[] | null | undefined): ReadonlyMap<string, Leg> => new Map((legs ?? []).map((leg) => [leg.shipmentId, leg]))

/** The shipments whose garments sit at our warehouse now (arrived, not sent on): the "At our warehouse" part of the bar. */
export const atWarehouseIds = (legs: readonly Leg[] | null | undefined): ReadonlySet<string> => new Set((legs ?? []).filter((leg) => leg.state === 'AT_OUR_WAREHOUSE').map((leg) => leg.shipmentId))

/**
 * A leg's chip: planned to our warehouse first (the shipment has not left: DRAFT, PACKED) · on its way to the warehouse · at our warehouse
 * (the order life's own chip) · sent on to the customer.
 */
export type LegChip =
  | { readonly kind: 'planned'; readonly place: string }
  | { readonly kind: 'onTheWay'; readonly place: string }
  | { readonly kind: 'atWarehouse'; readonly place: string; readonly label: boolean }
  | { readonly kind: 'sentOn'; readonly withoutLabel: boolean }

/** The shipment states before the goods leave (the leg is made with the DRAFT: settle L5). */
const NOT_LEFT = new Set(['DRAFT', 'PACKED'])

export function legChipOf(leg: Pick<Leg, 'state' | 'warehouse' | 'label' | 'forwardedWithoutLabel'>, shipmentStatus: string | null = null): LegChip {
  if (shipmentStatus !== null && NOT_LEFT.has(shipmentStatus)) return { kind: 'planned', place: leg.warehouse.name }
  if (leg.state === 'ON_THE_WAY') return { kind: 'onTheWay', place: leg.warehouse.name }
  if (leg.state === 'AT_OUR_WAREHOUSE') return { kind: 'atWarehouse', place: leg.warehouse.name, label: leg.label !== null }
  return { kind: 'sentOn', withoutLabel: leg.forwardedWithoutLabel }
}

// ---- Send on to the customer ---------------------------------------------------------------------------------------------------

export interface Said {
  readonly key: string
  readonly params?: Readonly<Record<string, string | number>>
}

/**
 * owr-s3-5 (R6 B3; design `core.js` sendOn: ONE press, no fields) — the body of Send on: no carrier and no tracking are typed (the design
 * asks none; the shipment window keeps the carrier of the shipment), and the warnings the person goes on with.
 */
export function sendOnBody(leg: Pick<Leg, 'version'>, overrides: readonly OrderWarningKind[] = []): { version: number; carrier: null; trackingNumber: null; overrides?: OrderWarningKind[] } {
  return { version: leg.version, carrier: null, trackingNumber: null, ...(overrides.length > 0 ? { overrides: [...overrides] } : {}) }
}

/** Whether "Send on" opens the new labels as a PDF: boxes need one, and the warehouse has no printer that makes them by itself. */
export const opensNewLabels = (leg: Pick<Leg, 'newLabel'>): boolean => leg.newLabel != null && leg.newLabel.missing.length > 0 && !leg.newLabel.prints

/** What the message says of them: put the new paper over the old one, or which boxes have none yet. */
/** `sent`: the boxes whose label the press sent to the printer there (absent: it opened as a PDF, or an older answer). None sent and none missing: each has its label already, and there is nothing to say. */
export function newLabelSaid(boxes: number, missing: readonly { readonly seq: number }[], sent?: readonly string[]): Said | null {
  if (boxes === 0 || (sent?.length === 0 && missing.length === 0)) return null
  return missing.length === 0 ? { key: 'leg.newLabel.over', params: { count: boxes } } : { key: 'leg.newLabel.missing', params: { count: missing.length, boxes: missing.map((box) => box.seq).join(', ') } }
}

/** What the read says is still open about it: a payment, a price that waits for a second yes, pieces without a price. */
export const legAsks = (leg: Pick<Leg, 'paymentDue' | 'leavingAsks'>): readonly OrderWarningKind[] => leg.leavingAsks ?? (leg.paymentDue ? ['PAYMENT_DUE_AT_SHIP'] : [])

/**
 * The yellow lines Send on says: the label (none yet: it goes on, the history keeps it) and the payment that is due — BEFORE the press
 * when the legs read says so (`paymentDue`, owr-s3-4), else after a 409. Each kind once.
 */
export function sendOnLines(leg: Pick<Leg, 'label' | 'paymentDue' | 'leavingAsks'>, warnings: readonly OrderWarningKind[] | null): Said[] {
  const lines: Said[] = []
  if (leg.label === null) lines.push({ key: 'leg.noLabel' })
  const kinds = new Set<OrderWarningKind>(warnings ?? [])
  for (const kind of legAsks(leg)) kinds.add(kind)
  for (const kind of ORDER_WARNING_KINDS) if (kinds.has(kind)) lines.push({ key: ORDER_WARNING_WORD_KEYS[kind] })
  return lines
}

/**
 * The warnings a press passes on at once: the payment that is due, only where the person READ its yellow line before pressing (the order's
 * Shipments tab, the window) — elsewhere the first press answers 409 and the window says it.
 */
export function overridesSeen(leg: Pick<Leg, 'paymentDue' | 'leavingAsks'>, seen: boolean, warnings: readonly OrderWarningKind[] | null = null): OrderWarningKind[] {
  const kinds = new Set<OrderWarningKind>(warnings ?? [])
  if (seen) for (const kind of legAsks(leg)) kinds.add(kind)
  return ORDER_WARNING_KINDS.filter((kind) => kinds.has(kind))
}

// ---- one press (owr-s3-5, R6 B2 + B3) ---------------------------------------------------------------------------------------------

/**
 * What a press of It arrived / Send on does (design `ship.js` arrive, `core.js` sendOn: the act at once, a toast): ONE shipment fits →
 * the act at once, no window · several fit → the window, the person picks one · none fits, or the read failed → the window says why.
 * A press that was refused or warned opens the window with the words. Goods that cross a customs border open it first: its papers are said
 * before they are on their way.
 */
export type PressPath = 'wait' | 'now' | 'window'

export function pressPathOf(state: 'reading' | 'failed' | 'none' | 'ready', fitting: number, tried: boolean, crossesBorder = false): PressPath {
  if (state === 'reading') return 'wait'
  if (state === 'ready' && fitting === 1 && !tried && !crossesBorder) return 'now'
  return 'window'
}

/** The toast after the act (design app.js: "It is at the warehouse." · "Sent on to the customer."). */
export const doneKeyOf = (act: LegAct): string => (act === 'ARRIVED' ? 'leg.done.arrived' : 'leg.done.sendOn')

/**
 * The leg refusals the window has its own words for (409 `refusal/<CODE>`, factory-domain shipping/warehouse-leg LEG_REFUSALS): no sale
 * DDT yet (law: the DDT is issued in Warehouse, one path) — the words and a link to the shipment's Documents in Warehouse.
 */
export const OWN_REFUSALS = ['NO_SALE_DDT', 'NOTE_ELSEWHERE', 'WHOLE_ASKED', 'ANSWER_FIRST'] as const
export type OwnRefusal = (typeof OWN_REFUSALS)[number]

export function legRefusalOf(error: unknown): OwnRefusal | null {
  if (!isApiError(error) || error.kind !== 'conflict') return null
  const paths = new Set(error.issues.map(issuePath))
  return OWN_REFUSALS.find((code) => paths.has(`refusal/${code}`)) ?? null
}

// ---- the 409 WARNINGS (apps/factory-api platform/audit/passed-warnings.ts) ----------------------------------------------------------

/**
 * The warnings a refused act names (a 409 `conflict` whose issues are `warning/<KIND>`), in the kinds' order; null: not a warning
 * answer (another refusal, said by its own words).
 */
export function warningsOf(error: unknown): OrderWarningKind[] | null {
  if (!isApiError(error) || error.kind !== 'conflict') return null
  const found = new Set(error.issues.map(issuePath).filter((path) => path.startsWith('warning/')).map((path) => path.slice('warning/'.length)))
  const kinds = ORDER_WARNING_KINDS.filter((kind) => found.has(kind))
  return kinds.length > 0 ? kinds : null
}

/** The act's words: the plain act, or "… anyway" while the window shows the payment's warning (read before, or after a 409). */
export const sendOnActKey = (leg: Pick<Leg, 'paymentDue' | 'leavingAsks'> | null, warnings: readonly OrderWarningKind[] | null): string => ((warnings && warnings.length > 0) || (leg !== null && legAsks(leg).length > 0) ? 'leg.sendOn.anyway' : 'leg.sendOn.act')
