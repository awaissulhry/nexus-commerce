/**
 * Outbound v2 (U3, ov2/order-modal-frame) — the order popup's rules, pure (boards O07–O10): the header words and tags,
 * the order's state and its ONE primary, the More menu, the tabs and their counts. Node tests import it.
 *
 *   shipByTag(o, now)         Overdue · Due today · Due tomorrow · This week · "Ship by Fri 12 Dec" (none once shipped)
 *   orderState(o)             On hold · No shipment yet · Label to buy · Tracking to enter · Ready to hand over · Shipped ·
 *                             Delivered · Cancelled, with the footer's primary (board O07 `pri`)
 *   orderMenu(o)              the More menu: Hold · Release · Mark delivered · Cancel (held once a parcel shipped)
 *   orderTabs(o)              Overview · Parcels (n) · Customs · Activity (n); no counts while reading (O10a)
 */
import type { FulfilmentInput } from '../_lib/outboundWords'
import { dayWords, whenWords } from '../../_lib/whenWords'
import { statusTone } from '../../_ui/statusTone'

export interface OrderShipment {
  id: string
  status: string
  carrierCode: string
  trackingNumber: string | null
  costCents: number | null
  currencyCode: string | null
  activity?: readonly unknown[]
}

/** The part of GET /fulfillment/outbound/orders/:id the frame reads (the tabs read more). */
export interface OutboundOrder {
  id: string
  channel: string
  marketplace: string | null
  channelOrderId: string
  status: string
  customerName: string
  shipByDate: string | null
  deliveredAt: string | null
  cancelledAt: string | null
  isPrime: boolean | null
  isBusinessOrder?: boolean | null
  fulfilment?: FulfilmentInput | null
  totalPrice: number
  currencyCode: string | null
  items: ReadonlyArray<{ quantity: number }>
  shipments: readonly OrderShipment[]
  orderActivity?: readonly unknown[]
}

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

const PRE_LABEL = ['DRAFT', 'READY_TO_PICK', 'PICKED', 'PACKED']
const GONE = ['SHIPPED', 'IN_TRANSIT', 'DELIVERED']

/** The parcels that count: a cancelled shipment is history, not a parcel. */
export function liveParcels(o: Pick<OutboundOrder, 'shipments'>): OrderShipment[] {
  return o.shipments.filter((s) => s.status !== 'CANCELLED')
}

const isManual = (p: OrderShipment) => p.carrierCode === 'MANUAL'
export const needsLabel = (p: OrderShipment) => !isManual(p) && PRE_LABEL.includes(p.status)
export const needsTracking = (p: OrderShipment) => isManual(p) && !p.trackingNumber && p.status !== 'ON_HOLD'
export const shippable = (p: OrderShipment) =>
  p.status === 'LABEL_PRINTED' || (isManual(p) && !!p.trackingNumber && PRE_LABEL.includes(p.status))
export const gone = (p: OrderShipment) => GONE.includes(p.status)


const DAY = 86_400_000
const dayStart = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime() }

/** The ship-by tag of the header; none once every parcel left, none without a date. Tones are the words' (R4). */
export function shipByTag(o: OutboundOrder, now: number): { tone: Tone; label: string } | null {
  const parcels = liveParcels(o)
  if (!o.shipByDate || o.cancelledAt || (parcels.length > 0 && parcels.every(gone))) return null
  const t = new Date(o.shipByDate).getTime()
  if (Number.isNaN(t)) return null
  const tag = (label: string, tone: Tone = statusTone(label)) => ({ tone, label })
  if (t < now) return tag('Overdue')
  const days = Math.round((dayStart(t) - dayStart(now)) / DAY)
  if (days === 0) return tag('Due today')
  if (days === 1) return tag('Due tomorrow')
  if (days < 7) return tag('This week')
  return tag(`Ship by ${dayWords(t, { now })}`, 'neutral')
}

export type Primary =
  | { kind: 'release' }
  | { kind: 'create'; held?: string }
  | { kind: 'buy'; shipmentId: string; n: number; of: number }
  | { kind: 'tracking'; shipmentId: string }
  | { kind: 'ship'; ids: string[] }
  | { kind: 'deliver' }

export interface OrderState { word: string; tone: Tone; primary: Primary | null }

/** The order's state tag and the footer's one primary, in the board's order (O07 `pri`). */
export function orderState(o: OutboundOrder): OrderState {
  const parcels = liveParcels(o)
  if (o.cancelledAt || o.status === 'CANCELLED') return { word: 'Cancelled', tone: statusTone('Cancelled'), primary: parcels.length ? null : { kind: 'create', held: 'The order is cancelled' } }
  if (parcels.some((p) => p.status === 'ON_HOLD')) return { word: 'On hold', tone: statusTone('On hold'), primary: { kind: 'release' } }
  if (!parcels.length) return { word: 'No shipment yet', tone: statusTone('No shipment yet'), primary: { kind: 'create' } }
  const label = parcels.findIndex(needsLabel)
  if (label >= 0) return { word: 'Label to buy', tone: statusTone('Label to buy'), primary: { kind: 'buy', shipmentId: parcels[label].id, n: label + 1, of: parcels.length } }
  const track = parcels.find(needsTracking)
  if (track) return { word: 'Tracking to enter', tone: statusTone('Tracking to enter'), primary: { kind: 'tracking', shipmentId: track.id } }
  const ship = parcels.filter((p) => shippable(p) && !needsTracking(p)).map((p) => p.id)
  if (ship.length) return { word: 'Ready to hand over', tone: statusTone('Ready to hand over'), primary: { kind: 'ship', ids: ship } }
  if (parcels.every(gone) && !o.deliveredAt && parcels.some((p) => p.status !== 'DELIVERED')) return { word: 'Shipped', tone: statusTone('Shipped'), primary: { kind: 'deliver' } }
  if (parcels.every(gone)) return { word: 'Delivered', tone: statusTone('Delivered'), primary: null }
  return { word: 'In progress', tone: statusTone('In progress'), primary: null }
}


