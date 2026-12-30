/**
 * Outbound v2 (ov2/api-order-modal-fields) — what the order popup (boards O-07…O-10) shows beyond the order itself, for
 * GET /fulfillment/outbound/orders/:id (one call there; no database call in the route).
 *
 *   tags          the order's tags [{ id, name, color }] (OrderTag → Tag), A–Z
 *   fiscalInvoice { id, invoiceNumber, issuedAt, sdiStatus } | null
 *   buyerNote     { text, source: 'SHOPIFY_NOTE' } | null — Shopify stores the buyer's note (shopifyMetadata.note); eBay and
 *                 Etsy orders store none, so the popup says "No note stored for <channel> orders" (lead, F5)
 *   repeatBuyer   { otherOrders } — the business's other orders with the same e-mail (case ignored, not deleted, not this
 *                 one); null when the order has no e-mail
 *   fulfilment, isBusinessOrder, isPrime — the order's tags, read like every Outbound row (row-display.ts)
 *   per item      title · variant · thumbnailUrl of its product (nulls for an unlinked line)
 *   per shipment  pickedByName / packedByName: the person's display name; none, or an unknown id → null — never an
 *                 e-mail (lead privacy ruling 2026-12-11: the screen says "A teammate")
 *   activity row  userName (ov2/api-activity-names): the same name for an audit row's userId (`activity(row)`); no user
 *                 (Nexus or a rule), no display name or an unknown id → null — the screen words it, never the raw id
 *
 * COST (bounded): 7 queries, whatever the number of lines and parcels. READ ONLY.
 */
import prisma from '../../db.js'
import { likeEscaped } from '../../lib/like-pattern.js'
import { rowDisplay, type OrderFlags } from './row-display.js'
import type { LineProduct } from '../supply/inbound-line-product.js'

export interface OutboundOrderSource {
  id: string
  channel: string
  fulfillmentMethod?: string | null
  isPrime?: boolean | null
  amazonMetadata?: unknown
  shopifyMetadata?: unknown
  customerEmail?: string | null
  items: Array<{ productId: string | null }>
  shipments: Array<{ id: string; pickedBy?: string | null; packedBy?: string | null }>
}

export interface OutboundOrderExtras {
  order: OrderFlags & {
    tags: Array<{ id: string; name: string; color: string | null }>
    fiscalInvoice: { id: string; invoiceNumber: string; issuedAt: Date; sdiStatus: string | null } | null
    buyerNote: { text: string; source: 'SHOPIFY_NOTE' } | null
    repeatBuyer: { otherOrders: number } | null
  }
  item(productId: string | null | undefined): LineProduct
  shipment(shipment: { pickedBy?: string | null; packedBy?: string | null }): { pickedByName: string | null; packedByName: string | null }
  /** An audit row with the name of the person who did it (`userName`), from the ids passed as `actorIds`. */
  activity<T extends { userId?: string | null }>(row: T): T & { userName: string | null }
}

/** Shopify's order webhook body carries the buyer's note as `note`; blank → none. */
export function shopifyBuyerNote(channel: string, shopifyMetadata: unknown): OutboundOrderExtras['order']['buyerNote'] {
  if (channel !== 'SHOPIFY' || !shopifyMetadata || typeof shopifyMetadata !== 'object') return null
  const note = (shopifyMetadata as { note?: unknown }).note
  return typeof note === 'string' && note.trim() ? { text: note.trim(), source: 'SHOPIFY_NOTE' } : null
}

export async function outboundOrderExtras(order: OutboundOrderSource, opts: { actorIds?: Array<string | null | undefined> } = {}): Promise<OutboundOrderExtras> {
  const email = order.customerEmail?.trim() || null
  // One read for every person the popup names: pickers, packers and the people in the activity rows.
  const userIds = Array.from(new Set([...order.shipments.flatMap((s) => [s.pickedBy, s.packedBy]), ...(opts.actorIds ?? [])].filter((x): x is string => !!x)))
  const [display, tags, fiscalInvoice, otherOrders, users] = await Promise.all([
    rowDisplay({ productIds: order.items.map((i) => i.productId), orderIds: [order.id] }),
    prisma.orderTag.findMany({ where: { orderId: order.id }, select: { tag: { select: { id: true, name: true, color: true } } } }),
    prisma.fiscalInvoice.findUnique({ where: { orderId: order.id }, select: { id: true, invoiceNumber: true, issuedAt: true, sdiStatus: true } }),
    email
      ? prisma.order.count({ where: { customerEmail: { equals: likeEscaped(email), mode: 'insensitive' }, deletedAt: null, id: { not: order.id }, replacesReturnId: null } })
      : Promise.resolve(null),
    userIds.length
      ? prisma.userProfile.findMany({ where: { id: { in: userIds } }, select: { id: true, displayName: true } })
      : Promise.resolve([]),
  ])
  const nameOf = new Map(users.map((u) => [u.id, u.displayName?.trim() || null]))
  const person = (id: string | null | undefined) => (id ? nameOf.get(id) ?? null : null)
  return {
    order: {
      ...display.flags(order),
      tags: tags.map((t) => t.tag).sort((a, b) => a.name.localeCompare(b.name)),
      fiscalInvoice,
      buyerNote: shopifyBuyerNote(order.channel, order.shopifyMetadata),
      repeatBuyer: otherOrders == null ? null : { otherOrders },
    },
    item: (productId) => display.line(productId),
    shipment: (s) => ({ pickedByName: person(s.pickedBy), packedByName: person(s.packedBy) }),
    activity: (row) => ({ ...row, userName: person(row.userId) }),
  }
}
