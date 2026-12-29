/**
 * Outbound v2 visual pass (B1) — the two COUNT reads behind the pipeline strip, the menu badges and the today bar.
 *
 *   outboundPipeline(now)   GET /fulfillment/outbound/pipeline   one number per strip node (+ late), the shipment tabs,
 *                                                                the exception reasons, tracking, carrier scans
 *   outboundToday(now)      GET /fulfillment/outbound/today      the Rome day: what was done, what is due, per hour, labels
 *
 * Counts only, never rows, and never the Ship queue's 13-query tab read (`shipQueueTab`): the readiness split is ONE
 * `loadShipReadiness` (3 bounded reads), and it answers `readiness: 'TOO_LARGE'` instead of failing when the queue holds
 * more than SHIP_READINESS_CAP orders. Every definition is the screens' own (`pendingOrdersWhere`, `shipmentTabWhere`,
 * `exceptionReasonOf`, `trackingUploadCounts`), so a node and the tab it opens never disagree.
 *
 * Read only. Every read runs in the caller's business (row-level security, through the adapter; no raw SQL).
 */
import prisma from '../../db.js'
import { AMAZON_SHIPS_WHERE } from './amazon-fulfilled-order.js'
import { romeDayKey, romeDayStart, romeHour, romeTodayStart, SHIP_BY_TIME_ZONE } from './ship-by-urgency.js'
import { putAsideWhere } from './order-wait.js'
import { loadShipReadiness, ShipQueueTooLargeError } from './ship-readiness.js'
import {
  EXCEPTION_REASONS, exceptionReasonOf, heldTabWhere, pendingOrdersWhere, shipmentTabWhere, shipQueueToShipCount, toShipWhere, type ExceptionReason,
} from './shipment-read.service.js'
import { trackingUploadCounts, type TrackingUploadCounts } from './tracking-upload-read.service.js'

/** The most rows a count read pulls to bucket in memory (exception reasons, today per hour). Past it: null + capped. */
export const OVERVIEW_ROW_CAP = 5_000
/** "Delivered" on the strip = the last 7 Rome days, today included (plan §6.3). */
export const DELIVERED_DAYS = 7
/** A tracking upload still PENDING this long after it was queued counts as waiting on the strip's Tracking node. */
export const TRACKING_WAITING_HOURS = 24

/** Shipment statuses before the label, and the label itself: the ones a late order can still be stuck in. */
const UNSHIPPED_PARCEL_STATUSES = ['DRAFT', 'READY_TO_PICK', 'PICKED', 'PACKED', 'ON_HOLD', 'LABEL_PRINTED'] as const
/** The parcel left the building. */
const LEFT_STATUSES = ['SHIPPED', 'IN_TRANSIT', 'DELIVERED'] as const

const PARCEL_KEY = {
  DRAFT: 'draft', READY_TO_PICK: 'readyToPick', PICKED: 'picked', PACKED: 'packed', ON_HOLD: 'onHold',
  LABEL_PRINTED: 'labelPrinted', SHIPPED: 'shipped', IN_TRANSIT: 'inTransit', DELIVERED: 'delivered', RETURNED: 'returned',
} as const
type ParcelKey = (typeof PARCEL_KEY)[keyof typeof PARCEL_KEY]
type UnshippedKey = 'draft' | 'readyToPick' | 'picked' | 'packed' | 'onHold' | 'labelPrinted'

export interface PipelineNode { count: number; late: number | null }

