import type { TrackingSource, TrackingStatus } from '../labels/tracking'
import type { ShipmentStatus } from '../shipments'
import { bySizeRange } from '../size-order'

/**
 * Boxes received one by one (box labels with a QR, 2026-12-22), pure. A person of the office, or of the brand the boxes are for,
 * says that a box arrived; with the last one the shipment is delivered (or, when it goes through our warehouse first, it arrived
 * there). Undo takes one box back.
 *
 * Where it is kept: no table of its own. A receipt is a MANUAL tracking event OF THE PARCEL (append-only, factory-db TrackingEvent)
 * whose `carrierStatusCode` holds one of the two codes below (a carrier's own code never comes with source MANUAL). The newest of
 * the two on a parcel says whether the box is received now, by whom (`createdById`) and since when.
 *
 * Two rounds for a shipment through our warehouse: a receipt before "Send on" says the box is at OUR warehouse; from Send on the
 * boxes are open again and a receipt says the box is at the customer. `receiptsOf(events, since)` reads one round.
 */

export const BOX_RECEIVED_CODE = 'BOX_RECEIVED'
export const BOX_RECEIVED_UNDONE_CODE = 'BOX_RECEIVED_UNDONE'
/** The code of the whole shipment's DELIVERED event when the last box made it (parcelId null). */
export const ALL_BOXES_RECEIVED_CODE = 'ALL_BOXES_RECEIVED'
/** The codes of the parcels' own events (the readers of "typed statuses" leave them out). */
export const BOX_RECEIPT_CODES: readonly string[] = Object.freeze([BOX_RECEIVED_CODE, BOX_RECEIVED_UNDONE_CODE])

export interface ReceiptEvent {
  readonly id: string
  readonly parcelId: string | null
  readonly status: TrackingStatus
  readonly carrierStatusCode: string | null
  readonly source: TrackingSource
  readonly recordedAt: Date
  readonly createdById?: string | null
}

export const isBoxReceiptEvent = (event: Pick<ReceiptEvent, 'parcelId' | 'carrierStatusCode' | 'source'>): boolean =>
  event.source === 'MANUAL' && event.parcelId !== null && event.carrierStatusCode !== null && BOX_RECEIPT_CODES.includes(event.carrierStatusCode)

/**
 * The carrier's news: the events without what people said of the boxes. Everything that asks what the CARRIER did reads this one (the
 * move of the shipment, the poll, the tracking card, the proof): a box a person received is no delivery of the carrier.
 */
export const withoutBoxReceipts = <Event extends Pick<ReceiptEvent, 'parcelId' | 'carrierStatusCode' | 'source'>>(events: readonly Event[]): Event[] => events.filter((event) => !isBoxReceiptEvent(event))

export interface BoxReceipt {
  readonly at: Date
  readonly byId: string | null
}

const newer = (a: Pick<ReceiptEvent, 'recordedAt' | 'id'>, b: Pick<ReceiptEvent, 'recordedAt' | 'id'>): boolean =>
  a.recordedAt.getTime() !== b.recordedAt.getTime() ? a.recordedAt.getTime() > b.recordedAt.getTime() : a.id > b.id

/** The boxes received now, by parcel. `since` (Send on): only what was said after it counts; null: everything. */
export function receiptsOf(events: readonly ReceiptEvent[], since: Date | null): Map<string, BoxReceipt> {
  const last = new Map<string, ReceiptEvent>()
  for (const event of events) {
    if (!isBoxReceiptEvent(event) || (since !== null && event.recordedAt.getTime() <= since.getTime())) continue
    const held = last.get(event.parcelId!)
    if (!held || newer(event, held)) last.set(event.parcelId!, event)
  }
  return new Map([...last].flatMap(([parcelId, event]) => (event.carrierStatusCode === BOX_RECEIVED_CODE ? [[parcelId, { at: event.recordedAt, byId: event.createdById ?? null }] as const] : [])))
}

/**
 * The status an undone box goes back to: what the carrier said last of that parcel (so an undo never hides the carrier's news),
 * else IN_TRANSIT. `events` oldest first, as the readers hand them.
 */
export function statusBeforeReceipt(events: readonly Pick<ReceiptEvent, 'parcelId' | 'status' | 'carrierStatusCode' | 'source'>[], parcelId: string): TrackingStatus {
  return events.filter((event) => event.parcelId === parcelId && !isBoxReceiptEvent(event)).at(-1)?.status ?? 'IN_TRANSIT'
}

/**
 * The events without the boxes whose receipt was taken back: a receipt undone never says the carrier has the parcel, a box received
 * says it travelled (its label is not voided, its carrier problem is over).
 */
export function withoutUndoneReceipts<Event extends ReceiptEvent>(events: readonly Event[]): Event[] {
  const received = receiptsOf(events, null)
  return events.filter((event) => !isBoxReceiptEvent(event) || (event.carrierStatusCode === BOX_RECEIVED_CODE && received.has(event.parcelId!)))
}

