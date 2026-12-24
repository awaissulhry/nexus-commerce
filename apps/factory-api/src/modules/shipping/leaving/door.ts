import type { CheckResult, OverrideInput } from '@nexus/factory-domain/core/overrides'
import { owedAmong } from '@nexus/factory-domain/production/serials/owed'
import type { OrderWarningKind } from '@nexus/factory-domain/sales/warnings/kinds'
import { labelJobKind } from '@nexus/factory-domain/shipping/reprint/rules'
import { boxLabelsCheck, courierLabelCheck, doorRefusal, GARMENT_LABELS_OWED, inDoorOrder, labelsOwedCheck, noteNotOutCheck, saysByCustomer, withBoxAnswer, type DoorBox } from '@nexus/factory-domain/shipping/leaving/door'
import type { CommandTools, CommandTx } from '../../../core/command'
import { passChecks } from '../../../platform/overrides/overrides'
import { shipmentGate } from '../../compliance/gates/at-steps'
import { labelsOwedOn } from '../../production/serials/owed'
import { boxesWithOldLabel, boxesWithoutPaper } from '../cartons/label-jobs'
import { labelsDue, readBench, labelPrints } from '../cartons/store'
import { notePrintOf } from '../ddt/note-print'
import { lawPapersChecks } from '../documents/law'
import { boxesWithoutCourierLabel } from '../labels/store'
import type { ShipmentHeader } from '../store'
import { newLabelsOf } from '../warehouse-leg/new-labels'
import { leavingWarningsOf } from '../warehouse-leg/payment'

/**
 * THE question where goods leave (factory-domain shipping/leaving/door), one function for every door: "It left" and the note that lets them
 * leave (../ddt/ddt.ts), "Pack… and it leaves" (../finish, through them), "Send on" (../warehouse-leg/legs.ts) and "Send pieces"
 * (../warehouse-parts/acts.ts). The papers of the law, garments without a label, a box label that is not true any more, a delivery note that never came out of the printer, a box without the courier's label, what the door itself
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
  /**
   * What is asked about the boxes' labels. ASK: every label that may not be true. PRINTS: this press prints those that are due by itself, and asks only
   * about labels that were sent before and never called printed: it prints nothing for them. NONE: the boxes stay, single pieces go with a paper of
   * their own.
   */
  readonly boxLabels: 'ASK' | 'PRINTS' | 'NONE'
  /**
   * What was to be asked about the boxes' labels before this press changed anything (labelsToAskNow): exactly these are asked, and nothing about what
   * the press itself makes due, for nobody could have printed that before. Without it, what is so at the door.
   */
  readonly labelsBefore?: readonly AskedBox[]
  /** Where the goods go now, when that is not the shipment's own address. */
  readonly to?: unknown
  /** The rules of the market were asked in this command already (../shipments/leave.ts goodsMayGoInCommand). */
  readonly marketAsked?: boolean | undefined
  readonly override?: OverrideInput | null | undefined
  readonly overrides?: readonly OrderWarningKind[] | null | undefined
}

/** Garments among those that leave now that have no label yet, and those whose label nobody looked at (production/serials/owed: the one count of every page). */
export async function labelsOwedAtDoor(tx: CommandTx, shipmentId: string, pieces?: Door['pieces']): Promise<{ readonly owed: number; readonly toLook: number }> {
  const { lines } = await labelsOwedOn(tx, { shipmentId })
  if (lines.every((line) => line.owed === 0 && line.toLook === 0)) return { owed: 0, toLook: 0 }
  const rows = await tx.shipmentLine.findMany({ where: { shipmentId, ...(pieces ? { id: { in: pieces.map((piece) => piece.shipmentLineId) } } : {}) }, select: { id: true, workOrderSizeId: true, quantity: true } })
  const sum = (counts: readonly number[]) => counts.reduce((all, count) => all + count, 0)
  const each = lines.map((line) => {
    const own = rows.filter((row) => row.workOrderSizeId === line.workOrderSizeId)
    const going = pieces?.filter((piece) => own.some((row) => row.id === piece.shipmentLineId)) ?? null
    const garments = sum(going ? going.map((piece) => piece.quantity) : own.map((row) => row.quantity))
    const among = (serials: readonly { readonly serial: string }[]) => serials.filter((serial) => going === null || going.some((piece) => piece.serials.includes(serial.serial))).length
    if (line.tracking === 'SERIAL') return { owed: among(line.serials), toLook: among(line.looks) }
    return { owed: going === null ? line.owed : owedAmong(line.owed, garments), toLook: owedAmong(line.toLook, garments) }
  })
  return { owed: sum(each.map((line) => line.owed)), toLook: sum(each.map((line) => line.toLook)) }
}

