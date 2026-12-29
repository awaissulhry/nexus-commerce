/**
 * Outbound v2 (board O33OrdersList / O35OrderDetail, O99Links) — where an order stands in Outbound, so its "Open in
 * Outbound" goes to the page that shows it (audit tracking-analytics-orders, O33 MUST): one word per order, read from
 * its own parcels and MCF requests with the SAME rules the Outbound pages list them by.
 *
 *   amazon           Amazon ships it (FBA): no Outbound page
 *   mcf              Amazon ships it from FBA stock (MCF): MCF orders
 *   trackingFailed   a parcel's upload to the channel FAILED / DEAD_LETTER: Tracking to channels › Failed
 *   labelToBuy       a parcel DRAFT … PACKED: Shipments › Label to buy (shipment-read shipmentTabWhere)
 *   trackingMissing  a parcel left with a tracking number and no upload row for its channel, in the Missing tab's
 *                    window (tracking-upload-read missingWhere): Tracking to channels › Missing
 *   exceptions       a parcel on the Exceptions tab that is not RETURNED (a carrier exception code, a failed
 *                    upload, a label printed 48 h ago with no pickup, no carrier scan for 72 h): shipment-read
 *                    exceptionReasonOf, the tab's own rule. Lead ruling R-V7: such a parcel is never also In transit or
 *                    Label printed, so it comes before both.
 *   labelPrinted     Shipments › Label printed
 *   inTransit        Shipments › In transit
 *   returned         Shipments › Exceptions (RETURNED is listed there)
 *   delivered        Shipments › Delivered
 *   shipQueue        no live parcel yet (or only on hold / cancelled): the order on the Ship queue
 *
 * The first that holds wins, in that order: the work still to do comes before the parcels that are fine.
 * Pure: the unit test imports it; the list and detail reads pass the rows they selected (OUTBOUND_STAGE_SELECT).
 */
import { fulfilmentTag, MCF_NOT_SHIPPING_STATUSES } from '../fulfillment/amazon-fulfilled-order.js'
import { LEFT_STATUSES, MISSING_DEFAULT_DAYS, RETRYABLE_STATUSES } from '../fulfillment/tracking-upload-read.service.js'
import { TRACKING_UPLOAD_CHANNELS } from '../fulfillment/tracking-upload.service.js'
import { exceptionReasonOf } from '../fulfillment/shipment-read.service.js'
import { heldByPerson, isHidden } from '../fulfillment/order-wait.js'

export type OutboundStage =
  | 'amazon' | 'mcf' | 'trackingFailed' | 'labelToBuy' | 'trackingMissing' | 'exceptions' | 'labelPrinted' | 'inTransit'
  | 'returned' | 'delivered' | 'shipQueue'

/** What the reads select of an order's parcels and MCF requests for the stage. */
export const OUTBOUND_STAGE_SELECT = {
  shipments: {
    where: { deletedAt: null },
    select: {
      status: true, trackingNumber: true, shippedAt: true, createdAt: true,
      // What exceptionReasonOf reads (the Exceptions tab's rule).
      carrierCode: true, lastTrackingCode: true, lastTrackingAt: true, trackingPushError: true, labelPrintedAt: true,
      trackingMessageLogs: { select: { channel: true, status: true } },
    },
  },
  mcfShipments: { select: { status: true } },
} as const

export interface StageShipment {
  status: string
  trackingNumber: string | null
  shippedAt: Date | string | null
  createdAt: Date | string
  carrierCode?: string | null
  lastTrackingCode?: string | null
  lastTrackingAt?: Date | string | null
  trackingPushError?: string | null
  labelPrintedAt?: Date | string | null
  trackingMessageLogs: ReadonlyArray<{ channel: string; status: string }>
}

export interface StageOrder {
  channel: string
  fulfillmentMethod: string | null
  /** Live parcels only (deletedAt null). */
  shipments: readonly StageShipment[]
  mcfShipments: ReadonlyArray<{ status: string }>
}

const LABEL_TO_BUY = ['DRAFT', 'READY_TO_PICK', 'PICKED', 'PACKED']

