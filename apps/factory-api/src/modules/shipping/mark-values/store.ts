import type { Prisma } from '@nexus/factory-db'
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

/** The label of every box, closed or packed by the office, is due again, printed or not: its version tells a print under way (cartons/marks.ts) it is out of date. */
export async function markLabelsDue(tx: CommandTx, shipmentId: string): Promise<number> {
  return (await tx.parcel.updateMany({ where: { shipmentId, OR: [{ cartonNumber: { not: null } }, { lines: { some: {} } }] }, data: { marksPrintedAt: null, version: { increment: 1 } } })).count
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
