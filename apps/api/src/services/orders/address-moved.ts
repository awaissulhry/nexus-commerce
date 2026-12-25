/**
 * The buyer has a new address at the shop, and the label was printed with the old one (06-6). Until 25 December 2026 the new
 * address was stored without a word: the parcel went to the old house.
 *
 * Now, in the transaction that stores the new address:
 *   - a parcel that is packed but has no label reads the new address by itself; its version goes up, so a purchase that read the
 *     old one is refused (label-attempt.ts);
 *   - a parcel with a label (or with one being bought) carries ADDRESS_MOVED in `heldReason`. It stands under Shipments ›
 *     Exceptions and among the problems of its order until the label is void or a person said that it is right;
 *   - the owners hear it once for each change. A parcel that left already is told too: only the carrier can turn it.
 * Nothing is blocked, and the address itself stands in no notice, no log and no audit row.
 */
import type { Prisma } from '@prisma/client'
import { raiseChannelAlertInTx } from '../cx/channel-alerts.service.js'
import { shipToOf } from './ship-to.js'

export const ADDRESS_MOVED = 'New address after the label'
export const addressMovedWhere = { status: 'LABEL_PRINTED' as const, heldReason: { startsWith: ADDRESS_MOVED } }
/** Its opposite, written out: a NOT would be "unknown" for an empty reason. */
export const addressNotMovedWhere = { OR: [{ status: { not: 'LABEL_PRINTED' as const } }, { heldReason: null }, { NOT: { heldReason: { startsWith: ADDRESS_MOVED } } }] }
export const isAddressMoved = (row: { status: string; heldReason?: string | null }): boolean => row.status === 'LABEL_PRINTED' && !!row.heldReason?.startsWith(ADDRESS_MOVED)

/** What is on the label. The telephone is not in it: another number brings the parcel to the same door. */
const ON_THE_LABEL = ['name', 'company', 'line1', 'line2', 'city', 'state', 'postalCode', 'countryCode'] as const
const plain = (value: string | null): string => (value ?? '').normalize('NFKC').toLowerCase().replace(/[\s.,;]+/g, ' ').trim()

/** True when the shop now says another address. No address before (a new order) or none now (the shop hides it) is no change. */
export function addressMoved(before: unknown, after: unknown): boolean {
  const [a, b] = [shipToOf({ shippingAddress: before }), shipToOf({ shippingAddress: after })]
  if (!a.line1 || !b.line1) return false
  return ON_THE_LABEL.some((key) => plain(a[key]) !== plain(b[key]))
}

const SHOPS: Record<string, string> = { SHOPIFY: 'Shopify', EBAY: 'eBay', ETSY: 'Etsy', AMAZON: 'Amazon' }

/** Call it in the transaction that writes the new address, after that write. */
export async function noteAddressMoved(tx: Pick<Prisma.TransactionClient, 'shipment' | 'notification' | 'workspaceMembership'>, order: { id: string; channel: string; channelOrderId: string; workspaceId?: string }, before: unknown, after: unknown): Promise<void> {
  if (!addressMoved(before, after)) return
  const parcels = await tx.shipment.findMany({
    where: { orderId: order.id, deletedAt: null, status: { notIn: ['CANCELLED', 'RETURNED', 'DELIVERED'] } },
    select: { id: true, status: true, labelUrl: true, sendcloudParcelId: true, carrierShipmentId: true, trackingNumber: true, labelAttemptId: true },
  })
  const shop = SHOPS[order.channel] ?? 'the shop'
  const withLabel = parcels.filter((p) => p.status === 'LABEL_PRINTED' || (!['SHIPPED', 'IN_TRANSIT'].includes(p.status) && (p.labelAttemptId || p.labelUrl || p.sendcloudParcelId || p.carrierShipmentId)))
  const left = parcels.filter((p) => ['SHIPPED', 'IN_TRANSIT'].includes(p.status))
  const labelled = new Set(withLabel.map((p) => p.id))
  // Every parcel that has not left: whoever read the old address and wants to buy now is refused.
  const here = parcels.filter((p) => !left.includes(p)).map((p) => p.id)
  if (here.length) await tx.shipment.updateMany({ where: { id: { in: here } }, data: { version: { increment: 1 } } })
  if (labelled.size) await tx.shipment.updateMany({ where: { id: { in: [...labelled] } }, data: { heldReason: `${ADDRESS_MOVED}: the buyer changed it at ${shop}, and the label still has the old one.` } })
  if (!labelled.size && !left.length) return
  await raiseChannelAlertInTx(tx, {
    kind: 'order-address-after-label', severity: 'danger',
    title: `Order ${order.channelOrderId} has a new address, and its label has the old one`,
    body: labelled.size
      ? `The buyer changed the address at ${shop} after the label was printed. Do not send the parcel: void its label, then buy a new one.`
      : `The buyer changed the address at ${shop} after the parcel left. Ask the carrier to send it to the new address.`,
    entityType: 'Order', entityId: order.id, href: labelled.size ? '/fulfillment/outbound/shipments?tab=exceptions' : `/orders/${order.id}`,
    meta: { shipmentIds: [...labelled, ...left.map((p) => p.id)] },
  }, { actorUserId: null, ...(order.workspaceId ? { workspaceId: order.workspaceId } : {}) })
}
