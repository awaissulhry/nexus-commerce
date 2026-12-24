import { deliveryFollowWaitMs } from '@nexus/factory-domain/shipping/box-receipt/rules'
import { command } from '../../../core/command'
import { defineHandler, type EventHandler } from '../../../platform/outbox/dispatch'
import { askHandlers } from './asks-follow' // owr-s3-asks
import { returnGoodsHandlers } from '../portal-returns/send-task'
import { offerTaskHandlers } from '../quotes/offer-task'
import { followDesignsOnFloor } from './floor-designs'
import { followOrder } from './moves'
import { followDepositInCommand } from './schedule'
// B-OP-043 (order page N6, lines-derived): the orders a shipment carries.
import { ordersOfShipment } from '../../shipping/shipments/orders-of'
// B-OO-001 (order overview N4): the one order a released (or taken-back) cell makes.
import { orderOfCell } from '../../production/brand/facts'

/**
 * The worker's handlers that keep a sales order's state with its facts (B-W1-25; SAL-204: the system is the one writer of
 * these moves), each as the system of the event's tenant (background.ts HANDLERS). They move on facts read again under
 * the order's lock (moves.ts `followOrder`), never on the event alone, so a repeat or a late event changes nothing.
 *
 *   sales.ordersFollowWorkOrders   workorder.released: the work order's orders start production (the release itself
 *                                  never moves an order: B-W1-38 leaves it to sales)
 *   sales.ordersFollowShipments    shipment.status_changed to SHIPPED, DELIVERED or RETURNED: the shipped quantities
 *                                  (PARTLY_SHIPPED, SHIPPED; back to PARTLY_SHIPPED when a shipment came back). Its undo ("Undo shipped",
 *                                  "Undo delivered") takes the order back the same way (factory-domain `undoneMoves`)
 *   sales.ordersFollowQuality      B-OO-001 (order overview N4, Owner D2): quality.garments_released — the order of the
 *                                  cell's line goes READY once quality released every piece and nothing shipped (READY
 *                                  is skipped once anything shipped); quality.release_reversed — the ONE cause that moves
 *                                  a READY order back to IN_PRODUCTION (not every piece released any more, nothing
 *                                  shipped). A REPAIR cell is not the order's production and a SAMPLE cell names no line:
 *                                  neither moves anything (store `readOrderFacts`, `orderOfCell`). The keeper derives the
 *                                  stage apart; this moves the order's status only
 *   sales.ordersFollowSettlement   order.fully_settled (B-W1-51, the money module): a SHIPPED order closes when the
 *                                  settlement port (the money module's computation, read again under the order's lock)
 *                                  says it is settled; the event is only the trigger. order.unsettled needs nothing
 *                                  here: the money module writes it on the order's history itself, and a CLOSED order
 *                                  never changes
 *   sales.ordersFollowDeposits     B-W2a-30 (SAL-216): payment.deposit_paid — the step of the order's payment schedule
 *                                  that names the request (the DEPOSIT step, or B-W2a-F2 a BEFORE_SHIPPING step's own
 *                                  request) becomes PAID (with the request's paidAt); nothing to do: no command
 *   production.floorDesigns        a file of an order (or of the quote it was made from) came, went, came back or lost its price lock, or a
 *                                  work order was released, or the order's lines changed (one product more or less: its picture is a
 *                                  picture of each piece only while it has ONE): the floor gets the design of each line now, and gives the old one back
 *                                  (./floor-designs.ts)
 *   owr-s3-asks (./asks-follow.ts): what we asked the customer about an order follows it (a deposit to pay, an ended order, a worker's
 *   question answered)
 */

const SHIPPED_MOVES = new Set(['SHIPPED', 'DELIVERED', 'RETURNED'])
/** "Undo shipped" (back to packed) and "Undo delivered" (back to shipped): the orders it carries go back with it. */
const isUndone = (move: { readonly from?: string | null; readonly to: string }): boolean => (move.from === 'SHIPPED' && move.to === 'PACKED') || ((move.from === 'DELIVERED' || move.from === 'RETURNED') && move.to === 'SHIPPED')

