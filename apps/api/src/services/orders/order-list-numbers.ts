/**
 * What stands around the list of orders: the numbers on its tabs, the numbers in its filter buttons, and its file. All of
 * them read the question with order-scope.ts, as the list does.
 */
import prisma from '../../db.js'
import { csvDocument, textCell } from '../../lib/csv.js'
import { businessPlace } from '../numbers/period.js'
import { dayKeyIn } from '../fulfillment/ship-by-urgency.js'
import { NO_INVOICE_WHERE, NOT_SOLD, orderFilters, orderListScope } from './order-scope.js'
import { shipToOf } from './ship-to.js'

type Query = Record<string, unknown>
export const EXPORT_MAX = 10_000

/** GET /api/orders/stats — how many orders stand on each tab, under the same filters as the list. */
export async function orderStats(q: Query, now = new Date()) {
  const { timeZone } = await businessPlace()
  const filters = orderFilters(q, timeZone, now)
  const count = (state: object) => prisma.order.count({ where: { AND: [...filters, state] } })
  const [total, pending, unshipped, shipped, cancelled, delivered, noInvoice, last] = await Promise.all([
    count({ status: { notIn: [...NOT_SOLD] } }), count({ status: { in: ['PENDING', 'AWAITING_PAYMENT'] } }), count({ status: { in: ['PROCESSING', 'ON_HOLD'] } }), count({ status: { in: ['SHIPPED', 'PARTIALLY_SHIPPED', 'DELIVERED'] } }),
    count({ status: { in: [...NOT_SOLD] } }), count({ status: 'DELIVERED' }), count(NO_INVOICE_WHERE),
    // The newest order by the day it was bought: an old order that was imported today is not new.
    prisma.order.findFirst({ where: { purchaseDate: { not: null } }, orderBy: { purchaseDate: 'desc' }, select: { purchaseDate: true } }),
  ])
  return { total, pending, unshipped, shipped, cancelled, delivered, noInvoice, lastOrderAt: last?.purchaseDate ?? null }
}

/** GET /api/orders/facets — how many orders each choice of a filter would show. Each filter leaves itself out: with "eBay" picked, Amazon still shows its number. */
export async function orderFacets(q: Query, now = new Date()) {
  const { timeZone } = await businessPlace()
  const without = (own: string) => ({ AND: [...orderFilters({ ...q, [own]: undefined }, timeZone, now), { status: { notIn: [...NOT_SOLD] } }] })
  const [channels, markets, methods] = await Promise.all([
    prisma.order.groupBy({ by: ['channel'], where: without('channel'), _count: true }),
    prisma.order.groupBy({ by: ['marketplace'], where: { AND: [without('marketplace'), { marketplace: { not: null } }] }, _count: true }),
    prisma.order.groupBy({ by: ['fulfillmentMethod'], where: { AND: [without('fulfillment'), { fulfillmentMethod: { not: null } }] }, _count: true }),
  ])
  return {
    channels: channels.map((c) => ({ value: c.channel, count: c._count })), marketplaces: markets.map((m) => ({ value: m.marketplace!, count: m._count })),
    fulfillment: methods.map((f) => ({ value: f.fulfillmentMethod!, count: f._count })),
  }
}

/** GET /api/orders/export.csv — the rows of the list for the same address, all pages, in its order. */
export async function exportOrders(q: Query, now = new Date()): Promise<{ filename: string; body: string }> {
  const { timeZone } = await businessPlace()
  const { where, orderBy } = orderListScope(q, timeZone, now)
  const orders = await prisma.order.findMany({
    where, orderBy, take: EXPORT_MAX,
    select: {
      channel: true, marketplace: true, channelOrderId: true, status: true, fulfillmentMethod: true, totalPrice: true, currencyCode: true, customerName: true, customerEmail: true,
      purchaseDate: true, paidAt: true, shippedAt: true, deliveredAt: true, cancelledAt: true, shipByDate: true, isPrime: true, shippingAddress: true, shippingAddressOverride: true,
    },
  })
  const headers = ['channel', 'marketplace', 'channelOrderId', 'status', 'fulfillmentMethod', 'totalPrice', 'currencyCode', 'customerName', 'customerEmail', 'shipCountry', 'shipCity', 'shipPostalCode', 'purchaseDate', 'paidAt', 'shippedAt', 'deliveredAt', 'cancelledAt', 'shipByDate', 'isPrime']
  const rows = orders.map((o) => {
    const to = shipToOf(o)
    return [o.channel, o.marketplace ?? '', o.channelOrderId, o.status, o.fulfillmentMethod ?? '', Number(o.totalPrice).toFixed(2), o.currencyCode ?? 'EUR', textCell(o.customerName), textCell(o.customerEmail), to.countryCode ?? '', textCell(to.city), textCell(to.postalCode), o.purchaseDate, o.paidAt, o.shippedAt, o.deliveredAt, o.cancelledAt, o.shipByDate, o.isPrime ?? '']
  })
  return { filename: `orders-${dayKeyIn(now, timeZone)}.csv`, body: csvDocument(headers, rows) }
}
