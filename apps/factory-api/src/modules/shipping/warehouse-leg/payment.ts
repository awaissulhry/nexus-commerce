import type { FactoryClient, Prisma } from '@nexus/factory-db'
import type { OrderWarningKind } from '@nexus/factory-domain/sales/warnings/kinds'
import { leavingWarnings } from '@nexus/factory-domain/shipping/warehouse-leg/rules'
import type { CommandTx } from '../../../core/command'
import { priceYesOpen } from '../../sales/orders-depth/approval'
import { ordersOfShipment, type ShipmentKey } from '../shipments/orders-of'

const UNPAID_STEP = { kind: { in: ['DEPOSIT', 'BEFORE_SHIPPING'] }, status: 'OPEN' } as const satisfies Prisma.SalesOrderMilestoneWhereInput

/**
 * Which of these orders still wait for money that is due before their goods leave: the deposit, the step before shipping, or an extra deposit asked
 * after a change (a request of the order that no step names). The packing table, the shipment's window, the package and Send on ask this one rule.
 */
export async function unpaidAtLeaving(db: FactoryClient | CommandTx, orderIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (orderIds.length === 0) return new Set()
  const ids = { in: [...orderIds] }
  const steps = await db.salesOrderMilestone.findMany({ where: { orderId: ids, ...UNPAID_STEP }, select: { orderId: true } })
  const extra = await db.depositRequest.findMany({ where: { orderId: ids, status: 'OPEN', milestones: { none: {} } }, select: { orderId: true } })
  return new Set([...steps, ...extra].flatMap((row) => (row.orderId ? [row.orderId] : [])))
}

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
  const openBeforeShipping = (await unpaidAtLeaving(db, orderIds)).size
  const priceYes: ('WAITS' | 'NO')[] = []
  for (const orderId of orderIds) {
    const open = await priceYesOpen(db, orderId)
    if (open) priceYes.push(open)
  }
  const withoutPrice = await db.shipmentLine.count({ where: { shipmentId: shipment.id, ...(options.lineIds ? { id: { in: [...options.lineIds] } } : {}), salesOrderLine: { priceToFollow: true, takenOut: false } } })
  return leavingWarnings({ openBeforeShipping, priceYes, withoutPrice, toOurWarehouse: false })
}
