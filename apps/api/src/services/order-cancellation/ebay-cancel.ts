/**
 * The seller's cancel on eBay: the Post-Order API (POST /post-order/v2/cancellation). eBay's Fulfillment API, which Nexus
 * called until 2026-12-24, has no cancel at all. The steps, the claim and the words are the same for every channel
 * (cancel-ask.ts); here only what is eBay's own:
 *
 *   - The order is read first: the old order number (`legacyOrderId`), paid or not and when, and whether it is cancelled or
 *     asked to be already.
 *   - The BUYER asked for it on eBay and waits for the shop: their request is approved. A second one is never made.
 *   - The call goes through the gateway: signed (eBay wants it from sellers in the EU and the UK), and never repeated.
 *   - eBay answers with a number only. What became of it is read with that number: only a CLOSED cancel is a cancel.
 *
 * Sign-in: `IAF`, not `Bearer`, as for returns (services/ebay-returns/client.ts). Switch: channel-cancel.ts.
 */
import { ebayAuthService } from '../ebay-auth.service.js'
import { fetchEbayOrderById } from '../ebay-orders.service.js'
import { gatewayFetch } from '../gateway/gateway.js'
import { askedAnswer, NotAsked, refusedAnswer, type CancelDoor } from './cancel-ask.js'
import type { CancelAnswer } from './cancel-tries.js'
import type { ChannelReasonEbay } from './ebay-cancel-reason.js'

const CANCELLATION = 'https://api.ebay.com/post-order/v2/cancellation'
/** eBay closes a cancel a moment after it took it: looked at three times, then it is "not done yet". */
export const __test = { waits: [0, 1_500, 3_000] }
const NAME = 'eBay'
const asked = (cancelId: string | null): CancelAnswer => askedAnswer(NAME, cancelId)

type Dict = Record<string, unknown>
const dict = (value: unknown): Dict => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Dict) : {})
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : typeof value === 'number' ? String(value) : null)
const parse = (raw: string): Dict => { try { return dict(JSON.parse(raw)) } catch { return {} } }

/** eBay's own words in an error of this API; its pages show more than one shape. */
function wordsOf(body: Dict): string | null {
  const error = dict([...list(body.error), ...list(body.errors)][0])
  return text(dict(error.longMessage).value) ?? text(error.longMessage) ?? text(dict(list(error.message)[0]).value) ?? text(error.message) ?? text(dict(error.shortMessage).value)
}
function notEligible(body: Dict): string | null {
  const whole = dict(body.orderEligibilityResult)
  const items = list(body.itemEligibilityResult).map(dict)
  if (whole.eligible !== false && !items.some((item) => item.eligible === false)) return null
  const reasons = [whole, ...items].flatMap((part) => list(part.failureReason)).flatMap((reason) => text(reason) ?? [])
  return [...new Set(reasons)].join(', ') || 'this order cannot be cancelled'
}

interface OrderOnEbay { legacyOrderId: string; paid: boolean; paidAt: string | null; cancel: 'NONE' | 'BUYER_ASKS' | 'ASKED' | 'CANCELLED'; cancelId: string | null }
/** eBay's order as it is now (Fulfillment API). Throws when it cannot be read. */
async function readOrder(connectionId: string, ebayOrderId: string): Promise<OrderOnEbay> {
  const order = dict(await fetchEbayOrderById(connectionId, ebayOrderId))
  const cancel = dict(order.cancelStatus)
  const state = (text(cancel.cancelState) ?? '').toUpperCase()
  const requests = list(cancel.cancelRequests).map(dict)
  // The buyer's own request that waits for the shop's yes.
  const buyers = requests.find((r) => /^BUYER$/i.test(text(r.cancelInitiator) ?? '') && /^REQUESTED$/i.test(text(r.cancelRequestState) ?? '') && text(r.cancelRequestId))
  const paidAt = list(dict(order.paymentSummary).payments).flatMap((payment) => text(dict(payment).paymentDate) ?? [])[0] ?? null
  return {
    legacyOrderId: text(order.legacyOrderId) ?? text(order.orderId) ?? ebayOrderId, paid: /^(PAID|PARTIALLY_REFUNDED)$/i.test(text(order.orderPaymentStatus) ?? ''), paidAt,
    cancel: /^CANCELL?ED$/.test(state) ? 'CANCELLED' : state === 'IN_PROGRESS' ? (buyers ? 'BUYER_ASKS' : 'ASKED') : 'NONE',
    cancelId: text((buyers ?? dict(requests[0])).cancelRequestId),
  }
}

