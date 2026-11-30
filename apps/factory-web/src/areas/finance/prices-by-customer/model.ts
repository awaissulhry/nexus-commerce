import type { PriceOrder, PricesRead } from '../../../lib/prices-sheet/schema'
import type { CustomerChoice } from '../../../lib/agreed-grid/view/CustomerChips'

/**
 * owr-s4-4 step 4.3 — Finance › Prices by customer's rules, pure. Who opens it is Agreed prices' rule (the price right = pricelists.view
 * AND the price grain; Sam of Sales and Dina get the shut page and no read; typing needs pricelists.manage): `officeDoorOf` in
 * ../agreed-prices/model. Here: the customer chips (the customers of the unfiltered read), where each order opens, the note's door.
 */

/** The chips: each customer with a line on the sheet, once, by name. */
export function customersOf(read: Pick<PricesRead, 'orders'>): CustomerChoice[] {
  const seen = new Map<string, CustomerChoice>()
  for (const order of read.orders) if (order.customer && !seen.has(order.customer.id)) seen.set(order.customer.id, { id: order.customer.id, name: order.customer.name })
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/** Where an order opens in the office: an order its own page; a draft or a sent order the request in Incoming. */
export function officeOrderHref(prefix: string, order: Pick<PriceOrder, 'kind' | 'id'>): string {
  return order.kind === 'ORDER' ? `${prefix}/sales/orders/${encodeURIComponent(order.id)}` : `${prefix}/sales/incoming/${encodeURIComponent(order.id)}`
}

/** The ghost button "Agreed prices 2027" (owr-s4-3's page under the same company). */
export const AGREED_PATH = '/finance/agreed-prices'
