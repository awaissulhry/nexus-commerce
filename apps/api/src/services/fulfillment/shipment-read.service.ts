/**
 * MCP full control 07 O5 — the outbound reads, moved out of routes/fulfillment.routes.ts so the Outbound page and
 * Claude's fulfilment tools read one way. The code is the routes' own, moved unchanged: the routes answer byte for
 * byte as before (routes/fulfillment-read-parity.vitest.test.ts, snapshots written by the route code before the move).
 *
 *   pendingOrdersWhere(q)       the ship queue's filters (orders to ship, no live shipment), as the page reads them
 *   pendingOrdersQueue(q)       GET /fulfillment/outbound/pending-orders (no `tab`: the legacy answer, unchanged)
 *   shipQueueTab(q, tab)        GET /fulfillment/outbound/pending-orders?tab=ready|waiting|held|snoozed (Outbound T5)
 *   shipQueueToShipCount()      the Outbound nav badge: Ready + Waiting for stock, one count (Outbound T6)
 *   shipmentsTab(q, tab)        GET /fulfillment/shipments?tab=label_to_buy|label_printed|in_transit|delivered|exceptions|bin
 *                               (Outbound T4; no `tab`: the route's legacy answer, unchanged)
 *   shipmentById(id)            GET /fulfillment/shipments/:id (null = not found)
 *   shipmentRates(id, warn)     GET /fulfillment/shipments/:id/rates — a LIVE carrier read (Sendcloud; Amazon Buy
 *                               Shipping when NEXUS_ENABLE_AMAZON_BUY_SHIPPING is set); it buys nothing
 *
 * Every read runs in the caller's business (row-level security).
 */

import { URGENCIES, romeKeyStart, urgencyOf, urgencyShipByWhere, urgencyWindows, type Urgency } from './ship-by-urgency.js'
import prisma from '../../db.js'
import { voidUnconfirmedIds } from './void-unconfirmed.js'
import { askField, asksOf } from './ask-first.js'
import { AMAZON_SHIPS_WHERE } from './amazon-fulfilled-order.js'
import { shipToCountryOf } from '../orders/ship-to.js'
import { doesNotWaitWhere, heldByPersonWhere, hiddenUntil, hasPrintedLabel, notHiddenWhere, putAsideWhere, standsStill, WAIT_SELECT, type WaitRow } from './order-wait.js'
import { loadShipReadiness, type ShipReadiness } from './ship-readiness.js'
import { notPaidIds, openPayments } from '../orders/unpaid.js'
import { isStillPaid, notStillPaidWhere, stillPaidWhere } from './label-still-paid.js'
import { CUSTOMS_PRODUCT, customsGaps, customsPieces, customsWords, leavesTheEu } from './customs-goods.js'
import { amazonLabelOptions } from './label-extras.js'
import { parcelWeightGrams } from './parcel-weight.js'
import { addressMovedWhere, addressNotMovedWhere, isAddressMoved } from '../orders/address-moved.js'
import { parcelLines } from './parcel-lines.js'
import { CLOSED_ORDER, PRINTABLE_STATUSES } from './shipment-state.js'
import { ORDER_FLAG_SELECT, productWeightGrams, rowDisplay, withoutOrderMetadata } from './row-display.js'
import { linePrices } from '../orders/line-money.js'

function safeNum(v: unknown, fallback?: number): number | undefined {
  if (v == null) return fallback
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

/**
 * The ship queue's filters, as the Outbound page reads them: orders PENDING or PROCESSING with no live shipment, not in
 * the bin, by channel, market, search text and ship-by urgency (OVERDUE, TODAY, TOMORROW, THIS_WEEK, LATER, UNKNOWN),
 * and the urgency windows from `now`.
 *
 * 07 (lead review) — the queue holds only orders the business ships: an order Amazon ships (AMAZON_SHIPS_WHERE, the
 * fail-closed test of amazon-fulfilled-order.ts) is left out, as is an order in the bin. `amazonShips: 'only'` gives
 * the orders Amazon ships under the same filters instead (Claude's queue lists them apart, read only).
 */
export function pendingOrdersWhere(q: any, options: { amazonShips?: 'exclude' | 'only'; shipments?: 'none' | 'onHold' } = {}) {
  const channelList: string[] | undefined = q.channel
    ? String(q.channel).split(',').map((s: string) => s.trim()).filter(Boolean)
    : undefined
  const marketplaceList: string[] | undefined = q.marketplace
    ? String(q.marketplace).split(',').map((s: string) => s.trim()).filter(Boolean)
    : undefined
  const urgencyList: string[] | undefined = q.urgency
    ? String(q.urgency).split(',').map((s: string) => s.trim().toUpperCase()).filter(Boolean)
    : undefined

  // ── Urgency windows: CALENDAR DAYS in Europe/Rome (ship-by-urgency.ts, lead ruling B Q1). The edges keep their old
  // names for the readers of this function: t24 = 00:00 tomorrow, t48 = 00:00 the day after, t7d = 00:00 today + 7 days.
  const windows = urgencyWindows(new Date())
  const { now, tomorrowStart: t24, dayAfterStart: t48, weekEnd: t7d } = windows

  const where: any = {
    // Part shipments — an order whose held parcel waits for stock stays on the On hold tab after its first parcel left
    // (Nexus then sets PARTIALLY_SHIPPED). An order that is itself "On hold" stands there too: its held parcel was counted on
    // the tile and the list behind the tile was empty.
    status: { in: (options.shipments === 'onHold' ? ['PENDING', 'PROCESSING', 'PARTIALLY_SHIPPED', 'ON_HOLD'] : ['PENDING', 'PROCESSING']) as any[] },
    // Exclude orders that already have an active shipment. Cancelled
    // shipments don't count — operator may have voided + needs to
    // re-create from scratch.
    // Outbound T5 — `shipments: 'onHold'` gives instead the orders whose shipment is ON_HOLD (the On hold tab).
    // Outbound T2 — a shipment in the bin does not count: an order whose only shipment is binned is back in the queue.
    shipments: options.shipments === 'onHold'
      ? { some: { status: 'ON_HOLD' as any, deletedAt: null } }
      : { none: { status: { not: 'CANCELLED' as any }, deletedAt: null } },
    deletedAt: null,
    ...(options.amazonShips === 'only' ? {} : { NOT: AMAZON_SHIPS_WHERE }),
  }
  if (channelList?.length) where.channel = { in: channelList as any }
  if (marketplaceList?.length) where.marketplace = { in: marketplaceList }
  if (q.search?.trim()) {
    const s = q.search.trim()
    where.OR = [
      { channelOrderId: { contains: s, mode: 'insensitive' } },
      { customerName: { contains: s, mode: 'insensitive' } },
      { customerEmail: { contains: s, mode: 'insensitive' } },
      { items: { some: { sku: { contains: s, mode: 'insensitive' } } } },
    ]
  }
  // Urgency is ANDed with the existing where via a discriminated OR.
  if (urgencyList?.length) {
    const urgencyClauses: any[] = []
    for (const u of urgencyList) {
      if ((URGENCIES as readonly string[]).includes(u)) urgencyClauses.push(urgencyShipByWhere(u as Urgency, windows))
    }
    // AND with existing search OR (if any) by nesting under AND.
    const prevOR = where.OR
    delete where.OR
    where.AND = [
      ...(prevOR ? [{ OR: prevOR }] : []),
      { OR: urgencyClauses },
    ]
  }

  return { where: options.amazonShips === 'only' ? { AND: [where, AMAZON_SHIPS_WHERE] } : where, now, t24, t48, t7d }
}

/** The orders that can be sent now or once their goods are here: in the queue, not put aside, and paid (or paid on delivery). */
export async function toShipWhere(now: Date) {
  return { AND: [pendingOrdersWhere({}).where, notHiddenWhere(now), { id: { notIn: await notPaidIds() } }] }
}

/** The ship queue's page, filters and counts, exactly as GET /fulfillment/outbound/pending-orders answers them. */
export async function pendingOrdersQueue(q: any) {
  const page = Math.max(1, safeNum(q.page, 1) ?? 1)
  const pageSize = Math.min(200, safeNum(q.pageSize, 50) ?? 50)
  const sort = (q.sort as string) || 'ship-by-asc'

  const { where: filtered, now, t24, t48, t7d } = pendingOrdersWhere(q)
  // A parcel that waits is not to ship: this answer has no word for it, so it leaves the order out.
  const free = doesNotWaitWhere(now)
  const where: any = { AND: [filtered, free] }

  // Sort. Postgres sorts NULLs last for ASC by default in Prisma 5+.
  let orderBy: any = [{ shipByDate: 'asc' }, { purchaseDate: 'asc' }]
  if (sort === 'value-desc') orderBy = [{ totalPrice: 'desc' }, { shipByDate: 'asc' }]
  else if (sort === 'age-desc') orderBy = [{ purchaseDate: 'asc' }, { shipByDate: 'asc' }]

  const [total, items] = await Promise.all([
    prisma.order.count({ where }),
    prisma.order.findMany({
      where,
      orderBy,
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        channel: true,
        marketplace: true,
        channelOrderId: true,
        status: true,
        customerName: true,
        customerEmail: true,
        shippingAddress: true,
        shippingAddressOverride: true,
        purchaseDate: true,
        shipByDate: true,
        earliestShipDate: true,
        latestDeliveryDate: true,
        fulfillmentLatency: true,
        isPrime: true,
        totalPrice: true,
        currencyCode: true,
        createdAt: true,
        items: {
          select: { id: true, sku: true, quantity: true, productId: true, price: true },
        },
      },
    }),
  ])

  // Decorate each row with derived urgency + line-item totals, and
  // serialize Decimal → number to keep the wire shape JSON-safe
  // (D.2 lesson — see TECH_DEBT.md on Decimal+gzip).
  const decorated = items.map(({ shippingAddressOverride, ...o }) => {
    const prices = linePrices(o)
    const totalQuantity = o.items.reduce((n, it) => n + it.quantity, 0)
    return {
      ...o,
      // The effective ship-to country (the Nexus override, else the channel's, in any spelling).
      shipToCountry: shipToCountryOf({ shippingAddress: o.shippingAddress, shippingAddressOverride }),
      totalPrice: Number(o.totalPrice),
      items: o.items.map((it, i) => ({ ...it, ...prices[i] })),
      itemCount: o.items.length,
      totalQuantity,
      urgency: urgencyOf(o.shipByDate, { now, tomorrowStart: t24, dayAfterStart: t48, weekEnd: t7d }),
    }
  })

  // Counts — cheap aggregate queries against the same base where
  // (minus the urgency filter so the count chips reflect "of all
  // pending orders matching channel/search, how many overdue?").
  const base: any = { ...filtered }
  delete base.AND
  delete base.OR
  // Re-apply non-urgency clauses
  if (q.search?.trim()) {
    const s = q.search.trim()
    base.OR = [
      { channelOrderId: { contains: s, mode: 'insensitive' } },
      { customerName: { contains: s, mode: 'insensitive' } },
      { customerEmail: { contains: s, mode: 'insensitive' } },
      { items: { some: { sku: { contains: s, mode: 'insensitive' } } } },
    ]
  }
  const baseWhere: any = { AND: [base, free] }

  const [overdue, today, tomorrow, thisWeek, later, unknown, byChannelRows] =
    await Promise.all([
      prisma.order.count({ where: { ...baseWhere, shipByDate: { lt: now } } }),
      prisma.order.count({ where: { ...baseWhere, shipByDate: { gte: now, lt: t24 } } }),
      prisma.order.count({ where: { ...baseWhere, shipByDate: { gte: t24, lt: t48 } } }),
      prisma.order.count({ where: { ...baseWhere, shipByDate: { gte: t48, lt: t7d } } }),
      prisma.order.count({ where: { ...baseWhere, shipByDate: { gte: t7d } } }),
      prisma.order.count({ where: { ...baseWhere, shipByDate: null } }),
      prisma.order.groupBy({
        by: ['channel'],
        where: baseWhere,
        _count: { _all: true },
      }),
    ])

  const byChannel: Record<string, number> = {}
  for (const row of byChannelRows) byChannel[row.channel as string] = row._count._all

  return {
    items: decorated,
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    counts: { overdue, today, tomorrow, thisWeek, later, unknown, byChannel },
  }
}