/** GET /fulfillment/outbound/pipeline. Every count is of the caller's business, no filters. */
export interface OutboundPipeline {
  generatedAt: string
  /**
   * The strip, node by node; each status sits in exactly one main node, so the main nodes add up. `late` = the linked
   * order's ship-by is past (null where lateness does not apply). Branches (exceptions, onHold, tracking) overlap the
   * main nodes on purpose, as the tabs do.
   */
  nodes: {
    /** Ready + Waiting for stock (not snoozed); late = ship-by past. */
    queue: PipelineNode
    /** Shipments DRAFT + READY_TO_PICK. */
    toPick: PipelineNode
    /** Shipments PICKED. */
    toPack: PipelineNode
    /** Shipments PACKED (link: Shipments › Label to buy, `stage=packed`). */
    packedNoLabel: PipelineNode
    /** The Label printed tab: LABEL_PRINTED and not an exception (R-V7). */
    labelPrinted: PipelineNode
    /** SHIPPED + IN_TRANSIT that is not an exception (= the In transit tab; R-V7: an exception counts in Exceptions only). */
    onTheWay: PipelineNode
    /** DELIVERED with deliveredAt since `since` (00:00 Rome, 7 days ago including today). */
    delivered: PipelineNode & { since: string; days: number }
    /** = the Exceptions tab. */
    exceptions: PipelineNode
    /** Orders on the Ship queue's On hold tab (= Pack's Problem shelf), and the ON_HOLD shipments whose order is not on
     *  that tab (no order, or the order left the queue) — so orders + parcels counts every hold once (R-V7). */
    onHold: { orders: number; parcels: number }
    /** Uploads FAILED + DEAD_LETTER, and PENDING for more than 24 h. */
    tracking: { failed: number; waiting: number }
  }
  /** The Ship queue's tabs. ready / waiting are null when the queue is too large to split by stock (`readiness`). */
  queue: { toShip: number; late: number; ready: number | null; waiting: number | null; held: number; snoozed: number; readiness: 'OK' | 'TOO_LARGE' }
  /** Live shipments per status (bin and CANCELLED left out). */
  parcels: Record<ParcelKey, number>
  /** Of `parcels`, the ones whose order's ship-by is past (not yet shipped statuses only). */
  parcelsLate: Record<UnshippedKey, number>
  /** The Shipments screen's tab counts with no filter (bin left out). */
  tabs: { labelToBuy: number; labelPrinted: number; inTransit: number; delivered: number; exceptions: number }
  /** Why each exception is one (`exceptionReasonOf`; Σ byReason = total). byReason null past OVERVIEW_ROW_CAP rows. */
  exceptions: { total: number; byReason: Record<ExceptionReason, number> | null }
  /** The Tracking screen's counts with no filter, plus `waiting` (PENDING > 24 h). */
  tracking: TrackingUploadCounts & { waiting: number }
  /** Shipped / in transit parcels by the carrier's last scan code; `noScan` = no scan yet. */
  carrierScan: { byCode: Record<string, number>; noScan: number }
}

