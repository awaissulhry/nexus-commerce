import type { Order } from '../../api'
import { createShipmentHref, isFinal, mayCreateShipment, shipToFollows, type OrderAbilities, type Phrase } from '../../model'
import type { DeliveryRow } from './delivered/api'
import type { ShipmentRow, WhereModel } from './where'
import { word, wordOf, type ShipWord } from './word'
// owb-ss3 (settle L3): the plan right beside pack and send. owr-b-68 (BLOCKS D48): a leg no longer holds Mark delivered before Send on
// (G9's hold): "Delivered at our warehouse" goes with a reason, the API asks it.
import type { Leg } from './legs/api'
import type { ShipRights } from './legs/model'

/**
 * F-OS-101 (order SHIPMENTS tab, 10-design §2, §5, §8; plan D2; 18-lead-settles L9, L10) — the tab's doors, pure: a door is HIDDEN
 * when the reader lacks its right (D2 reverses the order page's F-OP-308 for this tab) and HELD WITH WORDS only when the order's or the
 * shipment's state blocks it. Create shipment… is drawn ONCE, on the Shipments head (the band skips its copy on this tab, L10), and it
 * opens only when something is ready now (L9: released and on no shipment; until the server counts it, today's rule) — held otherwise
 * with the true words: everything shipped · still to be made or released · every released garment already on a shipment · the
 * garments that came back are not received yet. W2 adds the rows' acts here (the ⋯ by state).
 */

/**
 * owb-ss3 (settle L3; design plan § 5n R38 "TWO rights"): who may plan a shipment — Create shipment…, the customer's drafts it may join,
 * Ship the whole order… — shipping.plan OR shipping.manage. The order page's own ability (`can.createShipment` = shipping.manage, S2's
 * model.ts) stays; the plan right is read beside it (null rights: not read — the design index — today's rule).
 */
export const planOf = (can: Pick<OrderAbilities, 'createShipment'>, rights: Pick<ShipRights, 'plan'> | null): boolean => can.createShipment === true || rights?.plan === true

export type CreateDoor =
  | { readonly kind: 'hidden' }
  /** Opens Warehouse's New shipment in place (the container mounts it), else on Warehouse's page with this order chosen. */
  | { readonly kind: 'open'; readonly inPlace: boolean; readonly href: string }
  | { readonly kind: 'held'; readonly words: ShipWord }

export function createDoorOf(order: Pick<Order, 'id' | 'status' | 'progress' | 'shipTo'>, can: Pick<OrderAbilities, 'createShipment' | 'shipUnreleased'>, where: Pick<WhereModel, 'mode' | 'allOut' | 'totals' | 'stillToShip'>, prefix: string, inPlace: boolean): CreateDoor {
  if (!can.createShipment) return { kind: 'hidden' }
  const opens = mayCreateShipment(order, can) || beforeReleaseOpens(order, can, where)
  // owr-s2-ov3 (BLOCKS A18): garments may ship, the delivery address is still to follow — held in words until Ship to gives it.
  if (opens && shipToFollows(order)) return { kind: 'held', words: wordOf('orders', 'ship.create.held.shipToFollows') }
  if (opens) return { kind: 'open', inPlace, href: createShipmentHref(prefix, order.id) }
  return { kind: 'held', words: createHeldWords(order, where) }
}

/**
 * owr-b-68 (BLOCKS D22; the override kit): nothing released waits to ship ONLY because garments are still being made — not a final
 * order, not one waiting for its yes, not everything out — and the person may ship a batch style's garments before quality released
 * them (shipping.unreleased.override): Create shipment… opens (the same words); the window lists those garments and the API asks why
 * ("Do it anyway…"). Anyone else: held with today's true words.
 */
export function beforeReleaseOpens(order: Pick<Order, 'status'>, can: Pick<OrderAbilities, 'createShipment' | 'shipUnreleased'>, where: Pick<WhereModel, 'allOut' | 'totals'>): boolean {
  return can.createShipment === true && can.shipUnreleased === true && !isFinal(order) && order.status !== 'PENDING_APPROVAL' && !where.allOut && where.totals.making > 0
}

/** Why Create shipment… waits, in true words (P0-B1, H2-B2: never "quality releases the garments first" on a shipped order). */
export function createHeldWords(order: Pick<Order, 'status' | 'progress'>, where: Pick<WhereModel, 'mode' | 'allOut' | 'totals' | 'stillToShip'>): ShipWord {
  if (isFinal(order)) return wordOf('orders', 'held.final')
  if (where.allOut) return word('ships.create.held.shipped')
  if (where.mode === 'today') return order.progress.toShip === 0 && order.progress.shipped > 0 ? word('ships.create.held.shipped') : wordOf('orders', 'ship.create.held.nothing')
  if (where.totals.making > 0) return word('ships.create.held.making', { count: where.totals.making })
  if (where.totals.back > 0) return word('ships.create.held.back')
  if (where.totals.packed + where.totals.draft + where.totals.planned > 0) return word('ships.create.held.planned')
  return wordOf('orders', 'ship.create.held.nothing')
}

