/**
 * Every eBay call about a return, in this one file: only READS, through the channel gateway. When eBay's old return
 * door closes, the new one (its Return API) replaces this file and nothing else.
 *
 *   searchEbayReturns   GET /post-order/v2/return/search   all returns of the last 90 days, page by page
 *   getEbayReturn       GET /post-order/v2/return/{id}     one return
 *
 * Sign-in: this API takes an OAuth token with the word `IAF`, not `Bearer` (eBay, "Making a Call": "OAuth – Prefix a
 * valid User access token with the string IAF"; quoted in docs/channel-connections/build/P6.7.md). With `Bearer`
 * eBay refused every read.
 *
 * eBay switched off sending a return label (20 January 2026) and adding a file to a return (2 February 2026) on this
 * door: they are not here and must not come back.
 */
import { ebayAuthService } from '../ebay-auth.service.js'
import { gatewayFetch } from '../gateway/gateway.js'

const RETURNS = 'https://api.ebay.com/post-order/v2/return'
/** eBay's largest page. `offset` counts returns, not pages. */
export const EBAY_PAGE = 200
/** One "from" date answers the 90 days after it. */
export const EBAY_WINDOW_DAYS = 90

type Money = { value?: number | string; currency?: string } | null
type Stamp = string | { value?: string } | null
type Text = string | { content?: string } | null
interface RefundSide { actualRefundAmount?: Money; estimatedRefundAmount?: Money }
interface ReturnedItem { itemId?: string; transactionId?: string; sku?: string; title?: string; quantity?: number; returnQuantity?: number; amount?: Money }

/** What eBay says about a return (its summary). Everything can be missing. */
export interface EbayReturnPayload {
  returnId?: string
  /** eBay's order number (since version 2.5 of this API). */
  orderId?: string
  state?: string
  status?: string
  creationInfo?: { creationDate?: Stamp; type?: string; reason?: string; reasonType?: string; comments?: Text; item?: ReturnedItem }
  returnLineItems?: ReturnedItem[]
  sellerTotalRefund?: RefundSide
  buyerTotalRefund?: RefundSide
  sellerResponseDue?: { activityDue?: string; respondByDate?: Stamp } | null
  lastModifiedDate?: Stamp
}

export class EbayReturnsError extends Error {
  constructor(readonly status: number, body: string) {
    super(`eBay answered ${status} to a returns read: ${body.slice(0, 300)}`)
    this.name = 'EbayReturnsError'
  }
}

async function read<T>(connectionId: string, url: string, operation: string): Promise<T> {
  const token = await ebayAuthService.getValidToken(connectionId)
  const response = await gatewayFetch({
    channel: 'EBAY', operation, kind: 'read', connectionId, url, method: 'GET',
    headers: { Authorization: `IAF ${token}` }, auth: 'none', marketHeaders: 'caller', ledger: { triggeredBy: 'cron' },
  })
  const text = await response.text()
  if (!response.ok) throw new EbayReturnsError(response.status, text)
  return (text ? JSON.parse(text) : {}) as T
}

/** One page of the seller's returns made since `from`, in every state. */
export async function searchEbayReturns(connectionId: string, page: { from: Date; offset: number; limit?: number }): Promise<{ members: EbayReturnPayload[]; total: number | null }> {
  const query = new URLSearchParams({ role: 'SELLER', creation_date_range_from: page.from.toISOString(), limit: String(page.limit ?? EBAY_PAGE), offset: String(page.offset) })
  const body = await read<{ members?: EbayReturnPayload[]; paginationOutput?: { totalEntries?: number } }>(connectionId, `${RETURNS}/search?${query}`, 'returns.search')
  return { members: Array.isArray(body.members) ? body.members : [], total: body.paginationOutput?.totalEntries ?? null }
}

/** One return, as eBay has it now. */
export async function getEbayReturn(connectionId: string, returnId: string): Promise<EbayReturnPayload | null> {
  const body = await read<{ summary?: EbayReturnPayload }>(connectionId, `${RETURNS}/${encodeURIComponent(returnId)}?fieldgroups=SUMMARY`, 'returns.get')
  return body.summary ? { ...body.summary, returnId: body.summary.returnId ?? returnId } : null
}

export const stampOf = (value: Stamp | undefined): Date | null => {
  const at = value ? new Date(typeof value === 'string' ? value : value.value ?? '') : null
  return at && !Number.isNaN(at.getTime()) ? at : null
}
export const textOf = (value: Text | undefined): string | null => (typeof value === 'string' ? value : value?.content)?.trim() || null
export const centsOf = (money: Money | undefined): number | null => {
  const n = Math.round(Number(money?.value) * 100)
  return money?.value != null && Number.isFinite(n) && n > 0 ? n : null
}
