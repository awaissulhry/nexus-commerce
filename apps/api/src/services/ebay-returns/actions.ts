/**
 * The seller's answers to an eBay return: yes, no, "it is here". Behind NEXUS_ENABLE_EBAY_RETURN_ACTIONS (off), see
 * returns/desk/channel-steps.ts. Post-Order API, the same door as the reader (client.ts), the same sign-in (IAF).
 *
 *   POST /post-order/v2/return/{id}/decide            { decision: APPROVE | DECLINE, comments: { content } }
 *   POST /post-order/v2/return/{id}/mark_as_received  no body
 *   POST /post-order/v2/return/{id}/issue_refund      the money of an open return, behind NEXUS_ENABLE_EBAY_RETURN_REFUND (off): while a
 *                                                     return is open on eBay, eBay's help says that the refund of the order is not there
 *
 * Checked on 24 December 2026 with a web search on developer.ebay.com: both calls and the words APPROVE and DECLINE stand in eBay's
 * reference (DecisionEnum, DecideReturnRequest, Mark Return Received). The API is alive (its version 2.10.0 is of autumn 2026).
 * NOT confirmed: an end date for these two calls; the address and the right (scope) of eBay's new Return API that takes their place
 * (approveReturn, declineReturn, recordReturnReceived). Sending a label is switched off on this door since 20 January 2026: it is
 * not here. Never run against a real return yet.
 */
import { ebayAuthService } from '../ebay-auth.service.js'
import { gatewayFetch } from '../gateway/gateway.js'

const RETURNS = 'https://api.ebay.com/post-order/v2/return'
export type ChannelAnswer = { state: 'DONE' | 'REFUSED' | 'NOT_SURE'; words: string | null }
export const ebayReturnRefundOn = (): boolean => process.env.NEXUS_ENABLE_EBAY_RETURN_REFUND === 'true'

async function post(connectionId: string, returnId: string, action: 'decide' | 'mark_as_received' | 'issue_refund', body: object | null, orderId: string | null): Promise<ChannelAnswer> {
  let token: string
  try { token = await ebayAuthService.getValidToken(connectionId) } catch { return { state: 'REFUSED', words: 'The sign-in of the eBay account did not work. Nothing was sent.' } }
  const response = await gatewayFetch({
    channel: 'EBAY', operation: `returns.${action}`, kind: 'action', connectionId, url: `${RETURNS}/${encodeURIComponent(returnId)}/${action}`, method: 'POST',
    headers: { Authorization: `IAF ${token}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : null, auth: 'none', marketHeaders: 'caller',
    // An answer to a buyer never leaves twice by itself.
    maxTransientRetries: 0, max429Retries: 0, idempotent: false, ledger: { triggeredBy: 'manual', ...(orderId ? { orderId } : {}) },
  })
  if (response.ok) return { state: 'DONE', words: null }
  if (response.status >= 500 || response.status === 0) return { state: 'NOT_SURE', words: 'eBay gave no clear answer.' }
  const text = await response.text().catch(() => '')
  const said = /"(?:longMessage|message)"\s*:\s*(?:\{[^}]*"(?:value|content)"\s*:\s*)?"([^"]{3,300})"/.exec(text)?.[1]
  return { state: 'REFUSED', words: said ?? `eBay refused it (HTTP ${response.status}).` }
}
export const ebayApprove = (connectionId: string, returnId: string, orderId: string | null) => post(connectionId, returnId, 'decide', { decision: 'APPROVE' }, orderId)
export const ebayDecline = (connectionId: string, returnId: string, reason: string, orderId: string | null) => post(connectionId, returnId, 'decide', { decision: 'DECLINE', comments: { content: reason.slice(0, 500) } }, orderId)
export const ebayReceived = (connectionId: string, returnId: string, orderId: string | null) => post(connectionId, returnId, 'mark_as_received', null, orderId)
/** The money of a return that is open on eBay, in the money of the order. Not run against a real return yet. */
export const ebayRefundOfReturn = (connectionId: string, returnId: string, money: { cents: number; currency: string }, comment: string, orderId: string | null) => {
  const amount = { value: (money.cents / 100).toFixed(2), currency: money.currency }
  return post(connectionId, returnId, 'issue_refund', { comments: { content: comment }, refundDetail: { itemizedRefundDetail: [{ refundAmount: amount, refundFeeType: 'PURCHASE_PRICE' }], totalAmount: amount } }, orderId)
}
