import prisma from '../db.js'
import { logger } from '../utils/logger.js'
import { consumeOpenOrder, orderStillOwes, reserveOpenOrder, resolveLocationByCode } from './stock-level.service.js'
import { InsufficientStockError } from './stock-movement.service.js'
import { noticeCancelledAfterShipment, settleCancelledOrderHolds } from './order-cancellation/index.js'
import { poolOpenHoldOrders } from './stock-pool/pool-doors.js'

/**
 * Phase 3 — decide what to do with an active OPEN_ORDER reservation whose
 * order has moved on. Conservative: only auto-act on unambiguous cases.
 *
 *   CANCELLED            -> release  (free the hold; after a partial shipment (C1) the units the
 *                                   channel says shipped are taken, and a hold it does not describe is
 *                                   kept — never released into stock)
 *   SHIPPED | DELIVERED  -> consume  (unit left; decrement quantity)
 *   REFUNDED | RETURNED  -> alert    (ambiguous; surface, don't auto-act)
 *   non-terminal & stale -> alert    (legitimately may still await fulfillment)
 *   otherwise            -> skip     (fresh, active — hold is correct)
 */
export type ReconcileAction = 'release' | 'consume' | 'alert' | 'skip'

const NON_TERMINAL = new Set([
  'PENDING',
  'PROCESSING',
  'PARTIALLY_SHIPPED',
  'ON_HOLD',
  'AWAITING_PAYMENT',
])

export function classifyOpenOrderReconciliation(
  orderStatus: string,
  ageMs: number,
  staleMs: number,
): ReconcileAction {
  if (orderStatus === 'CANCELLED') return 'release'
  if (orderStatus === 'SHIPPED' || orderStatus === 'DELIVERED') return 'consume'
  if (orderStatus === 'REFUNDED' || orderStatus === 'RETURNED') return 'alert'
  if (NON_TERMINAL.has(orderStatus)) return ageMs > staleMs ? 'alert' : 'skip'
  return 'skip'
}

const DEFAULT_STALE_MS = 90 * 24 * 60 * 60 * 1000 // 90d
const DEFAULT_MAX_ORDERS = 500
/** Stock fix #3 — how far back the owed-order pass looks, and how many (order, product) pairs it takes per run. */
const OWED_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000 // 30d
const DEFAULT_MAX_OWED = 200
const ID_CHUNK = 1000

/**
 * Stock fix #3 — an Amazon FBM order that shipped while own stock was short was held and taken only if Amazon sent
 * the order again (a re-read holds what is still owed). The poll reads by LastUpdatedAfter, so a shipped order is
 * rarely read again and the units were never taken. This pass finds them without Amazon: FBM Amazon orders SHIPPED
 * or DELIVERED in the last 30 days that still owe units of a product and have no open hold for it. For each it runs
 * the same pair a re-read runs: `reserveOpenOrder` (holds only what is still owed, all or nothing, under the stock
 * locks) and then `consumeOpenOrder`. So it is taken exactly once, also when a poll races it. Still short: nothing
 * happens (the order's shortfall alert is already open), and the next run tries again. Never negative stock.
 */