export function outboundStage(o: StageOrder, now: Date = new Date()): OutboundStage {
  const activeMcf = o.mcfShipments.some((m) => !(MCF_NOT_SHIPPING_STATUSES as readonly string[]).includes(m.status))
  const tag = fulfilmentTag(o, activeMcf)
  if (tag === 'FBA') return 'amazon'
  if (tag === 'MCF') return 'mcf'

  const live = o.shipments.filter((s) => s.status !== 'CANCELLED')
  const has = (test: (s: StageShipment) => boolean) => live.some(test)
  if (has((s) => s.trackingMessageLogs.some((l) => (RETRYABLE_STATUSES as readonly string[]).includes(l.status)))) return 'trackingFailed'
  if (has((s) => LABEL_TO_BUY.includes(s.status))) return 'labelToBuy'
  const from = now.getTime() - MISSING_DEFAULT_DAYS * 86_400_000
  const uploads = (TRACKING_UPLOAD_CHANNELS as readonly string[]).includes(o.channel)
  if (uploads && has((s) => (LEFT_STATUSES as readonly string[]).includes(s.status) && !!s.trackingNumber?.trim()
    && new Date(s.shippedAt ?? s.createdAt).getTime() >= from
    && !s.trackingMessageLogs.some((l) => l.channel === o.channel))) return 'trackingMissing'
  // A RETURNED parcel keeps its own word (it is listed in Exceptions too, below).
  if (has((s) => s.status !== 'RETURNED' && exceptionReasonOf(exceptionRow(s), now) !== null)) return 'exceptions'
  if (has((s) => s.status === 'LABEL_PRINTED')) return 'labelPrinted'
  if (has((s) => s.status === 'SHIPPED' || s.status === 'IN_TRANSIT')) return 'inTransit'
  if (has((s) => s.status === 'RETURNED')) return 'returned'
  if (has((s) => s.status === 'DELIVERED')) return 'delivered'
  return 'shipQueue'
}

const date = (d: Date | string | null | undefined): Date | null => (d == null ? null : new Date(d))
/** A stage parcel as shipment-read's exception row (its dates may come as strings). */
const exceptionRow = (s: StageShipment) => ({
  status: s.status, carrierCode: s.carrierCode ?? null, lastTrackingCode: s.lastTrackingCode ?? null, trackingPushError: s.trackingPushError ?? null,
  lastTrackingAt: date(s.lastTrackingAt), labelPrintedAt: date(s.labelPrintedAt), shippedAt: date(s.shippedAt), createdAt: new Date(s.createdAt),
})

/**
 * Outbound v2 (lead L6, O33): on the Ship queue, which tab the order is on — the same words the queue and its order popup
 * say ("Ready to ship", "Waiting for stock", "On hold", "Snoozed"), so the Orders list never says "Processing" for an order
 * that waits on the queue.
 *
 *   held      a live parcel ON_HOLD, or a person holds the order itself (the On hold tab)
 *   snoozed   hidden until a later time, its parcel waits for the buyer, or a cancel is open at the channel (the Snoozed tab)
 *   ready     the queue's stock read finds every line covered (the Ready tab)
 *   waiting   the queue's stock read finds a line short (Waiting for stock)
 *   unpaid    the channel says that it is not paid yet (Not paid yet)
 *   null      not on the queue, or the stock read has no word for it (too large a queue, an order outside its base)
 *
 * Pure: `readyIds` / `shortIds` are the queue's own readiness (ship-readiness loadShipReadiness), read once per list page.
 */
export type QueueState = 'ready' | 'waiting' | 'unpaid' | 'snoozed' | 'held'

export function queueStateOf(
  o: { id: string; shipByDate?: Date | string | null; shipSnoozedUntil?: Date | string | null; shipSnoozeKind?: string | null; cancelOpen?: string | null; changeOpen?: string | null; shipments: ReadonlyArray<{ status: string }> },
  stage: OutboundStage,
  readiness: { readyIds: ReadonlySet<string>; shortIds: ReadonlySet<string>; notPaidIds?: ReadonlySet<string> } | null,
  now: Date = new Date(),
): QueueState | null {
  if (stage !== 'shipQueue') return null
  if (o.shipments.some((s) => s.status === 'ON_HOLD')) return 'held'
  const wait = { shipByDate: date(o.shipByDate), shipSnoozedUntil: date(o.shipSnoozedUntil), shipSnoozeKind: o.shipSnoozeKind, cancelOpen: o.cancelOpen, changeOpen: o.changeOpen }
  if (isHidden(wait, now)) return heldByPerson(wait, now) ? 'held' : 'snoozed'
  if (!readiness) return null
  if (readiness.readyIds.has(o.id)) return 'ready'
  if (readiness.shortIds.has(o.id)) return 'waiting'
  if (readiness.notPaidIds?.has(o.id)) return 'unpaid'
  return null
}
