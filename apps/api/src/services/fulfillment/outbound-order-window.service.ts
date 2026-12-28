/**
 * Outbound v2 visual pass §9 (ov2v/api-order-window) — the order window's facts for GET /fulfillment/outbound/orders/:id:
 * stock (the Ship queue's own readiness), "Where it is" times, last carrier scan, the tracking upload per channel and how
 * long it has waited, the hold, the snooze, and the computed `blockers[]` + ONE `nextAction`
 * (`@nexus/shared/outbound-order-window`, pure and tested). No database call in the route; READ ONLY.
 *
 * Stock: `loadShipReadiness` — the SAME call the Ship queue and "Ship what we have" make (the whole competing queue
 * shares the stock, so one order alone would be wrong). Only read while the order can be on the queue (no live parcel,
 * or a parcel on hold); otherwise, past the queue cap, or when the order is not on the queue: null, never "READY".
 * "Ship what we have" is offered only when `planPartShipment` (the endpoint's own split) has something to ship now AND
 * something left.
 *
 * COST (bounded): readiness when it applies (3–4 reads, as the queue), plus 3 reads: carrier scans per parcel (one
 * groupBy), the latest carrier scan (one findFirst), the upload rows of the parcels that left (one findMany).
 */
import prisma from '../../db.js'
import { channelLabel } from '@nexus/shared/channel-label'
import {
  MANUAL_EVENT_SOURCE,
  NOT_A_SCAN_CODES,
  orderWindow,
  type OrderWindowView,
  type UploadInput,
  type UploadState,
} from '@nexus/shared/outbound-order-window'
import { isAmazonFulfilledOrder } from './amazon-fulfilled-order.js'
import { blockOf, cancelOf, openAtChannel, openHoldOf, waitOf } from './order-wait.js'
import { planPartShipment } from './part-shipment.service.js'
import { loadShipReadiness, ShipQueueTooLargeError, type ShipReadiness } from './ship-readiness.js'
import { pendingOrdersWhere } from './shipment-read.service.js'
import { TRACKING_UPLOAD_CHANNELS } from './tracking-upload.service.js'

const LEFT = ['SHIPPED', 'IN_TRANSIT', 'DELIVERED']
/** Order statuses the Ship queue holds (pendingOrdersWhere: open; PARTIALLY_SHIPPED only with a parcel on hold). */
const QUEUE_STATUSES = ['PENDING', 'PROCESSING', 'PARTIALLY_SHIPPED', 'ON_HOLD']

export interface OrderWindowSource {
  id: string
  channel: string
  status: string
  fulfillmentMethod?: string | null
  cancelledAt: Date | null
  purchaseDate: Date | null
  paidAt: Date | null
  deliveredAt: Date | null
  deliveredAtSource?: string | null
  shipByDate?: Date | null
  shipSnoozedUntil: Date | null
  shipSnoozeKind?: string | null
  shipSnoozeReason?: string | null
  shipSnoozedBy: string | null
  items: Array<{ id: string; sku: string; quantity: number; productId: string | null; product?: { hsCode?: string | null } | null }>
  shipments: Array<{
    id: string
    status: string
    carrierCode: string
    trackingNumber: string | null
    createdAt: Date
    packedAt: Date | null
    labelPrintedAt: Date | null
    shippedAt: Date | null
    deliveredAt: Date | null
    heldAt: Date | null
    heldReason: string | null
    deletedAt?: Date | null
  }>
}

export interface OrderWindowResult extends OrderWindowView {
  /** The latest carrier scan of any parcel; null when none came. */
  lastScan: { shipmentId: string; at: string; code: string; description: string; location: string | null } | null
  /** Per parcel: its first and last carrier scan (ISO, null when none). */
  scans: Record<string, { firstScanAt: string | null; lastScanAt: string | null }>
}

/** The Ship queue's readiness for this one order; null when it is not on the queue or the queue is too large to read. */
async function queueReadiness(order: OrderWindowSource, now: Date): Promise<ShipReadiness | null> {
  const live = order.shipments.filter((s) => s.status !== 'CANCELLED' && !s.deletedAt)
  const canQueue = !order.cancelledAt && QUEUE_STATUSES.includes(order.status) && (live.length === 0 || live.some((s) => s.status === 'ON_HOLD'))
  if (!canQueue) return null
  try {
    const { readiness } = await loadShipReadiness(pendingOrdersWhere({}).where, pendingOrdersWhere({}, { shipments: 'onHold' }).where, now)
    return readiness.get(order.id) ?? null
  } catch (error) {
    if (error instanceof ShipQueueTooLargeError) return null
    throw error
  }
}