export function orderHandlers(): EventHandler[] {
  return [
    ...askHandlers(),
    // The goods of a return we said yes to: the customer's task follows it.
    ...returnGoodsHandlers(), // owr-s3-asks
    // The yes or no to an offer: the customer's task follows the quote.
    ...offerTaskHandlers(),
    defineHandler({
      name: 'sales.ordersFollowWorkOrders',
      events: ['workorder.released'],
      attempts: 10,
      async handle(event, { caller }) {
        const payload = event.payload as { number?: string; salesOrderIds?: string[] }
        for (const orderId of [...new Set(payload.salesOrderIds ?? [])].sort()) {
          await followOrder(caller, orderId, { what: payload.number ? `work order ${payload.number} released` : 'a work order released', causationId: event.eventId })
        }
      },
    }),
    defineHandler({
      name: 'production.floorDesigns',
      events: ['file.available', 'file.removed', 'file.put_back', 'file.priced_changed', 'workorder.released', 'sales_order.amended', 'sales_order.split'],
      attempts: 10,
      async handle(event, { caller }) {
        const payload = event.payload as { recordType?: string; recordId?: string; salesOrderIds?: string[]; orderId?: string }
        const orderIds = payload.salesOrderIds ?? (payload.orderId ? [payload.orderId] : null)
        const records = orderIds ? [...new Set(orderIds)].map((recordId) => ({ recordType: 'SalesOrder', recordId })) : [payload]
        for (const record of records) await followDesignsOnFloor(caller, record, event.eventId)
      },
    }),
    defineHandler({
      name: 'sales.ordersFollowShipments',
      events: ['shipment.status_changed'],
      attempts: 10,
      // A delivery can be taken back for a minute by who received the last box: the order and its payment days follow after that.
      delayMs: deliveryFollowWaitMs,
      async handle(event, { caller }) {
        const payload = event.payload as { shipmentId: string; number?: string; from?: string | null; to: string }
        const undone = isUndone(payload)
        if (!undone && !SHIPPED_MOVES.has(payload.to)) return
        const shipment = await caller.withClient((client) => client.shipment.findUnique({ where: { id: payload.shipmentId }, select: { id: true, salesOrderId: true } }))
        if (!shipment) return
        // B-OP-043 (order page N6): every order the shipment carries follows (its lines' orders, the first first).
        const orderIds = await caller.withClient((client) => ordersOfShipment(client, shipment))
        for (const orderId of orderIds) await followOrder(caller, orderId, { what: `shipment ${payload.number ?? payload.shipmentId} ${undone ? `taken back, it is ${payload.to.toLowerCase()} again` : payload.to.toLowerCase()}`, causationId: event.eventId, undone })
      },
    }),
    // ── B-OO-001 (order overview N4, Owner D2): the order follows quality ──────────────────────────────────────────────
    defineHandler({
      name: 'sales.ordersFollowQuality',
      events: ['quality.garments_released', 'quality.release_reversed'],
      attempts: 10,
      async handle(event, { caller }) {
        const payload = event.payload as { workOrderSizeId?: string; number?: string; quantity?: number }
        if (!payload.workOrderSizeId) return
        const cellId = payload.workOrderSizeId
        // The cell's own line names ONE order of one customer (the line FK carries the party).
        const orderIds = await caller.withClient((client) => orderOfCell(client, cellId))
        const reversal = event.type === 'quality.release_reversed'
        const of = payload.number ?? 'a work order'
        const what = reversal ? `a quality release of ${of} was taken back` : `quality released ${payload.quantity ?? 'some'} garment(s) of ${of}`
        for (const orderId of orderIds) await followOrder(caller, orderId, { what, causationId: event.eventId, reversal })
      },
    }),
    // ── end B-OO-001 ──
    defineHandler({
      name: 'sales.ordersFollowSettlement',
      // Declared and emitted by the money module (B-W1-51 settleOrders); the trigger only: followOrder asks the port.
      events: ['order.fully_settled'],
      attempts: 10,
      async handle(event, { caller }) {
        const payload = event.payload as { orderId: string }
        await followOrder(caller, payload.orderId, { what: 'the order is settled', causationId: event.eventId })
      },
    }),
    defineHandler({
      name: 'sales.ordersFollowDeposits',
      // Declared and emitted by the money module (payments markDepositPaid).
      events: ['payment.deposit_paid'],
      attempts: 10,
      async handle(event, { caller }) {
        const payload = event.payload as { depositRequestId: string }
        const ready = await caller.withClient(async (client) => {
          const request = await client.depositRequest.findUnique({ where: { id: payload.depositRequestId }, select: { status: true } })
          return request?.status === 'PAID' && (await client.salesOrderMilestone.count({ where: { depositRequestId: payload.depositRequestId, status: 'OPEN' } })) > 0
        })
        if (!ready) return
        await command(caller, { name: 'orders.followDeposit', input: { depositRequestId: payload.depositRequestId }, causationId: event.eventId }, async (tools) => ({ paid: await followDepositInCommand(tools, payload.depositRequestId) }))
      },
    }),
  ]
}