/** A box the door asks about, and which one it is. */
export type AskedBox = DoorBox & { readonly id: string }

type LabelBox = { readonly id: string; readonly seq: number; readonly cartonNumber: number | null; readonly marksPrintedAt: Date | null }
const numberOn = (box: LabelBox): number => box.cartonNumber ?? box.seq

/**
 * The boxes the door asks about: those whose label is due again (printed on a printer or as a PDF, and not true since), those whose new label was
 * sent while the old one is on them, and those whose only label never came out. Out of our own warehouse the label says that warehouse: every box
 * needs a new one (../warehouse-leg/new-labels).
 */
async function boxesToPrintAgain(tx: CommandTx, shipment: Pick<ShipmentHeader, 'id' | 'number' | 'status' | 'salesOrderId'>, way: { readonly onward: boolean; readonly askDue: boolean }, now: Date): Promise<AskedBox[]> {
  const asked = async (due: readonly LabelBox[], sent: readonly LabelBox[], silent: readonly LabelBox[]): Promise<AskedBox[]> => {
    const old = await boxesWithOldLabel(tx, shipment, sent.map((box) => box.id))
    return [
      ...(way.askDue ? await printedBefore(tx, shipment, due) : []),
      ...sent.filter((box) => old.has(box.id)).map((box) => ({ id: box.id, seq: numberOn(box), printedBefore: true, newSent: true })),
      ...silent.filter((box) => !old.has(box.id)).map((box) => ({ id: box.id, seq: numberOn(box), printedBefore: true, neverCame: true })),
    ]
  }
  if (way.onward) {
    const boxes = (await newLabelsOf(tx, [shipment])).get(shipment.id) ?? []
    return asked(boxes.filter((box) => !box.good && !box.notOut), boxes.filter((box) => box.good || box.notOut), boxes.filter((box) => box.notOut))
  }
  const bench = await readBench(tx, shipment.id)
  const due = labelsDue(bench, { status: shipment.status, office: true })
  const sent = bench.parcels.filter((box) => box.marksPrintedAt !== null && !due.some((entry) => entry.id === box.id))
  return asked(due, sent, await boxesWithoutPaper(tx, shipment.number, sent, now))
}

/** Inside a command that may change the boxes before the goods leave with it: what is to be asked of their labels now, for the door later (`labelsBefore`). */
export const labelsToAskNow = (tx: CommandTx, shipment: Pick<ShipmentHeader, 'id' | 'number' | 'status' | 'salesOrderId'>, now: Date): Promise<AskedBox[]> => boxesToPrintAgain(tx, shipment, { onward: false, askDue: true }, now)

/**
 * The boxes that had a label and were opened again since: nobody can print them while they are open, so there is nothing to ask. The press that closes
 * them makes a new label; until that one is on, the old one may be, with an address of before.
 */
export async function boxesOpenedAgain(tx: CommandTx, shipment: Pick<ShipmentHeader, 'id' | 'number' | 'status'>): Promise<AskedBox[]> {
  if (shipment.status !== 'DRAFT') return []
  const bench = await readBench(tx, shipment.id)
  const open = bench.parcels.filter((parcel) => !labelPrints(bench, parcel, { status: shipment.status, office: true }))
  return (await printedBefore(tx, shipment, open)).filter((box) => box.printedBefore)
}

/** Of these boxes those that still are there, by the number they have now. */
export async function stillThere(tx: CommandTx, shipmentId: string, before: readonly AskedBox[]): Promise<AskedBox[]> {
  if (before.length === 0) return []
  const { parcels } = await readBench(tx, shipmentId)
  return before.flatMap((box) => parcels.filter((parcel) => parcel.id === box.id).map((parcel) => ({ ...box, seq: numberOn(parcel) })))
}

