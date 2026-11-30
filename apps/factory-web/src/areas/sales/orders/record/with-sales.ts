import { isApiError, issuePath } from '../../../../lib/api/errors'

/**
 * owr-s2-4 step 5 (O16, D11; server owr-s2-1 on-the-order.ts `NOT_ON_ORDER_ISSUE`) — a designer (orders.view.own) who opens an order she
 * is not on: the server answers 403 with ONE issue at `order/notOnIt` — it tells only that the order exists (she is factory staff; no
 * number, no customer, no field). The page then says "This order is with sales." Anyone else keeps today's answer (404: out of reach).
 */
export const NOT_ON_ORDER_ISSUE = 'order/notOnIt'

export const withSalesOf = (error: unknown): boolean => isApiError(error) && error.kind === 'forbidden' && error.issues.some((issue) => issuePath(issue) === NOT_ON_ORDER_ISSUE)
