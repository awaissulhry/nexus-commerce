import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { anyOf, holds, NO_ROWS, scopeWhere, type WhereClause } from '@nexus/factory-domain/core/permissions'
import { ORDERS_VIEW, ORDERS_VIEW_OWN } from '@nexus/factory-domain/sales/orders/permissions'
import type { CommandTx } from '../../../core/command'
import { actorOf, type RequestContext } from '../../../core/context'
import { ordersUserIsOn } from '../../sales/orders/on-the-order'

/**
 * Which sales orders a person reads where a product shows its orders (owb-pd1 1.1 "Where it is used", 1.2 the list's order count):
 * orders.view over the order's company and customer (a role limited to some customers reads only theirs: the brand wall), and —
 * base settle 9, plan.md § 5 D R20 — with orders.view.own the orders the person is on. Neither right: null (the product's orders
 * are not this person's to read).
 *
 * "On the order" is S2's ONE rule (`ordersUserIsOn`, modules/sales/orders/on-the-order.ts, owb-of1a #2044): a RecordFollower row of
 * the person on the SalesOrder or its PortalOrderRequest, or the person is the order's customer's Factory designer or backup.
 */

type Reader = FactoryClient | CommandTx

const ORDER_SCOPE = { company: 'companyId', party: 'partyId' } as const

/** The orders not done yet: their lines still count as open work of the product. */
export const OPEN_ORDER: Prisma.SalesOrderWhereInput = { status: { notIn: ['CANCELLED', 'CLOSED', 'DELIVERED'] } }

/** The orders the person reads here, as a `where` on SalesOrder; null without orders.view and orders.view.own. */
export async function orderReach(client: Reader, context: RequestContext): Promise<Prisma.SalesOrderWhereInput | null> {
  return (await usedReach(client, context))?.orders ?? null
}

/**
 * owr-s5-f5a (PRODUCTS row 7; design prod.js:34 `prodOrders`): the orders AND the Draft / Sent orders (PortalOrderRequest) the person
 * reads here — the same walls for both (sales/orders/access seenOrdersWhere / seenRequestsWhere: orders.view over the record's company
 * and customer, or orders.view.own and on it — ordersUserIsOn read once for both). Null without either right.
 */
export async function usedReach(client: Reader, context: RequestContext): Promise<{ orders: Prisma.SalesOrderWhereInput; requests: Prisma.PortalOrderRequestWhereInput } | null> {
  const actor = actorOf(context)
  const viewing = holds(actor, ORDERS_VIEW)
  const own = holds(actor, ORDERS_VIEW_OWN) && context.audience === 'office'
  if (!viewing && !own) return null
  const orders: WhereClause[] = []
  const requests: WhereClause[] = []
  if (viewing) {
    orders.push(scopeWhere(actor, ORDERS_VIEW, ORDER_SCOPE))
    requests.push(scopeWhere(actor, ORDERS_VIEW, ORDER_SCOPE))
  }
  if (own && context.audience === 'office') {
    const on = await ordersUserIsOn(client, { tenantId: context.tenantId, userId: context.actorId })
    const scoped = scopeWhere(actor, ORDERS_VIEW_OWN, ORDER_SCOPE)
    orders.push(on.salesOrderIds.length === 0 || scoped === NO_ROWS ? NO_ROWS : { AND: [scoped, { id: { in: on.salesOrderIds } }] })
    requests.push(on.requestIds.length === 0 || scoped === NO_ROWS ? NO_ROWS : { AND: [scoped, { id: { in: on.requestIds } }] })
  }
  return { orders: anyOf(orders) as Prisma.SalesOrderWhereInput, requests: anyOf(requests) as Prisma.PortalOrderRequestWhereInput }
}