// ── Outbound T5 — the Ship queue's tabs ─────────────────────────────────────────────────────────────────────────────

export const SHIP_QUEUE_TABS = ['ready', 'waiting', 'unpaid', 'held', 'snoozed'] as const
export type ShipQueueTab = (typeof SHIP_QUEUE_TABS)[number]

/**
 * `tab` from the query: absent → null (the legacy answer, for the old Pending tab until U2). A known tab or alias
 * (`hold`, `onHold`, `waitingStock`) → that tab; anything else → `ready`, the default.
 */
export function parseShipQueueTab(value: unknown): ShipQueueTab | null {
  if (value == null) return null
  const v = String(value).trim().toLowerCase()
  if (v === 'waiting' || v === 'waitingstock' || v === 'waiting-stock') return 'waiting'
  if (v === 'held' || v === 'hold' || v === 'onhold' || v === 'on-hold') return 'held'
  if (v === 'snoozed') return 'snoozed'
  if (v === 'unpaid' || v === 'notpaid' || v === 'not-paid') return 'unpaid'
  return 'ready'
}

/** The On hold tab: the orders whose parcel is held, and the orders without a parcel that a person holds themselves. */
export const heldTabWhere = (q: any, now: Date) => ({ OR: [pendingOrdersWhere(q, { shipments: 'onHold' }).where, { AND: [pendingOrdersWhere(q).where, heldByPersonWhere(now)] }] })

/**
 * Outbound T6 — the Outbound nav badge (GET /sidebar/counts → operations.shipQueue): the orders on the Ready and
 * Waiting for stock tabs, one count. Ready and Waiting split the not-snoozed queue by stock, so together they are the
 * queue's base (no filters) minus the snoozed and the ones that are not paid yet: one COUNT, no readiness read. On hold, Not
 * paid yet and Snoozed are left out.
 */
export async function shipQueueToShipCount(now: Date = new Date()): Promise<number> {
  return prisma.order.count({ where: await toShipWhere(now) })
}

/**
 * GET /fulfillment/outbound/pending-orders?tab=… — one tab of the Ship queue, under the same filters, sort and paging
 * as the legacy answer, plus `counts.tabs` and per-order stock readiness (ship-readiness.ts).
 *   ready    no live shipment, not snoozed, stock covers every line
 *   waiting  no live shipment, not snoozed, stock short (or a line with no product link)
 *   unpaid   no live shipment, not snoozed, and the channel says: not paid (orders/unpaid.ts); never in the two above
 *   held     the order's shipment is ON_HOLD (`hold`), or it has none and a person holds the order itself (`wait` says why; order-wait.ts
 *            heldByPerson): release it to ship
 *   snoozed  no live shipment, hidden until later, or its parcel waits for a buyer or a channel (order-wait.ts; `wait` says why)
 * `counts.tabs` follows every filter (urgency too); the urgency / channel counts are for the chosen tab, without the
 * urgency filter, as in the legacy answer. READ ONLY.
 * `askFirst` on a row: why a person must look at this order first (ask-first.ts). `?askFirst=out` ("Select all n matching") leaves these
 * orders out of the rows and of `total`, and `leftOut` says how many they are; the counts stay as they are.
 */
