import { hearsMoneyWaits } from '@nexus/factory-domain/sales/orders/money-waits'

/**
 * nr-file-acts (next round 2026-12-18, D2): what the office order page reads beside the order, by the reader's rights — the SAME rights
 * the API asks, so the page never calls a route its reader may not read (the factory designer, orders.view.own only, got five 403s):
 *
 *   schedule  GET /sales/orders/:id/schedule                  orders.view, and hears that an order waits for money (factory-domain money-waits)
 *   notices   GET /sales/orders/:id/payment-notices           the same
 *   requests  GET /production/brand-requests?orderId=…        orders.view or workorders.view (modules/production/brand-requests/read.ts)
 *   baskets   GET /production/baskets/board?salesOrderId=…    workorders.view (modules/production/baskets/board.ts)
 *   fields    GET /fields/values/SalesOrder/:id               orders.view (platform/fields/records.ts: the ORDER record's view)
 *
 * A part not read is not drawn (never a "could not be read" for what the reader may not read).
 */
export interface OrderReads {
  readonly schedule: boolean
  readonly notices: boolean
  readonly requests: boolean
  readonly baskets: boolean
  readonly fields: boolean
}

export function orderReadsOf(permissions: readonly string[]): OrderReads {
  const held = new Set(permissions)
  const orders = held.has('orders.view')
  const work = held.has('workorders.view')
  const money = orders && hearsMoneyWaits({ price: held.has('money.price'), manage: held.has('orders.manage'), printStart: held.has('production.print.start'), viewPayments: held.has('payments.view'), moneyPlan: held.has('orders.moneyPlan') })
  return { schedule: money, notices: money, requests: orders || work, baskets: work, fields: orders }
}
