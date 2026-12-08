/**
 * SAFE-3 (Bulk Operations) — stock sends go first.
 *
 * In BullMQ 5 a job with NO priority is always taken before any prioritized job (the wait list is read first, then the
 * prioritized set), and among prioritized jobs a lower number goes first. A price or a text push gets 10, so every
 * quantity push (none, or 1 for a sale) leaves before it: a 2,000-listing price change no longer holds a sale's stock
 * push back. For every origin: after the commit nothing says a row came from a bulk save, and a single price edit
 * waiting behind a stock push loses nothing.
 *
 * Its own module (no imports) so the many tests that replace `outbound-enqueue.js` with a stand-in still load it.
 */
export const PRICE_CONTENT_JOB_PRIORITY = 10

/** The BullMQ priority of an outbound push of this type (`undefined` = none, taken first). */
export function outboundJobPriority(syncType: string | null | undefined): number | undefined {
  return syncType === 'PRICE_UPDATE' || syncType === 'CONTENT_UPDATE' ? PRICE_CONTENT_JOB_PRIORITY : undefined
}