export async function outboundOrderWindow(
  order: OrderWindowSource,
  opts: { voidUnconfirmed: ReadonlySet<string>; shipToCountry: string | null; nameOf: (userId: string | null) => string | null; now?: Date },
): Promise<OrderWindowResult> {
  const now = opts.now ?? new Date()
  // A deleted parcel is not a parcel (the queue's own rule); a cancelled one stays in, the pure helper skips it.
  const shipments = order.shipments.filter((s) => !s.deletedAt)
  const ids = shipments.map((s) => s.id)
  const left = shipments.filter((s) => LEFT.includes(s.status))
  const carrierScan = { code: { notIn: [...NOT_A_SCAN_CODES] }, source: { not: MANUAL_EVENT_SOURCE } }

  const [readiness, scanRows, lastScan, uploadRows] = await Promise.all([
    queueReadiness(order, now),
    ids.length
      ? prisma.trackingEvent.groupBy({ by: ['shipmentId'], where: { shipmentId: { in: ids }, ...carrierScan }, _min: { occurredAt: true }, _max: { occurredAt: true } })
      : Promise.resolve([] as Array<{ shipmentId: string; _min: { occurredAt: Date | null }; _max: { occurredAt: Date | null } }>),
    ids.length
      ? prisma.trackingEvent.findFirst({
        where: { shipmentId: { in: ids }, ...carrierScan },
        orderBy: { occurredAt: 'desc' },
        select: { shipmentId: true, occurredAt: true, code: true, description: true, location: true },
      })
      : Promise.resolve(null),
    left.length
      ? prisma.trackingMessageLog.findMany({
        where: { shipmentId: { in: left.map((s) => s.id) } },
        orderBy: { createdAt: 'desc' },
        select: { shipmentId: true, channel: true, marketplace: true, status: true, attemptCount: true, maxAttempts: true, lastError: true, createdAt: true, updatedAt: true },
      })
      : Promise.resolve([]),
  ])

  const scans: OrderWindowResult['scans'] = {}
  const scanOf = new Map<string, { first: Date | null; last: Date | null }>()
  for (const r of scanRows) {
    scanOf.set(r.shipmentId, { first: r._min.occurredAt, last: r._max.occurredAt })
    scans[r.shipmentId] = { firstScanAt: r._min.occurredAt?.toISOString() ?? null, lastScanAt: r._max.occurredAt?.toISOString() ?? null }
  }
  for (const id of ids) scans[id] ??= { firstScanAt: null, lastScanAt: null }

  // The upload per parcel and channel: its newest row; a parcel that left with a tracking number and no row for the
  // order's channel is MISSING (the Tracking screen's own rule; never for an order Amazon ships).
  const uploads: UploadInput[] = []
  const seen = new Set<string>()
  const shippedAt = new Map(left.map((s) => [s.id, s.shippedAt]))
  for (const row of uploadRows) {
    const key = `${row.shipmentId}\u0000${row.channel}`
    if (seen.has(key)) continue
    seen.add(key)
    uploads.push({
      shipmentId: row.shipmentId,
      channel: String(row.channel),
      marketplace: row.marketplace,
      state: row.status as UploadState,
      attempts: row.attemptCount,
      maxAttempts: row.maxAttempts,
      lastError: row.lastError,
      waitingSince: shippedAt.get(row.shipmentId) ?? row.createdAt,
      sentAt: row.status === 'SUCCESS' ? row.updatedAt : null,
    })
  }
  const uploadsTo = (TRACKING_UPLOAD_CHANNELS as readonly string[]).includes(order.channel) && !isAmazonFulfilledOrder({ channel: order.channel, fulfillmentMethod: order.fulfillmentMethod ?? null })
  if (uploadsTo) {
    for (const s of left) {
      if (!s.trackingNumber || seen.has(`${s.id}\u0000${order.channel}`)) continue
      uploads.push({ shipmentId: s.id, channel: order.channel, marketplace: null, state: 'MISSING', attempts: null, maxAttempts: null, lastError: null, waitingSince: s.shippedAt, sentAt: null })
    }
  }

  const short = readiness?.stockState === 'SHORT'
  const plan = short ? planPartShipment(order.items, readiness!.shortLines) : null
  const linesWithoutHs = new Map<string, { sku: string; productId: string | null }>()
  for (const it of order.items) if (!it.product?.hsCode && !linesWithoutHs.has(it.sku)) linesWithoutHs.set(it.sku, { sku: it.sku, productId: it.productId })

  const openHold = openHoldOf(order)
  const view = orderWindow({
    now,
    order: {
      status: order.status,
      cancelledAt: order.cancelledAt,
      purchaseDate: order.purchaseDate,
      paidAt: order.paidAt,
      // A delivery date the order guessed (FBA ship date + 3 days) is not shown as a fact.
      deliveredAt: order.deliveredAtSource === 'HEURISTIC_FBA_3D' ? null : order.deliveredAt,
      shipSnoozedUntil: order.shipSnoozedUntil,
      wait: openHold ? { until: null, reason: openHold.reason } : waitOf(order, now),
      // "Say what you saw" (NOT_SURE) settles a cancel only; a change of the size is looked at again in the order.
      cancel: cancelOf(order) ?? (openAtChannel(order) && { state: 'ASKED', reason: openAtChannel(order)!.reason }),
      block: blockOf(order),
      shipSnoozedByName: opts.nameOf(order.shipSnoozedBy),
      shipToCountry: opts.shipToCountry,
    },
    stock: readiness
      ? { ...readiness, canShipWhatWeHave: !!plan && plan.now.length > 0 && plan.rest.length > 0 }
      : null,
    linesWithoutHs: [...linesWithoutHs.values()],
    parcels: shipments.map((s) => ({
      ...s,
      voidUnconfirmed: opts.voidUnconfirmed.has(s.id),
      firstScanAt: scanOf.get(s.id)?.first ?? null,
      lastScanAt: scanOf.get(s.id)?.last ?? null,
    })),
    uploads,
    channelName: channelLabel(order.channel),
  })

  return {
    ...view,
    lastScan: lastScan
      ? { shipmentId: lastScan.shipmentId, at: lastScan.occurredAt.toISOString(), code: lastScan.code, description: lastScan.description, location: lastScan.location }
      : null,
    scans,
  }
}
