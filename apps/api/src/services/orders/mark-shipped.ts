/**
 * "Mark shipped" for ticked orders. Each parcel that can leave goes through the one writer (ship-shipment.service.ts); an
 * order without a parcel gets one, made and shipped in one step. The state of the order stays the channel's to say.
 *
 * Which orders: the ones of the Ship queue (PENDING, PROCESSING). PROCESSING is what a channel calls paid and ready: Amazon's
 * "Unshipped", eBay's "paid, not started" (amazon-orders.service.ts mapStatus, ebay-order-writer.ts). Until 2026-12-24 only
 * PENDING was read: the button passed over exactly the orders that are to ship, and said nothing. An order that left in parts
 * goes on only with a parcel Nexus holds: a new one would be the whole order again, and take its stock twice.
 *
 * No parcel is made without a door: a wait, an open cancel, a blocked buyer and an order Amazon ships are refused there. The
 * stock taken is what the order holds, as for one parcel. Every order that is not touched comes back with its reason.
 */
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { createAndShipOrder, LEFT_STATUSES, shipShipments } from '../fulfillment/ship-shipment.service.js'

const OVER: Record<string, string> = {
  SHIPPED: 'This order has left already.', DELIVERED: 'This order has left already.', CANCELLED: 'This order is cancelled.', REFUNDED: 'This order is paid back.', RETURNED: 'This order was sent back.',
}
const WAITS: Record<string, string> = { AWAITING_PAYMENT: 'This order is not paid yet.', ON_HOLD: 'This order is on hold.' }
const SHIP_QUEUE: readonly string[] = ['PENDING', 'PROCESSING']
/** Why this order cannot be marked now; null = it can be tried. `over`: it is finished, so nobody has to look. The question before the press (bulk-ask.ts) asks here too. */
export function notNow(order: { status: string } | undefined, parcels: ReadonlyArray<{ status: string }>): { reason: string; over: boolean } | null {
  if (!order) return { reason: 'This order is not here.', over: true }
  if (OVER[order.status]) return { reason: OVER[order.status], over: true }
  if (WAITS[order.status]) return { reason: WAITS[order.status], over: false }
  if (!parcels.length) return SHIP_QUEUE.includes(order.status) ? null : { reason: 'Part of this order has left, and Nexus has no parcel of the rest. Open the order.', over: false }
  return parcels.every((s) => (LEFT_STATUSES as readonly string[]).includes(s.status)) ? { reason: 'Every parcel of this order has left already.', over: true } : null
}
/** `untaken`: pieces that left with a marked order, and that Nexus did not take out of the stock because the order held none. */
export interface MarkedShipped { ok: true; updated: number; shipped: number; refused: Array<{ orderId: string; reason: string }>; untaken: Array<{ id: string; orderId: string; productId: string; sku: string | null; units: number }> }

export async function markOrdersShipped(ids: readonly string[]): Promise<MarkedShipped> {
  const wanted = [...new Set(ids)]
  const [orders, shipments] = await Promise.all([
    prisma.order.findMany({ where: { id: { in: wanted }, deletedAt: null }, select: { id: true, status: true } }),
    prisma.shipment.findMany({ where: { orderId: { in: wanted }, deletedAt: null, status: { not: 'CANCELLED' } }, orderBy: { createdAt: 'asc' }, select: { id: true, orderId: true, status: true } }),
  ])
  const done: MarkedShipped = { ok: true, updated: 0, shipped: 0, refused: [], untaken: [] }
  const untaken: Array<{ id: string; orderId: string; productId: string; units: number }> = []
  for (const orderId of wanted) {
    const own = shipments.filter((s) => s.orderId === orderId)
    const no = notNow(orders.find((o) => o.id === orderId), own)
    if (no) { done.refused.push({ orderId, reason: no.reason }); continue }
    if (!own.length) {
      // One that breaks never stops the rest: the person must hear of each order what happened.
      const made = await createAndShipOrder(orderId, 'orders-bulk').catch((error: unknown) => { logger.error('orders: a parcel could not be marked shipped', { orderId, error: error instanceof Error ? error.message : String(error) }); return null })
      if (!made) { done.refused.push({ orderId, reason: 'It did not work. Look at this order alone.' }); continue }
      if (made.outcome === 'refused') { done.refused.push({ orderId, reason: made.refusal.error }); continue }
      if (made.outcome === 'shipped') { done.shipped++; done.updated++; untaken.push(...made.untaken.map((u) => ({ id: made.shipmentId!, orderId, ...u }))) }
      continue
    }
    const result = await shipShipments(own.filter((s) => !(LEFT_STATUSES as readonly string[]).includes(s.status)).map((s) => s.id), 'orders-bulk')
    done.shipped += result.shipped.length
    untaken.push(...result.untaken.map((u) => ({ orderId, ...u })))
    if (result.shipped.length) done.updated++
    done.refused.push(...result.refused.map((r) => ({ orderId, reason: r.error })))
  }
  if (untaken.length) {
    const skus = new Map((await prisma.product.findMany({ where: { id: { in: untaken.map((u) => u.productId) } }, select: { id: true, sku: true } })).map((p) => [p.id, p.sku]))
    done.untaken = untaken.map((u) => ({ ...u, sku: skus.get(u.productId) ?? null }))
  }
  return done
}
