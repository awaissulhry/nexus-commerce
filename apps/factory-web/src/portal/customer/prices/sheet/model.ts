import type { PriceOrder } from '../../../../lib/prices-sheet/schema'
import { requestHref } from '../../requests/model'

/**
 * owr-s4-4 step 4.2 — Orders › Prices' rules, pure. Who opens it is the agreed prices page's rule (portal.salesOrders.view AND a role that
 * sees prices; unknown until My access is read: wait, read nothing) — `portalDoorOf` in ../agreed/model. Here: who takes the factory price
 * (the answer right, lead 68 answer 1: portal.salesOrders.ask + the price grain), where each order opens, the address's tab.
 */

/** "Take the factory price" (the bulk and the window): the answer right; the price grain is the page's own gate. */
export const mayTakeOf = (permissions: readonly string[]): boolean => permissions.includes('portal.salesOrders.ask')

/** Where an order opens: a draft in New order, a sent order on its request page, an order on its own page. */
export function portalOrderHref(prefix: string, order: Pick<PriceOrder, 'kind' | 'id'>): string {
  if (order.kind === 'DRAFT') return `${prefix}/orders/new?draft=${encodeURIComponent(order.id)}`
  if (order.kind === 'SENT') return requestHref(prefix, order.id)
  return `${prefix}/orders/${encodeURIComponent(order.id)}?tab=overview`
}

/** The ghost button "Agreed prices 2027" (owr-s4-3's page in the same portal). */
export const AGREED_PATH = '/agreed-prices'
