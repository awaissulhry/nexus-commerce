import type { FactoryClient, Prisma } from '@nexus/factory-db'
import type { OrderWarningKind } from '@nexus/factory-domain/sales/warnings/kinds'
import { leavingWarnings } from '@nexus/factory-domain/shipping/warehouse-leg/rules'
import type { CommandTx } from '../../../core/command'
import { priceYesOpen } from '../../sales/orders-depth/approval'
import { ordersOfShipment, type ShipmentKey } from '../shipments/orders-of'

/** What is due before the goods leave and still open: the deposit, or the step before shipping. The packing table, the shipment's window and Send on ask this one rule. */
export const UNPAID_AT_LEAVING = { kind: { in: ['DEPOSIT', 'BEFORE_SHIPPING'] }, status: 'OPEN' } as const satisfies Prisma.SalesOrderMilestoneWhereInput

/**
 * A payment due is a warning when the goods leave (owb- order workflow, S3 ss1 step 1.4; settle L2, Owner R39 (a)): the system no
 * longer holds a shipment for the balance before shipping (factory-domain shipping/holds/system). Instead, at the moment the goods
 * leave TO THE CUSTOMER — POST /shipping/shipments/:id/ship and the DDT's issue-and-ship (../ddt/ddt.ts) for a shipment straight to
 * the customer, POST …/forward for one sent on from our warehouse — an OPEN deposit or before-shipping step of any order on the shipment is
 * the warning PAYMENT_DUE_AT_SHIP: the base's checkWarnings answers 409 with the list until the caller passes it on (`overrides`),
 * then the command's own audit row keeps `passedWarnings` (history: "Left with a payment open"). The way to our own warehouse
 * leaves without it (the goods stay ours).
 *
 * The same question holds what is open about the price of what leaves: a second person's yes that waits or was refused (../../sales/orders-depth
 * priceYesOpen), and pieces without a price. `lineIds`: only some lines of the shipment leave now.
 */
export async function leavingWarningsOf(db: FactoryClient | CommandTx, shipment: ShipmentKey, options: { readonly toOurWarehouse: boolean; readonly lineIds?: readonly string[] }): Promise<OrderWarningKind[]> {
  if (options.toOurWarehouse) return []
  const orderIds = await ordersOfShipment(db, shipment)
  const openBeforeShipping = await db.salesOrderMilestone.count({ where: { orderId: { in: orderIds }, ...UNPAID_AT_LEAVING } })
  const priceYes: ('WAITS' | 'NO')[] = []
  for (const orderId of orderIds) {
    const open = await priceYesOpen(db, orderId)
    if (open) priceYes.push(open)
  }
  const withoutPrice = await db.shipmentLine.count({ where: { shipmentId: shipment.id, ...(options.lineIds ? { id: { in: [...options.lineIds] } } : {}), salesOrderLine: { priceToFollow: true, takenOut: false } } })
  return leavingWarnings({ openBeforeShipping, priceYes, withoutPrice, toOurWarehouse: false })
}
