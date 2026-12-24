/**
 * The seller's cancel on eBay: the Post-Order API (POST /post-order/v2/cancellation). eBay's Fulfillment API, which Nexus
 * called until 2026-12-24, has no cancel at all.
 *
 *   1. The order is read on eBay: the old order number (`legacyOrderId`), paid or not and when, and whether it is cancelled
 *      or asked to be already. Then nothing is asked.
 *   2. One claim per order (an audit row, written under the order's lock): of two presses one asks. A claim is free again
 *      only after an answer that surely means "no".
 *   3. The call, through the gateway: signed (eBay wants it from sellers in the EU and the UK), and never repeated.
 *   4. eBay answers with a number only. What became of it is read with that number: only a CLOSED cancel is a cancel.
 *
 * CANCELLED — done.   REFUSED — surely not, or never asked.   ASKED — eBay has it, not done yet.   NOT_SURE — nobody knows:
 * a person looks on eBay, and Nexus never asks a second time.
 *
 * Sign-in: `IAF`, not `Bearer`, as for returns (services/ebay-returns/client.ts). Switch: channel-cancel.ts.
 */
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { ebayAuthService } from '../ebay-auth.service.js'
import { fetchEbayOrderById } from '../ebay-orders.service.js'
import { gatewayFetch, GatewayRefusal } from '../gateway/gateway.js'
import type { ChannelReasonEbay } from './ebay-cancel-reason.js'

const CANCELLATION = 'https://api.ebay.com/post-order/v2/cancellation'
/** eBay closes a cancel a moment after it took it: looked at three times, then it is "not done yet". */
export const __test = { waits: [1_500, 3_000] }

export type EbayCancelState = 'CANCELLED' | 'REFUSED' | 'ASKED' | 'NOT_SURE'
export interface EbayCancelAnswer { state: EbayCancelState; cancelId: string | null; words: string | null }

const NOT_SURE = 'Not sure: eBay gave no clear answer to the cancel. Look at the order on eBay first. Nexus changed nothing, and it does not ask eBay a second time.'
const ASKED = 'eBay has the cancel, but it is not done yet. Nexus changes nothing until eBay says that the order is cancelled. Do not ship it. Press again later to look.'
const asked = (cancelId: string | null): EbayCancelAnswer => ({ state: 'ASKED', cancelId, words: ASKED })
const notSure = (): EbayCancelAnswer => ({ state: 'NOT_SURE', cancelId: null, words: NOT_SURE })
const refused = (words: string): EbayCancelAnswer => ({ state: 'REFUSED', cancelId: null, words: `${words.trim().replace(/[.\s]+$/, '')}. Nothing was cancelled.` })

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

interface OrderOnEbay { legacyOrderId: string; paid: boolean; paidAt: string | null; cancel: 'NONE' | 'ASKED' | 'CANCELLED'; cancelId: string | null }
/** eBay's order as it is now (Fulfillment API). Throws when it cannot be read. */
async function readOrder(connectionId: string, ebayOrderId: string): Promise<OrderOnEbay> {
  const order = dict(await fetchEbayOrderById(connectionId, ebayOrderId))
  const cancel = dict(order.cancelStatus)
  const state = (text(cancel.cancelState) ?? '').toUpperCase()
  const paidAt = list(dict(order.paymentSummary).payments).flatMap((payment) => text(dict(payment).paymentDate) ?? [])[0] ?? null
  return {
    legacyOrderId: text(order.legacyOrderId) ?? text(order.orderId) ?? ebayOrderId, paid: /^(PAID|PARTIALLY_REFUNDED)$/i.test(text(order.orderPaymentStatus) ?? ''), paidAt,
    cancel: /^CANCELL?ED$/.test(state) ? 'CANCELLED' : state === 'IN_PROGRESS' ? 'ASKED' : 'NONE',
    cancelId: text(dict(list(cancel.cancelRequests)[0]).cancelRequestId),
  }
}

async function call(connectionId: string, request: { method: 'GET' | 'POST'; url: string; operation: string; body?: string; orderId: string }): Promise<Response> {
  const token = await ebayAuthService.getValidToken(connectionId)
  return gatewayFetch({
    channel: 'EBAY', operation: request.operation, kind: request.method === 'GET' ? 'read' : 'action', connectionId, url: request.url, method: request.method,
    headers: { Authorization: `IAF ${token}`, Accept: 'application/json', ...(request.body ? { 'Content-Type': 'application/json' } : {}) }, body: request.body ?? null, auth: 'none', marketHeaders: 'caller',
    // A second cancel of the same order must never leave by itself.
    ...(request.method === 'POST' ? { maxTransientRetries: 0, max429Retries: 0, idempotent: false } : {}),
    ledger: { triggeredBy: 'manual', orderId: request.orderId },
  })
}

