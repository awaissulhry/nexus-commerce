/**
 * Shipments › In transit › "Mark delivered": one parcel arrived, and the carrier did not say so.
 *
 * The parcel moves through the state table (SHIPPED / IN_TRANSIT → DELIVERED) with the time of the press. The ORDER is delivered only
 * when its last parcel is: then it gets exactly what the order page's own "Mark delivered" writes (markOrderDelivered: DELIVERED,
 * deliveredAt, source MANUAL). So both presses start the same thing and nothing else: a date from which the review rules of the business
 * count (reviews/review-scheduler.service.ts reads Order.deliveredAt, whoever set it). No mail leaves here: the "delivered" mail of our
 * own shop goes only with a scan of the carrier (routes/sendcloud-webhooks.routes.ts).
 *
 * A real date that is there already (a scan, the channel) stays; only a guessed one ("shipped + 3 days") gives way to the person's word.
 */
import prisma from '../../db.js'
import { personNow } from '../../lib/auth/person-now.js'
import { RouteAnswer } from '../../lib/route-answer.js'
import { markOrderDelivered } from '../orders/order-update.service.js'
import { moveShipment, shipmentStateRefusal } from './shipment-state.js'

const ON_THE_WAY: readonly string[] = ['SHIPPED', 'IN_TRANSIT']

export interface DeliveredParcel { id: string; status: string; deliveredAt: Date | null; /** The order is delivered with it: this was its last parcel. */ orderDelivered: boolean }

export async function deliverParcel(id: string, now = new Date()): Promise<RouteAnswer> {
  const done = await prisma.$transaction(async (tx) => {
    const head = await tx.shipment.findFirst({ where: { id, deletedAt: null }, select: { orderId: true } })
    if (!head) return { answer: new RouteAnswer(404, { error: 'Shipment not found' }) }
    // Two parcels of one order marked at the same moment: the second waits, and then it is the last one.
    if (head.orderId) await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${head.orderId} FOR NO KEY UPDATE`
    const parcel = await tx.shipment.findFirst({ where: { id, deletedAt: null }, select: { id: true, status: true, deliveredAt: true } })
    if (!parcel) return { answer: new RouteAnswer(404, { error: 'Shipment not found' }) }
    if (parcel.status === 'DELIVERED') return { answer: new RouteAnswer(200, { id, status: 'DELIVERED', deliveredAt: parcel.deliveredAt, orderDelivered: false } satisfies DeliveredParcel) }
    if (!ON_THE_WAY.includes(parcel.status)) return { answer: new RouteAnswer(409, shipmentStateRefusal(parcel.status, 'DELIVERED', 'Only a parcel that is on its way can be marked delivered.')) }
    const moved = await moveShipment({ id, from: parcel.status, to: 'DELIVERED', data: { deliveredAt: now, version: { increment: 1 } }, client: tx as never })
    if (!moved.ok) return { answer: new RouteAnswer(409, moved.refusal) }
    let last = false
    if (head.orderId) {
      const others = await tx.shipment.count({ where: { orderId: head.orderId, deletedAt: null, status: { notIn: ['DELIVERED', 'CANCELLED', 'RETURNED'] } } })
      const order = await tx.order.findUnique({ where: { id: head.orderId }, select: { deliveredAt: true, deliveredAtSource: true, status: true } })
      const guessed = !order?.deliveredAt || !!order.deliveredAtSource?.startsWith('HEURISTIC')
      last = others === 0 && guessed && !!order && !['CANCELLED', 'REFUNDED', 'RETURNED'].includes(order.status)
      if (last) await markOrderDelivered(head.orderId, now, tx)
    }
    return { from: parcel.status, answer: new RouteAnswer(200, { id, status: 'DELIVERED', deliveredAt: now, orderDelivered: last } satisfies DeliveredParcel) }
  }, { isolationLevel: 'ReadCommitted' })
  if ('from' in done) {
    const { publishOutboundEvent } = await import('../outbound-events.service.js')
    publishOutboundEvent({ type: 'shipment.updated', shipmentId: id, status: 'DELIVERED', ts: Date.now() })
    const { auditLogService } = await import('../audit-log.service.js')
    await auditLogService.write({
      entityType: 'Shipment', entityId: id, action: 'mark-delivered', userId: personNow(),
      before: { status: done.from }, after: { status: 'DELIVERED', deliveredAt: now }, metadata: { byHand: true, orderDelivered: (done.answer.body as DeliveredParcel).orderDelivered },
    })
  }
  return done.answer
}
