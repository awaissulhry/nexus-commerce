import type { Prisma } from '@nexus/factory-db'
import type { CommandTools } from '../../../core/command'
import { lockOrder } from './store'

/** The orders that had no delivery address when their goods were put on a shipment, and the address that is theirs from now on. */
export interface FollowingOrders {
  readonly orderIds: readonly string[]
  readonly shipTo: Prisma.InputJsonValue
  readonly addressId: string | null
}

/**
 * An order may be taken before anybody knows where it goes. The first shipment that carries its goods says it: that address is the order's from
 * then on, so its page, its papers and its next box say the same. An order that has its address keeps it, whatever one shipment names. Inside the
 * shipment's command, before anything of the shipment is written; always in the same order, so that two shipments never wait for each other.
 */
export async function ordersTakeShipTo(tools: CommandTools, companyId: string, following: FollowingOrders | null | undefined): Promise<void> {
  if (!following) return
  const { tx, now } = tools
  const { shipTo, addressId } = following
  for (const id of [...following.orderIds].sort()) {
    await lockOrder(tx, id)
    if ((await tx.salesOrder.findUniqueOrThrow({ where: { id }, select: { shipTo: true } })).shipTo !== null) continue
    await tx.salesOrder.update({ where: { id }, data: { shipTo, updatedAt: now, version: { increment: 1 } }, select: { id: true } })
    tools.audit({ action: 'orders.changeShipTo', recordType: 'SalesOrder', recordId: id, companyId, before: { shipTo: null }, after: { shipTo, addressId }, reason: 'Its first shipment says where it goes.' })
  }
}
