/**
 * What the parcels of an order allow (`liveParcels`, `needsLabel`, `needsTracking`, `shippable`), until when a parcel can wait
 * (`waitChoices`) and why an order can be cancelled on each channel (`cancelReasons`). Pure; the order window, the Ship queue and
 * Messages read it.
 */
import type { FulfilmentInput } from '../_lib/outboundWords'
import { whenWords } from '../../_lib/whenWords'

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
