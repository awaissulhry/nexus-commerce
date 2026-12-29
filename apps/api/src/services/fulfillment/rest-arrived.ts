/**
 * "Ship what we have" leaves the rest of an order in a second parcel that waits for the stock (part-shipment.service.ts). Nobody
 * told when the stock came, and the rest was forgotten (06-21). Now the hourly look of the ship queue rings once for each parcel
 * whose pieces are all here. Nothing is released by itself: a person presses Release.
 */
import prisma from '../../db.js'
import { raiseChannelAlertInTx } from '../cx/channel-alerts.service.js'
import { WAITING_FOR_STOCK } from './part-shipment.service.js'
import { loadShipReadiness } from './ship-readiness.js'
import { pendingOrdersWhere } from './shipment-read.service.js'

/** How many parcels were found with their stock here; each one rings one time. */
export async function tellRestArrived(now = new Date()): Promise<number> {
  const waiting = await prisma.shipment.findMany({
    where: { status: 'ON_HOLD', heldReason: WAITING_FOR_STOCK, deletedAt: null, orderId: { not: null } },
    select: { id: true, orderId: true, order: { select: { channelOrderId: true } } },
  })
  if (!waiting.length) return 0
  const { readiness } = await loadShipReadiness(pendingOrdersWhere({}).where, pendingOrdersWhere({}, { shipments: 'onHold' }).where, now)
  const here = waiting.filter((parcel) => readiness.get(parcel.orderId!)?.stockState === 'READY')
  for (const parcel of here) {
    await raiseChannelAlertInTx(prisma, {
      kind: 'order-rest-in-stock', severity: 'warn',
      title: `The rest of order ${parcel.order?.channelOrderId ?? ''} can leave now`,
      body: 'You sent a part of it, and the rest waited for the stock. The stock is here now. Release the parcel, then print its label.',
      entityType: 'Order', entityId: parcel.orderId!, href: '/fulfillment/outbound?tab=held', meta: { shipmentId: parcel.id },
    }, { actorUserId: null, occurrenceId: `rest-in-stock:${parcel.id}` })
  }
  return here.length
}