/**
 * The boxes that open again when a delivery is undone: those the last press received (one box, or all it took together), and only
 * when the boxes made the delivery. The others stay received.
 */
export function reopenedByDeliveryUndo(events: readonly ReceiptEvent[], since: Date | null, deliveredAt: Date | null): string[] {
  if (deliveredAt === null || !deliveredByBoxes(events, deliveredAt)) return []
  return [...receiptsOf(events, since)].filter(([, receipt]) => receipt.at.getTime() === deliveredAt.getTime()).map(([parcelId]) => parcelId)
}

// ---- what may be done now -------------------------------------------------------------------------------------------------------

export const BOX_REFUSALS = ['NOT_LEFT', 'CANCELLED', 'CAME_BACK', 'AT_OUR_WAREHOUSE', 'DELIVERED'] as const
export type BoxRefusalCode = (typeof BOX_REFUSALS)[number]
export const boxRefusalPath = (code: BoxRefusalCode): string => `refusal/${code}`

export const BOX_REFUSAL_WORDS: Readonly<Record<BoxRefusalCode, { readonly en: string; readonly it: string }>> = Object.freeze({
  NOT_LEFT: { en: 'This shipment has not left yet: a box is received only after it left.', it: 'Questa spedizione non è ancora partita: un collo si riceve solo dopo la partenza.' },
  CANCELLED: { en: 'This shipment is cancelled.', it: 'Questa spedizione è annullata.' },
  CAME_BACK: { en: 'This shipment came back to the factory.', it: 'Questa spedizione è tornata in fabbrica.' },
  AT_OUR_WAREHOUSE: {
    en: "This shipment goes to the factory's warehouse first: its boxes can be received once they are sent on to you.",
    it: 'Questa spedizione passa prima dal magazzino della fabbrica: i colli si ricevono dopo che vi sono stati inoltrati.',
  },
  DELIVERED: {
    en: 'Every box was received and the shipment is delivered: the factory undoes the delivery on the shipment first.',
    it: 'Tutti i colli sono stati ricevuti e la spedizione è consegnata: la fabbrica annulla prima la consegna sulla spedizione.',
  },
})

export interface BoxFacts {
  readonly status: ShipmentStatus
  /** Its way through our warehouse; null: straight to the customer. */
  readonly leg: { readonly arrivedAt: Date | null; readonly forwardedAt: Date | null } | null
  /** Who asks: the brand receives its boxes only once they are on their way to it. */
  readonly door: 'office' | 'portal'
}

/** Why a box cannot be marked received now; null: it can. A delivered shipment still takes the boxes the carrier delivered. */
export function receiveRefusal(facts: BoxFacts): BoxRefusalCode | null {
  if (facts.status === 'CANCELLED') return 'CANCELLED'
  if (facts.status === 'RETURNED') return 'CAME_BACK'
  if (facts.status !== 'SHIPPED' && facts.status !== 'DELIVERED') return 'NOT_LEFT'
  if (facts.door === 'portal' && facts.status === 'SHIPPED' && facts.leg !== null && facts.leg.forwardedAt === null) return 'AT_OUR_WAREHOUSE'
  return null
}

/**
 * Why a received box cannot be taken back now: as above, and once the boxes made the delivery (`byBoxes`) that is undone first — except by
 * the person who made it, right after their own press (`ownPress`, ownLastPress): then the box and the delivery are taken back together.
 */
export function undoRefusal(facts: BoxFacts & { readonly byBoxes: boolean; readonly ownPress: boolean }): BoxRefusalCode | null {
  return receiveRefusal(facts) ?? (facts.status === 'DELIVERED' && facts.byBoxes && !facts.ownPress ? 'DELIVERED' : null)
}

/** The boxes made the delivery: its whole-shipment event was written with the last box. */
export const deliveredByBoxes = (events: readonly ReceiptEvent[], deliveredAt: Date | null): boolean => boxesDelivery(events, deliveredAt) !== null

const boxesDelivery = (events: readonly ReceiptEvent[], deliveredAt: Date | null): ReceiptEvent | null =>
  deliveredAt === null ? null : (events.find((event) => event.parcelId === null && event.carrierStatusCode === ALL_BOXES_RECEIVED_CODE && event.recordedAt.getTime() === deliveredAt.getTime()) ?? null)

/**
 * The Undo of the last box: a package with one box has only a last box, and a scan can mark it by itself, so the person who made the
 * delivery takes it back with one press for this long. What follows a delivery (the order is delivered, the payment days that run from
 * it) waits a little longer, so nothing has to be called back.
 */
export const LAST_BOX_UNDO_MS = 60_000
const FOLLOWS_AFTER_MS = LAST_BOX_UNDO_MS + 15_000

/** The boxes made the delivery with this person's own press, not longer ago than the Undo stands. */
export const ownLastPress = (events: readonly ReceiptEvent[], deliveredAt: Date | null, personId: string, now: Date): boolean =>
  boxesDelivery(events, deliveredAt)?.createdById === personId && now.getTime() - deliveredAt!.getTime() <= LAST_BOX_UNDO_MS

