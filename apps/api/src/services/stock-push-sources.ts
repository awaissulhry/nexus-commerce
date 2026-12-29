/**
 * Who asked for a stock number to go out, where the sender must know it (`payload.source` of a QUANTITY_UPDATE row).
 *
 * An eBay item of the shared stock gets its quantity from the shared stock, so an ordinary row of its listing sends none. A
 * number a PERSON asked for goes out all the same, or the page would say "queued" and nothing would arrive. One number per
 * SKU: `listing-send-again.service.ts` queues it only when the shared stock would send the very same one.
 */
export const SEND_AGAIN_SOURCE = 'SYNC_LOGS_SEND_AGAIN'
export const STOCK_PUSH_NOW_SOURCE = 'STOCK_PUSH_NOW'
export const PERSON_STOCK_SOURCES: ReadonlySet<string> = new Set([SEND_AGAIN_SOURCE, STOCK_PUSH_NOW_SOURCE])
