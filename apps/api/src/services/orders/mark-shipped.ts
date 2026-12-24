/**
 * "Mark shipped" for ticked orders. Each parcel that can leave goes through the one writer (ship-shipment.service.ts); an
 * order without a parcel gets one, made and shipped in one step. The state of the order stays the channel's to say.
 *
 * Every order that is not touched comes back with its reason: until 2026-12-24 only PENDING orders were read, so on the tab
 * "Unshipped" the button did nothing and said nothing.
 */
import prisma from '../../db.js'
import { createAndShipOrder, LEFT_STATUSES, shipShipments } from '../fulfillment/ship-shipment.service.js'

const NOT_NOW: Record<string, string> = {
  SHIPPED: 'This order has left already.', DELIVERED: 'This order has left already.', CANCELLED: 'This order is cancelled.', REFUNDED: 'This order is paid back.', RETURNED: 'This order was sent back.',
  AWAITING_PAYMENT: 'This order is not paid yet.',
}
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
