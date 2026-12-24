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
import { createAndShipOrder, LEFT_STATUSES, shipShipments } from '../fulfillment/ship-shipment.service.js'

const NOT_NOW: Record<string, string> = {
  SHIPPED: 'This order has left already.', DELIVERED: 'This order has left already.', CANCELLED: 'This order is cancelled.', REFUNDED: 'This order is paid back.', RETURNED: 'This order was sent back.',
  AWAITING_PAYMENT: 'This order is not paid yet.', ON_HOLD: 'This order is on hold.',
}
const SHIP_QUEUE: readonly string[] = ['PENDING', 'PROCESSING']
export interface MarkedShipped { ok: true; updated: number; shipped: number; refused: Array<{ orderId: string; reason: string }>; untaken: Array<{ id: string; productId: string; units: number }> }

export async function markOrdersShipped(ids: readonly string[]): Promise<MarkedShipped> {
  const wanted = [...new Set(ids)]
  const [orders, shipments] = await Promise.all([
    prisma.order.findMany({ where: { id: { in: wanted }, deletedAt: null }, select: { id: true, status: true } }),
    prisma.shipment.findMany({ where: { orderId: { in: wanted }, deletedAt: null, status: { not: 'CANCELLED' } }, orderBy: { createdAt: 'asc' }, select: { id: true, orderId: true, status: true } }),
  ])
  const done: MarkedShipped = { ok: true, updated: 0, shipped: 0, refused: [], untaken: [] }
  for (const orderId of wanted) {
    const order = orders.find((o) => o.id === orderId)
    const no = order ? NOT_NOW[order.status] : 'This order is not here.'
    if (no) { done.refused.push({ orderId, reason: no }); continue }
    const own = shipments.filter((s) => s.orderId === orderId)
    const open = own.filter((s) => !(LEFT_STATUSES as readonly string[]).includes(s.status))
    if (!own.length && !SHIP_QUEUE.includes(order!.status)) { done.refused.push({ orderId, reason: 'Part of this order has left, and Nexus has no parcel of the rest. Open the order.' }); continue }
    if (!own.length) {
      const made = await createAndShipOrder(orderId, 'orders-bulk')
      if (made.outcome === 'refused') { done.refused.push({ orderId, reason: made.refusal.error }); continue }
      if (made.outcome === 'shipped') { done.shipped++; done.updated++; done.untaken.push(...made.untaken.map((u) => ({ id: made.shipmentId!, ...u }))) }
      continue
    }
    if (!open.length) { done.refused.push({ orderId, reason: 'Every parcel of this order has left already.' }); continue }
    const result = await shipShipments(open.map((s) => s.id), 'orders-bulk')
    done.shipped += result.shipped.length
    done.untaken.push(...result.untaken)
    if (result.shipped.length) done.updated++
    done.refused.push(...result.refused.map((r) => ({ orderId, reason: r.error })))
  }
  return done
}