export async function shipQueueTab(q: any, tab: ShipQueueTab) {
  const page = Math.max(1, safeNum(q.page, 1) ?? 1)
  const pageSize = Math.min(200, safeNum(q.pageSize, 50) ?? 50)
  const sort = (q.sort as string) || 'ship-by-asc'

  const filtered = pendingOrdersWhere(q)
  const { now, t24, t48, t7d } = filtered
  const noUrgency = { ...q, urgency: undefined }
  const queueBase = pendingOrdersWhere(noUrgency).where
  const heldFiltered = heldTabWhere(q, now)
  const heldBase = heldTabWhere(noUrgency, now)

  // Readiness over the whole competing queue (no channel / search / urgency filter: they all share the stock).
  const [{ readiness, readyIds, shortIds, notPaidIds: unpaidIds }, payments] = await Promise.all([loadShipReadiness(
    pendingOrdersWhere({}).where,
    pendingOrdersWhere({}, { shipments: 'onHold' }).where,
    now,
  ), openPayments()])

  // An order whose parcel is held has a shipment, so it is never in the others (whose base is "no live shipment"); one that a person holds
  // without a parcel is hidden there, and `putAsideWhere` leaves it out of Snoozed.
  const tabClause = {
    ready: { AND: [notHiddenWhere(now), { id: { in: readyIds } }] },
    waiting: { AND: [notHiddenWhere(now), { id: { in: shortIds } }] },
    unpaid: { AND: [notHiddenWhere(now), { id: { in: unpaidIds } }] },
    snoozed: putAsideWhere(now),
  }
  // The rest of a part shipment ("Ship what we have") whose stock is here now: said on its row, and a filter of the On hold tab.
  const restHereWhere = { id: { in: [...readiness].filter(([, r]) => r.stockState === 'READY').map(([id]) => id) }, shipments: { some: { status: 'ON_HOLD' as any, heldReason: 'Waiting for stock', deletedAt: null } } }
  const matching = tab === 'held' ? (q.here === '1' ? { AND: [heldFiltered, restHereWhere] } : heldFiltered) : { AND: [filtered.where, tabClause[tab]] }
  const out = q.askFirst === 'out' ? [...(await asksOf((await prisma.order.findMany({ where: matching, select: { id: true } })).map((o) => o.id))).keys()] : null
  const where = out?.length ? { AND: [matching, { id: { notIn: out } }] } : matching
  const countBase = tab === 'held' ? heldBase : { AND: [queueBase, tabClause[tab]] }

  let orderBy: any = [{ shipByDate: 'asc' }, { purchaseDate: 'asc' }]
  if (sort === 'value-desc') orderBy = [{ totalPrice: 'desc' }, { shipByDate: 'asc' }]
  else if (sort === 'age-desc') orderBy = [{ purchaseDate: 'asc' }, { shipByDate: 'asc' }]

  const [restHere, total, items, ready, waiting, unpaid, held, snoozed, overdue, today, tomorrow, thisWeek, later, unknown, byChannelRows] = await Promise.all([
    tab === 'held' ? prisma.order.count({ where: { AND: [heldFiltered, restHereWhere] } }) : 0,
    prisma.order.count({ where }),
    prisma.order.findMany({
      where,
      orderBy,
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        channel: true,
        marketplace: true,
        channelOrderId: true,
        status: true,
        customerName: true,
        customerEmail: true,
        shippingAddress: true,
        shippingAddressOverride: true,
        purchaseDate: true,
        shipByDate: true,
        earliestShipDate: true,
        latestDeliveryDate: true,
        fulfillmentLatency: true,
        ...ORDER_FLAG_SELECT,
        totalPrice: true,
        currencyCode: true,
        createdAt: true,
        shipSnoozedUntil: true,
        shipSnoozedBy: true,
        shipSnoozeKind: true,
        shipSnoozeReason: true,
        cancelOpen: true,
        changeOpen: true,
        items: {
          select: { id: true, sku: true, quantity: true, productId: true, price: true },
        },
        ...(tab === 'held'
          ? { shipments: { where: { status: 'ON_HOLD' as any, deletedAt: null }, select: { id: true, heldAt: true, heldReason: true, warehouse: { select: { code: true } } }, orderBy: { heldAt: 'desc' as const }, take: 1 } }
          : {}),
      },
    }),
    prisma.order.count({ where: { AND: [filtered.where, tabClause.ready] } }),
    prisma.order.count({ where: { AND: [filtered.where, tabClause.waiting] } }),
    prisma.order.count({ where: { AND: [filtered.where, tabClause.unpaid] } }),
    prisma.order.count({ where: heldFiltered }),
    prisma.order.count({ where: { AND: [filtered.where, tabClause.snoozed] } }),
    prisma.order.count({ where: { AND: [countBase, { shipByDate: { lt: now } }] } }),
    prisma.order.count({ where: { AND: [countBase, { shipByDate: { gte: now, lt: t24 } }] } }),
    prisma.order.count({ where: { AND: [countBase, { shipByDate: { gte: t24, lt: t48 } }] } }),
    prisma.order.count({ where: { AND: [countBase, { shipByDate: { gte: t48, lt: t7d } }] } }),
    prisma.order.count({ where: { AND: [countBase, { shipByDate: { gte: t7d } }] } }),
    prisma.order.count({ where: { AND: [countBase, { shipByDate: null }] } }),
    prisma.order.groupBy({ by: ['channel'], where: countBase, _count: { _all: true } }),
  ])

  const unknownReadiness: ShipReadiness = { stockState: 'SHORT', shortUnits: 0, shortLines: [] }
  // Outbound v2 — every line's title · variant · photo and the order's tags (3 queries for the page).
  const [display, asks, weights] = await Promise.all([
    rowDisplay({ productIds: items.flatMap((o: any) => o.items.map((it: any) => it.productId)), orderIds: items.map((o: any) => o.id) }),
    asksOf(out ? [] : items.map((o: any) => o.id)),
    // An order with a held parcel has that parcel's price; the others ask for one on a press, and only a known weight has a price.
    productWeightGrams(items.filter((o: any) => !o.shipments?.length).flatMap((o: any) => o.items.map((it: any) => it.productId))),
  ])
  const unweighed = (o: any) => (!o.shipments?.length ? o.items.find((it: any) => !(it.productId && (weights.get(it.productId) ?? 0) > 0))?.sku as string | undefined : undefined)
  const decorated = items.map((o: any) => {
    const prices = linePrices(o)
    const totalQuantity = o.items.reduce((n: number, it: any) => n + it.quantity, 0)
    const r = readiness.get(o.id) ?? unknownReadiness
    const { shipments, shipSnoozedUntil: _until, shipSnoozedBy, shipSnoozeKind: _kind, shipSnoozeReason: _reason, cancelOpen: _cancel, changeOpen: _change, shippingAddressOverride, ...rest } = withoutOrderMetadata(o)
    const snoozedUntil = hiddenUntil(o, now)
    const wait = standsStill(o, now)
    const { fulfilment, isBusinessOrder } = display.flags(o)
    return {
      ...rest,
      fulfilment,
      isBusinessOrder,
      // The effective ship-to country (the Nexus override, else the channel's, in any spelling).
      shipToCountry: shipToCountryOf({ shippingAddress: o.shippingAddress, shippingAddressOverride }),
      totalPrice: Number(o.totalPrice),
      items: o.items.map((it: any, i: number) => ({ ...it, ...prices[i], ...display.line(it.productId) })),
      itemCount: o.items.length,
      totalQuantity,
      urgency: urgencyOf(o.shipByDate, { now, tomorrowStart: t24, dayAfterStart: t48, weekEnd: t7d }),
      stockState: r.stockState,
      shortUnits: r.shortUnits,
      shortLines: r.shortLines,
      snoozedUntil,
      snoozedBy: snoozedUntil ? shipSnoozedBy : null,
      // The parcel itself waits (the buyer was asked, or somebody holds it): no shipment, no label until then.
      ...(wait ? { wait: { kind: wait.kind, reason: wait.reason } } : {}),
      // Not paid yet, or paid at the door: said on the row, whatever tab it stands on.
      ...(payments.has(o.id) ? { payment: payments.get(o.id)! } : {}),
      ...askField(asks, o.id),
      // The first line whose product has no weight: no price can be asked for (order-rate.service.ts).
      ...(unweighed(o) ? { noWeightSku: unweighed(o) } : {}),
      ...(tab === 'held'
        ? { hold: shipments?.[0] ? { shipmentId: shipments[0].id, heldAt: shipments[0].heldAt, reason: shipments[0].heldReason, warehouseCode: shipments[0].warehouse?.code ?? null } : null }
        : {}),
    }
  })

  const byChannel: Record<string, number> = {}
  for (const row of byChannelRows as any[]) byChannel[row.channel as string] = row._count._all

  return {
    tab,
    items: decorated,
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    ...(out ? { leftOut: out.length } : {}),
    counts: { overdue, today, tomorrow, thisWeek, later, unknown, byChannel, tabs: { ready, waiting, unpaid, held, snoozed }, ...(tab === 'held' ? { restHere } : {}) },
  }
}

// ── Outbound T4 — the Shipments screen's tabs ───────────────────────────────────────────────────────────────────────

export const SHIPMENT_TABS = ['label_to_buy', 'label_printed', 'in_transit', 'delivered', 'exceptions', 'bin'] as const
export type ShipmentTab = (typeof SHIPMENT_TABS)[number]

/** The carrier's last scan codes that make a live, undelivered shipment an exception (Sendcloud webhook codes). */
export const EXCEPTION_TRACKING_CODES = ['EXCEPTION', 'DELIVERY_ATTEMPTED', 'RETURNED_TO_SENDER'] as const
/** A label printed this long ago with no pickup is an exception. */
export const LABEL_NO_PICKUP_HOURS = 48
/** A Sendcloud shipment SHIPPED with no carrier scan for this long is an exception. */
export const SHIPPED_NO_SCAN_HOURS = 72

