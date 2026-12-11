/**
 * OX.0 — an order's total, with the "Awaiting payment" guard for orders the channel has not priced yet.
 *
 * Why: Amazon SP-API ListOrders withholds OrderTotal for PENDING orders. Until the order transitions out of Pending, our
 * DB has totalPrice=0. Amazon's own UI shows "Awaiting payment verification" rather than "€0.00" — we mirror that so
 * prior-orders widgets and list rows don't look broken. The money itself is Outbound's ONE money helper (R6).
 */
import { moneyWords } from '../../fulfillment/outbound/_lib/money'

export interface OrderTotalInput {
  totalPrice: number | string | null | undefined
  currencyCode: string | null | undefined
  status: string | null | undefined
}

/** A 0 total on an order the channel has not priced yet (Pending / Awaiting payment). */
export function awaitingPayment(input: OrderTotalInput): boolean {
  const status = String(input.status ?? '').toUpperCase()
  return Number(input.totalPrice ?? 0) === 0 && (status === 'PENDING' || status === 'AWAITING_PAYMENT')
}

/** "€1,347.00", or "Awaiting payment" (never "€0.00" for an order the channel has not priced). */
export function orderTotalString(input: OrderTotalInput): string {
  return awaitingPayment(input) ? 'Awaiting payment' : moneyWords(Number(input.totalPrice ?? 0), input.currencyCode)
}
