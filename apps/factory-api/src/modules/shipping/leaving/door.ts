import type { CheckResult, OverrideInput } from '@nexus/factory-domain/core/overrides'
import { owedAmong } from '@nexus/factory-domain/production/serials/owed'
import type { OrderWarningKind } from '@nexus/factory-domain/sales/warnings/kinds'
import { labelJobKind } from '@nexus/factory-domain/shipping/reprint/rules'
import { boxLabelsCheck, doorRefusal, inDoorOrder, labelsOwedCheck } from '@nexus/factory-domain/shipping/leaving/door'
import type { CommandTools, CommandTx } from '../../../core/command'
import { passChecks } from '../../../platform/overrides/overrides'
import { shipmentGate } from '../../compliance/gates/at-steps'
import { labelsOwedOn } from '../../production/serials/owed'
import { boxesWithoutPaper } from '../cartons/label-jobs'
import { labelsDue, readBench } from '../cartons/store'
import { lawPapersChecks } from '../documents/law'
import type { ShipmentHeader } from '../store'
import { newLabelsOf } from '../warehouse-leg/new-labels'
import { leavingWarningsOf } from '../warehouse-leg/payment'

/**
 * THE question where goods leave (factory-domain shipping/leaving/door), one function for every door: "It left" and the note that lets them
 * leave (../ddt/ddt.ts), "Pack… and it leaves" (../finish, through them), "Send on" (../warehouse-leg/legs.ts) and "Send pieces"
 * (../warehouse-parts/acts.ts). The papers of the law, garments without a label, a box label that is not true any more, what the door itself
 * asks (`more`), a payment and a price: all in one refusal, then the requirements of the market the goods go to. A new door calls it.
 */
export interface Door {
  /** The first stop is a warehouse of ours: the goods stay ours, so nothing is asked about the money. */
  readonly toOurWarehouse: boolean
  /** Whether the papers of the law hold on the way still to come, and whether this person may open that gate. */
  readonly law: { readonly holds: boolean; readonly mayPass: boolean }
  /** What this door alone asks. */
  readonly more?: readonly CheckResult[]
  /** Only these lines leave, with how many garments of each and, of garments with a number of their own, which. */
  readonly pieces?: readonly { readonly shipmentLineId: string; readonly quantity: number; readonly serials: readonly string[] }[]
  /** The boxes stand where their labels print, and this press does not print them itself: a label that is not true any more is asked about. */
  readonly boxLabels: boolean
  /** Where the goods go now, when that is not the shipment's own address. */
  readonly to?: unknown
  readonly override?: OverrideInput | null | undefined
  readonly overrides?: readonly OrderWarningKind[] | null | undefined
}

/** Garments among those that leave now that have no label yet (production/serials/owed: the one count of every page). */
export async function labelsOwedAtDoor(tx: CommandTx, shipmentId: string, pieces?: Door['pieces']): Promise<number> {
  const { total, lines } = await labelsOwedOn(tx, { shipmentId })
  if (!pieces || total === 0) return total
  const cellOf = new Map((await tx.shipmentLine.findMany({ where: { id: { in: pieces.map((piece) => piece.shipmentLineId) } }, select: { id: true, workOrderSizeId: true } })).map((line) => [line.id, line.workOrderSizeId]))
  return lines.reduce((sum, line) => {
    const own = pieces.filter((piece) => cellOf.get(piece.shipmentLineId) === line.workOrderSizeId)
    if (line.tracking === 'SERIAL') return sum + line.serials.filter((serial) => own.some((piece) => piece.serials.includes(serial.serial))).length
    return sum + owedAmong(line.owed, own.reduce((count, piece) => count + piece.quantity, 0))
  }, 0)
}

/**
 * The boxes whose printed label is not true any more: printed on a printer or as a PDF, and due again since. Out of our own warehouse the label
 * says that warehouse: every box needs a new one (../warehouse-leg/new-labels).
 */
