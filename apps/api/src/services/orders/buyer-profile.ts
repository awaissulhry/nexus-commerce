/**
 * What one buyer bought, by e-mail, over every channel: the small card beside an order. Counted by the database over ALL their
 * orders, never over the page it shows, and every sum in euro (the rate of the day of each order): until 2026-12-24 it added
 * 50 orders at most, and pounds to euros.
 *
 * What counts is the same as on the buyer (customer-cache.service.ts): an order that was cancelled or paid back is no money we
 * got, but it is an order they made.
 */
import prisma from '../../db.js'
import { likeEscaped } from '../../lib/like-pattern.js'
import { LTV_EXCLUDE_STATUSES } from '../customer-cache.service.js'
import { convertCentsToEur } from '../fx-rate.service.js'
import { REAL_RETURN } from '../returns/rest-of-refund.js'

const SHOWN = 50

export async function buyerProfile(email: string, excludeOrderId?: string) {
  // The parcel of a swap is no order of its own: nobody bought it, and its price is 0.
  const where = { customerEmail: { equals: likeEscaped(email), mode: 'insensitive' as const }, deletedAt: null, replacesReturnId: null }
  const [orders, money, byChannel, returnsCount, refundedOrders, orderCount, span] = await Promise.all([
    prisma.order.findMany({
      where: { ...where, ...(excludeOrderId ? { id: { not: excludeOrderId } } : {}) }, orderBy: [{ purchaseDate: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }], take: SHOWN,
      select: { id: true, channel: true, marketplace: true, channelOrderId: true, totalPrice: true, currencyCode: true, status: true, purchaseDate: true, createdAt: true, customerName: true },
    }),
    prisma.order.findMany({ where: { ...where, status: { notIn: [...LTV_EXCLUDE_STATUSES] as never } }, select: { totalPrice: true, currencyCode: true, purchaseDate: true, createdAt: true } }),
    prisma.order.groupBy({ by: ['channel'], where, _count: true }),
    prisma.return.count({ where: { order: where, ...REAL_RETURN } }),
    prisma.order.count({ where: { ...where, status: { in: ['REFUNDED', 'RETURNED'] } } }),
    prisma.order.count({ where }),
    prisma.order.aggregate({ where, _min: { purchaseDate: true, createdAt: true }, _max: { purchaseDate: true, createdAt: true } }),
  ])
  let cents = 0
  for (const o of money) cents += await convertCentsToEur(prisma, o.currencyCode ?? 'EUR', Math.round(Number(o.totalPrice) * 100), o.purchaseDate ?? o.createdAt)
  return {
    email, customerName: orders[0]?.customerName ?? null, orderCount,
    /** In euro, over the orders we were paid for. */
    ltv: cents / 100, aov: money.length ? cents / 100 / money.length : 0, paidOrders: money.length, currencyCode: 'EUR',
    refundedOrders, refundRate: orderCount ? refundedOrders / orderCount : 0, returnsCount,
    firstOrderAt: span._min.purchaseDate ?? span._min.createdAt, lastOrderAt: span._max.purchaseDate ?? span._max.createdAt,
    channels: Object.fromEntries(byChannel.map((row) => [row.channel, row._count])),
    orders: orders.map((o) => ({ ...o, totalPrice: Number(o.totalPrice) })),
  }
}
