import type { Prisma } from '@nexus/factory-db'
import { InvalidStateError, ValidationError } from '@nexus/factory-domain/core/errors'
import { marksCurrent } from '@nexus/factory-domain/shipping/cartons/rules'
import { markValueProblems, markValuesOf, mergedMarkValues, perShipmentRowsOf, type MarkValueInput } from '@nexus/factory-domain/shipping/packaging/rules'
import { SHIPPING_MANAGE } from '@nexus/factory-domain/shipping/permissions'
import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import { shipmentMarkTemplate } from '../cartons/template'
import { officeShipment } from '../shipments/shipments'
import { readShipment, type ShipmentHeader } from '../store'

/**
 * The values the office types on a shipment for its box label's own rows "Typed on each shipment" (box labels, 2026-12-22, the
 * Owner's decision B), kept on the shipment under the row's id. The rows are those of the template that prints this shipment's
 * labels (its customer's, else the default). Nothing is required: an empty value leaves the row off the label. A changed value makes
 * the label of every closed box due again (Parcel.marksPrintedAt cleared, as a renumbered box's), so the bench and the office say
 * "print again". A value kept for a row the template no longer has stays, unread.
 */

const editable = (shipment: Pick<ShipmentHeader, 'status'>): boolean => shipment.status === 'DRAFT' || shipment.status === 'PACKED'

async function storedValues(db: CommandTx, shipmentId: string): Promise<Readonly<Record<string, string>>> {
  return markValuesOf((await db.shipment.findUnique({ where: { id: shipmentId }, select: { markValues: true } }))?.markValues)
}

async function view(db: CommandTx, shipment: ShipmentHeader) {
  const template = await shipmentMarkTemplate(db, shipment)
  const values = await storedValues(db, shipment.id)
  const parcels = await db.parcel.findMany({ where: { shipmentId: shipment.id }, select: { id: true, seq: true, cartonNumber: true, cartonCount: true, marksPrintedAt: true }, orderBy: { seq: 'asc' } })
  const due = editable(shipment) ? parcels.filter((parcel) => parcel.cartonNumber !== null && !marksCurrent({ ...parcel, marksPrinted: parcel.marksPrintedAt !== null }, parcels.length)) : []
  return {
    shipment: { id: shipment.id, number: shipment.number, status: shipment.status, version: shipment.version },
    editable: editable(shipment),
    values: perShipmentRowsOf(template?.rows ?? []).map((row) => ({ rowId: row.id, name: row.name, value: values[row.id] ?? null })),
    due: due.map((parcel) => ({ parcelId: parcel.id, number: parcel.seq })),
  }
}

/** shipping.manage: the rows to fill on this shipment, with what is typed. */
export async function getMarkValues(caller: CommandCaller, shipmentId: string) {
  const shipment = await officeShipment(caller, shipmentId, SHIPPING_MANAGE)
  return caller.withClient((client) => view(client, shipment))
}

/** shipping.manage: types values (one left out stays, an empty one goes); a changed one makes the closed boxes' labels due. */
export async function saveMarkValues(caller: CommandCaller, shipmentId: string, body: { readonly version?: number | undefined; readonly values: readonly MarkValueInput[] }, idempotencyKey?: string) {
  const shipment = await officeShipment(caller, shipmentId, SHIPPING_MANAGE)
  const { result } = await command(
    caller,
    { name: 'shipping.saveMarkValues', idempotencyKey, input: { shipmentId, ...body }, record: { type: 'Shipment', id: shipment.id, expectedVersion: body.version } },
    async (tools) => {
      const current = (await readShipment(tools.tx, shipment.id))!
      if (!editable(current)) throw new InvalidStateError(`The shipment is ${current.status}: its box labels change only while the goods are here (DRAFT or PACKED).`)
      const template = await shipmentMarkTemplate(tools.tx, current)
      const problems = markValueProblems(template?.rows ?? [], body.values)
      if (problems.length > 0) throw new ValidationError(problems[0]!.message, problems)
      const before = await storedValues(tools.tx, current.id)
      const { values, changed } = mergedMarkValues(before, body.values)
      let boxes = 0
      if (changed.length > 0) {
        await tools.tx.shipment.update({ where: { id: current.id }, data: { markValues: values as Prisma.InputJsonValue }, select: { id: true } })
        // Every closed box, printed or not: its version tells a print under way (cartons/marks.ts) that its label is out of date.
        boxes = (await tools.tx.parcel.updateMany({ where: { shipmentId: current.id, cartonNumber: { not: null } }, data: { marksPrintedAt: null, version: { increment: 1 } } })).count
        tools.emit({ type: 'shipment.packing_changed', subject: current.id, companyId: current.companyId, siteId: current.siteId, payload: { shipmentId: current.id, number: current.number, status: current.status, change: 'parcels', partyId: current.partyId /* B-SA-004 */ } })
      }
      tools.audit({ action: 'shipping.saveMarkValues', recordType: 'Shipment', recordId: current.id, companyId: current.companyId, siteId: current.siteId, before: { markValues: before }, after: { markValues: values, changed, boxesDue: boxes } })
      return view(tools.tx, (await readShipment(tools.tx, current.id))!)
    },
  )
  return result
}
