/** What can still be refunded on an order: one rule for the refund, its preview, the retry and Claude's tool. */
import prisma from '../../db.js'
import { MONEY_ITEM_SELECT, MONEY_ORDER_SELECT, paidOf, type MoneyOrder } from '../orders/line-money.js'

/**
 * Refund rows that hold money: in progress, waiting to be paid, sent without a clear answer, or done. A refund that
 * failed with a clear no holds none. (NOT_IMPLEMENTED: "to be paid on Etsy" of rows written before 24 December 2026.)
 */
export const ACTIVE_REFUND_STATUSES = ['PENDING', 'POSTED', 'MANUAL_REQUIRED', 'UNKNOWN', 'NOT_IMPLEMENTED'] as const

export interface Refundable {
  orderId: string
  channelOrderId: string
  currencyCode: string
  paidCents: number
  refundedCents: number
  leftCents: number
}

/**
 * What the buyer paid for this order at most, in cents. The channel's total; when it sent none, its lines at their full price
 * (orders/line-money.ts). Neither: 0, so nothing can be refunded, and the refusal says that the total is missing.
 */
export function paidOnOrder(order: MoneyOrder & { totalPrice: unknown }): number {
  const total = Math.round(Number(order.totalPrice ?? 0) * 100)
  return total > 0 ? total : Math.max(0, paidOf(order).total)
}

type RefundReader = Pick<typeof prisma, 'order' | 'refund' | 'financialTransaction'>

/**
 * What the order paid, less what went back: the larger of Nexus's own refunds of all its returns and what the channel
 * shows (its money records, and `seenAtChannelCents` when the channel was just asked). The two are not added: the
 * refund Nexus made is in the channel's figure too. Null: no such order.
 * `db` is the transaction that holds the order's row lock when the answer decides a refund (issue-refund.service.ts).
 */
export async function refundableOn(orderId: string, db: RefundReader = prisma, seenAtChannelCents = 0): Promise<Refundable | null> {
  const order = await db.order.findFirst({ where: { id: orderId }, select: { id: true, channelOrderId: true, currencyCode: true, ...MONEY_ORDER_SELECT, totalPrice: true, items: { orderBy: { id: 'asc' }, select: MONEY_ITEM_SELECT } } })
  if (!order) return null
  const currencyCode = order.currencyCode ?? 'EUR'
  // An old "to be paid on Etsy" row whose return was paid later under a second row is the same money.
  const own = await db.refund.aggregate({
    where: { return: { orderId }, OR: [{ channelStatus: { in: ACTIVE_REFUND_STATUSES.filter((s) => s !== 'NOT_IMPLEMENTED') } }, { channelStatus: 'NOT_IMPLEMENTED', return: { refunds: { none: { channelStatus: 'POSTED' } } } }] },
    _sum: { amountCents: true },
  })
  const records = await db.financialTransaction.aggregate({ where: { orderId, transactionType: 'Refund', currencyCode }, _sum: { amount: true } })
  const paidCents = paidOnOrder(order)
  const refundedCents = Math.max(own._sum.amountCents ?? 0, Math.round(Math.abs(Number(records._sum.amount ?? 0)) * 100), seenAtChannelCents)
  return { orderId: order.id, channelOrderId: order.channelOrderId, currencyCode, paidCents, refundedCents, leftCents: Math.max(0, paidCents - refundedCents) }
}
