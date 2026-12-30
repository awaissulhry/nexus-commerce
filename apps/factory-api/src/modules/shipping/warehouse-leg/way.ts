import { createHash } from 'node:crypto'
import type { CommandTx } from '../../../core/command'
import { openDeliveriesOfOrders } from '../../brand-book/orders'
import { shipToOfDelivery } from '../deliver-to'
import { askedAddressesOf } from '../packages/store'
import { orderIdsOfShipments } from '../shipments/orders-of'
import type { ShipmentHeader } from '../store'
import { partsStand } from '../warehouse-parts/store'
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

/**
 * Where the customer wants them, behind our warehouse, by shipment: a package the customer asked for says it; then the person the customer named for the
 * order ("Deliver directly"); then the order. EVERY page, paper and press asks it here: goods for that person never go to the customer by one of them.
 * Several orders in one shipment go to ONE place, the one they were put together for: a person named for one of them since then gets none of the others'
 * goods, and Send on refuses the whole (goDifferentWays).
 * The office's and the system's read: a tablet of the floor reads neither packages nor such persons.
 */
export async function customerAddressesOf(db: CommandTx, shipments: readonly Pick<ShipmentHeader, 'id' | 'salesOrderId'>[]): Promise<Map<string, unknown>> {
  if (shipments.length === 0) return new Map()
  const asked = await askedAddressesOf(db, shipments.map((shipment) => shipment.id))
  const orderIds = [...new Set(shipments.filter((shipment) => !asked.get(shipment.id)).map((shipment) => shipment.salesOrderId))]
  const to = await openDeliveriesOfOrders(db, orderIds)
  const orders = new Map((orderIds.length === 0 ? [] : await db.salesOrder.findMany({ where: { id: { in: orderIds } }, select: { id: true, shipTo: true } })).map((order) => [order.id, order.shipTo as unknown]))
  const together = to.size === 0 ? new Map<string, string[]>() : await orderIdsOfShipments(db, shipments.filter((shipment) => to.has(shipment.salesOrderId)))
  const straight = (shipment: Pick<ShipmentHeader, 'id' | 'salesOrderId'>) => {
    const person = to.get(shipment.salesOrderId)
    return person && together.get(shipment.id)?.length === 1 ? shipToOfDelivery(person) : null
  }
  return new Map(shipments.map((shipment) => [shipment.id, asked.get(shipment.id) ?? straight(shipment) ?? orders.get(shipment.salesOrderId) ?? null]))
}
export const customerAddressOf = async (db: CommandTx, shipment: Pick<ShipmentHeader, 'id' | 'salesOrderId'>): Promise<unknown> => (await customerAddressesOf(db, [shipment])).get(shipment.id) ?? null

/** The customer named a person for one of the orders of this shipment after they were put together: the goods do not go to one place any more. */
export async function goDifferentWays(db: CommandTx, shipment: Pick<ShipmentHeader, 'id' | 'salesOrderId'>): Promise<boolean> {
  const orders = (await orderIdsOfShipments(db, [shipment])).get(shipment.id)!
  if (orders.length < 2 || (await askedAddressesOf(db, [shipment.id])).get(shipment.id)) return false
  return (await openDeliveriesOfOrders(db, orders)).size > 0
}

/** The address of the press that sent them on, by shipment; none for goods that did not go on, or went before it was kept. The office's and the system's read. */
export const sentToOf = async (db: CommandTx, shipmentIds: readonly string[]): Promise<Map<string, unknown>> =>
  new Map((shipmentIds.length === 0 ? [] : await db.shipmentWarehouseLeg.findMany({ where: { shipmentId: { in: [...shipmentIds] }, forwardedAt: { not: null } }, select: { shipmentId: true, sentTo: true } })).flatMap((leg) => (leg.sentTo === null ? [] : [[leg.shipmentId, leg.sentTo as unknown] as const])))

const PARTS = ['name', 'line1', 'line2', 'postalCode', 'city', 'province', 'country'] as const

/** What the history keeps of the address a label says: enough to see that it is another one, never the address itself. */
export function addressMark(address: unknown): string {
  const said = address !== null && typeof address === 'object' ? (address as Record<string, unknown>) : {}
  return createHash('sha256').update(JSON.stringify(PARTS.map((part) => String(said[part] ?? '').trim().toLowerCase()))).digest('hex').slice(0, 24)
}

export async function wayOf(db: CommandTx, shipment: Pick<ShipmentHeader, 'id' | 'siteId' | 'shipTo' | 'salesOrderId' | 'shippedAt'>): Promise<Way> {
  const leg = await legOf(db, shipment.id)
  if (!leg?.arrivedAt) return { siteId: shipment.siteId, shipTo: shipment.shipTo, leftAt: shipment.shippedAt, since: null }
  // On the road it goes where it was sent, whatever the order's address became since.
  const sent = leg.forwardedAt ? (await sentToOf(db, [shipment.id])).get(shipment.id) : undefined
  return { siteId: leg.warehouseSiteId, shipTo: sent ?? (await customerAddressOf(db, shipment)), leftAt: leg.forwardedAt, since: leg.arrivedAt }
}

/**
 * Whether a customs paper made at that moment is for the border the goods cross NOW. One made for the way to our warehouse names another
 * address and another value: at the border behind it, it is a wrong paper. Once pieces left our warehouse on their own, each has papers of its
 * own and none is for the whole. EVERY reader of a shipment's customs papers asks it: the list of papers, the driver's pack, the broker's
 * pack and link, the export page.
 */
export async function forThisBorder(db: CommandTx, shipment: Parameters<typeof wayOf>[1]): Promise<(madeAt: Date) => boolean> {
  if (await partsStand(db, shipment.id)) return () => false
  const { since } = await wayOf(db, shipment)
  return (madeAt) => since === null || madeAt.getTime() >= since.getTime()
}
