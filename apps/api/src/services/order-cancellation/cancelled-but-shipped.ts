/**
 * Cancelled in Nexus, and then the channel says "it shipped". The import keeps such an order CANCELLED (order-status-guards.ts:
 * the channel can be slower than the press), so without this nobody would hear of a parcel that left: the sale would not count,
 * and its goods would stand in stock. It waits in Orders › Needs you until a person looked at the channel and says so.
 *
 * The channel's word is what its last read left on the order. An order the channel cancelled itself after it shipped is not
 * meant: that one is cancelled everywhere.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { AMAZON_SHIPS_WHERE } from '../fulfillment/amazon-fulfilled-order.js'
import { lockOrderAndParcels } from '../fulfillment/order-lock.js'

const bag = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {})
const WORDS = { amazonMetadata: true, ebayMetadata: true, shopifyMetadata: true, etsyMetadata: true } as const

/** What the channel said when Nexus read the order last. Pure. */
export function channelSaysShipped(order: { channel: string; amazonMetadata?: unknown; ebayMetadata?: unknown; shopifyMetadata?: unknown; etsyMetadata?: unknown }): boolean {
  const [amazon, ebay, shopify, etsy] = [bag(order.amazonMetadata), bag(order.ebayMetadata), bag(order.shopifyMetadata), bag(bag(order.etsyMetadata).receipt)]
  switch (order.channel) {
    case 'AMAZON': return ['Shipped', 'PartiallyShipped', 'Delivered'].includes(String(amazon.OrderStatus))
    case 'EBAY': return ['FULFILLED', 'IN_PROGRESS'].includes(String(ebay.fulfillmentStatus)) && !['CANCELLED', 'INACTIVE'].includes(String(ebay.orderStatus)) && !/^CANCEL/i.test(String(ebay.cancelState ?? ''))
    case 'SHOPIFY': return ['fulfilled', 'partial'].includes(String(shopify.fulfillment_status)) && !shopify.cancelled_at && !['voided', 'refunded'].includes(String(shopify.financial_status))
    case 'ETSY': return etsy.isShipped === true && !['canceled', 'fully refunded'].includes(String(etsy.status))
    default: return false
  }
}

/** The states a "shipped" of the channel can leave a cancelled order in: eBay's counts as finished, the others keep "cancelled". */
const SHIPPED_STATES: readonly string[] = ['PARTIALLY_SHIPPED', 'SHIPPED', 'DELIVERED']
/** Every order this can be true for: a few, so `cancelledButShipped` can read what the channel said of each. */
export const MAYBE_SHIPPED: Prisma.OrderWhereInput = {
  deletedAt: null, cancelledAt: { not: null }, NOT: AMAZON_SHIPS_WHERE,
  OR: [
    { status: { in: SHIPPED_STATES as never } },
    { status: 'CANCELLED', OR: [
      ...['Shipped', 'PartiallyShipped', 'Delivered'].map((word) => ({ amazonMetadata: { path: ['OrderStatus'], equals: word } })), ...['FULFILLED', 'IN_PROGRESS'].map((word) => ({ ebayMetadata: { path: ['fulfillmentStatus'], equals: word } })),
      ...['fulfilled', 'partial'].map((word) => ({ shopifyMetadata: { path: ['fulfillment_status'], equals: word } })), { etsyMetadata: { path: ['receipt', 'isShipped'], equals: true } },
    ] },
  ],
}

/** Which of these orders are cancelled in Nexus while the channel says that they shipped. */
export async function cancelledButShipped(orders: ReadonlyArray<{ id: string; cancelledAt: Date | null }>): Promise<Set<string>> {
  const ids = orders.flatMap((o) => (o.cancelledAt ? [o.id] : []))
  if (!ids.length) return new Set()
  const rows = await prisma.order.findMany({ where: { AND: [MAYBE_SHIPPED, { id: { in: ids } }] }, select: { id: true, channel: true, ...WORDS } })
  return new Set(rows.filter(channelSaysShipped).map((o) => o.id))
}

/**
 * A person looked at the channel: it did ship. The order is shipped in Nexus too, so its sale counts again. The stock is not
 * touched: nobody but a person at the shelf knows if the pieces that came back at the cancel are there. `back` says how many.
 * null = it is not such an order (any more).
 */
export async function takeAsShipped(id: string, actor: string | null): Promise<{ back: number } | null> {
  const before = await prisma.$transaction(async (tx) => {
    await lockOrderAndParcels(tx, id)
    const order = await tx.order.findFirst({ where: { AND: [MAYBE_SHIPPED, { id }] }, select: { id: true, status: true, channel: true, shippedAt: true, cancelledAt: true, ...WORDS } })
    if (!order || !channelSaysShipped(order)) return null
    await tx.order.update({ where: { id }, data: { cancelledAt: null, ...(order.status === 'CANCELLED' ? { status: 'SHIPPED' as const } : {}), ...(order.shippedAt ? {} : { shippedAt: new Date() }) } })
    return order
  })
  if (!before) return null
  const moved = await prisma.stockMovement.aggregate({ where: { orderId: id, reason: 'ORDER_CANCELLED' }, _sum: { change: true } })
  const back = Math.max(0, moved._sum.change ?? 0)
  const { auditLogService } = await import('../audit-log.service.js')
  void auditLogService.write({ userId: actor, entityType: 'Order', entityId: id, action: 'shipped-after-cancel', before: { status: before.status, cancelledAt: before.cancelledAt }, after: { status: before.status === 'CANCELLED' ? 'SHIPPED' : before.status, cancelledAt: null }, metadata: { channel: before.channel, piecesPutBackAtTheCancel: back } })
  return { back }
}