/** How long what follows a delivery waits, from the event alone; 0 for any other move of a shipment. */
export function deliveryFollowWaitMs(event: { readonly occurredAt: string; readonly payload: unknown }, now: Date): number {
  if ((event.payload as { readonly to?: unknown } | null)?.to !== 'DELIVERED') return 0
  const at = Date.parse(event.occurredAt)
  return Number.isFinite(at) ? Math.min(FOLLOWS_AFTER_MS, Math.max(0, at + FOLLOWS_AFTER_MS - now.getTime())) : FOLLOWS_AFTER_MS
}

/**
 * What the last box does: ARRIVE at our warehouse (it goes there first and has not arrived), DELIVER, or nothing (a box is still to
 * come, it is delivered already, it waits at our warehouse, or the customer collects: the collection is its delivery).
 */
export function moveOfAllReceived(facts: { readonly status: ShipmentStatus; readonly transportBy: string; readonly leg: BoxFacts['leg']; readonly boxes: number; readonly received: number }): 'ARRIVE' | 'DELIVER' | null {
  if (facts.status !== 'SHIPPED' || facts.boxes === 0 || facts.received < facts.boxes) return null
  if (facts.leg !== null && facts.leg.forwardedAt === null) return facts.leg.arrivedAt === null ? 'ARRIVE' : null
  return facts.transportBy === 'RECIPIENT' ? null : 'DELIVER'
}

/** Where the shipment is, in one word for the box page and the box lists. */
export const BOX_STATES = ['PACKING', 'ON_THE_WAY', 'TO_OUR_WAREHOUSE', 'AT_OUR_WAREHOUSE', 'DELIVERED', 'CAME_BACK', 'CANCELLED'] as const
export type BoxState = (typeof BOX_STATES)[number]

export function boxStateOf(facts: Pick<BoxFacts, 'status' | 'leg'>): BoxState {
  if (facts.status === 'CANCELLED') return 'CANCELLED'
  if (facts.status === 'RETURNED') return 'CAME_BACK'
  if (facts.status === 'DELIVERED') return 'DELIVERED'
  if (facts.status !== 'SHIPPED') return 'PACKING'
  if (facts.leg !== null && facts.leg.forwardedAt === null) return facts.leg.arrivedAt === null ? 'TO_OUR_WAREHOUSE' : 'AT_OUR_WAREHOUSE'
  return 'ON_THE_WAY'
}

/**
 * The receipts a door reads. Office: this round's. The brand: only boxes that arrived at ITS place, so none while the goods are on
 * the factory's side (its warehouse).
 */
export const receiptsFor = (events: readonly ReceiptEvent[], facts: Pick<BoxFacts, 'status' | 'leg' | 'door'>): Map<string, BoxReceipt> =>
  facts.door === 'portal' && facts.status !== 'DELIVERED' && facts.leg !== null && facts.leg.forwardedAt === null ? new Map() : receiptsOf(events, facts.leg?.forwardedAt ?? null)

// ---- what is in a box -------------------------------------------------------------------------------------------------------------

export interface BoxPiece {
  readonly orderId: string
  readonly order: string
  readonly styleCode: string
  readonly styleName: string
  readonly colour: string
  /** null: the order names no size. */
  readonly size: string | null
  readonly quantity: number
  /** The style's size range, in its order. */
  readonly range: readonly string[]
}

export interface BoxOrder {
  /** The order as its reader names it. */
  readonly order: string
  readonly products: { readonly styleCode: string; readonly styleName: string; readonly colour: string; readonly sizes: { readonly size: string | null; readonly quantity: number }[] }[]
}

/** The contents grouped by order, then product (style and colour), the sizes in the style's order; equal cells added up. */
export function boxContents(pieces: readonly BoxPiece[]): BoxOrder[] {
  const orders = new Map<string, { order: string; products: Map<string, { styleCode: string; styleName: string; colour: string; range: readonly string[]; sizes: Map<string | null, number> }> }>()
  for (const piece of pieces) {
    const order = orders.get(piece.orderId) ?? { order: piece.order, products: new Map() }
    orders.set(piece.orderId, order)
    const key = JSON.stringify([piece.styleCode, piece.styleName, piece.colour])
    const product = order.products.get(key) ?? { styleCode: piece.styleCode, styleName: piece.styleName, colour: piece.colour, range: piece.range, sizes: new Map<string | null, number>() }
    order.products.set(key, product)
    product.sizes.set(piece.size, (product.sizes.get(piece.size) ?? 0) + piece.quantity)
  }
  return [...orders.values()].map((order) => ({
    order: order.order,
    products: [...order.products.values()].map(({ range, sizes, ...product }) => ({
      ...product,
      sizes: [...sizes].map(([size, quantity]) => ({ size, quantity })).sort((a, b) => bySizeRange(range)(a.size, b.size)),
    })),
  }))
}
