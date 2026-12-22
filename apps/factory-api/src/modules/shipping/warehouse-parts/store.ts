import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { DomainError } from '@nexus/factory-domain/core/errors'
import { PART_SOURCE, PART_WORDS, partRefusalPath, type PartLine, type PartRefusalCode } from '@nexus/factory-domain/shipping/warehouse-leg/parts'
import type { CommandTx } from '../../../core/command'
import { BILLABLE_DDT } from '../warehouse-leg/invoice-filter'

/**
 * The pieces of a shipment that left one of our warehouses on their own (factory-domain shipping/warehouse-leg/parts): the reads every other
 * reader of a leg uses. A part taken back counts for nothing. Row-level security decides what a reader finds.
 */

type Reader = FactoryClient | CommandTx

export function partRefused(code: PartRefusalCode, more: { readonly shipmentLineId?: string } = {}): never {
  const message = PART_WORDS[code].en
  throw new DomainError('conflict', message, [{ path: partRefusalPath(code), message }, ...(more.shipmentLineId ? [{ path: `piece/${more.shipmentLineId}`, message }] : [])])
}

/** How many garments of each of these shipments left with parts that stand (absent: none). */
export async function goneOf(db: Reader, shipmentIds: readonly string[]): Promise<Map<string, number>> {
  if (shipmentIds.length === 0) return new Map()
  const rows = await db.shipmentWarehousePartLine.groupBy({ by: ['shipmentId'], where: { shipmentId: { in: [...new Set(shipmentIds)] }, part: { takenBackAt: null } }, _sum: { quantity: true } })
  return new Map(rows.map((row) => [row.shipmentId, row._sum.quantity ?? 0]))
}

/** Did any piece leave on its own? The whole of the shipment then never goes in one act again. */
export const partsStand = async (db: Reader, shipmentId: string): Promise<boolean> => (await db.shipmentWarehousePart.count({ where: { shipmentId, takenBackAt: null } })) > 0

/** The lines of the shipment with what left of each. */
export async function partLinesOf(db: Reader, shipmentId: string): Promise<PartLine[]> {
  const lines = await db.shipmentLine.findMany({ where: { shipmentId }, select: { id: true, quantity: true, serials: { select: { serial: true } }, warehousePartLines: { where: { part: { takenBackAt: null } }, select: { quantity: true, serials: true } } }, orderBy: { id: 'asc' } })
  return lines.map((line) => ({
    shipmentLineId: line.id,
    quantity: line.quantity,
    sent: line.warehousePartLines.reduce((sum, part) => sum + part.quantity, 0),
    serials: line.serials.map((row) => row.serial).sort(),
    sentSerials: line.warehousePartLines.flatMap((part) => part.serials),
  }))
}

export const PART_SELECT = {
  id: true,
  companyId: true,
  siteId: true,
  partyId: true,
  shipmentId: true,
  warehouseSiteId: true,
  seq: true,
  pieces: true,
  shipTo: true,
  transportBy: true,
  carrierName: true,
  trackingNumber: true,
  packages: true,
  grossWeightKg: true,
  labelFileId: true,
  ddtId: true,
  sentAt: true,
  takenBackAt: true,
  version: true,
  shipment: { select: { number: true, status: true } },
} as const satisfies Prisma.ShipmentWarehousePartSelect
export type PartRow = Prisma.ShipmentWarehousePartGetPayload<{ select: typeof PART_SELECT }>

/** What our own papers and lists call a part: the shipment and which one of it. */
export const partNumber = (part: { readonly seq: number; readonly shipment: { readonly number: string } }): string => `${part.shipment.number} / ${part.seq}`

/**
 * Goods that travelled to a customer with a delivery note: the shipment's own, or the note of some of its pieces from our warehouse.
 * `shipment` is asked of the shipment in both cases.
 */
export const noteOfShipments = (shipment: Prisma.ShipmentWhereInput): Prisma.DdtWhereInput => ({ OR: [{ shipment }, { sourceType: PART_SOURCE, warehouseParts: { some: { takenBackAt: null, shipment } } }] })

/** The notes whose goods left to a customer and are to be invoiced: never the way to our own warehouse, nothing that still lies there. */
export const NOTES_TO_BILL: Prisma.DdtWhereInput = { AND: [noteOfShipments({ status: { in: ['SHIPPED', 'DELIVERED'] } }), BILLABLE_DDT] }
