import { isApiError, issuePath } from '../../../../lib/api/errors'

/**
 * owr-s2-4 step 5 (O16, D11; server owr-s2-1 on-the-order.ts `NOT_ON_ORDER_ISSUE`) — a designer (orders.view.own) who opens an order she
 * is not on: the server answers 403 with ONE issue at `order/notOnIt` — it tells only that the order exists (she is factory staff; no
 * number, no customer, no field). The page then says "This order is with sales." Anyone else keeps today's answer (404: out of reach).
 */
export const NOT_ON_ORDER_ISSUE = 'order/notOnIt'

export const withSalesOf = (error: unknown): boolean => isApiError(error) && error.kind === 'forbidden' && error.issues.some((issue) => issuePath(issue) === NOT_ON_ORDER_ISSUE)

/**
 * owr-s2-36 step 1 (look round 6, S2-18 BUG; D11 / O16) — the Draft / Sent page's answer when its draft read fails. The draft read
 * (GET /sales/order-requests/:id/draft, `officeDraftReader`) keeps assertSees' 404 for every caller out of reach, so the page cannot
 * tell "not yours" from "does not exist" by it. The sales ORDER page decides by its own page read (GET /sales/orders/:id →
 * assertSeesPage: 403 `order/notOnIt`); the Draft / Sent page asks the SAME way: its band read (GET /sales/orders/requests/:id/band
 * → assertSeesPage) — the server's ONE page answer, existence only, no field of the order. Its 403 `order/notOnIt` draws "This order
 * is with sales."; any other answer keeps "missing". No server change: a customer out of reach still reads 404 on both.
 *
 * FR-10 (fix round 2026-12-21, R2 #2): the draft read now answers as the page reads (officeDraftReader `page`: assertSeesPage), so a
 * designer not on the order gets its 403 `order/notOnIt` at once and the band is never asked. The band read stays for a 404 only (an
 * older API, a race); a customer out of reach still reads 404 on both (the brand wall).
 */
export async function draftLoadOf(error: unknown, askPage: () => Promise<unknown>): Promise<'withSales' | 'missing' | 'error'> {
  if (withSalesOf(error)) return 'withSales'
  if (!(isApiError(error) && error.kind === 'not_found')) return 'error'
  try {
    await askPage()
    return 'missing'
  } catch (pageError) {
    return withSalesOf(pageError) ? 'withSales' : 'missing'
  }
}
