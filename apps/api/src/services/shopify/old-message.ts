/**
 * Shopify sends a message again when nobody answered it (a release), the ledger tries a failed one again, and two messages can come in the
 * wrong order. What the buyer or we did in between stands (2026-12-27: a cancelled order was "to ship" again, with a piece held for it).
 */
import prisma from '../../db.js'
import { workspaceKey } from '@nexus/database/workspace-context'
import { shouldPreserveShippedStatus, shouldPreserveTerminalStatus } from '../order-status-guards.js'

/** Shopify's own time of the last change of an order; NaN when it is not known, and NaN is never older or newer. */
export const changedAt = (order: unknown): number => Date.parse(String((order as { updated_at?: unknown } | null)?.updated_at))

/**
 * A cancelled order never goes back to "to ship" by a read, and one that left us not to "not shipped": Shopify learns of our parcel
 * later than we do. Only a parcel that was taken back at Shopify (a cancelled fulfilment) opens a shipped order again.
 */
export function keepsItsStatus(here: string | null | undefined, read: string, message: { fulfillments?: unknown }): boolean {
  const takenBack = Array.isArray(message.fulfillments) && message.fulfillments.some((f) => (f as { status?: unknown } | null)?.status === 'cancelled')
  return shouldPreserveTerminalStatus(here, read) || (!takenBack && shouldPreserveShippedStatus(here, read))
}

export const shopifyOrderKey = (shopifyOrderId: string) => ({ channel_channelOrderId: workspaceKey({ channel: 'SHOPIFY' as const, channelOrderId: shopifyOrderId }) })

/** What stands here of an order of the shop; null = it is new. */
export const storedOrder = (shopifyOrderId: string) =>
  prisma.order.findUnique({ where: shopifyOrderKey(shopifyOrderId), select: { status: true, shopifyMetadata: true, _count: { select: { items: true } } } })