/**
 * `tab` from the query: absent → null (the legacy answer, unchanged). A known tab, in snake, kebab or camel case
 * (`label_to_buy`, `label-to-buy`, `labelToBuy`) → that tab; anything else → `label_to_buy`, the default.
 */
export function parseShipmentsTab(value: unknown): ShipmentTab | null {
  if (value == null) return null
  const v = String(value).trim().toLowerCase().replace(/[^a-z]/g, '')
  if (v === 'labelprinted') return 'label_printed'
  if (v === 'intransit') return 'in_transit'
  if (v === 'delivered') return 'delivered'
  if (v === 'exceptions' || v === 'exception') return 'exceptions'
  if (v === 'bin' || v === 'deleted') return 'bin'
  return 'label_to_buy'
}

/**
 * The `where` of each tab (live rows only, apart from the bin). Exceptions overlaps Delivered on purpose (a DELIVERED
 * parcel with a failed upload). In transit and Label printed never overlap it (lead rulings 12-11 and R-V7 12-14): a
 * parcel that is an exception — a failed tracking upload, an exception scan, no pickup 48 h after its label, or no
 * carrier scan for 72 h — is in Exceptions ONLY, and moves back once the cause clears.
 *   label_to_buy   DRAFT, READY_TO_PICK, PICKED, PACKED (ON_HOLD is the Ship queue's On hold tab)
 *   label_printed  LABEL_PRINTED, and not an exception (no failed upload, no exception scan, printed under 48 h ago)
 *   in_transit     SHIPPED, IN_TRANSIT, and not an exception (no failed upload, no exception scan, not 72 h unscanned)
 *   delivered      DELIVERED
 *   exceptions     the last scan is EXCEPTION / DELIVERY_ATTEMPTED / RETURNED_TO_SENDER and the shipment is neither
 *                  DELIVERED nor CANCELLED; or RETURNED; or cancelled with a label that is still paid; or printed before the buyer changed the address; or the tracking upload to the channel failed
 *                  (trackingPushError, not CANCELLED); or LABEL_PRINTED with no pickup 48 h after the label; or a
 *                  Sendcloud shipment SHIPPED with no carrier scan for 72 h (only Sendcloud sends scans)
 *   bin            deletedAt set
 */
export function shipmentTabWhere(tab: ShipmentTab, now: Date): any {
  const live = { deletedAt: null }
  const ago = (h: number) => new Date(now.getTime() - h * 3_600_000)
  switch (tab) {
    case 'label_to_buy': return { ...live, status: { in: ['DRAFT', 'READY_TO_PICK', 'PICKED', 'PACKED'] } }
    case 'label_printed': {
      // R-V7 (lead 12-14): a printed label that is an exception (scan code, failed upload, no pickup 48 h) is shown and
      // counted in Exceptions only — the complement of the exceptions OR for LABEL_PRINTED, NULL-safe as in_transit.
      const labelCutoff = ago(LABEL_NO_PICKUP_HOURS)
      return {
        ...live,
        status: 'LABEL_PRINTED',
        trackingPushError: null,
        AND: [
          { OR: [{ lastTrackingCode: null }, { lastTrackingCode: { notIn: [...EXCEPTION_TRACKING_CODES] } }] },
          { OR: [{ labelPrintedAt: { gte: labelCutoff } }, { labelPrintedAt: null, createdAt: { gte: labelCutoff } }] },
          addressNotMovedWhere,
        ],
      }
    }
    case 'in_transit': {
      // R-V7 (lead 12-14): a parcel on the way that is an exception (scan code, failed upload, no scan 72 h) is counted
      // and shown in Exceptions only. The "not" clauses are NULL-safe (see exceptionReasonWhere).
      const scanCutoff = ago(SHIPPED_NO_SCAN_HOURS)
      return {
        ...live,
        status: { in: ['SHIPPED', 'IN_TRANSIT'] },
        trackingPushError: null,
        AND: [
          { OR: [{ lastTrackingCode: null }, { lastTrackingCode: { notIn: [...EXCEPTION_TRACKING_CODES] } }] },
          {
            OR: [
              { status: { not: 'SHIPPED' } },
              { carrierCode: { not: 'SENDCLOUD' } },
              { lastTrackingAt: { gte: scanCutoff } },
              { lastTrackingAt: null, shippedAt: { gte: scanCutoff } },
              { lastTrackingAt: null, shippedAt: null },
            ],
          },
        ],
      }
    }
    case 'delivered': return { ...live, status: 'DELIVERED' }
    case 'bin': return { deletedAt: { not: null } }
    case 'exceptions': {
      const labelCutoff = ago(LABEL_NO_PICKUP_HOURS)
      const scanCutoff = ago(SHIPPED_NO_SCAN_HOURS)
      return {
        ...live,
        OR: [
          { lastTrackingCode: { in: [...EXCEPTION_TRACKING_CODES] }, status: { notIn: ['DELIVERED', 'CANCELLED'] } },
          { status: 'RETURNED' },
          stillPaidWhere,
          addressMovedWhere,
          { trackingPushError: { not: null }, status: { not: 'CANCELLED' } },
          {
            status: 'LABEL_PRINTED',
            OR: [{ labelPrintedAt: { lt: labelCutoff } }, { labelPrintedAt: null, createdAt: { lt: labelCutoff } }],
          },
          {
            status: 'SHIPPED',
            carrierCode: 'SENDCLOUD',
            OR: [{ lastTrackingAt: { lt: scanCutoff } }, { lastTrackingAt: null, shippedAt: { lt: scanCutoff } }],
          },
        ],
      }
    }
  }
}

/** Why a shipment is on the Exceptions tab (Outbound v2, the Shipments screen's reason column). */
export type ExceptionReason =
  | 'EXCEPTION' | 'DELIVERY_ATTEMPTED' | 'RETURNED_TO_SENDER' | 'RETURNED' | 'LABEL_STILL_PAID' | 'LABEL_OUTDATED' | 'UPLOAD_FAILED' | 'NO_PICKUP_48H' | 'NO_SCAN_72H'

export interface ExceptionReasonRow {
  status: string
  heldReason?: string | null
  deletedAt?: Date | null
  lastTrackingCode?: string | null
  lastTrackingAt?: Date | null
  trackingPushError?: string | null
  labelPrintedAt?: Date | null
  shippedAt?: Date | null
  createdAt: Date
  carrierCode?: string | null
}

/**
 * The reason a shipment is an exception, or null — the same rules, in the same order, as `shipmentTabWhere('exceptions')`
 * (a row is on the Exceptions tab exactly when this is not null; the tab test holds the two together). Pure.
 */
export function exceptionReasonOf(row: ExceptionReasonRow, now: Date): ExceptionReason | null {
  if (row.deletedAt) return null
  const before = (d: Date | null | undefined, hours: number) => !!d && d.getTime() < now.getTime() - hours * 3_600_000
  const code = row.lastTrackingCode ?? null
  if (code && (EXCEPTION_TRACKING_CODES as readonly string[]).includes(code) && row.status !== 'DELIVERED' && row.status !== 'CANCELLED') {
    return code as ExceptionReason
  }
  if (row.status === 'RETURNED') return 'RETURNED'
  // Its order is cancelled and nobody took the label back (label-still-paid.ts).
  if (isStillPaid(row)) return 'LABEL_STILL_PAID'
  // The buyer changed the address at the shop after the label was printed (orders/address-moved.ts).
  if (isAddressMoved(row)) return 'LABEL_OUTDATED'
  if (row.trackingPushError != null && row.status !== 'CANCELLED') return 'UPLOAD_FAILED'
  if (row.status === 'LABEL_PRINTED' && (row.labelPrintedAt ? before(row.labelPrintedAt, LABEL_NO_PICKUP_HOURS) : before(row.createdAt, LABEL_NO_PICKUP_HOURS))) {
    return 'NO_PICKUP_48H'
  }
  if (row.status === 'SHIPPED' && row.carrierCode === 'SENDCLOUD'
    && (row.lastTrackingAt ? before(row.lastTrackingAt, SHIPPED_NO_SCAN_HOURS) : before(row.shippedAt, SHIPPED_NO_SCAN_HOURS))) {
    return 'NO_SCAN_72H'
  }
  return null
}

// ── Outbound v2 visual pass (B2) — the Stage and Reason chips (`stage=` / `reason=` on GET /fulfillment/shipments?tab=…) ──

