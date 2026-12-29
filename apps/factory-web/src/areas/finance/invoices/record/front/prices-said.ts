import type { ApiClient } from '../../../../../lib/api/client'
import { orWithout } from '../../../../../lib/api/unread'
import { readPriceCheck, type PriceCheck } from '../../../../sales/orders/price-check/api'

/**
 * What the customer says the goods cost, of EVERY order this invoice bills: a collective invoice holds several, and one that says another price is
 * enough. One order that could not be asked is UNREAD: nobody agreed. An order this person may not see is left out.
 */
export async function pricesSaid(api: ApiClient, orderIds: readonly string[]): Promise<readonly PriceCheck[] | 'UNREAD'> {
  try {
    return (await Promise.all(orderIds.map((orderId) => orWithout(readPriceCheck(api, orderId), null)))).filter((check) => check !== null)
  } catch {
    return 'UNREAD'
  }
}