/** GET /fulfillment/outbound/pipeline — 14 small reads in parallel (plus the readiness read). */
export async function outboundPipeline(now: Date = new Date()): Promise<OutboundPipeline> {
  const queueBase = pendingOrdersWhere({}).where
  const heldBase = pendingOrdersWhere({}, { shipments: 'onHold' }).where
  const deliveredSince = romeDayStart(now, -(DELIVERED_DAYS - 1))

  const readinessRead = loadShipReadiness(queueBase, heldBase, now).then(
    (r) => ({ ready: r.readyIds.length, waiting: r.shortIds.length, readiness: 'OK' as const }),
    (error) => {
      if (error instanceof ShipQueueTooLargeError) return { ready: null, waiting: null, readiness: 'TOO_LARGE' as const }
      throw error
    },
  )

  const [
    toShip, queueLate, held, heldParcelsAlone, snoozed, split, parcelRows, lateRows, tabCounts, labelPrintedLate, exceptionRows, delivered, tracking, trackingWaiting, scanRows,
  ] = await Promise.all([
    shipQueueToShipCount(now),
    toShipWhere(now).then((queue) => prisma.order.count({ where: { AND: [queue, { shipByDate: { lt: now } }] } })),
    prisma.order.count({ where: heldTabWhere({}, now) }),
    // A held parcel of a held order is that order's hold: count it once, on the order.
    prisma.shipment.count({ where: { deletedAt: null, status: 'ON_HOLD', OR: [{ orderId: null }, { NOT: { order: heldBase } }] } }),
    prisma.order.count({ where: { AND: [queueBase, putAsideWhere(now)] } }),
    readinessRead,
    prisma.shipment.groupBy({ by: ['status'], where: { deletedAt: null, status: { not: 'CANCELLED' } }, _count: { _all: true } }),
    prisma.shipment.groupBy({
      by: ['status'],
      where: { deletedAt: null, status: { in: [...UNSHIPPED_PARCEL_STATUSES] }, order: { shipByDate: { lt: now } } },
      _count: { _all: true },
    }),
    Promise.all((['label_to_buy', 'label_printed', 'in_transit', 'delivered', 'exceptions'] as const).map((t) => prisma.shipment.count({ where: shipmentTabWhere(t, now) }))),
    // R-V7: the Label printed node is the tab (an old label with no pickup counts in Exceptions only), late by ship-by.
    prisma.shipment.count({ where: { AND: [shipmentTabWhere('label_printed', now), { order: { shipByDate: { lt: now } } }] } }),
    prisma.shipment.findMany({
      where: shipmentTabWhere('exceptions', now),
      select: {
        status: true, heldReason: true, deletedAt: true, lastTrackingCode: true, lastTrackingAt: true, trackingPushError: true,
        labelPrintedAt: true, shippedAt: true, createdAt: true, carrierCode: true,
      },
      take: OVERVIEW_ROW_CAP + 1,
    }),
    prisma.shipment.count({ where: { deletedAt: null, status: 'DELIVERED', deliveredAt: { gte: deliveredSince } } }),
    trackingUploadCounts({}, now),
    prisma.trackingMessageLog.count({ where: { status: 'PENDING', createdAt: { lt: new Date(now.getTime() - TRACKING_WAITING_HOURS * 3_600_000) } } }),
    prisma.shipment.groupBy({ by: ['lastTrackingCode'], where: { deletedAt: null, status: { in: ['SHIPPED', 'IN_TRANSIT'] } }, _count: { _all: true } }),
  ])

  const parcels = Object.fromEntries(Object.values(PARCEL_KEY).map((k) => [k, 0])) as Record<ParcelKey, number>
  for (const row of parcelRows) {
    const key = PARCEL_KEY[row.status as keyof typeof PARCEL_KEY]
    if (key) parcels[key] = row._count._all
  }
  const parcelsLate: Record<UnshippedKey, number> = { draft: 0, readyToPick: 0, picked: 0, packed: 0, onHold: 0, labelPrinted: 0 }
  for (const row of lateRows) {
    const key = PARCEL_KEY[row.status as keyof typeof PARCEL_KEY] as UnshippedKey | undefined
    if (key && key in parcelsLate) parcelsLate[key] = row._count._all
  }
  const [labelToBuy, labelPrinted, inTransit, deliveredTab, exceptionsTab] = tabCounts

  let byReason: Record<ExceptionReason, number> | null = null
  if (exceptionRows.length <= OVERVIEW_ROW_CAP) {
    byReason = Object.fromEntries(EXCEPTION_REASONS.map((r) => [r, 0])) as Record<ExceptionReason, number>
    for (const row of exceptionRows) {
      const reason = exceptionReasonOf(row as Parameters<typeof exceptionReasonOf>[0], now)
      if (reason) byReason[reason]++
    }
  }

  const byCode: Record<string, number> = {}
  let noScan = 0
  for (const row of scanRows) {
    if (row.lastTrackingCode) byCode[row.lastTrackingCode] = row._count._all
    else noScan += row._count._all
  }

  return {
    generatedAt: now.toISOString(),
    nodes: {
      queue: { count: toShip, late: queueLate },
      toPick: { count: parcels.draft + parcels.readyToPick, late: parcelsLate.draft + parcelsLate.readyToPick },
      toPack: { count: parcels.picked, late: parcelsLate.picked },
      packedNoLabel: { count: parcels.packed, late: parcelsLate.packed },
      labelPrinted: { count: labelPrinted, late: labelPrintedLate },
      onTheWay: { count: inTransit, late: null },
      delivered: { count: delivered, late: null, since: deliveredSince.toISOString(), days: DELIVERED_DAYS },
      exceptions: { count: exceptionsTab, late: null },
      onHold: { orders: held, parcels: heldParcelsAlone },
      tracking: { failed: tracking.failed + tracking.dead, waiting: trackingWaiting },
    },
    queue: { toShip, late: queueLate, held, snoozed, ...split },
    parcels,
    parcelsLate,
    tabs: { labelToBuy, labelPrinted, inTransit, delivered: deliveredTab, exceptions: exceptionsTab },
    exceptions: { total: exceptionsTab, byReason },
    tracking: { ...tracking, waiting: trackingWaiting },
    carrierScan: { byCode, noScan },
  }
}

