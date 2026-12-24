/**
 * What the channel itself says it has paid back on an order — read only, through the channel gateway.
 *
 * "No answer" is not "failed": a refund that got no clear answer may have been paid. Before Nexus sends such a refund
 * again it reads the order here and looks for it (`findRefund`). Found = it was paid, nothing is sent.
 *
 *   eBay     GET /sell/fulfillment/v1/order/{orderId} → paymentSummary.refunds[] (the whole order) and
 *            lineItems[].refunds[] (one line). eBay books a refund some time after it accepts it (its answer says
 *            PENDING), so "not there" is believed only NOT_THERE_YET_MINUTES after the try.
 *   Shopify  the order's refunds, by the read-only Admin client.
 */
import prisma from '../../db.js'
import { tryResolveConnection } from '../connection-resolver.service.js'

/** So long after a try "the channel does not show it" can still mean "not yet". */
export const NOT_THERE_YET_MINUTES = 15

export interface SeenRefund {
  refundId: string | null
  amountCents: number
  currency: string | null
  at: Date | null
}
export type ChannelRefundRead =
  | { ok: true; refunds: SeenRefund[]; refundedCents: number }
  | { ok: false; reason: string }

const cents = (value: unknown): number => {
  const n = Math.round(Math.abs(Number(value)) * 100)
  return Number.isFinite(n) ? n : 0
}
const dateOf = (value: unknown): Date | null => {
  const at = typeof value === 'string' ? new Date(value) : null
  return at && !Number.isNaN(at.getTime()) ? at : null
}
const sum = (list: SeenRefund[]) => list.reduce((n, r) => n + r.amountCents, 0)

/** The refunds in an eBay order answer. A refund eBay marks FAILED moved no money and is left out. */
export function ebayOrderRefunds(order: unknown): { refunds: SeenRefund[]; refundedCents: number } {
  const body = (order ?? {}) as { paymentSummary?: { refunds?: unknown[] }; lineItems?: Array<{ refunds?: unknown[] }> }
  const read = (rows: unknown[] | undefined): SeenRefund[] => (Array.isArray(rows) ? rows : [])
    .map((row) => row as { refundId?: unknown; refundDate?: unknown; refundStatus?: unknown; amount?: { value?: unknown; currency?: unknown } })
    .filter((row) => !/FAIL/i.test(String(row.refundStatus ?? '')))
    .map((row) => ({ refundId: row.refundId ? String(row.refundId) : null, amountCents: cents(row.amount?.value), currency: typeof row.amount?.currency === 'string' ? row.amount.currency : null, at: dateOf(row.refundDate) }))
    .filter((row) => row.amountCents > 0)
  const whole = read(body.paymentSummary?.refunds)
  const lines = (Array.isArray(body.lineItems) ? body.lineItems : []).flatMap((line) => read(line.refunds))
  const known = new Set(whole.map((r) => r.refundId).filter(Boolean))
  // The same money can stand in both places: the larger of the two sums, never both together.
  return { refunds: [...whole, ...lines.filter((r) => !r.refundId || !known.has(r.refundId))], refundedCents: Math.max(sum(whole), sum(lines)) }
}

async function readEbay(order: { id: string; channelOrderId: string }): Promise<ChannelRefundRead> {
  const connection = await tryResolveConnection({ orderId: order.id })
  if (!connection) return { ok: false, reason: 'no connected eBay account for this order' }
  const { fetchEbayOrderById } = await import('../ebay-orders.service.js')
  try {
    return { ok: true, ...ebayOrderRefunds(await fetchEbayOrderById(connection.id, order.channelOrderId)) }
  } catch (err) {
    return { ok: false, reason: (err as { reason?: string })?.reason ?? (err instanceof Error ? err.message : String(err)) }
  }
}

const SHOPIFY_REFUNDS = `query NexusOrderRefunds($id: ID!) { order(id: $id) { id refunds(first: 50) { id legacyResourceId createdAt totalRefundedSet { shopMoney { amount currencyCode } } } } }`

async function readShopify(order: { id: string; channelOrderId: string }): Promise<ChannelRefundRead> {
  try {
    const { shopifyOrderAccount } = await import('../shopify/order-actions.service.js')
    const { shopifyAdminReader } = await import('../shopify/admin-client.js')
    const { read } = await shopifyAdminReader(await shopifyOrderAccount({ orderId: order.id }))
    const id = order.channelOrderId.startsWith('gid://') ? order.channelOrderId : `gid://shopify/Order/${order.channelOrderId}`
    const { data, errors } = await read<{ order: { refunds: Array<{ id: string; createdAt: string; totalRefundedSet: { shopMoney: { amount: string; currencyCode: string } } }> } | null }>(SHOPIFY_REFUNDS, { id })
    if (errors.length || !data?.order) return { ok: false, reason: errors[0]?.message ?? 'Shopify does not know this order' }
    const refunds = (data.order.refunds ?? []).map((r) => ({ refundId: r.id, amountCents: cents(r.totalRefundedSet?.shopMoney?.amount), currency: r.totalRefundedSet?.shopMoney?.currencyCode ?? null, at: dateOf(r.createdAt) })).filter((r) => r.amountCents > 0)
    return { ok: true, refunds, refundedCents: sum(refunds) }
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) }
  }
}

/** The refunds the channel shows on this order. Never throws: not readable is an answer of its own. */
export async function readChannelRefunds(orderId: string): Promise<ChannelRefundRead> {
  const order = await prisma.order.findFirst({ where: { id: orderId }, select: { id: true, channel: true, channelOrderId: true } })
  if (!order?.channelOrderId) return { ok: false, reason: 'the return has no order number of the channel' }
  if (order.channel === 'EBAY') return readEbay(order)
  if (order.channel === 'SHOPIFY') return readShopify(order)
  return { ok: false, reason: `Nexus cannot read refunds on ${order.channel}` }
}

const sameId = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.split('/').pop() === b.split('/').pop()

/**
 * The refund of one try among those the channel shows: the same amount and currency, not older than the try, and not a
 * refund Nexus already knows. The oldest one that fits.
 */
export function findRefund(refunds: SeenRefund[], wanted: { amountCents: number; currency: string; sentAt: Date; knownIds: Array<string | null> }): SeenRefund | null {
  const from = wanted.sentAt.getTime() - 10 * 60_000 // the two clocks may differ a little
  return refunds
    .filter((r) => r.amountCents === wanted.amountCents && (!r.currency || r.currency === wanted.currency))
    .filter((r) => !r.at || r.at.getTime() >= from)
    .filter((r) => !wanted.knownIds.some((id) => sameId(id, r.refundId)))
    .sort((a, b) => (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0))[0] ?? null
}
