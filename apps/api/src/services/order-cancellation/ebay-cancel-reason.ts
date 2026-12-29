/** eBay's CancelReasonEnum, the values a seller may send. BUYER_CANCEL_OR_ADDRESS_ISSUE is not one of them any more. */
export type ChannelReasonEbay = 'OUT_OF_STOCK_OR_CANNOT_FULFILL' | 'ADDRESS_ISSUES' | 'BUYER_ASKED_CANCEL' | 'ORDER_UNPAID'

/**
 * eBay's word for the reason, or null when the reason names none of them. eBay counts OUT_OF_STOCK as a defect of the
 * shop, so an unknown reason is never sent as that (until 2026-12-24 it was, also for a cancel without any reason).
 */
export function mapReasonToEbay(reason: string | undefined): ChannelReasonEbay | null {
  const r = (reason ?? '').toLowerCase()
  if (/out of stock|not in stock|no stock|inventory|can(no|')t (fulfil|ship|send)/.test(r)) return 'OUT_OF_STOCK_OR_CANNOT_FULFILL'
  if (/unpaid|not paid/.test(r)) return 'ORDER_UNPAID'
  if (r.includes('address')) return 'ADDRESS_ISSUES'
  if (/(buyer|customer)\b.*\b(ask|want|request|cancel|chang)/.test(r)) return 'BUYER_ASKED_CANCEL'
  return null
}

export const EBAY_REASON_NEEDED =
  'eBay needs to know why the order is cancelled: the buyer asked for it, it is out of stock, or the address is wrong. Nothing was cancelled.'
