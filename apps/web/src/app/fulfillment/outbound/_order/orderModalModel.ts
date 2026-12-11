/**
 * Outbound v2 (U3, ov2/order-modal-frame) — the order popup's rules, pure (boards O07–O10): the header words and tags,
 * the order's state and its ONE primary, the More menu, the tabs and their counts. Node tests import it.
 *
 *   orderSubtitle(o)          "Giulia Ferri · Amazon IT · 2 units · €228.90"
 *   shipByTag(o, now)         Overdue · Due today · Due tomorrow · This week · "Ship by Fri 12 Dec" (none once shipped)
 *   orderState(o)             On hold · No shipment yet · Label to buy · Tracking to enter · Ready to hand over · Shipped ·
 *                             Delivered · Cancelled, with the footer's primary (board O07 `pri`)
 *   orderMenu(o)              the More menu: Hold · Release · Mark delivered · Cancel (held once a parcel shipped)
 *   orderTabs(o)              Overview · Parcels (n) · Customs · Activity (n); no counts while reading (O10a)
 *   timeWords(iso, now)       the popup's ONE date-and-time form (lead ruling R5): "Today 09:20" · "Yesterday 09:20" ·
 *                             "Thu 10 Dec 15:18" (weekday, no comma); dayWords(iso) the date alone, "Thu 10 Dec"
 *
 * timeWords / dayWords are the only date formatters of the popup (every _order tab uses them), so the R5 sweep swaps
 * these two for the shared _lib helper.
 */
import { channelWords, type FulfilmentInput } from '../_lib/outboundWords'
import { moneyWords } from '../_queue/queueModel'

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const
const pad2 = (n: number) => String(n).padStart(2, '0')
const asDate = (iso: string | null | undefined): Date | null => {
  if (!iso) return null
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : d
}
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

/** "Thu 10 Dec" (the date alone, local time); null with no date or a date that does not parse. */
export function dayWords(iso: string | null | undefined): string | null {
  const d = asDate(iso)
  return d ? `${WEEKDAY[d.getDay()]} ${d.getDate()} ${MONTH[d.getMonth()]}` : null
}

/** R5: "Today 09:20" · "Yesterday 09:20" · "Thu 10 Dec 15:18" (weekday, no comma; local time); null with no date. */
export function timeWords(iso: string | null | undefined, now: number = Date.now()): string | null {
  const d = asDate(iso)
  if (!d) return null
  const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  const today = new Date(now)
  if (sameDay(d, today)) return `Today ${time}`
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  if (sameDay(d, yesterday)) return `Yesterday ${time}`
  return `${dayWords(iso)} ${time}`
}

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

export function unitCount(o: Pick<OutboundOrder, 'items'>): number {
  return o.items.reduce((n, it) => n + (it.quantity || 0), 0)
}

export function orderSubtitle(o: OutboundOrder): string {
  const units = unitCount(o)
  return [o.customerName || 'No buyer name', channelWords(o.channel, o.marketplace), `${units} ${units === 1 ? 'unit' : 'units'}`,
    moneyWords(o.totalPrice, o.currencyCode)].join(' · ')
}

const DAY = 86_400_000
const dayStart = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime() }

/** The ship-by tag of the header; none once every parcel left, none without a date. */
export function shipByTag(o: OutboundOrder, now: number): { tone: Tone; label: string } | null {
  const parcels = liveParcels(o)
  if (!o.shipByDate || o.cancelledAt || (parcels.length > 0 && parcels.every(gone))) return null
  const t = new Date(o.shipByDate).getTime()
  if (Number.isNaN(t)) return null
  if (t < now) return { tone: 'danger', label: 'Overdue' }
  const days = Math.round((dayStart(t) - dayStart(now)) / DAY)
  if (days === 0) return { tone: 'warning', label: 'Due today' }
  if (days === 1) return { tone: 'info', label: 'Due tomorrow' }
  if (days < 7) return { tone: 'neutral', label: 'This week' }
  return { tone: 'neutral', label: `Ship by ${dayWords(o.shipByDate)}` }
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
  if (o.cancelledAt || o.status === 'CANCELLED') return { word: 'Cancelled', tone: 'neutral', primary: parcels.length ? null : { kind: 'create', held: 'The order is cancelled' } }
  if (parcels.some((p) => p.status === 'ON_HOLD')) return { word: 'On hold', tone: 'warning', primary: { kind: 'release' } }
  if (!parcels.length) return { word: 'No shipment yet', tone: 'neutral', primary: { kind: 'create' } }
  const label = parcels.findIndex(needsLabel)
  if (label >= 0) return { word: 'Label to buy', tone: 'warning', primary: { kind: 'buy', shipmentId: parcels[label].id, n: label + 1, of: parcels.length } }
  const track = parcels.find(needsTracking)
  if (track) return { word: 'Tracking to enter', tone: 'warning', primary: { kind: 'tracking', shipmentId: track.id } }
  const ship = parcels.filter((p) => shippable(p) && !needsTracking(p)).map((p) => p.id)
  if (ship.length) return { word: 'Ready to hand over', tone: 'info', primary: { kind: 'ship', ids: ship } }
  if (parcels.every(gone) && !o.deliveredAt && parcels.some((p) => p.status !== 'DELIVERED')) return { word: 'Shipped', tone: 'success', primary: { kind: 'deliver' } }
  if (parcels.every(gone)) return { word: 'Delivered', tone: 'success', primary: null }
  return { word: 'In progress', tone: 'info', primary: null }
}

/** The footer button's words; `buy` shows the chosen rate's price ("Buy label · €5.90 (parcel 2)", board O07 `pri`). */
export function primaryWords(p: Primary, price?: { value: number; currency: string | null } | null): string {
  switch (p.kind) {
    case 'release': return 'Release the order'
    case 'create': return 'Create shipment'
    case 'buy': return `Buy label${price ? ` · ${moneyWords(price.value, price.currency)}` : ''}${p.of > 1 ? ` (parcel ${p.n})` : ''}`
    case 'tracking': return 'Enter tracking'
    case 'ship': return p.ids.length > 1 ? `Mark ${p.ids.length} parcels shipped` : 'Mark shipped'
    case 'deliver': return 'Mark delivered'
  }
}

export interface OrderMenu {
  canHold: boolean
  canRelease: boolean
  canDeliver: boolean
  /** Cancel is shown; `cancelHeld` holds it with the reason once a parcel left. */
  cancelHeld: string | null
}

export const CANCEL_HELD = 'A shipped order cannot be cancelled: file a return instead'

export function orderMenu(o: OutboundOrder): OrderMenu {
  const parcels = liveParcels(o)
  const held = parcels.some((p) => p.status === 'ON_HOLD')
  const closed = !!o.cancelledAt || o.status === 'CANCELLED'
  return {
    canHold: !closed && !held && parcels.some((p) => PRE_LABEL.includes(p.status)),
    canRelease: held,
    canDeliver: parcels.length > 0 && parcels.every(gone) && !o.deliveredAt && parcels.some((p) => p.status !== 'DELIVERED'),
    cancelHeld: parcels.some(gone) ? CANCEL_HELD : null,
  }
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
