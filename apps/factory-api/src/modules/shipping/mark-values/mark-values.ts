import type { Prisma } from '@nexus/factory-db'
import { InvalidStateError, ValidationError } from '@nexus/factory-domain/core/errors'
import { markValueProblems, mergedMarkValues, perShipmentRowsOf, type MarkValueInput } from '@nexus/factory-domain/shipping/packaging/rules'
import { SHIPPING_MANAGE } from '@nexus/factory-domain/shipping/permissions'
import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { atPrinter, boxesWithoutPaper } from '../cartons/label-jobs'
import { labelsDue, readBench } from '../cartons/store'
import { shipmentMarkTemplate } from '../cartons/template'
import { notePrintOf } from '../ddt/note-print'
import { officeShipment } from '../shipments/shipments'
import { readShipment, type ShipmentHeader } from '../store'
import { newLabelsOf } from '../warehouse-leg/new-labels'
import { boxesPrintedAfterLeaving, markLabelsDue, storedMarkValues } from './store'

/**
 * The values the office types on a shipment for its box label's own rows "Typed on each shipment" (box labels, 2026-12-22, the
 * Owner's decision B), kept on the shipment under the row's id. The rows are those of the template that prints this shipment's
 * labels (its customer's, else the default). Nothing is required: an empty value leaves the row off the label. A changed value makes
 * the label of every closed box due again (Parcel.marksPrintedAt cleared, as a renumbered box's), so the bench and the office say
 * "print again". A value kept for a row the template no longer has stays, unread.
 */

const editable = (shipment: Pick<ShipmentHeader, 'status'>): boolean => shipment.status === 'DRAFT' || shipment.status === 'PACKED'

/** The boxes whose label is to be printed (../cartons/store labelsDue). Once the goods left: those that left without a number, until printed. */
async function dueOf(db: CommandTx, shipment: ShipmentHeader) {
  if (!editable(shipment) && shipment.status !== 'SHIPPED') return []
  const due = labelsDue(await readBench(db, shipment.id), { status: shipment.status, office: true })
  if (editable(shipment)) {
    // Printed, and never out of the printer: as good as none.
    const never = await boxesWithoutPaper(db, shipment.number, (await readBench(db, shipment.id)).parcels, serverClock.now())
    return [...due, ...never.filter((parcel) => !due.some((entry) => entry.id === parcel.id))]
  }
  // In our own warehouse, before they go on: the boxes whose label still says our address.
  if ((await db.shipmentWarehouseLeg.count({ where: { shipmentId: shipment.id, arrivedAt: { not: null } } })) > 0) {
    const fresh = ((await newLabelsOf(db, [shipment])).get(shipment.id) ?? []).filter((box) => !box.good).map((box) => box.id)
    return (await readBench(db, shipment.id)).parcels.filter((parcel) => fresh.includes(parcel.id))
  }
  const left = due.filter((parcel) => parcel.cartonNumber === null)
  const printed = left.length === 0 ? new Set<string>() : await boxesPrintedAfterLeaving(db, shipment.id)
  return left.filter((parcel) => !printed.has(parcel.id))
}

async function view(db: CommandTx, shipment: ShipmentHeader) {
  const template = await shipmentMarkTemplate(db, shipment)
  const values = await storedMarkValues(db, shipment.id)
  const due = await dueOf(db, shipment)
  const boxes = (await readBench(db, shipment.id)).parcels
  const said = await atPrinter(db, shipment.number, boxes)
  const late = new Set((await boxesWithoutPaper(db, shipment.number, boxes, serverClock.now())).map((box) => box.id))
  const note = await notePrintOf(db, shipment.id, serverClock.now())
  return {
    shipment: { id: shipment.id, number: shipment.number, status: shipment.status, version: shipment.version },
    editable: editable(shipment),
    values: perShipmentRowsOf(template?.rows ?? []).map((row) => ({ rowId: row.id, name: row.name, value: values[row.id] ?? null })),
    due: due.map((parcel) => ({ parcelId: parcel.id, number: parcel.seq })),
    prints: boxes.flatMap((box) => (said.has(box.id) ? [{ parcelId: box.id, state: said.get(box.id)!, late: late.has(box.id) }] : [])),
    note: note && { number: note.number, state: note.state, late: note.late },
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
      if (!editable(current)) throw new InvalidStateError(`The shipment is ${current.status}: its box labels change only while the goods are here (DRAFT or PACKED).`, 'Le etichette delle scatole si cambiano solo finché la merce è qui.')
      const template = await shipmentMarkTemplate(tools.tx, current)
      const problems = markValueProblems(template?.rows ?? [], body.values)
      if (problems.length > 0) throw new ValidationError(problems[0]!.message, problems)
      const before = await storedMarkValues(tools.tx, current.id)
      const { values, changed } = mergedMarkValues(before, body.values)
      let boxes = 0
      if (changed.length > 0) {
        await tools.tx.shipment.update({ where: { id: current.id }, data: { markValues: values as Prisma.InputJsonValue }, select: { id: true } })
        boxes = await markLabelsDue(tools.tx, current.id)
        tools.emit({ type: 'shipment.packing_changed', subject: current.id, companyId: current.companyId, siteId: current.siteId, payload: { shipmentId: current.id, number: current.number, status: current.status, change: 'parcels', partyId: current.partyId /* B-SA-004 */ } })
      }
      tools.audit({ action: 'shipping.saveMarkValues', recordType: 'Shipment', recordId: current.id, companyId: current.companyId, siteId: current.siteId, before: { markValues: before }, after: { markValues: values, changed, boxesDue: boxes } })
      return view(tools.tx, (await readShipment(tools.tx, current.id))!)
    },
  )
  return result
}
