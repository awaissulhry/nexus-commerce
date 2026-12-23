import type { Prisma } from '@nexus/factory-db'
import type { Leaving } from '@nexus/factory-domain/production/serials/owed'
import type { Reader } from './store'

/**
 * The garments of a size on shipments, basket by basket where a box says so (ParcelBasket): what left the house, and what is packed. The labels
 * (./labels.ts, for whom a print is) and the labels still to print (./owed.ts) read it here. The floor's own login sees no shipment: `db` is
 * the tenant's view.
 */

/** A shipment whose garments are not in the house: brought back by the carrier and received, they are here again (as shipping/cells counts them). */
export const GONE = { status: { in: ['SHIPPED', 'DELIVERED', 'RETURNED'] }, NOT: { status: 'RETURNED', carrierReturnReceivedAt: { not: null } } } satisfies Prisma.ShipmentWhereInput
/** A shipment whose garments are still in the house, and are its own (one that came back gave them back). */
export const PACKED = { status: { not: 'CANCELLED' }, NOT: [GONE, { status: 'RETURNED', carrierReturnReceivedAt: { not: null } }] } satisfies Prisma.ShipmentWhereInput

/**
 * Of these shipments, the ones whose garments are out of their boxes: cancelled, or brought back and received. What was printed for one, or said of
 * it, is on garments of its basket and of no shipment any more; what was looked at there is looked at again. The floor reads those of its own site.
 */
export async function emptiedOf(db: Reader, shipmentIds: readonly (string | null)[]): Promise<ReadonlySet<string>> {
  const ids = [...new Set(shipmentIds.flatMap((id) => id ?? []))]
  if (ids.length === 0) return new Set()
  const rows = await db.shipment.findMany({ where: { id: { in: ids }, OR: [{ status: 'CANCELLED' }, { status: 'RETURNED', carrierReturnReceivedAt: { not: null } }] }, select: { id: true } })
  return new Set(rows.map((row) => row.id))
}

/** The garments of these shipments, cell by cell: of which basket, when a box of theirs names one (`where`: which shipments). */
export async function partsOf(db: Reader, cellIds: readonly string[], where: Prisma.ShipmentWhereInput): Promise<Map<string, Leaving[]>> {
  const lines = await db.shipmentLine.findMany({ where: { workOrderSizeId: { in: [...cellIds] }, shipment: where }, select: { workOrderSizeId: true, shipmentId: true, quantity: true, createdAt: true, shipment: { select: { shippedAt: true } } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  if (lines.length === 0) return new Map()
  const boxes = await db.parcelBasket.findMany({ where: { workOrderSizeId: { in: [...cellIds] }, shipmentId: { in: [...new Set(lines.map((line) => line.shipmentId))] } }, select: { workOrderSizeId: true, shipmentId: true, bundleId: true, quantity: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const named = new Map(boxes.map((box, index) => [index, box.quantity]))
  const out = new Map<string, Leaving[]>()
  const add = (cellId: string, part: Leaving) => out.set(cellId, [...(out.get(cellId) ?? []), part])
  for (const line of lines) {
    const at = (line.shipment.shippedAt ?? line.createdAt).getTime()
    let rest = line.quantity
    boxes.forEach((box, index) => {
      const garments = box.shipmentId === line.shipmentId && box.workOrderSizeId === line.workOrderSizeId ? Math.min(rest, named.get(index)!) : 0
      if (garments === 0) return
      named.set(index, named.get(index)! - garments)
      rest -= garments
      add(line.workOrderSizeId, { at, quantity: garments, basketId: box.bundleId, shipmentId: line.shipmentId })
    })
    if (rest > 0) add(line.workOrderSizeId, { at, quantity: rest, basketId: null, shipmentId: line.shipmentId })
  }
  return out
}
/** Of these: how many garments of each basket. */
export const byBasket = (parts: readonly Leaving[]): Map<string, number> => {
  const out = new Map<string, number>()
  for (const part of parts) if (part.basketId !== null) out.set(part.basketId, (out.get(part.basketId) ?? 0) + part.quantity)
  return out
}

/** What left the house, of each cell. */
export type Left = ReadonlyMap<string, readonly Leaving[]>

/** One shipment where goods leave: its garments, and what is packed beside it. */
export interface OnShipment {
  readonly id: string
  readonly gone: boolean
  /** It left the factory and lies in a warehouse of ours. */
  readonly inWarehouse: boolean
  /** Of each size: what is packed and not gone, this shipment last: of what quality released the others' garments are not this one's. */
  readonly leaves: ReadonlyMap<string, readonly Leaving[]>
  /** Of a size: its own garments, those that a box names by basket and the rest. */
  readonly own: (cellId: string) => { readonly boxes: ReadonlyMap<string, number>; readonly rest: number }
}
export async function onShipment(db: Reader, cellIds: readonly string[], shipmentId: string, left: ReadonlyMap<string, readonly Leaving[]>): Promise<OnShipment> {
  const gone = [...left.values()].flat().some((part) => part.shipmentId === shipmentId)
  const packed = gone ? new Map<string, Leaving[]>() : await partsOf(db, cellIds, PACKED)
  const leaves = new Map([...packed].map(([cellId, parts]) => [cellId, parts.map((part) => (part.shipmentId === shipmentId ? { ...part, at: Number.MAX_SAFE_INTEGER } : part))] as const))
  const inWarehouse = gone && (await db.shipmentWarehouseLeg.findFirst({ where: { shipmentId, forwardedAt: null }, select: { id: true } })) !== null
  return {
    id: shipmentId,
    gone,
    inWarehouse,
    leaves,
    own: (cellId) => {
      const parts = ((gone ? left : leaves).get(cellId) ?? []).filter((part) => part.shipmentId === shipmentId)
      return { boxes: byBasket(parts), rest: parts.filter((part) => part.basketId === null).reduce((sum, part) => sum + part.quantity, 0) }
    },
  }
}
