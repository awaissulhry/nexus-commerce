import { customerNumberOf, type CustomerNumber } from '@nexus/factory-domain/sales/customer-numbers'

/**
 * owr-s2-22 (design prototype core.js:352 `portalNo`; lead 14, 2026-11-30): a portal order request's "Your order n" — the ONE rule of
 * every read (the request's record and list, the customer's order log). Pure.
 *
 *   DRAFT         none (D7: no number on a draft — even a draft taken back, which keeps its number in the database and shows it again
 *                 once it is sent again)
 *   an order      once it became an order, the order's own number: the same n by the database's ONE series per customer (the order
 *                 made at Confirm keeps its request's number) — the order's wins, so one order never reads two numbers
 *   otherwise     its own, given by the database at its first Send (SENT, REFUSED, WITHDRAWN, ACCEPTED as a quote)
 *
 * Null for a request sent before the number existed and never numbered. Never an office series (the portal series wall), never another
 * customer's (the series is per tenant, company and customer, so it tells nothing of the others).
 */
export function requestYourNumber(row: { readonly status: string; readonly customerSeq: number | null }, orderSeq?: number | null): CustomerNumber | null {
  if (row.status === 'DRAFT') return null
  return customerNumberOf('ORDER', orderSeq ?? row.customerSeq)
}
