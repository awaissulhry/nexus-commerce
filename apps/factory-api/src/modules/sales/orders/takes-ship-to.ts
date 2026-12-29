import type { Prisma } from '@nexus/factory-db'
import type { CommandTools } from '../../../core/command'
import { lockOrder } from './store'

/**
 * An order may be taken before anybody knows where it goes. The first shipment says it: that address is the order's from then on, so its
 * page, its papers and its next box say the same. An order that has its address keeps it, whatever one shipment names. Inside the
 * shipment's command, before anything of the shipment is written.
 */
export async function orderTakesShipTo(tools: CommandTools, order: { readonly id: string; readonly companyId: string }, shipTo: Prisma.InputJsonValue, addressId: string): Promise<void> {
  const { tx, now } = tools
  await lockOrder(tx, order.id)
  if ((await tx.salesOrder.findUniqueOrThrow({ where: { id: order.id }, select: { shipTo: true } })).shipTo !== null) return
  await tx.salesOrder.update({ where: { id: order.id }, data: { shipTo, updatedAt: now, version: { increment: 1 } }, select: { id: true } })
  tools.audit({ action: 'orders.changeShipTo', recordType: 'SalesOrder', recordId: order.id, companyId: order.companyId, before: { shipTo: null }, after: { shipTo, addressId }, reason: 'Its first shipment says where it goes.' })
}
