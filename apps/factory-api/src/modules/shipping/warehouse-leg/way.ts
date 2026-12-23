import type { CommandTx } from '../../../core/command'
import { askedAddressOf } from '../packages/store'
import type { ShipmentHeader } from '../store'
import { legOf } from './store'

/**
 * The way a shipment's goods go NOW: from its site to where it was sent; once they lie in a warehouse of ours, from that warehouse to the
 * customer. A customs border and the proof of an intra-EU sale are asked of this way: goods that crossed one border to our warehouse may
 * cross another on their way out of it, or none.
 */
export interface Way {
  readonly siteId: string
  readonly shipTo: unknown
  /** When the goods left on this way; null: not yet. */
  readonly leftAt: Date | null
  /** From when this way counts: papers made before were for the way before. Null: it is the first. */
  readonly since: Date | null
}

export async function wayOf(db: CommandTx, shipment: Pick<ShipmentHeader, 'id' | 'siteId' | 'shipTo' | 'salesOrderId' | 'shippedAt'>): Promise<Way> {
  const leg = await legOf(db, shipment.id)
  if (!leg?.arrivedAt) return { siteId: shipment.siteId, shipTo: shipment.shipTo, leftAt: shipment.shippedAt, since: null }
  // A package the customer asked for says where these goods go; else the order does.
  const shipTo = (await askedAddressOf(db, shipment.id)) ?? (await db.salesOrder.findUnique({ where: { id: shipment.salesOrderId }, select: { shipTo: true } }))?.shipTo ?? null
  return { siteId: leg.warehouseSiteId, shipTo, leftAt: leg.forwardedAt, since: leg.arrivedAt }
}
