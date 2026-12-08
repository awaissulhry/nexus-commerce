/**
 * Outbound job priority (SAFE-3b, Bulk Operations) — EVERY job on the outbound-sync queue carries one.
 *
 * BullMQ 5 takes a job with NO priority before any prioritized job (it reads the wait list first, then the prioritized
 * set: `moveToActive` Lua), and among prioritized jobs a lower number first (first in, first out within one number).
 * Phase 4's order lane gave a sale's stock push priority 1 and every other job none, so the sale went BEHIND every other
 * job: slower, not faster. Now no outbound job is without a number:
 *   1   a sale's stock push (an order placed, cancelled or refunded, a return restocked)
 *   2   every other stock push
 *   5   everything else (listing syncs, attributes, status, …)
 *   10  price and text pushes (SAFE-3: a 2,000-listing price change never holds a stock push back)
 * A retry keeps the number of its sync type. A job that waits for its account's slot keeps its number too
 * (`moveToDelayed` only sets the delay).
 *
 * `NEXUS_OUTBOUND_PRIORITY=0` (ops escape hatch; default on): no job gets a number, so the queue is first in, first out.
 * It turns off the whole table, SAFE-3's 10 included (before SAFE-3b it turned off only the sale's 1).
 *
 * No imports: the many tests that replace `outbound-enqueue.js` with a stand-in still load it.
 */

/** A deliberate SUBSET of stock-movement's broader ORDER_DRIVEN_REASONS (the delay 0 set): only true sales and customer events. */
const ORDER_DRIVEN = new Set(['ORDER_PLACED', 'ORDER_CANCELLED', 'ORDER_REFUNDED', 'RETURN_RESTOCKED'])

export const OUTBOUND_JOB_PRIORITY = { saleStock: 1, stock: 2, other: 5, priceOrText: 10 } as const

/** The priority of an outbound job: its sync type, and for a stock push the reason it moved (`undefined` = the switch is off). */
export function outboundJobPriority(syncType: string | null | undefined, reason?: string | null): number | undefined {
  if (process.env.NEXUS_OUTBOUND_PRIORITY === '0') return undefined
  if (syncType === 'QUANTITY_UPDATE') return reason && ORDER_DRIVEN.has(reason) ? OUTBOUND_JOB_PRIORITY.saleStock : OUTBOUND_JOB_PRIORITY.stock
  if (syncType === 'PRICE_UPDATE' || syncType === 'CONTENT_UPDATE') return OUTBOUND_JOB_PRIORITY.priceOrText
  return OUTBOUND_JOB_PRIORITY.other
}

/** An outbound job's options with its priority. Every outbound job add goes through this (`sync-job-priority.vitest.test.ts` scans for it). */
export function withOutboundPriority<T extends object>(opts: T, syncType: string | null | undefined, reason?: string | null): T & { priority?: number } {
  const priority = outboundJobPriority(syncType, reason)
  return priority === undefined ? opts : { ...opts, priority }
}