async function call(connectionId: string, request: { method: 'GET' | 'POST'; url: string; operation: string; body?: string; orderId: string }): Promise<Response> {
  const token = await ebayAuthService.getValidToken(connectionId).catch(() => { throw new NotAsked('the sign-in of the eBay account did not work') })
  return gatewayFetch({
    channel: 'EBAY', operation: request.operation, kind: request.method === 'GET' ? 'read' : 'action', connectionId, url: request.url, method: request.method,
    headers: { Authorization: `IAF ${token}`, Accept: 'application/json', ...(request.body ? { 'Content-Type': 'application/json' } : {}) }, body: request.body ?? null, auth: 'none', marketHeaders: 'caller',
    // A second cancel of the same order must never leave by itself.
    ...(request.method === 'POST' ? { maxTransientRetries: 0, max429Retries: 0, idempotent: false } : {}),
    ledger: { triggeredBy: 'manual', orderId: request.orderId },
  })
}

/** What became of a cancel eBay took. Anything but a clear "closed" is "not done yet". */
async function readCancel(connectionId: string, cancelId: string, orderId: string): Promise<CancelAnswer> {
  try {
    const answer = await call(connectionId, { method: 'GET', url: `${CANCELLATION}/${encodeURIComponent(cancelId)}`, operation: 'cancellation.get', orderId })
    if (!answer.ok) return asked(cancelId)
    const body = parse(await answer.text())
    const detail = body.cancelDetail ? dict(body.cancelDetail) : body
    const [state, status] = [(text(detail.cancelState) ?? '').toUpperCase(), (text(detail.cancelStatus) ?? '').toUpperCase()]
    if (state === 'CLOSED' && status.startsWith('CANCEL_CLOSED')) return { state: 'CANCELLED', ref: cancelId, words: null }
    if (status === 'CANCEL_REJECTED' || status === 'INVALID') return refusedAnswer(`eBay closed the cancel without cancelling the order (${status})`, cancelId)
    return asked(cancelId)
  } catch { return asked(cancelId) }
}

/** eBay for one order. */
export function ebayDoor(input: { orderId: string; ebayOrderId: string; reason: ChannelReasonEbay | null; connectionId: string }): CancelDoor {
  const { orderId, ebayOrderId, reason, connectionId } = input
  let order: OrderOnEbay | null = null
  return {
    channel: 'EBAY', name: NAME, channelReason: reason, waits: __test.waits,
    async read() {
      order = await readOrder(connectionId, ebayOrderId)
      return order.cancel === 'CANCELLED' || order.cancel === 'ASKED' ? { state: order.cancel, ref: order.cancelId } : { state: 'OPEN' }
    },
    async ask() {
      const approve = order!.cancel === 'BUYER_ASKS'
      if (!approve && !reason) return { no: 'eBay needs to know why the order is cancelled' }
      const body = approve ? undefined : JSON.stringify({ legacyOrderId: order!.legacyOrderId, cancelReason: reason, buyerPaid: order!.paid, ...(order!.paid && order!.paidAt ? { buyerPaidDate: { value: order!.paidAt } } : {}) })
      const answer = await call(connectionId, approve
        ? { method: 'POST', url: `${CANCELLATION}/${encodeURIComponent(order!.cancelId!)}/approve`, operation: 'cancellation.approve', orderId }
        : { method: 'POST', url: CANCELLATION, operation: 'cancellation.create', body, orderId })
      const said = parse(await answer.text().catch(() => ''))
      if (answer.status >= 500) throw new Error(`HTTP ${answer.status}`)
      const no = !answer.ok ? wordsOf(said) ?? `HTTP ${answer.status}` : approve ? null : notEligible(said)
      // eBay answers an approval without a word: the number is the one of the buyer's request.
      const cancelId = !answer.ok ? null : approve ? order!.cancelId : text(said.cancelId)
      if (cancelId) return { ref: cancelId }
      if (no) return { no: `eBay refused the cancel: ${no}` }
      throw new Error('eBay gave neither a number nor a reason')
    },
    look: (ref) => readCancel(connectionId, ref, orderId),
  }
}
