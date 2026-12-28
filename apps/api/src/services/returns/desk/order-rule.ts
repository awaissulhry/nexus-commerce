/**
 * Returns — what the rules say for an ORDER, before anybody sent something back: who pays the way back when a size does not fit, and
 * in how many days. A text for a buyer promises only this. READ ONLY.
 *
 * Amazon decides it for its orders, also for those we ship: then nobody here knows, and the text says nothing.
 */
import type { WayBack } from '@nexus/shared/size-steps'
import prisma from '../../../db.js'
import { isBusinessOrder } from '../../fulfillment/row-display.js'
import { shipToOf } from '../../orders/ship-to.js'
import { ruleBook } from './rules.js'

const NOBODY_KNOWS: WayBack = { pays: null, days: null }

export async function wayBackOfOrder(orderId: string): Promise<WayBack> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      channel: true, marketplace: true, purchaseDate: true, fiscalKind: true, partitaIva: true, amazonMetadata: true, shippingAddress: true, shippingAddressOverride: true,
      items: { select: { product: { select: { productType: true, parent: { select: { productType: true } } } } } },
    },
  })
  if (!order || order.channel === 'AMAZON') return NOBODY_KNOWS
  const rule = (await ruleBook()).for({
    channel: order.channel, marketplace: order.marketplace, country: shipToOf(order).countryCode, boughtAt: order.purchaseDate,
    productTypes: order.items.flatMap((i) => [i.product?.productType, i.product?.parent?.productType].filter((t): t is string => !!t)),
    company: order.fiscalKind === 'B2B' || !!order.partitaIva?.trim() || isBusinessOrder(order.amazonMetadata),
  })
  return { pays: rule.whoPaysBack, days: rule.windowDays, ...(rule.notTaken ? { notTaken: true } : {}) }
}
