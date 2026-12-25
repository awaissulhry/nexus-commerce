import type { Prisma } from '@nexus/factory-db'
import { orderWaitFor } from '../../parties/holds/stops'
import { hasOrderSeries } from '../orders/store'
import type { QUOTE_ORDER_WAITS } from './contract'
import type { Reader } from './store'

/**
 * A yes of the customer that made no order: ONE rule for the quote's own page, its lists and counts, the row on Today and the bell. However the yes
 * came, it makes the version and its quote ACCEPTED, and the order follows at once unless one of these holds it back:
 *
 *   NO_SALES_ORDER_SERIES   the company has no numbers for its orders
 *   ACCOUNT_ON_HOLD         the customer is on hold
 *   PO_NUMBER_REQUIRED      its terms ask for its own order number, and nobody gave one
 *   NOT_MADE                nothing holds it back, and still it is not there (the step after the yes did not finish)
 *
 * An order that was made and cancelled later is an order: nothing waits.
 */
export type QuoteOrderWait = (typeof QUOTE_ORDER_WAITS)[number]

export const ACCEPTED_WITHOUT_ORDER = { status: 'ACCEPTED', versions: { none: { salesOrders: { some: {} } } } } satisfies Prisma.QuoteWhereInput

/** What holds back the order of an accepted quote that has none. */
export async function orderWaitReason(db: Reader, quote: { readonly companyId: string; readonly partyId: string; readonly customerRef: string | null }): Promise<QuoteOrderWait> {
  if (!(await hasOrderSeries(db, quote.companyId))) return 'NO_SALES_ORDER_SERIES'
  return (await orderWaitFor(db, { partyId: quote.partyId, companyId: quote.companyId }, quote.customerRef)) ?? 'NOT_MADE'
}