async function boxesToPrintAgain(tx: CommandTx, shipment: Pick<ShipmentHeader, 'id' | 'number' | 'status' | 'salesOrderId'>, onward: boolean, now: Date): Promise<{ seq: number; printedBefore: boolean; neverCame: boolean }[]> {
  if (onward) return printedBefore(tx, shipment, ((await newLabelsOf(tx, [shipment])).get(shipment.id) ?? []).filter((box) => !box.good))
  const bench = await readBench(tx, shipment.id)
  const due = labelsDue(bench, { status: shipment.status, office: true })
  // Printed, true, and still not on paper: the printer is off, or it failed.
  const never = (await boxesWithoutPaper(tx, shipment.number, bench.parcels, now)).filter((box) => !due.some((entry) => entry.id === box.id))
  return [...(await printedBefore(tx, shipment, due)), ...never.map((box) => ({ seq: box.cartonNumber ?? box.seq, printedBefore: true, neverCame: true }))]
}

/** Which of these boxes had a label once: on a printer, or as a PDF. */
async function printedBefore(tx: CommandTx, shipment: Pick<ShipmentHeader, 'id' | 'number'>, due: readonly { readonly id: string; readonly seq: number; readonly cartonNumber: number | null; readonly marksPrintedAt: Date | null }[]): Promise<{ seq: number; printedBefore: boolean; neverCame: boolean }[]> {
  if (due.length === 0) return []
  const jobs = await tx.printJob.findMany({ where: { recordType: 'Parcel', recordId: { in: due.map((box) => box.id) }, labelKind: 'CARTON', status: { not: 'FAILED' } }, select: { recordId: true, scanId: true, labelKind: true } })
  const pdfs = await tx.auditLog.findMany({ where: { recordType: 'Shipment', recordId: shipment.id, action: 'shipping.marksPdf' }, select: { after: true } })
  // A courier's label is a print of the box too, and no label of ours.
  const printed = new Set([...jobs.filter((job) => labelJobKind(job, shipment.number) === 'MARKS').map((job) => job.recordId), ...pdfs.flatMap((row) => ((row.after as { cartons?: readonly { parcelId: string }[] } | null)?.cartons ?? []).map((carton) => carton.parcelId))])
  return due.map((box) => ({ seq: box.cartonNumber ?? box.seq, printedBefore: box.marksPrintedAt !== null || printed.has(box.id), neverCame: false }))
}

/**
 * Inside the command of a door, the shipment's row locked: refuses with all that is still asked, else passes what the person passed (the audit
 * row keeps the stops with their words) and answers the warnings to keep on it (`passedWarningsAfter`).
 */
export async function askAtTheDoor(tools: CommandTools, shipment: ShipmentHeader, door: Door): Promise<{ readonly warnings: OrderWarningKind[]; readonly passed: readonly CheckResult[] }> {
  const { tx } = tools
  const styleIds = door.pieces
    ? [...new Set((await tx.shipmentLine.findMany({ where: { id: { in: door.pieces.map((piece) => piece.shipmentLineId) } }, select: { workOrderSize: { select: { workOrder: { select: { styleId: true } } } } } })).map((line) => line.workOrderSize.workOrder.styleId))]
    : undefined
  // First what nobody passes: a rule of the market the goods go to. Then nobody answers a question for nothing (withGateRecords keeps the refusal).
  await shipmentGate(tools, shipment.id, { ...(door.to !== undefined ? { to: door.to } : {}), ...(styleIds ? { styleIds } : {}) })
  const labels = labelsOwedCheck(await labelsOwedAtDoor(tx, shipment.id, door.pieces))
  const boxes = door.boxLabels ? boxLabelsCheck(await boxesToPrintAgain(tx, shipment, door.to !== undefined, tools.now)) : null
  const stops = inDoorOrder([
    ...(await lawPapersChecks(tx, shipment.id, { ...door.law, styleIds })),
    ...(labels ? [labels] : []),
    ...(boxes ? [boxes] : []),
    ...(door.more ?? []),
  ])
  const warnings = await leavingWarningsOf(tx, shipment, { toOurWarehouse: door.toOurWarehouse, ...(door.pieces ? { lineIds: door.pieces.map((piece) => piece.shipmentLineId) } : {}) })
  const refusal = doorRefusal({ stops, warnings }, door)
  if (refusal) throw refusal
  const passed = await passChecks(tools, stops, door.override)
  return { warnings, passed }
}