/** What became of a cancel eBay took. Anything but a clear "closed" is "not done yet". */
async function readCancel(connectionId: string, cancelId: string, orderId: string): Promise<EbayCancelAnswer> {
  try {
    const answer = await call(connectionId, { method: 'GET', url: `${CANCELLATION}/${encodeURIComponent(cancelId)}`, operation: 'cancellation.get', orderId })
    if (!answer.ok) return asked(cancelId)
    const body = parse(await answer.text())
    const detail = body.cancelDetail ? dict(body.cancelDetail) : body
    const [state, status] = [(text(detail.cancelState) ?? '').toUpperCase(), (text(detail.cancelStatus) ?? '').toUpperCase()]
    if (state === 'CLOSED' && status.startsWith('CANCEL_CLOSED')) return { state: 'CANCELLED', cancelId, words: null }
    if (status === 'CANCEL_REJECTED' || status === 'INVALID') return refused(`eBay closed the cancel without cancelling the order (${status})`)
    return asked(cancelId)
  } catch { return asked(cancelId) }
}
async function settled(connectionId: string, cancelId: string, orderId: string): Promise<EbayCancelAnswer> {
  let answer = await readCancel(connectionId, cancelId, orderId)
  for (const wait of __test.waits) {
    if (answer.state !== 'ASKED') break
    await new Promise((done) => setTimeout(done, wait))
    answer = await readCancel(connectionId, cancelId, orderId)
  }
  return answer
}

// ── Asked once ──────────────────────────────────────────────────────

const TRAIL = { asked: 'ebay-cancel.asked', number: 'ebay-cancel.number', free: 'ebay-cancel.refused' } as const
const note = (orderId: string, action: string, metadata: Dict) => ({ data: { entityType: 'Order', entityId: orderId, action, metadata: metadata as never } })

/** Null = this press may ask eBay now; else what an earlier press left behind (`cancelId` when eBay took it). */
async function claim(orderId: string, reason: string): Promise<{ cancelId: string | null } | null> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`
    const last = await tx.auditLog.findFirst({ where: { entityType: 'Order', entityId: orderId, action: { in: Object.values(TRAIL) } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { action: true, metadata: true } })
    if (last && last.action !== TRAIL.free) return { cancelId: text(dict(last.metadata).cancelId) }
    await tx.auditLog.create(note(orderId, TRAIL.asked, { reason }))
    return null
  })
}

/** Cancels one order on eBay, or says exactly what is known. Never throws. */
export async function cancelEbayOrder(input: { orderId: string; ebayOrderId: string; reason: ChannelReasonEbay; connectionId: string }): Promise<EbayCancelAnswer> {
  const { orderId, ebayOrderId, reason, connectionId } = input
  let order: OrderOnEbay
  try {
    order = await readOrder(connectionId, ebayOrderId)
  } catch { return refused('The order could not be read on eBay, so eBay was not asked to cancel it. Try again in a moment') }
  if (order.cancel === 'CANCELLED') return { state: 'CANCELLED', cancelId: order.cancelId, words: null }
  if (order.cancel === 'ASKED') return asked(order.cancelId)

  const before = await claim(orderId, reason)
  if (before) return before.cancelId ? readCancel(connectionId, before.cancelId, orderId) : notSure()

  // From here on a fault means "nobody knows", unless eBay or the gateway said a clear no.
  try {
    const body = JSON.stringify({ legacyOrderId: order.legacyOrderId, cancelReason: reason, buyerPaid: order.paid, ...(order.paid && order.paidAt ? { buyerPaidDate: { value: order.paidAt } } : {}) })
    const answer = await call(connectionId, { method: 'POST', url: CANCELLATION, operation: 'cancellation.create', body, orderId })
    const said = parse(await answer.text().catch(() => ''))
    if (answer.status >= 500) return notSure()
    const no = !answer.ok ? wordsOf(said) ?? `HTTP ${answer.status}` : notEligible(said)
    const cancelId = answer.ok ? text(said.cancelId) : null
    if (cancelId) {
      await prisma.auditLog.create(note(orderId, TRAIL.number, { cancelId }))
      return await settled(connectionId, cancelId, orderId)
    }
    if (!no) return notSure()
    await prisma.auditLog.create(note(orderId, TRAIL.free, { words: no.slice(0, 300) }))
    return refused(`eBay refused the cancel: ${no}`)
  } catch (error) {
    if (error instanceof GatewayRefusal) {
      // Nothing left this server.
      await prisma.auditLog.create(note(orderId, TRAIL.free, { words: error.message.slice(0, 300) }))
      return refused(`eBay was not asked: ${error.message}`)
    }
    logger.warn('orders: eBay gave no clear answer to a cancel', { orderId, kind: error instanceof Error ? error.name : 'unknown' })
    return notSure()
  }
}