export async function takeOwedAmazonFbmOrders(opts?: { maxPairs?: number; lookbackMs?: number; actor?: string }): Promise<{
  scanned: number
  taken: number
  stillShort: number
  capped: boolean
}> {
  const maxPairs = opts?.maxPairs ?? DEFAULT_MAX_OWED
  const actor = opts?.actor ?? 'reservation-reconcile:fbm-owed'
  const since = new Date(Date.now() - (opts?.lookbackMs ?? OWED_LOOKBACK_MS))

  // Mirrors the poll: CANCELLED / REFUNDED / RETURNED are never held, PARTIALLY_SHIPPED stays with its open hold.
  const orders = await prisma.order.findMany({
    where: { channel: 'AMAZON', fulfillmentMethod: 'FBM', status: { in: ['SHIPPED', 'DELIVERED'] }, shippedAt: { gte: since } },
    select: { id: true, marketplace: true, channelConnectionId: true, items: { select: { productId: true, quantity: true } } },
    orderBy: [{ shippedAt: 'asc' }, { id: 'asc' }],
  })
  // Own holds per (order, product): units taken, and whether one is still open (then the main scan settles it).
  const tookOwn = new Map<string, number>()
  const openOwn = new Set<string>()
  const key = (orderId: string, productId: string) => `${orderId}\u001f${productId}`
  for (let i = 0; i < orders.length; i += ID_CHUNK) {
    const rows = await prisma.stockReservation.findMany({
      where: { orderId: { in: orders.slice(i, i + ID_CHUNK).map((o) => o.id) }, releasedAt: null },
      select: { orderId: true, quantity: true, consumedAt: true, stockLevel: { select: { productId: true } } },
    })
    for (const r of rows) {
      const k = key(r.orderId!, r.stockLevel.productId)
      if (r.consumedAt) tookOwn.set(k, (tookOwn.get(k) ?? 0) + r.quantity)
      else openOwn.add(k)
    }
  }

  // Candidates: own holds took less than the lines ordered, and nothing is open. A pool take is counted by
  // `orderStillOwes` below (it lives in the lender's ledger), before anything is held.
  const pairs: Array<{ order: (typeof orders)[number]; productId: string; ordered: number }> = []
  for (const order of orders) {
    const ordered = new Map<string, number>()
    for (const item of order.items) {
      if (!item.productId || !(item.quantity > 0)) continue
      ordered.set(item.productId, (ordered.get(item.productId) ?? 0) + item.quantity)
    }
    for (const [productId, units] of ordered) {
      const k = key(order.id, productId)
      if (openOwn.has(k) || (tookOwn.get(k) ?? 0) >= units) continue
      pairs.push({ order, productId, ordered: units })
    }
  }
  const capped = pairs.length > maxPairs
  const batch = pairs.slice(0, maxPairs)
  if (batch.length === 0) return { scanned: 0, taken: 0, stillShort: 0, capped: false }

  const fallbackLocationId = await resolveLocationByCode('IT-MAIN')
  if (!fallbackLocationId) {
    logger.warn('reservation-reconcile: IT-MAIN location missing — owed Amazon FBM orders not taken', { owed: pairs.length })
    return { scanned: 0, taken: 0, stillShort: 0, capped }
  }

  let taken = 0
  let stillShort = 0
  const held = new Set<string>()
  for (const { order, productId, ordered } of batch) {
    try {
      if ((await orderStillOwes(order.id, productId)) <= 0) continue
      await reserveOpenOrder({
        orderId: order.id, productId, locationId: fallbackLocationId, quantity: ordered, actor,
        sale: { channel: 'AMAZON', marketplace: order.marketplace ?? null, channelConnectionId: order.channelConnectionId ?? null },
      })
      held.add(order.id)
    } catch (err) {
      if (err instanceof InsufficientStockError) { stillShort++; continue }
      logger.warn('reservation-reconcile: owed Amazon FBM hold failed (non-fatal)', { orderId: order.id, productId, err: err instanceof Error ? err.message : String(err) })
    }
  }
  for (const orderId of held) {
    try {
      taken += await consumeOpenOrder({ orderId, actor })
      // What the order owed is taken: the shortfall it recorded is settled.
      const row = await prisma.order.findUnique({ where: { id: orderId }, select: { amazonMetadata: true, items: { select: { productId: true } } } })
      const meta = row?.amazonMetadata && typeof row.amazonMetadata === 'object' && !Array.isArray(row.amazonMetadata) ? row.amazonMetadata as Record<string, unknown> : null
      if (meta && 'fbmShortfall' in meta) {
        const productIds = [...new Set((row!.items).map((i) => i.productId).filter((id): id is string => !!id))]
        const owes = await Promise.all(productIds.map((id) => orderStillOwes(orderId, id)))
        if (owes.every((n) => n <= 0)) {
          const { fbmShortfall: _settled, ...rest } = meta
          await prisma.order.update({ where: { id: orderId }, data: { amazonMetadata: rest as object } })
        }
      }
    } catch (err) {
      logger.warn('reservation-reconcile: owed Amazon FBM take failed (non-fatal)', { orderId, err: err instanceof Error ? err.message : String(err) })
    }
  }
  if (taken > 0 || stillShort > 0 || capped) {
    logger.info('reservation-reconcile: owed Amazon FBM orders', { scanned: batch.length, taken, stillShort, capped })
  }
  return { scanned: batch.length, taken, stillShort, capped }
}