/** Which of these boxes had a label once: on a printer, or as a PDF. */
async function printedBefore(tx: CommandTx, shipment: Pick<ShipmentHeader, 'id' | 'number'>, due: readonly LabelBox[]): Promise<AskedBox[]> {
  if (due.length === 0) return []
  const jobs = await tx.printJob.findMany({ where: { recordType: 'Parcel', recordId: { in: due.map((box) => box.id) }, labelKind: 'CARTON', status: { not: 'FAILED' } }, select: { recordId: true, scanId: true, labelKind: true } })
  const pdfs = await tx.auditLog.findMany({ where: { recordType: 'Shipment', recordId: shipment.id, action: 'shipping.marksPdf' }, select: { after: true } })
  // A courier's label is a print of the box too, and no label of ours.
  const printed = new Set([...jobs.filter((job) => labelJobKind(job, shipment.number) === 'MARKS').map((job) => job.recordId), ...pdfs.flatMap((row) => ((row.after as { cartons?: readonly { parcelId: string }[] } | null)?.cartons ?? []).map((carton) => carton.parcelId))])
  return due.map((box) => ({ id: box.id, seq: numberOn(box), printedBefore: box.marksPrintedAt !== null || printed.has(box.id) }))
}

/** Whether the last answer about the garments' labels of this shipment was that the customer puts them on. */
async function customerPutsLabels(tx: CommandTx, shipmentId: string): Promise<boolean> {
  const last = await tx.auditLog.findFirst({ where: { recordType: 'Shipment', recordId: shipmentId, after: { path: ['overridden', 'codes'], array_contains: [GARMENT_LABELS_OWED] } }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { after: true } })
  return saysByCustomer((last?.after as { overridden?: { reason?: string } } | null)?.overridden?.reason ?? '')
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
  if (!door.marketAsked) await shipmentGate(tools, shipment.id, { ...(door.to !== undefined ? { to: door.to } : {}), ...(styleIds ? { styleIds } : {}) })
  // From our own warehouse: what was said at the factory's door holds on.
  const byCustomer = (door.to !== undefined || door.pieces !== undefined) && (await customerPutsLabels(tx, shipment.id))
  const { owed, toLook } = byCustomer ? { owed: 0, toLook: 0 } : await labelsOwedAtDoor(tx, shipment.id, door.pieces)
  const labels = labelsOwedCheck(owed, toLook)
  const boxes = door.boxLabels === 'NONE' ? [] : door.labelsBefore ? await stillThere(tx, shipment.id, door.labelsBefore) : await boxesToPrintAgain(tx, shipment, { onward: door.to !== undefined, askDue: door.boxLabels === 'ASK' }, tools.now)
  // The note that travels with them, where the goods leave the factory. A press that prints it itself asks nothing: the page watches that print. Out of
  // our own warehouse it came with the goods.
  const note = door.boxLabels === 'ASK' && door.to === undefined && door.pieces === undefined ? await notePrintOf(tx, shipment.id, tools.now) : null
  // The label of the courier, where the goods leave the factory by one: after that none can be bought.
  const courier = door.to === undefined && door.pieces === undefined ? courierLabelCheck(await boxesWithoutCourierLabel(tx, shipment)) : null
  // A reason about something else passes no old label: that has answers of its own.
  const override = withBoxAnswer(door.override)
  const stops = inDoorOrder([
    ...(await lawPapersChecks(tx, shipment.id, { ...door.law, styleIds })),
    ...(labels ? [labels] : []),
    ...boxLabelsCheck(boxes),
    ...(note?.late ? [noteNotOutCheck(note.number)] : []),
    ...(courier ? [courier] : []),
    ...(door.more ?? []),
  ])
  const warnings = await leavingWarningsOf(tx, shipment, { toOurWarehouse: door.toOurWarehouse, ...(door.pieces ? { lineIds: door.pieces.map((piece) => piece.shipmentLineId) } : {}) })
  const refusal = doorRefusal({ stops, warnings }, { override, overrides: door.overrides })
  if (refusal) throw refusal
  const passed = await passChecks(tools, stops, override)
  return { warnings, passed }
}