/**
 * "Record a shipment made elsewhere…" (F-OP-123): hidden without its rights (shipping.manage + shipping.ddt.issue: D2 — the door's own
 * rule says the order's state first, so a reader without shipping.manage is hidden here whatever the state), held with its words by the
 * order's state; null: hidden (not offered here, or no right).
 */
export function elsewhereDoorOf(elsewhere: { readonly held: Phrase | null } | null | undefined, can: Pick<OrderAbilities, 'createShipment'>): { readonly held: Phrase | null } | null {
  if (!elsewhere || !can.createShipment) return null
  if (elsewhere.held?.key === 'elsewhere.held.noRight') return null
  return { held: elsewhere.held }
}

// ── F-OS-202 (order SHIPMENTS tab, 10-design §5 "Row ⋯"; plan D2, D3, D5, D6) ─────────────────────────────────────────────────────────
/**
 * A shipment row's ⋯, by its state: every item opens Warehouse's OWN window in place (one path); HIDDEN without the row's right
 * (`may.*`, B-OS-001: absent — nothing is offered), held with words ONLY by the shipment's state. Pack, the DDT, labels, pickup and
 * the hand-over stay in Warehouse ("Next ›"). Nobody sets a status by hand: Mark delivered / Mark returned type an event (a reason
 * over a carrier's labels, D5). Delivered, returned and cancelled stay final: no held item on a final row but its own last steps.
 */
export type RowActId = 'split' | 'move' | 'merge' | 'takeOff' | 'unpack' | 'arrange' | 'placeHold' | 'releaseHold' | 'ddtOff' | 'ddtBack' | 'cancel' | 'eta' | 'delivered' | 'returned' | 'resolve' | 'proof' | 'receiveBack' | /* F-OS-303 */ AfterSalesKind
export type RowActGroup = 'garments' | 'travel' | 'hold' | 'arrive' | /* F-OS-303 */ 'after' | 'danger'

export interface RowAct {
  readonly id: RowActId
  readonly group: RowActGroup
  readonly label: ShipWord
  /** Held by the shipment's state, in words (null: it opens). */
  readonly held: ShipWord | null
  /** Release: the hold it releases (B-OS-001 `holds[].id`). */
  readonly holdId?: string
}

const OPEN = new Set(['DRAFT', 'PACKED'])
/** Warehouse's own words where the same act has them (never a second word for one thing). */
const SPLIT = wordOf('depth', 'split.menu')
const act = (id: RowActId, group: RowActGroup, label: ShipWord, held: ShipWord | null = null, more: { readonly holdId?: string } = {}): RowAct => ({ id, group, label, held, ...more })
const labelled = (row: ShipmentRow): boolean => (row.parcels ?? []).some((parcel) => parcel.source === 'LABEL')