/** The statuses inside Label to buy that the Stage chip (and the pipeline strip's To pick / To pack / Packed) picks. */
export const SHIPMENT_STAGES = ['draft', 'ready_to_pick', 'picked', 'packed'] as const
export type ShipmentStage = (typeof SHIPMENT_STAGES)[number]
const STAGE_STATUS: Record<ShipmentStage, string> = { draft: 'DRAFT', ready_to_pick: 'READY_TO_PICK', picked: 'PICKED', packed: 'PACKED' }

/** `stage` from the query: a comma list, any case, `-` or `_` (`packed`, `ready-to-pick`); unknown words dropped. */
export function parseShipmentStages(value: unknown): ShipmentStage[] {
  if (value == null) return []
  const words = String(value).split(',').map((w) => w.trim().toLowerCase().replace(/-/g, '_')).filter(Boolean)
  return SHIPMENT_STAGES.filter((stage) => words.includes(stage))
}

/** Every exception reason, in `exceptionReasonOf`'s order. */
export const EXCEPTION_REASONS: readonly ExceptionReason[] = [
  'EXCEPTION', 'DELIVERY_ATTEMPTED', 'RETURNED_TO_SENDER', 'RETURNED', 'LABEL_STILL_PAID', 'LABEL_OUTDATED', 'UPLOAD_FAILED', 'NO_PICKUP_48H', 'NO_SCAN_72H',
]

/** `reason` from the query: a comma list of ExceptionReason, any case, `-` or `_`; unknown words dropped. */
export function parseExceptionReasons(value: unknown): ExceptionReason[] {
  if (value == null) return []
  const words = String(value).split(',').map((w) => w.trim().toUpperCase().replace(/-/g, '_')).filter(Boolean)
  return EXCEPTION_REASONS.filter((reason) => words.includes(reason))
}

/**
 * The `where` of the shipments whose `exceptionReasonOf` is exactly `reason`: that rule's own test AND "not" every rule
 * before it (the function's order: scan code › RETURNED › label still paid › new address after the label › upload failed › no pickup 48 h › no scan 72 h), so a row
 * matches one reason only and Σ over the reasons = the Exceptions tab. Live rows only.
 * The "not" clauses are written out NULL-safe: a plain NOT over `lastTrackingCode IN (…)` is NULL for a row with no
 * scan, and SQL would drop that row.
 */
export function exceptionReasonWhere(reason: ExceptionReason, now: Date): any {
  const ago = (h: number) => new Date(now.getTime() - h * 3_600_000)
  const labelCutoff = ago(LABEL_NO_PICKUP_HOURS)
  const scanCutoff = ago(SHIPPED_NO_SCAN_HOURS)
  const codes = [...EXCEPTION_TRACKING_CODES] as string[]
  // [the rule's own test, its NULL-safe opposite]
  const scanRule = (only: string[]) => ({ lastTrackingCode: { in: only }, status: { notIn: ['DELIVERED', 'CANCELLED'] } })
  const rules: Array<{ reasons: ExceptionReason[]; is: any; isNot: any }> = [
    {
      reasons: ['EXCEPTION', 'DELIVERY_ATTEMPTED', 'RETURNED_TO_SENDER'],
      is: scanRule(codes),
      isNot: { OR: [{ lastTrackingCode: null }, { lastTrackingCode: { notIn: codes } }, { status: { in: ['DELIVERED', 'CANCELLED'] } }] },
    },
    { reasons: ['RETURNED'], is: { status: 'RETURNED' }, isNot: { status: { not: 'RETURNED' } } },
    { reasons: ['LABEL_STILL_PAID'], is: stillPaidWhere, isNot: notStillPaidWhere },
    { reasons: ['LABEL_OUTDATED'], is: addressMovedWhere, isNot: addressNotMovedWhere },
    {
      reasons: ['UPLOAD_FAILED'],
      is: { trackingPushError: { not: null }, status: { not: 'CANCELLED' } },
      isNot: { OR: [{ trackingPushError: null }, { status: 'CANCELLED' }] },
    },
    {
      reasons: ['NO_PICKUP_48H'],
      is: { status: 'LABEL_PRINTED', OR: [{ labelPrintedAt: { lt: labelCutoff } }, { labelPrintedAt: null, createdAt: { lt: labelCutoff } }] },
      isNot: { OR: [{ status: { not: 'LABEL_PRINTED' } }, { labelPrintedAt: { gte: labelCutoff } }, { labelPrintedAt: null, createdAt: { gte: labelCutoff } }] },
    },
    {
      reasons: ['NO_SCAN_72H'],
      is: {
        status: 'SHIPPED',
        carrierCode: 'SENDCLOUD',
        OR: [{ lastTrackingAt: { lt: scanCutoff } }, { lastTrackingAt: null, shippedAt: { lt: scanCutoff } }],
      },
      isNot: null, // the last rule: nothing comes after it
    },
  ]
  const index = rules.findIndex((rule) => rule.reasons.includes(reason))
  const own = index === 0 ? scanRule([reason]) : rules[index].is
  return { deletedAt: null, AND: [own, ...rules.slice(0, index).map((rule) => rule.isNot)] }
}

/**
 * A parcel of the own courier (MANUAL) that waits for "Mark shipped" only: its number is typed (the label was printed outside
 * Nexus, so its status can stay before LABEL_PRINTED until it leaves), and nothing stops it. The same rule as the door
 * (ship-shipment.service `shipsWithoutLabel`, its wait and its closed order). It stands on Label to buy; End of day lists it too.
 */
export const ownCourierReadyWhere = (now: Date): any => ({
  deletedAt: null,
  carrierCode: 'MANUAL',
  status: { in: [...PRINTABLE_STATUSES] },
  labelUrl: null,
  sendcloudParcelId: null,
  carrierShipmentId: null,
  AND: [
    { trackingNumber: { not: null } },
    { trackingNumber: { not: '' } },
    { OR: [{ orderId: null }, { order: { AND: [doesNotWaitWhere(now), { status: { notIn: [...CLOSED_ORDER] } }] } }] },
  ],
})

/**
 * Every parcel that is ready to leave and still here, as Outbound › End of day lists them: a label under 48 h old, one that no
 * courier took for longer (`old`), and the own courier's (`own`: how many of all go with it). Today's line counts with this, so the two pages say one number.
 */
export async function parcelsStillHere(now: Date = new Date()): Promise<{ count: number; old: number; own: number }> {
  const lists = await Promise.all([shipmentTabWhere('label_printed', now), exceptionReasonWhere('NO_PICKUP_48H', now), ownCourierReadyWhere(now)]
    .map((where) => prisma.shipment.groupBy({ by: ['carrierCode'], where, _count: { _all: true } })))
  const pieces = (rows: (typeof lists)[number]) => rows.reduce((n, row) => n + row._count._all, 0)
  return { count: pieces(lists.flat()), old: pieces(lists[1]), own: pieces(lists.flat().filter((row) => row.carrierCode === 'MANUAL')) }
}

/** The newest tracking upload of a shipment, as the Shipments screen shows it (Retry takes its id). */
const TRACKING_UPLOAD_SELECT = {
  id: true, status: true, channel: true, attemptCount: true, maxAttempts: true, lastError: true, lastErrorCode: true, nextAttemptAt: true,
} as const

/** The filters every tab and every tab count share: carrier, warehouse, channel, created-date range, search text. */
export function shipmentFiltersWhere(q: any): any[] {
  const and: any[] = []
  if (q.carrierCode) and.push({ carrierCode: q.carrierCode })
  if (q.warehouseId) and.push({ warehouseId: String(q.warehouseId) })
  const channels = q.channel ? String(q.channel).split(',').map((s: string) => s.trim()).filter(Boolean) : []
  if (channels.length) and.push({ order: { channel: { in: channels } } })
  const from = q.dateFrom ? new Date(String(q.dateFrom)) : null
  const to = q.dateTo ? new Date(String(q.dateTo)) : null
  if (from && !Number.isNaN(from.getTime())) and.push({ createdAt: { gte: from } })
  if (to && !Number.isNaN(to.getTime())) and.push({ createdAt: { lte: to } })
  // W4 NEED — shipped on Rome days (`shippedFrom` / `shippedTo`, YYYY-MM-DD, both whole days): Analytics' "Open this day
  // in Shipments". A key that is not a real date is ignored, as a bad created date is.
  const shippedFrom = typeof q.shippedFrom === 'string' ? romeKeyStart(q.shippedFrom) : null
  const shippedTo = typeof q.shippedTo === 'string' ? romeKeyStart(q.shippedTo, 1) : null
  if (shippedFrom) and.push({ shippedAt: { gte: shippedFrom } })
  if (shippedTo) and.push({ shippedAt: { lt: shippedTo } })
  // One pick batch, by the code a person reads (PL-0912): "Buy labels" of a picked batch.
  if (typeof q.batch === 'string' && q.batch.trim()) and.push({ pickBatch: { is: { code: q.batch.trim() } } })
  const s = typeof q.search === 'string' ? q.search.trim() : ''
  if (s) {
    and.push({ OR: [
      { trackingNumber: { contains: s, mode: 'insensitive' } },
      { sendcloudParcelId: { contains: s, mode: 'insensitive' } },
      { order: { channelOrderId: { contains: s, mode: 'insensitive' } } },
      { order: { customerName: { contains: s, mode: 'insensitive' } } },
      { items: { some: { sku: { contains: s, mode: 'insensitive' } } } },
    ] })
  }
  return and
}