export interface OrderMenu {
  canHold: boolean
  canRelease: boolean
  canDeliver: boolean
  /** Cancel is shown; `cancelHeld` holds it with the reason once a parcel left. */
  cancelHeld: string | null
}

export const CANCEL_HELD = 'A shipped order cannot be cancelled: file a return instead'

export function orderMenu(o: OutboundOrder & { cancel?: { reason: string } | null; block?: unknown }): OrderMenu {
  const parcels = liveParcels(o)
  const held = parcels.some((p) => p.status === 'ON_HOLD')
  const closed = !!o.cancelledAt || o.status === 'CANCELLED'
  return {
    canHold: !closed && !held && !o.cancel && !o.block && parcels.some((p) => PRE_LABEL.includes(p.status)),
    canRelease: held,
    canDeliver: parcels.length > 0 && parcels.every(gone) && !o.deliveredAt && parcels.some((p) => p.status !== 'DELIVERED'),
    cancelHeld: parcels.some(gone) ? CANCEL_HELD : o.cancel ? `${o.cancel.reason}.` : null,
  }
}

/** A wait is over this long before the ship-by time, whatever anybody says (the server's rule: order-wait.ts). */
const WAIT_ENDS_BEFORE_MS = 2 * 3_600_000

export interface WaitChoice { id: 'latest' | '4h' | 'tomorrow'; title: string; when: string; until: string }
/** How long a parcel may wait, longest first; empty = no ship-by time, or it is too near. */
export function waitChoices(shipByDate: string | null, now: Date): WaitChoice[] {
  const latest = shipByDate ? Date.parse(shipByDate) - WAIT_ENDS_BEFORE_MS : NaN
  if (!(latest > now.getTime())) return []
  const tomorrow = new Date(now)
  tomorrow.setDate(tomorrow.getDate() + 1)
  tomorrow.setHours(9, 0, 0, 0)
  const choice = (id: WaitChoice['id'], title: string, at: number): WaitChoice => ({ id, title, when: whenWords(at, { now: now.getTime() }), until: new Date(at).toISOString() })
  return [
    choice('latest', 'As long as it can: 2 hours before ship-by', latest),
    ...(now.getTime() + 4 * 3_600_000 < latest ? [choice('4h', '4 hours', now.getTime() + 4 * 3_600_000)] : []),
    ...(tomorrow.getTime() < latest ? [choice('tomorrow', 'Until tomorrow morning', tomorrow.getTime())] : []),
  ]
}

/** "Let the parcel wait…" in the menu: null = not offered (it left, it is closed, Amazon ships it, it waits already); `held` = why it is grey. */
export function waitItem(o: OutboundOrder & { wait?: unknown; cancel?: unknown; block?: unknown }, now: Date): { held: string | null } | null {
  if (o.wait || o.cancel || o.block || o.cancelledAt || !['PENDING', 'PROCESSING'].includes(o.status) || liveParcels(o).some(gone) || o.fulfilment === 'FBA' || o.fulfilment === 'MCF') return null
  if (!o.shipByDate) return { held: 'This order has no ship-by time: Nexus does not know when the wait must end' }
  return { held: waitChoices(o.shipByDate, now).length ? null : 'It must ship within 2 hours: there is no time left to wait' }
}

/** Why an order is cancelled: `words` is what the server and the channel read, `title` and `note` what the person reads. */
export interface CancelReason { id: string; words: string; title: string; note: string | null }

export function cancelReasons(channel: string): CancelReason[] {
  const counted = channel === 'EBAY' ? 'eBay counts this against your shop.'
    : channel === 'AMAZON' ? 'Amazon counts this in your cancellation rate.'
      : null
  return [
    { id: 'buyer', words: 'The buyer asked to cancel', title: 'The buyer asked for it', note: null },
    { id: 'stock', words: 'Out of stock', title: 'It is out of stock, or we cannot send it', note: counted },
    { id: 'address', words: 'Wrong address', title: 'The address is wrong', note: null },
  ]
}

export type OrderTabId = 'overview' | 'parcels' | 'customs' | 'activity'
export const ORDER_TAB_IDS: readonly OrderTabId[] = ['overview', 'parcels', 'customs', 'activity']

export function isOrderTab(v: string | null | undefined): v is OrderTabId {
  return !!v && (ORDER_TAB_IDS as readonly string[]).includes(v)
}

/** The tabs; counts only once the order is read (a count is never guessed). */
export function orderTabs(o: OutboundOrder | null): Array<{ id: OrderTabId; label: string; count?: number }> {
  const parcels = o ? liveParcels(o).length : 0
  const activity = o ? o.shipments.reduce((n, s) => n + (s.activity?.length ?? 0), 0) + (o.orderActivity?.length ?? 0) : 0
  return [
    { id: 'overview', label: 'Overview' },
    { id: 'parcels', label: 'Parcels', ...(parcels ? { count: parcels } : {}) },
    { id: 'customs', label: 'Customs' },
    { id: 'activity', label: 'Activity', ...(activity ? { count: activity } : {}) },
  ]
}

/** The tab the popup opens on: the address's, else Parcels when a parcel is named, else Overview. */
export function startTab(section: string | null, parcel: string | null): OrderTabId {
  if (isOrderTab(section)) return section
  return parcel ? 'parcels' : 'overview'
}
