/**
 * POST /api/fulfillment/work-orders/:id/complete — the pieces of a work order are made, and they go into the stock ONCE.
 *
 * Before 28 December 2026 the order was set to COMPLETED and its stock was booked after it, without a look at what the order was:
 * a second press booked the pieces again, a cancelled order booked too, and when the booking failed the order stood there as done
 * without its pieces. Now one transaction claims the order (only while it is neither COMPLETED nor CANCELLED) and books the
 * movement inside it: of two presses at once the second waits for the row, finds nothing to claim, and is refused.
 *
 * What leaves the database (the queued pushes to the channels) goes after the commit, as for every movement.
 */
import prisma from '../../db.js'
import { afterStockMovementCommit, applyStockMovementInTx, type StockMovementInput } from '../stock-movement.service.js'

export interface CompleteWorkOrderInput {
  /** How many pieces were really made; left out = as many as the order says. 0 = none: the order is done, no stock moves. */
  actualQuantity?: number | null
  costCents?: number | null
  notes?: string | null
  /** The own warehouse the pieces go into; left out = the warehouse of the business that is its default. */
  locationId?: string | null
}

/** Refused before anything was written; `status` is the HTTP answer. */
export class WorkOrderRefusal extends Error {
  constructor(readonly status: 400 | 404 | 409, readonly code: 'NOT_FOUND' | 'BAD_QUANTITY' | 'BAD_PLACE' | 'WORK_ORDER_DONE' | 'WORK_ORDER_CANCELLED' | 'WORK_ORDER_RECEIVED', message: string) {
    super(message)
    this.name = 'WorkOrderRefusal'
  }
}

const isPieces = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0

/** `actor` = who pressed (the signed-in person, never a field of the request). */
export async function completeWorkOrder(id: string, input: CompleteWorkOrderInput, actor?: string | null) {
  const done = await prisma.$transaction(async (tx) => {
    const order = await tx.workOrder.findUnique({ where: { id } })
    if (!order) throw new WorkOrderRefusal(404, 'NOT_FOUND', 'This work order does not exist.')
    const quantity = input.actualQuantity ?? order.quantity
    if (!isPieces(quantity)) throw new WorkOrderRefusal(400, 'BAD_QUANTITY', 'The number of pieces must be a whole number, 0 or more. Nothing was booked.')
    // Only a warehouse of our own, that is switched on: Amazon's and Shopify's numbers are theirs, and a closed warehouse holds nothing.
    if (input.locationId != null && !(await tx.stockLocation.findFirst({ where: { id: String(input.locationId), type: 'WAREHOUSE', isActive: true }, select: { id: true } }))) {
      throw new WorkOrderRefusal(400, 'BAD_PLACE', 'Pieces of a work order go only into a warehouse of your own that is switched on. Nothing was booked.')
    }

    const claimed = await tx.workOrder.updateMany({
      where: { id, status: { notIn: ['COMPLETED', 'CANCELLED'] } },
      data: { status: 'COMPLETED', completedAt: new Date(), quantity, costCents: input.costCents ?? order.costCents, notes: input.notes ?? order.notes },
    })
    // Read again after the claim: the other press may have ended while this one waited for the row.
    const now = await tx.workOrder.findUniqueOrThrow({ where: { id } })
    if (claimed.count === 0) {
      throw now.status === 'CANCELLED'
        ? new WorkOrderRefusal(409, 'WORK_ORDER_CANCELLED', 'This work order is cancelled. Nothing was booked.')
        : new WorkOrderRefusal(409, 'WORK_ORDER_DONE', 'This work order is done already, and its pieces are in the stock. Nothing was booked again.')
    }
    if (quantity === 0) return { order: now, booked: null }
    // Its pieces can also come in through Inbound (a MANUFACTURING shipment). Inbound refuses a completed order; this is the other direction.
    const received = (await tx.inboundShipmentItem.aggregate({ where: { inboundShipment: { workOrderId: id } }, _sum: { quantityReceived: true } }))._sum.quantityReceived ?? 0
    if (received > 0) throw new WorkOrderRefusal(409, 'WORK_ORDER_RECEIVED', `${received} ${received === 1 ? 'piece' : 'pieces'} of this work order came in through Inbound already. Nothing was booked: receive the rest there.`)
    const movement: StockMovementInput = { productId: now.productId, change: quantity, reason: 'MANUFACTURING_OUTPUT', referenceType: 'WorkOrder', referenceId: id, actor: actor ?? 'work-order-complete', ...(input.locationId ? { locationId: input.locationId } : {}) }
    return { order: now, booked: { movement, result: await applyStockMovementInTx(tx, movement) } }
  })
  if (done.booked) await afterStockMovementCommit(done.booked.movement, done.booked.result)
  return done.order
}