export function rowActsOf(row: ShipmentRow, orderId: string, delivery: Pick<DeliveryRow, 'openProblems' | 'pod' | 'returned'> | null, can: Pick<OrderAbilities, 'returnsManage' | 'complaintsLog'> = {}, /* owb-ss3; owr-b-68 (D48): Mark delivered no longer waits for Send on — kept for the callers */ _leg: Pick<Leg, 'state'> | null = null): RowAct[] {
  const may = row.may
  // F-OS-303: a shipped row's after-sales doors are the order's rights (Returns', Quality's), whatever the row's own `may` says.
  if (!may) return afterSalesRowActs(row, can)
  const acts: RowAct[] = []
  const live = !!row.ddt
  const nexus = row.origin !== 'ELSEWHERE'
  if (row.status === 'DRAFT' && may.manage) {
    acts.push(act('split', 'garments', SPLIT), act('move', 'garments', word('ships.act.move')), act('merge', 'garments', word('ships.act.merge')))
    // Take this order off: a shared draft, never the order it was made for (salesOrderId never changes: Split… or Move… then cancel).
    const orders = row.orders ?? []
    if (orders.length > 1 && orders[0]?.id !== orderId && orders.some((order) => order.id === orderId)) acts.push(act('takeOff', 'garments', word('ships.act.takeOff')))
  }
  if (row.status === 'PACKED') {
    if (may.manage) acts.push(act('split', 'garments', SPLIT, word('ships.act.held.splitPacked')), act('move', 'garments', word('ships.act.move'), word('ships.act.held.movePacked')), act('merge', 'garments', word('ships.act.merge'), word('ships.act.held.movePacked')))
    if (may.pack) acts.push(act('unpack', 'garments', word('ships.act.unpack'), live ? word('ships.act.held.ddtLive') : labelled(row) ? word('ships.act.held.labelled') : null))
  }
  if (OPEN.has(row.status)) {
    if (may.manage && nexus && row.transportBy !== 'RECIPIENT') acts.push(act('arrange', 'travel', wordOf('depth', 'transport.change'), live ? word('ships.act.held.ddtCarrier') : labelled(row) ? word('ships.act.held.labelled') : null))
    if (may.ddt && may.manage && nexus) {
      if (row.ddtRequired === false) acts.push(act('ddtBack', 'travel', word('ships.act.ddtBack')))
      else if (row.ddtRequired === true) acts.push(act('ddtOff', 'travel', word('ships.act.ddtOff'), live ? word('ships.act.held.ddtLive') : null))
    }
    if (may.holdsManage ?? may.manage) acts.push(act('placeHold', 'hold', wordOf('depth', 'holds.placeMenu')))
    for (const hold of row.holds ?? []) {
      // A money hold or one the system placed is finance's (holds.release); a person's is the warehouse's.
      const finance = hold.bySystem || hold.reason === 'CREDIT' || hold.reason === 'DEPOSIT' || hold.reason === 'BALANCE_UNPAID'
      if (hold.id && (finance ? may.holdsRelease : (may.holdsManage ?? may.manage))) acts.push(act('releaseHold', 'hold', word('ships.act.releaseHold', undefined, { words: { reason: wordOf('depth', `holdReason.${hold.reason}`) } }), null, { holdId: hold.id }))
    }
    if (may.manage) acts.push(act('cancel', 'danger', word('ships.act.cancel'), labelled(row) ? word('ships.act.held.labelled') : live ? word('ships.act.held.ddtLive') : null))
  }
  if (row.status === 'SHIPPED' && may.manage) {
    // owb-ss3 (G9): a shipment to our warehouse first is delivered after Send on to the customer. owr-b-68 (BLOCKS D48): before it,
    // "Delivered at our warehouse" (the customer collects there) is no longer held — the API asks why ("Do it anyway…").
    acts.push(act('delivered', 'arrive', word('ships.act.delivered')), act('returned', 'arrive', word('ships.act.returned')))
    acts.push(act('eta', 'arrive', word('ships.act.eta'), labelled(row) ? word('ships.act.held.carrierFed') : null))
    if (delivery && delivery.openProblems > 0) acts.push(act('resolve', 'arrive', word('ships.act.resolve')))
  }
  if (row.status === 'DELIVERED' && may.manage) {
    const pod = delivery?.pod ?? null
    const kept = !!pod && !!pod.signedBy && !!pod.signedAt && pod.image
    acts.push(act('proof', 'arrive', wordOf('depth', 'pod.record'), kept ? word('ships.act.held.proofKept') : null))
  }
  if (row.status === 'RETURNED' && may.manage) acts.push(act('receiveBack', 'arrive', word('ships.act.receiveBack'), delivery?.returned?.received === true ? word('ships.act.held.received') : null))
  return [...acts, ...afterSalesRowActs(row, can)]
}
// ── end F-OS-202 ──

// ── F-OS-303 (order SHIPMENTS tab, 10-design §5 "SHIPPED, DELIVERED" and §6 head; 18-lead-settles L8) ────────────────────────────────
/**
 * The after-sales doors. owr-s2-33 (W-14f; prototype ship.js:167-168, 188-193): ONE "Log a complaint or a return…" — the design's ONE
 * window (lib/order-claim, the portal's part), saved through the EXISTING commands (record/claim): it replaces the order page's two doors
 * to Quality's and Returns' big forms (their own pages keep them). Drawn once something has left (the design's `W.left > 0`) for who may
 * log a complaint or open a return (D2: hidden without a right, never held for one); "Send a claim link…" (a link for the customer)
 * stays, held with words until something has left.
 */
export type AfterSalesKind = 'case' | 'claim'

const LEFT_STATES = new Set(['SHIPPED', 'DELIVERED'])
const mayCase = (can: Pick<OrderAbilities, 'returnsManage' | 'complaintsLog'>): boolean => can.returnsManage === true || can.complaintsLog === true

/** A shipped (or delivered) row's after-sales doors, by the reader's rights (that shipment's complaint or return). */
export function afterSalesRowActs(row: Pick<ShipmentRow, 'status'>, can: Pick<OrderAbilities, 'returnsManage' | 'complaintsLog'>): RowAct[] {
  if (!LEFT_STATES.has(row.status)) return []
  return [...(mayCase(can) ? [act('case', 'after', word('after.act.case'))] : []), ...(can.returnsManage ? [act('claim', 'after', word('ships.act.claim'))] : [])]
}

export interface AfterSalesDoor {
  readonly kind: AfterSalesKind
  readonly label: ShipWord
  readonly held: ShipWord | null
}

/** The section head's door: "Log a complaint or a return…" as its button once something left (owr-s2-36: no ⋯ on that head). */
export function afterSalesDoorsOf(order: Pick<Order, 'chain'>, can: Pick<OrderAbilities, 'returnsManage' | 'complaintsLog'>): { readonly buttons: readonly AfterSalesDoor[] } {
  // Something has left: a shipment shipped, delivered or brought back by the carrier.
  const left = order.chain.shipments.some((row) => LEFT_STATES.has(row.status) || row.status === 'RETURNED')
  // owr-s2-36 step 3 (W-14f; P/ship.js:168): the head's button only — the order-level "Send a claim link…" of the section's ⋯ went with
  // that ⋯ (each shipment row's own menu keeps it: afterSalesRowActs).
  return { buttons: left && mayCase(can) ? [{ kind: 'case', label: word('after.act.case'), held: null }] : [] }
}
// ── end F-OS-303 ──