export async function reconcileOpenOrderReservations(opts?: {
  staleMs?: number
  maxOrders?: number
  actor?: string
}): Promise<{
  scanned: number
  released: number
  consumed: number
  alerted: number
  negativeAvailable: number
  capped: boolean
  /** Stock fix #3 — the owed-order pass (`takeOwedAmazonFbmOrders`). */
  owed: { scanned: number; taken: number; stillShort: number; capped: boolean }
}> {
  const staleMs = opts?.staleMs ?? DEFAULT_STALE_MS
  const maxOrders = opts?.maxOrders ?? DEFAULT_MAX_ORDERS
  const actor = opts?.actor ?? 'reservation-reconcile'

  // Distinct orderIds with an active OPEN_ORDER reservation.
  const active = await prisma.stockReservation.findMany({
    where: { reason: 'OPEN_ORDER', releasedAt: null, consumedAt: null, orderId: { not: null } },
    select: { orderId: true },
    distinct: ['orderId'],
    take: maxOrders + 1,
  })
  // Shared stock step 4 — and this business's orders that hold stock in a pool. Those holds live in
  // the lender's ledger (this business cannot read them); the door lists the order references only.
  // releaseOpenOrder / consumeOpenOrder settle both kinds of hold.
  let pooledOrders: string[] = []
  try {
    pooledOrders = await poolOpenHoldOrders(prisma, maxOrders + 1)
  } catch (err) {
    logger.warn('reservation-reconcile: shared stock holds could not be listed', { err: err instanceof Error ? err.message : String(err) })
  }
  const ownOrders = active.map((r) => r.orderId!).filter(Boolean)
  const allOrders = [...new Set([...ownOrders, ...pooledOrders])]
  const capped = allOrders.length > maxOrders
  const orderIds = allOrders.slice(0, maxOrders)

  let released = 0
  let consumed = 0
  let alerted = 0

  if (orderIds.length > 0) {
    const orders = await prisma.order.findMany({
      where: { id: { in: orderIds } },
      select: { id: true, status: true, updatedAt: true },
    })
    // Surface reservations whose order no longer exists (hard-deleted / missing
    // FK). Without this they'd be re-scanned every run, never actioned, never
    // seen. Conservative: alert + count, never touch stock.
    const foundIds = new Set(orders.map((o) => o.id))
    const orphanIds = orderIds.filter((id) => !foundIds.has(id))
    if (orphanIds.length > 0) {
      alerted += orphanIds.length
      logger.warn('reservation-reconcile: reservations reference unknown orders', {
        count: orphanIds.length,
        sample: orphanIds.slice(0, 5),
      })
    }
    const now = Date.now()
    for (const o of orders) {
      const ageMs = now - o.updatedAt.getTime()
      const action = classifyOpenOrderReconciliation(String(o.status), ageMs, staleMs)
      try {
        if (action === 'release') {
          const settled = await settleCancelledOrderHolds(o.id, { reason: 'reconcile: order terminal (cancelled)', actor })
          released += settled.released
          consumed += settled.consumed
          // The same notice E3 raises (one per order), in case the cancellation never ran its cascade.
          if (settled.shipped) await noticeCancelledAfterShipment(o.id, { putBack: settled.releasedUnits, kept: settled.kept })
        } else if (action === 'consume') {
          consumed += await consumeOpenOrder({ orderId: o.id, actor })
        } else if (action === 'alert') {
          alerted++
          logger.warn('reservation-reconcile: open reservation needs review', {
            orderId: o.id,
            status: o.status,
            ageDays: Math.round(ageMs / (24 * 60 * 60 * 1000)),
          })
        }
      } catch (err) {
        logger.warn('reservation-reconcile: action failed (non-fatal)', {
          orderId: o.id,
          action,
          err: err instanceof Error ? err.message : String(err),
        })
      }
    }
  }

  // Stock fix #3 — after the open holds: FBM Amazon orders that shipped short and still owe units. Its own cap, so it
  // never starves the scan above.
  let owed = { scanned: 0, taken: 0, stillShort: 0, capped: false }
  try {
    owed = await takeOwedAmazonFbmOrders({ actor })
  } catch (err) {
    logger.warn('reservation-reconcile: owed Amazon FBM pass failed (non-fatal)', { err: err instanceof Error ? err.message : String(err) })
  }

  // Cheap negative-available surfacing (if the DB CHECK ever lets one through).
  const negativeAvailable = await prisma.stockLevel.count({ where: { available: { lt: 0 } } })
  if (negativeAvailable > 0) {
    logger.warn('reservation-reconcile: negative available detected', { count: negativeAvailable })
  }

  if (capped) {
    logger.warn('reservation-reconcile: order scan capped', { maxOrders })
  }

  return { scanned: orderIds.length, released, consumed, alerted, negativeAvailable, capped, owed }
}