// ── /today ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * GET /fulfillment/outbound/today — the business's day in Rome (00:00 → 00:00, DST-safe).
 *
 * `due` is the WHOLE Rome day: orders the business ships (not Amazon's, not cancelled, not in the bin) whose ship-by
 * falls today, each in exactly one part (shipped › labelled › inProgress › noParcel; total = their sum). That differs
 * from the Ship queue's "Due today" tile, which counts only orders with no parcel and a ship-by still ahead.
 * `byHour` buckets those orders by the Rome hour of their ship-by. Shopify's ship-by is the end of the day
 * (services/fulfillment/ship-by.ts), so hour 23 is heavy; there is no carrier cut-off column.
 */
export interface OutboundToday {
  generatedAt: string
  zone: 'Europe/Rome'
  /** The Rome date, YYYY-MM-DD. */
  day: string
  dayStart: string
  dayEnd: string
  /** Shipments whose step happened today. shippedLate: shipped today after the order's ship-by. */
  done: { picked: number; packed: number; labelled: number; shipped: number; shippedLate: number }
  /**
   * Orders due today, one part each. shipped: a parcel left · labelled: a label is printed, none left · inProgress: a
   * live parcel before the label (or on hold) · noParcel: still in the Ship queue. overdueOpen: queue orders whose
   * ship-by was before today (not part of total).
   */
  due: { total: number; shipped: number; labelled: number; inProgress: number; noParcel: number; overdueOpen: number }
  /** Per Rome hour of the ship-by: open = not shipped yet, done = shipped. null when more than OVERVIEW_ROW_CAP orders. */
  byHour: Array<{ hour: number; open: number; done: number }> | null
  byHourCapped: boolean
  /** Labels printed today per carrier and service, most first. */
  labels: Array<{ carrierCode: string; serviceName: string | null; count: number }>
  /** "Close the day" was pressed (End of day): when, and by whom. null = the day is open. */
  closed: { at: string; by: string | null } | null
}

/** One line in the history for each closed day; it stands there after a reload and for the next person (06-19). */
const CLOSED_DAY = { entityType: 'OutboundDay', action: 'day-closed' } as const
async function closedDay(day: string): Promise<OutboundToday['closed']> {
  const row = await prisma.auditLog.findFirst({ where: { ...CLOSED_DAY, entityId: day }, orderBy: { createdAt: 'asc' }, select: { createdAt: true, userId: true } })
  if (!row) return null
  const person = row.userId ? await prisma.userProfile.findUnique({ where: { id: row.userId }, select: { displayName: true, email: true } }) : null
  return { at: row.createdAt.toISOString(), by: person ? person.displayName?.trim() || person.email : null }
}
/** POST /fulfillment/outbound/today/close. A second press changes nothing. It closes nothing else: parcels can still leave. */
export async function closeOutboundDay(userId: string, now: Date = new Date()): Promise<OutboundToday['closed']> {
  const day = romeDayKey(now)
  const before = await closedDay(day)
  if (before) return before
  await prisma.auditLog.create({ data: { ...CLOSED_DAY, entityId: day, userId } })
  return closedDay(day)
}

export async function outboundToday(now: Date = new Date()): Promise<OutboundToday> {
  const dayStart = romeTodayStart(now)
  const dayEnd = romeDayStart(now, 1)
  const today = { gte: dayStart, lt: dayEnd }
  const live = { deletedAt: null }

  const queueBase = pendingOrdersWhere({}).where
  const dueBase = { deletedAt: null, status: { not: 'CANCELLED' as const }, NOT: AMAZON_SHIPS_WHERE, shipByDate: today }
  const left = { ...live, status: { in: [...LEFT_STATUSES] } }
  const dueWhere = {
    shipped: { AND: [dueBase, { shipments: { some: left } }] },
    labelled: { AND: [dueBase, { shipments: { some: { ...live, status: 'LABEL_PRINTED' as const }, none: left } }] },
    inProgress: {
      AND: [dueBase, {
        shipments: {
          some: { ...live, status: { in: ['DRAFT', 'READY_TO_PICK', 'PICKED', 'PACKED', 'ON_HOLD'] as any[] } },
          none: { ...live, status: { in: [...LEFT_STATUSES, 'LABEL_PRINTED'] as any[] } },
        },
      }],
    },
    noParcel: { AND: [queueBase, { shipByDate: today }] },
  }
  const openWhere = { OR: [dueWhere.labelled, dueWhere.inProgress, dueWhere.noParcel] }

  const [picked, packed, labelled, shippedRows, dueShipped, dueLabelled, dueInProgress, dueNoParcel, overdueOpen, openShipBy, doneShipBy, labelRows, closed] = await Promise.all([
    prisma.shipment.count({ where: { ...live, pickedAt: today } }),
    prisma.shipment.count({ where: { ...live, packedAt: today } }),
    prisma.shipment.count({ where: { ...live, labelPrintedAt: today } }),
    // The day's shipped set is small: read it to compare each with its order's ship-by.
    prisma.shipment.findMany({ where: { ...live, shippedAt: today }, select: { shippedAt: true, order: { select: { shipByDate: true } } } }),
    prisma.order.count({ where: dueWhere.shipped }),
    prisma.order.count({ where: dueWhere.labelled }),
    prisma.order.count({ where: dueWhere.inProgress }),
    prisma.order.count({ where: dueWhere.noParcel }),
    prisma.order.count({ where: { AND: [queueBase, { shipByDate: { lt: dayStart } }] } }),
    prisma.order.findMany({ where: openWhere, select: { shipByDate: true }, take: OVERVIEW_ROW_CAP + 1 }),
    prisma.order.findMany({ where: dueWhere.shipped, select: { shipByDate: true }, take: OVERVIEW_ROW_CAP + 1 }),
    prisma.shipment.groupBy({ by: ['carrierCode', 'serviceName'], where: { ...live, labelPrintedAt: today }, _count: { _all: true } }),
    closedDay(romeDayKey(now)),
  ])

  const shippedLate = shippedRows.filter((s) => s.shippedAt && s.order?.shipByDate && s.order.shipByDate.getTime() < s.shippedAt.getTime()).length
  const byHourCapped = openShipBy.length > OVERVIEW_ROW_CAP || doneShipBy.length > OVERVIEW_ROW_CAP
  let byHour: OutboundToday['byHour'] = null
  if (!byHourCapped) {
    byHour = Array.from({ length: 24 }, (_, hour) => ({ hour, open: 0, done: 0 }))
    for (const o of openShipBy) if (o.shipByDate) byHour[romeHour(o.shipByDate)].open++
    for (const o of doneShipBy) if (o.shipByDate) byHour[romeHour(o.shipByDate)].done++
  }

  return {
    generatedAt: now.toISOString(),
    zone: SHIP_BY_TIME_ZONE,
    day: romeDayKey(now),
    dayStart: dayStart.toISOString(),
    dayEnd: dayEnd.toISOString(),
    done: { picked, packed, labelled, shipped: shippedRows.length, shippedLate },
    due: {
      total: dueShipped + dueLabelled + dueInProgress + dueNoParcel,
      shipped: dueShipped, labelled: dueLabelled, inProgress: dueInProgress, noParcel: dueNoParcel, overdueOpen,
    },
    byHour,
    byHourCapped,
    labels: labelRows
      .map((r) => ({ carrierCode: String(r.carrierCode), serviceName: r.serviceName ?? null, count: r._count._all }))
      .sort((a, b) => b.count - a.count || a.carrierCode.localeCompare(b.carrierCode)),
    closed,
  }
}