/** The date each tab sorts by (and the screen shows): bought, shipped, delivered, binned; created otherwise. */
const TAB_DATE: Record<ShipmentTab, string> = {
  label_to_buy: 'createdAt', label_printed: 'labelPrintedAt', in_transit: 'shippedAt', delivered: 'deliveredAt', exceptions: 'createdAt', bin: 'deletedAt',
}

/**
 * GET /fulfillment/shipments?tab=… — one tab of the Shipments screen, paged and sorted on the server, with
 * `counts.tabs` for every tab under the same filters (so a count covers all pages). `sort=oldest` turns the tab's date
 * order around (default newest first). Soft-deleted shipments appear only in the bin. READ ONLY.
 */
export async function shipmentsTab(q: any, tab: ShipmentTab) {
  const page = Math.max(1, safeNum(q.page, 1) ?? 1)
  const pageSize = Math.min(200, Math.max(1, safeNum(q.pageSize, 50) ?? 50))
  const direction = q.sort === 'oldest' ? 'asc' : 'desc'
  const now = new Date()
  const filters = shipmentFiltersWhere(q)
  const tabWhere = (t: ShipmentTab) => ({ AND: [shipmentTabWhere(t, now), ...filters] })
  // Outbound v2 visual pass (B2) — `stage` (statuses inside Label to buy) and `reason` (why it is an exception) narrow
  // the tab's rows and `total` only; `counts.tabs` stay the tabs' own counts under the shared filters.
  const stages = parseShipmentStages(q.stage)
  const reasons = parseExceptionReasons(q.reason)
  const where: any = {
    AND: [
      tabWhere(tab),
      ...(stages.length ? [{ status: { in: stages.map((stage) => STAGE_STATUS[stage]) } }] : []),
      ...(reasons.length ? [{ OR: reasons.map((reason) => exceptionReasonWhere(reason, now)) }] : []),
      // End of day: only the own courier's parcels that wait for Mark shipped.
      ...(q.ownCourier === 'ready' ? [ownCourierReadyWhere(now)] : []),
    ],
  }
  const dateField = TAB_DATE[tab]
  const orderBy: any[] = dateField === 'createdAt'
    ? [{ createdAt: direction }, { id: direction }]
    : [{ [dateField]: { sort: direction, nulls: 'last' } }, { createdAt: direction }, { id: direction }]

  const [total, items, labelToBuy, labelPrinted, inTransit, delivered, exceptions, bin] = await Promise.all([
    prisma.shipment.count({ where }),
    prisma.shipment.findMany({
      where,
      include: {
        items: true,
        warehouse: { select: { code: true, name: true } },
        order: { select: { id: true, marketplace: true, channelOrderId: true, customerName: true, ...WAIT_SELECT, ...ORDER_FLAG_SELECT } },
        trackingMessageLogs: { select: TRACKING_UPLOAD_SELECT, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1 },
      },
      orderBy,
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    ...SHIPMENT_TABS.map((t) => prisma.shipment.count({ where: tabWhere(t) })),
  ])

  // Outbound v2 — each line's title · variant · photo and the order's tags (3 queries for the page).
  const display = await rowDisplay({ productIds: items.flatMap((s) => s.items.map((it) => it.productId)), orderIds: items.map((s) => s.orderId) })
  // Why a person must look at the order first (ask-first.ts), while its parcel is here and can still go.
  const canStillGo = (s: { status: string; orderId: string | null }) => (tab === 'label_to_buy' || tab === 'label_printed' || tab === 'exceptions') && s.status !== 'CANCELLED' ? s.orderId : null
  // A label whose void has no known outcome (void-unconfirmed.ts): Mark shipped and Void are refused until checked.
  const [unconfirmed, payments, asks] = await Promise.all([voidUnconfirmedIds(prisma, items), openPayments(), asksOf(items.map(canStillGo))])
  // Trash (board O21 "Moved to trash · by M. Prova"): who moved each row, from its newest soft-delete audit row.
  const binnedBy = tab === 'bin' ? await binnedByNames(items.map((s) => s.id)) : new Map<string, string | null>()
  return {
    tab,
    items: items.map(({ trackingMessageLogs, ...s }) => ({
      ...s,
      voidUnconfirmed: unconfirmed.has(s.id),
      ...(tab === 'bin' ? { deletedByName: binnedBy.get(s.id) ?? null } : {}),
      // Outbound v2 — why it is an exception (null when it is not) and its newest tracking upload (null when none).
      exceptionReason: exceptionReasonOf(s, now),
      trackingUpload: trackingMessageLogs[0] ?? null,
      items: s.items.map((it) => ({ ...it, ...display.line(it.productId) })),
      ...waitField(s.order, now, hasPrintedLabel(s)),
      ...(s.orderId && payments.has(s.orderId) ? { payment: payments.get(s.orderId)! } : {}),
      ...askField(asks, canStillGo(s)),
      order: s.order ? { ...withoutWaitColumns(withoutOrderMetadata(s.order)), ...pickFlags(display.flags(s.order)) } : null,
    })),
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    counts: { tabs: { labelToBuy, labelPrinted, inTransit, delivered, exceptions, bin } },
  }
}

/**
 * Who moved each shipment to the trash: the display name on its newest `soft-delete` audit row (bulk-soft-delete writes
 * one per shipment). No row, no user (a system move) or an unknown user → null, never an id. Two reads for the page.
 */
export async function binnedByNames(shipmentIds: readonly string[]): Promise<Map<string, string | null>> {
  if (!shipmentIds.length) return new Map()
  const logs = await prisma.auditLog.findMany({
    where: { entityType: 'Shipment', action: 'soft-delete', entityId: { in: [...shipmentIds] } },
    select: { entityId: true, userId: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  })
  const newest = new Map<string, string | null>()
  for (const log of logs) if (!newest.has(log.entityId)) newest.set(log.entityId, log.userId)
  const userIds = [...new Set([...newest.values()].filter((id): id is string => !!id))]
  const users = userIds.length
    ? await prisma.userProfile.findMany({ where: { id: { in: userIds } }, select: { id: true, displayName: true } })
    : []
  const names = new Map(users.map((u) => [u.id, u.displayName.trim() || null]))
  return new Map([...newest].map(([id, userId]) => [id, userId ? names.get(userId) ?? null : null]))
}

/** `wait` on a shipment that cannot be labelled or shipped now, because its order's parcel waits, a cancel or a change is open, or the buyer is blocked (`until` null: no end time; a printed label goes); nothing on any other. */
function waitField(order: WaitRow | null | undefined, now = new Date(), printed = false): { wait?: { until: string | null; reason: string; blocked?: true } } {
  const wait = order ? standsStill(order, now, { printed }) : null
  return wait ? { wait: { until: wait.until?.toISOString() ?? null, reason: wait.reason, ...(wait.kind === 'BLOCKED' ? { blocked: true as const } : {}) } } : {}
}
function withoutWaitColumns<T extends WaitRow>({ shipByDate: _by, shipSnoozedUntil: _until, shipSnoozeKind: _kind, shipSnoozeReason: _reason, cancelOpen: _cancel, changeOpen: _change, ...order }: T) {
  return order
}

/** The tags a shipment row shows for its order (isPrime is already the order's own column). */
function pickFlags(flags: { fulfilment: string; isBusinessOrder: boolean }) {
  return { fulfilment: flags.fulfilment, isBusinessOrder: flags.isBusinessOrder }
}

/**
 * GET /fulfillment/shipments/:id — the shipment with its lines and warehouse; null when not found.
 * Outbound v2 (Pack): each line also carries title · variant · photo and `unitWeightGrams` (the product's), and the
 * shipment `suggestedWeightGrams` = Σ unit weight × quantity, null when a line's weight is not known.
 */
export async function shipmentById(id: string) {
  const shipment = await prisma.shipment.findUnique({
    where: { id },
    include: { items: true, warehouse: true, order: { select: WAIT_SELECT } },
  })
  if (!shipment) return null
  const { order, ...parcel } = shipment
  const productIds = shipment.items.map((it) => it.productId)
  const [display, weights, payments, asks] = await Promise.all([rowDisplay({ productIds, orderIds: [] }), productWeightGrams(productIds), openPayments(), asksOf([parcel.orderId])])
  const payment = parcel.orderId ? payments.get(parcel.orderId) : undefined
  const items = shipment.items.map((it) => ({ ...it, ...display.line(it.productId), unitWeightGrams: (it.productId && weights.get(it.productId)) ?? null }))
  const suggestedWeightGrams = items.length > 0 && items.every((it) => it.unitWeightGrams != null)
    ? items.reduce((sum, it) => sum + it.unitWeightGrams! * it.quantity, 0)
    : null
  return { ...parcel, items, suggestedWeightGrams, ...waitField(order, new Date(), hasPrintedLabel(parcel)), ...(payment ? { payment } : {}), ...askField(asks, parcel.orderId) }
}

/** What GET /fulfillment/shipments/:id/rates answers: its status code and body. */
export type ShipmentRatesAnswer =
  | { status: 404 | 400; body: { error: string } }
  | { status: 200; body: { rates: Array<{ source: 'SENDCLOUD' | 'AMAZON_BUY_SHIPPING'; carrier: string; serviceName: string; serviceCode: string; priceEur: number; currencyCode: string; estimatedDays?: number }>; weightKg: number; destinationCountry: string } }

/**
 * The rate shop for one shipment: Sendcloud's methods for its weight and destination (a carrier read; a dry-run
 * Sendcloud answers its own sample rates) and, for an Amazon order with Buy Shipping on, Amazon's eligible services.
 * Cheapest first. `warn` receives a failed Buy Shipping read (the route passes its logger).
 */
export async function shipmentRates(id: string, warn: (detail: Record<string, unknown>, message: string) => void, memo?: RatesMemo): Promise<ShipmentRatesAnswer> {
  return (await loadShipmentRates(id, warn, memo)).answer
}

/**
 * Outbound v2 — what a bulk rate read shares between its parcels: the carriers' rate-shop preferences (one read) and
 * Sendcloud's methods per weight | country | warehouse (one carrier read for parcels of the same weight going to the same country).
 */
export interface RatesMemo {
  prefs?: ReturnType<typeof readCarrierPrefs>
  sendcloud: Map<string, ReturnType<SendcloudModule['listShippingMethods']>>
}
const readCarrierPrefs = () => prisma.carrier.findMany({ select: { code: true, preferences: true } })
export const newRatesMemo = (): RatesMemo => ({ sendcloud: new Map() })

type SendcloudModule = typeof import('../sendcloud/index.js')
/** On the account of the warehouse, as the label is bought. */
function sendcloudMethods(sendcloud: SendcloudModule, weightKg: number, country: string, warehouseId: string | null, memo?: RatesMemo) {
  const read = async () => sendcloud.listShippingMethods(await sendcloud.resolveCredentials(warehouseId), { weightKg, toCountry: country })
  if (!memo) return read()
  const key = `${weightKg}|${country}|${warehouseId ?? ''}`
  let methods = memo.sendcloud.get(key)
  if (!methods) {
    methods = read()
    memo.sendcloud.set(key, methods)
    // A failed read is not kept: the next parcel tries again.
    methods.catch(() => { if (memo.sendcloud.get(key) === methods) memo.sendcloud.delete(key) })
  }
  return methods
}

/** The service already chosen on a parcel: where its label is bought (carrierCode), the carrier, the service. */
interface ChosenService { carrierCode: string | null; trackingCarrier: string | null; serviceCode: string | null; serviceName: string | null }

/**
 * The rate of the service already chosen on a parcel, or null. Only inside the parcel's own rate source (a Sendcloud
 * method id and an Amazon offer id are different spaces): first the exact service code (or the name a rule stored there), then the service name, and
 * the name only from the parcel's own carrier when it has one (two carriers may both sell "Standard").
 */
export function chosenServiceRate<R extends { source: string; carrier: string; serviceCode: string; serviceName: string }>(rates: R[], chosen: ChosenService): R | null {
  const own = rates.filter((r) => r.source === chosen.carrierCode)
  if (chosen.serviceCode) {
    // A shipping rule keeps the service by its NAME ("GLS Business Parcel 0-2 kg"), a rate that a person picked by the carrier's id.
    const byCode = own.find((r) => r.serviceCode === chosen.serviceCode) ?? own.find((r) => r.serviceName.trim() === chosen.serviceCode!.trim())
    if (byCode) return byCode
  }
  if (chosen.serviceName) {
    const carrier = chosen.trackingCarrier?.trim().toUpperCase() || null
    const byName = own.find((r) => r.serviceName === chosen.serviceName && (!carrier || r.carrier.trim().toUpperCase() === carrier))
    if (byName) return byName
  }
  return null
}

/** One service that a carrier offers for a parcel now. */
export interface QuotedService {
  source: 'SENDCLOUD' | 'AMAZON_BUY_SHIPPING'
  carrier: string
  serviceName: string
  serviceCode: string
  priceEur: number
  /** Outbound v2 — the quote's currency (Sendcloud prices are EUR; Buy Shipping names its own). */
  currencyCode: string
  estimatedDays?: number
  /** Amazon Buy Shipping only: what Amazon says of its protection for this offer. */
  protection?: { protected: boolean; lateRisk: boolean }
}
export interface ParcelToQuote {
  /** Only for the log line of a failed read: the shipment, or the order that has none yet. */
  id: string
  channel: string
  channelOrderId: string
  country: string
  lines: any[]
  weightGrams: number
  /** What the shipping rule also asks for (Shipment.labelExtras): Amazon's price is asked with it. */
  extras?: unknown
  warehouse: { id: string; name: string; addressLine1: string | null; addressLine2: string | null; city: string | null; postalCode: string | null; country: string | null } | null
}

/** The carriers' offers for one parcel, the cheapest first: live reads (Sendcloud; Amazon Buy Shipping when it is on). It buys nothing. */
export async function quoteParcel(parcel: ParcelToQuote, warn: (detail: Record<string, unknown>, message: string) => void, memo?: RatesMemo): Promise<QuotedService[]> {
  const { country, lines, weightGrams } = parcel, weightKg = weightGrams / 1000
  const sendcloud = await import('../sendcloud/index.js')
  const rates: QuotedService[] = []

  // CR.13 — pull each carrier's preferences once so we can skip
  // those opted-out of rate-shop. Single read; carriers are <10
  // rows for a single-account install. Default = include.
  const readPrefs = readCarrierPrefs
  let carrierPrefs: Awaited<ReturnType<typeof readPrefs>>
  if (memo) {
    if (!memo.prefs) {
      const prefs = readPrefs()
      memo.prefs = prefs
      // A failed read is not kept: the next parcel tries again (as the Sendcloud memo).
      prefs.catch(() => { if (memo.prefs === prefs) memo.prefs = undefined })
    }
    carrierPrefs = await memo.prefs
  } else {
    carrierPrefs = await readPrefs()
  }
  const includeSendcloud = (() => {
    const p = carrierPrefs.find((c) => c.code === 'SENDCLOUD')?.preferences as any
    return p?.includeInRateShop !== false // default true when unset
  })()
  const includeBuyShipping = (() => {
    const p = carrierPrefs.find((c) => c.code === 'AMAZON_BUY_SHIPPING')?.preferences as any
    return p?.includeInRateShop !== false
  })()

  if (includeSendcloud) {
    try {
      const methods = await sendcloudMethods(sendcloud, weightKg, country, parcel.warehouse?.id ?? null, memo)
      for (const m of methods) {
        rates.push({
          source: 'SENDCLOUD',
          carrier: m.carrier,
          serviceName: m.name,
          serviceCode: String(m.id),
          priceEur: m.price,
          currencyCode: 'EUR',
        })
      }
    } catch {
      // Sendcloud unconnected or unavailable — skip but keep going so
      // Buy Shipping rates still surface for Amazon orders.
    }
  }

  // CR.4: Buy Shipping is only relevant for Amazon orders. Pre-CR.4
  // this passed empty amazonOrderId + empty itemList + hardcoded
  // Riccione ship-from, which Amazon's MFN API rejects in real
  // mode. Now: real channelOrderId + real itemList (Amazon
  // OrderItemId from amazonMetadata) + warehouse-derived
  // shipFromAddress. Skip silently if the warehouse is not bound
  // or has no address — UI shows Sendcloud rates only.
  if (includeBuyShipping && parcel.channel === 'AMAZON' && process.env.NEXUS_ENABLE_AMAZON_BUY_SHIPPING) {
    const wh = parcel.warehouse
    if (wh && wh.addressLine1 && wh.city && wh.postalCode && wh.country) {
      try {
        const buyShipping = await import('../amazon-pushback/buy-shipping.js')
        // Part shipments — the parcel's own lines (the whole order for a whole parcel).
        const itemList = lines.map((it) => {
          const meta = it.amazonMetadata as any
          return {
            orderItemId: meta?.OrderItemId ?? meta?.orderItemId ?? it.id,
            quantity: it.quantity,
          }
        })
        const services = await buyShipping.getEligibleShippingServices({
          amazonOrderId: parcel.channelOrderId,
          itemList,
          shipFromAddress: {
            name: wh.name,
            addressLine1: wh.addressLine1,
            addressLine2: wh.addressLine2 ?? undefined,
            city: wh.city,
            postalCode: wh.postalCode,
            countryCode: wh.country,
          },
          weightGrams,
          shippingServiceOptions: amazonLabelOptions(parcel.extras, carrierPrefs.find((c) => c.code === 'AMAZON_BUY_SHIPPING')?.preferences),
        })
        for (const s of services) {
          rates.push({
            source: 'AMAZON_BUY_SHIPPING',
            carrier: s.carrierName,
            serviceName: s.shippingServiceName,
            // Amazon's stable ShippingServiceId, not the offer id: Amazon issues a new offer id on every eligibility
            // call, so a saved offer id never matches at print-label (pickBuyShippingService).
            serviceCode: s.shippingServiceId || s.shippingServiceOfferId,
            priceEur: s.rate.amount,
            currencyCode: s.rate.currencyCode || 'EUR',
            ...(s.protection ? { protection: s.protection } : {}),
          })
        }
      } catch (err: any) {
        warn({ err, shipmentId: parcel.id }, '[shipments/:id/rates] Buy Shipping rate fetch failed')
      }
    }
  }

  return rates.sort((a, b) => a.priceEur - b.priceEur)
}

/** The rate shop for one shipment, and the service already chosen on it (the bulk read matches it). `typed`: grams on the scale that are not saved yet. */
async function loadShipmentRates(id: string, warn: (detail: Record<string, unknown>, message: string) => void, memo?: RatesMemo, typed?: number): Promise<{
  answer: ShipmentRatesAnswer
  chosen: ChosenService
  /** Why Sendcloud sells no label for it yet: customs asks for more (customs-goods.ts). */
  customs?: string
}> {
  const shipment = await prisma.shipment.findUnique({
    where: { id },
    include: {
      warehouse: true,
      order: {
        select: {
          shippingAddress: true,
          shippingAddressOverride: true,
          channel: true,
          channelOrderId: true,
          items: { select: { id: true, sku: true, productId: true, quantity: true, amazonMetadata: true, product: { select: CUSTOMS_PRODUCT } } },
        },
      },
      items: { select: { orderItemId: true, quantity: true } },
    },
  })
  const chosen: ChosenService = {
    carrierCode: shipment?.carrierCode ?? null, trackingCarrier: shipment?.trackingCarrier ?? null,
    serviceCode: shipment?.serviceCode ?? null, serviceName: shipment?.serviceName ?? null,
  }
  if (!shipment) return { answer: { status: 404 as const, body: { error: 'Shipment not found' } }, chosen }
  if (!shipment.order) return { answer: { status: 400 as const, body: { error: 'Shipment has no order' } }, chosen }

  const country = shipToCountryOf(shipment.order) ?? 'IT'
  // The weight the label is bought with (parcel-weight.ts): another one would ask for a price that is not sold.
  const lines = parcelLines(shipment.order.items, shipment.items).lines
  const weightGrams = parcelWeightGrams(typed ?? shipment.weightGrams, lines), weightKg = weightGrams / 1000
  const rates = await quoteParcel({ id, channel: shipment.order.channel, channelOrderId: shipment.order.channelOrderId, country, lines, weightGrams, warehouse: shipment.warehouse, extras: shipment.labelExtras }, warn, memo)
  const gaps = leavesTheEu(country) ? customsGaps(await customsPieces(lines)) : []
  return { answer: { status: 200 as const, body: { rates, weightKg, destinationCountry: country } }, chosen, ...(gaps.length ? { customs: customsWords(country, gaps) } : {}) }
}

/** The most parcels one bulk rate read takes. */
export const BULK_RATES_MAX = 50
const BULK_RATES_CONCURRENCY = 4

export type BulkRate =
  | { id: string; priceEur: number; carrier: string; serviceName: string; serviceCode: string; source: 'SENDCLOUD' | 'AMAZON_BUY_SHIPPING'; matched: 'SERVICE' | 'CHEAPEST'; /** The channel says that the order is not paid: the page asks once before it buys. */ notPaid?: true; /** Why a person must look at the order first (ask-first.ts). */ askFirst?: string }
  | { id: string; error: string; askFirst?: string }
export type ShipmentRatesBulkAnswer = { status: 400; body: { error: string } } | { status: 200; body: { results: BulkRate[] } }

/**
 * POST /fulfillment/shipments/bulk-rates — the rate each parcel would get, for the bulk "Buy labels" total (Outbound v2):
 * per id the rate of the service already chosen on the parcel (`matched: 'SERVICE'`), else the cheapest
 * (`'CHEAPEST'`), or `{ error }` in the rate shop's own words. 1–50 ids (repeats count once), 4 parcels at a time;
 * parcels of the same weight to the same country share one Sendcloud read. READ ONLY: nothing is bought.
 */
export async function shipmentRatesBulk(ids: unknown, warn: (detail: Record<string, unknown>, message: string) => void, typedGrams?: unknown): Promise<ShipmentRatesBulkAnswer> {
  const list = Array.isArray(ids) ? Array.from(new Set(ids.filter((x): x is string => typeof x === 'string' && x.trim() !== ''))) : []
  if (list.length === 0 || list.length > BULK_RATES_MAX) {
    return { status: 400, body: { error: `Send between 1 and ${BULK_RATES_MAX} shipment ids.` } }
  }
  // One parcel on the scale: the price for the weight that stands there, before it is saved.
  const typed = list.length === 1 && typeof typedGrams === 'number' && Number.isInteger(typedGrams) && typedGrams > 0 && typedGrams <= 1_000_000 ? typedGrams : undefined
  const memo = newRatesMemo()
  const [payments, parcels] = await Promise.all([openPayments(), prisma.shipment.findMany({ where: { id: { in: list } }, select: { id: true, orderId: true } })])
  const notPaid = new Set(parcels.filter((p) => p.orderId && payments.get(p.orderId) === 'NOT_PAID').map((p) => p.id))
  // Beside the carriers, who take longer: the reasons cost no time.
  const reasons = asksOf(parcels.map((p) => p.orderId))
  const results: BulkRate[] = new Array(list.length)
  let next = 0
  const worker = async () => {
    while (next < list.length) {
      const index = next++
      const id = list[index]
      try {
        const { answer, chosen, customs } = await loadShipmentRates(id, warn, memo, typed)
        if (answer.status !== 200) { results[index] = { id, error: answer.body.error }; continue }
        const rates = answer.body.rates
        const service = chosenServiceRate(rates, chosen)
        const rate = service ?? rates[0]
        if (rate?.source === 'SENDCLOUD' && customs) { results[index] = { id, error: customs }; continue }
        results[index] = rate
          ? { id, priceEur: rate.priceEur, carrier: rate.carrier, serviceName: rate.serviceName, serviceCode: rate.serviceCode, source: rate.source, matched: service ? 'SERVICE' : 'CHEAPEST', ...(notPaid.has(id) ? { notPaid: true as const } : {}) }
          : { id, error: 'No carrier offers a rate for this parcel.' }
      } catch (err: any) {
        results[index] = { id, error: err?.message ?? String(err) }
      }
    }
  }
  const [asks] = await Promise.all([reasons, Promise.all(Array.from({ length: Math.min(BULK_RATES_CONCURRENCY, list.length) }, worker))])
  const orderOf = new Map(parcels.map((p) => [p.id, p.orderId]))
  return { status: 200, body: { results: results.map((r) => ({ ...r, ...askField(asks, orderOf.get(r.id)) })) } }
}
