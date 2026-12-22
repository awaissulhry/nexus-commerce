import { ORDERS_VIEW, ORDERS_VIEW_OWN } from '@nexus/factory-domain/sales/orders/permissions'

/**
 * The designer's wall, as the pages read it (the server decides: factory-domain threads/designer/contact): a factory designer is an office
 * person who sees the orders they are on (orders.view.own) and not every order (orders.view). Nothing they do reaches a customer unless
 * the office lets them write to it: the conversation's own read says so (`contact`).
 */
export function isDesigner(permissions: Iterable<string>): boolean {
  const held = new Set(permissions)
  return held.has(ORDERS_VIEW_OWN) && !held.has(ORDERS_VIEW)
}
