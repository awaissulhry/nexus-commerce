import { isDeepStrictEqual } from 'node:util'
import type { Prisma } from '@nexus/factory-db'
import { DEFAULT_MARK_ROWS } from '@nexus/factory-domain/shipping/cartons/marks'
import { markValuesOf, perShipmentRowsOf, takenOverMarkValues } from '@nexus/factory-domain/shipping/packaging/rules'
import type { CommandTools, CommandTx } from '../../../core/command'
import { shipmentMarkTemplate } from '../cartons/template'

/**
 * The box label's values kept on a shipment (box labels, 2026-12-22), for the office's typing (./mark-values) and for every
 * command that puts one shipment's garments onto another (../split, ../consolidate): their labels print the same values.
 */

/** Shipment.markValues, by own-row id. The office's column: read with an office or a system client. */
export async function storedMarkValues(db: CommandTx, shipmentId: string): Promise<Readonly<Record<string, string>>> {
  return markValuesOf((await db.shipment.findUnique({ where: { id: shipmentId }, select: { markValues: true } }))?.markValues)
}

/**
 * The boxes whose label was printed once the goods had left: their rows are shut then, so the shipment's history says it
 * (cartons/marks.ts). Read for boxes without a number only: one printed while PACKED has its number.
 */
export async function boxesPrintedAfterLeaving(db: CommandTx, shipmentId: string): Promise<ReadonlySet<string>> {
  const rows = await db.auditLog.findMany({ where: { recordType: 'Shipment', recordId: shipmentId, action: { in: ['shipping.printMarks', 'shipping.marksPdf'] } }, select: { after: true } })
  return new Set(
    rows.flatMap((row) => {
      const after = row.after as { status?: unknown; cartons?: unknown } | null
      return after?.status === 'SHIPPED' && Array.isArray(after.cartons) ? (after.cartons as { parcelId: string }[]).map((carton) => carton.parcelId) : []
    }),
  )
}

/** The boxes a label may be printed of, or is being printed of in this moment: a box with a number, and one with goods the office packed. */
const LABELLED = { OR: [{ cartonNumber: { not: null } }, { lines: { some: {} } }, { marksPrintedAt: { not: null } }] } satisfies Prisma.ParcelWhereInput

/** The label of every box, closed or packed by the office, is due again, printed or not: its version tells a print under way (cartons/marks.ts) it is out of date. */
export async function markLabelsDue(tx: CommandTx, shipmentId: string): Promise<number> {
  return (await tx.parcel.updateMany({ where: { shipmentId, ...LABELLED }, data: { marksPrintedAt: null, version: { increment: 1 } } })).count
}

/** Two values as the database keeps them (an address, a label) are the same: whatever the order of their keys, and nothing undefined. */
export const sameKept = (a: unknown, b: unknown): boolean => isDeepStrictEqual(JSON.parse(JSON.stringify(a ?? null)), JSON.parse(JSON.stringify(b ?? null)))

/**
 * Something a label shows moved outside the box: where it goes, who sends it, the customer's own order number, or how the customer's label looks. Of the shipments that are still
 * here, every box that has a label, or gets one in this moment, has its label due again, closed on the phone or packed by the office, so the bench and the
 * office are told before it leaves. `shows`: only labels that print such a row; left out, the label itself is another one.
 */
export async function movedLabelsDue(tx: CommandTx, where: Prisma.ShipmentWhereInput, shows?: 'SHIP_TO' | 'SENDER' | 'CUSTOMER_ORDER'): Promise<number> {
  const here: Prisma.ShipmentWhereInput = { AND: [where], status: { in: ['DRAFT', 'PACKED'] }, parcels: { some: LABELLED } }
  const shipments = await tx.shipment.findMany({ where: here, select: { id: true, companyId: true, partyId: true } })
  const prints = new Map<string, boolean>()
  for (const shipment of shipments) {
    const customer = `${shipment.companyId}|${shipment.partyId}`
    if (prints.has(customer)) continue
    prints.set(customer, shows === undefined || ((await shipmentMarkTemplate(tx, shipment))?.rows ?? DEFAULT_MARK_ROWS).some((row) => row.kind === 'FIELD' && row.field === shows && row.on))
  }
  const ids = shipments.filter((shipment) => prints.get(`${shipment.companyId}|${shipment.partyId}`)).map((shipment) => shipment.id).sort()
  if (ids.length === 0) return 0
  // Their rows first, in one order: a print or a leaving on its way ends before, and what left meanwhile is let alone.
  await tx.$queryRaw`SELECT 1 FROM "Shipment" WHERE "id" = ANY(${ids}::uuid[]) ORDER BY "id" FOR UPDATE`
  const still = await tx.shipment.findMany({ where: { AND: [here, { id: { in: ids } }] }, select: { id: true } })
  return (await tx.parcel.updateMany({ where: { shipmentId: { in: still.map((shipment) => shipment.id) }, ...LABELLED }, data: { marksPrintedAt: null, version: { increment: 1 } } })).count
}

/**
 * Inside a command that puts garments of `fromId` onto `to` (both rows locked by it, of one customer): `to` keeps its own values and
 * takes over those it does not have (a new shipment: all of them). `fromId` keeps its own. One that prints makes the labels of
 * the boxes closed on `to` due again.
 */
export async function takeOverMarkValuesInCommand(tools: CommandTools, fromId: string, to: { readonly id: string; readonly companyId: string; readonly siteId: string; readonly partyId: string }): Promise<void> {
  const before = await storedMarkValues(tools.tx, to.id)
  const { values, taken } = takenOverMarkValues(before, await storedMarkValues(tools.tx, fromId))
  if (taken.length === 0) return
  await tools.tx.shipment.update({ where: { id: to.id }, data: { markValues: values as Prisma.InputJsonValue }, select: { id: true } })
  const printing = perShipmentRowsOf((await shipmentMarkTemplate(tools.tx, to))?.rows ?? [])
  const boxesDue = printing.some((row) => taken.includes(row.id)) ? await markLabelsDue(tools.tx, to.id) : 0
  tools.audit({ action: 'shipping.takeOverMarkValues', recordType: 'Shipment', recordId: to.id, companyId: to.companyId, siteId: to.siteId, before: { markValues: before }, after: { markValues: values, taken, fromShipmentId: fromId, boxesDue } })
}
