import { said, DomainError, ForbiddenError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { finishRefusalPath, phoneBeganWords, planBoxes, serialNeeds, serialPlan, serialsNeededWords, weightsNeededWords, type FinishPiece, type FinishRefusalCode, type FinishTransport } from '@nexus/factory-domain/shipping/finish/rules'
import { arrangementProblems, arrangeRefusal } from '@nexus/factory-domain/shipping/own-transport/rules'
import { SHIPPING_MANAGE } from '@nexus/factory-domain/shipping/permissions'
import { ValidationError } from '@nexus/factory-domain/core/errors'
import type { CommandTools, CommandTx } from '../../../core/command'
import { mayOn, type ShippingContext } from '../access'
import { cartonLinesOf, readBench, settleBoxes } from '../cartons/store'
import { lockCells, tenantOf } from '../cells'
import { arrangeInCommand, factsOf } from '../own-transport/own-transport'
import { addParcelInCommand, changeParcelInCommand, packSerialInCommand, placeInCommand, refuseIfHeld, removeParcelInCommand } from '../packing/packing'
import { packLineOf, readContents, type ShipmentHeader } from '../store'
import type { FinishBody } from './contract'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/** The steps of the one press inside its command (./finish.ts): the pieces into the boxes, their numbers, the weights, who brings it. */

export function finishRefused(code: FinishRefusalCode, message: string, words?: { readonly en: string; readonly it: string }): never {
  throw new DomainError('conflict', message, [{ path: finishRefusalPath(code), message, ...(words ? { words } : {}) }])
}

type Contents = Awaited<ReturnType<typeof readContents>>
type Line = Contents['lines'][number]

export const pieceLabel = (line: Line): string => `${line.workOrderSize.workOrder.style.name} ${line.workOrderSize.colourway.name} ${sizeShown(line.size)}`

const countOf = (lines: readonly Line[]): Map<string, number> => {
  const counts = new Map<string, number>()
  for (const line of lines) counts.set(line.workOrderSizeId, (counts.get(line.workOrderSizeId) ?? 0) + line.quantity)
  return counts
}

/** The kinds of piece of the shipment, over all their lines. */
export function piecesOf(lines: readonly Line[]): FinishPiece[] {
  const labels = new Map(lines.map((line) => [line.workOrderSizeId, pieceLabel(line)]))
  return [...countOf(lines)].map(([cellId, quantity]) => ({ cellId, label: labels.get(cellId)!, quantity }))
}

/** The released garments with a number of their own that no shipment has, kind by kind. */
export async function freeSerialsOf(tx: CommandTx, cellIds: readonly string[]): Promise<Map<string, string[]>> {
  const free = new Map<string, string[]>()
  if (cellIds.length === 0) return free
  const rows = await tx.garmentSerial.findMany({ where: { workOrderSizeId: { in: [...new Set(cellIds)] }, status: 'RELEASED', shipmentLineId: null }, select: { serial: true, workOrderSizeId: true }, orderBy: { serial: 'asc' } })
  for (const row of rows) free.set(row.workOrderSizeId, [...(free.get(row.workOrderSizeId) ?? []), row.serial])
  return free
}

/** A kind of piece that the phone scanned in part would not add up when the box is packed: said now, in words with the way out. */
async function refuseHalfScanned(tools: CommandTools, shipmentId: string): Promise<void> {
  const bench = await readBench(tools.tx, shipmentId)
  const lines = cartonLinesOf(bench)
  const begun = bench.parcels.filter((parcel) => lines.some((line) => line.parcelId === parcel.id && line.scanned > 0 && line.scanned !== line.quantity))
  if (begun.length === 0) return
  const sum = (parcelId: string, of: (line: (typeof lines)[number]) => number) => lines.filter((line) => line.parcelId === parcelId).reduce((all, line) => all + of(line), 0)
  const words = phoneBeganWords(begun.map((parcel) => ({ seq: parcel.seq, scanned: sum(parcel.id, (line) => line.scanned), pieces: sum(parcel.id, (line) => line.quantity) })))
  finishRefused('PHONE_BEGAN', words.en, words)
}

/** The pieces into the boxes the person said, and only those boxes stay (factory-domain planBoxes). */
export async function putInBoxes(tools: CommandTools, shipment: ShipmentHeader, asked: FinishBody['boxes'], floorReason: string | null): Promise<void> {
  const { tx } = tools
  let { lines, parcels } = await readContents(tx, shipment.id)
  // A cell's lines are locked in one order for the whole press, before the first is moved.
  await lockCells(tx, tenantOf(tools.context), lines.map((line) => line.workOrderSizeId))
  const boxes = asked ?? (parcels.length > 0 ? parcels.map((parcel) => ({ parcelId: parcel.id })) : [{}])
  for (const box of boxes) if (box.parcelId && !parcels.some((parcel) => parcel.id === box.parcelId)) finishRefused('EMPTY_BOX', said('A box of this shipment is gone meanwhile: look at it again.', 'Una scatola di questa spedizione non c’è più: guardala di nuovo.'))
  const plan = planBoxes(
    piecesOf(lines),
    boxes.map((box) => ({
      ...('contents' in box && box.contents ? { said: new Map(box.contents.map((entry) => [entry.cellId, entry.quantity])) } : {}),
      now: countOf(box.parcelId ? lines.filter((line) => line.parcelId === box.parcelId) : []),
    })),
  )
  if (!plan.ok) throw new DomainError('conflict', plan.problems[0]!.message, plan.problems.map(({ path, message }) => ({ path, message })))

  const targets = new Map<string, ReadonlyMap<string, number>>()
  for (const [index, box] of boxes.entries()) {
    const parcelId = box.parcelId ?? newId()
    if (!box.parcelId) await addParcelInCommand(tools, shipment, parcelId, {})
    targets.set(parcelId, plan.boxes[index]!)
  }

  // The usual case at once: a loose line whose whole kind goes into one box.
  const loose = new Map<string, Line[]>()
  for (const line of lines) {
    if (line.parcelId !== null || lines.some((other) => other.id !== line.id && other.workOrderSizeId === line.workOrderSizeId)) continue
    const into = [...targets].find(([, contents]) => contents.get(line.workOrderSizeId) === line.quantity)
    if (into) loose.set(into[0], [...(loose.get(into[0]) ?? []), line])
  }
  for (const [parcelId, whole] of loose) {
    await refuseIfHeld(tools, shipment.id, { parcelIds: [parcelId], workOrderIds: whole.map((line) => line.workOrderId) })
    for (const line of whole) {
      await tx.shipmentLine.update({ where: { id: line.id }, data: { parcelId, version: { increment: 1 } }, select: { id: true } })
      tools.audit({ action: 'shipping.placeLine', recordType: 'ShipmentLine', recordId: line.id, companyId: shipment.companyId, siteId: shipment.siteId, before: { parcelId: null }, after: { parcelId } })
    }
  }
  // As every other move does: a box that was closed before and got more pieces is not the box its label says.
  if (loose.size > 0) await settleBoxes(tools, shipment.id, [...loose.keys()])
  // Whatever lies elsewhere, piece by piece of its kind: loose ones first, then those of a box that has too many or goes.
  for (const [parcelId, contents] of targets) {
    for (const [cellId, wanted] of contents) {
      for (let guard = 0; guard < 1000; guard++) {
        ;({ lines } = await readContents(tx, shipment.id))
        const ofCell = lines.filter((line) => line.workOrderSizeId === cellId)
        const missing = wanted - ofCell.filter((line) => line.parcelId === parcelId).reduce((sum, line) => sum + line.quantity, 0)
        if (missing <= 0) break
        const spare = (line: Line): number => (line.parcelId === null ? line.quantity : line.parcelId === parcelId ? 0 : Math.max(0, line.quantity - (targets.get(line.parcelId)?.get(cellId) ?? 0)))
        const from = ofCell.filter((line) => spare(line) > 0).sort((a, b) => Number(a.parcelId !== null) - Number(b.parcelId !== null))[0]
        if (!from) break
        await placeInCommand(tools, shipment, { lineId: from.id, parcelId, quantity: Math.min(missing, spare(from)) }, floorReason)
      }
    }
  }
  ;({ parcels } = await readContents(tx, shipment.id))
  for (const parcel of parcels.filter((entry) => !targets.has(entry.id))) await removeParcelInCommand(tools, shipment, parcel.id)
  await refuseHalfScanned(tools, shipment.id)

  // The weights, in the order of the boxes said (a box made now has none yet).
  for (const [index, parcelId] of [...targets.keys()].entries()) {
    const weight = 'grossWeightKg' in boxes[index]! ? (boxes[index] as { grossWeightKg?: string | undefined }).grossWeightKg : undefined
    if (weight !== undefined) await changeParcelInCommand(tools, shipment, parcelId, { grossWeightKg: weight })
  }
}

const sameContents = (said: readonly { readonly cellId: string; readonly quantity: number }[], there: ReadonlyMap<string, number>): boolean => {
  const kinds = said.filter((entry) => entry.quantity > 0)
  return kinds.length === there.size && kinds.every((entry) => there.get(entry.cellId) === entry.quantity)
}

/**
 * Only the weights of boxes that are there (a floor device, and a shipment packed before its paper is made). Who says what lies in them says what
 * is there, or is refused: a window that was open while the phone packed must not move a piece. A weight that is the box's own already changes
 * nothing: a box with the courier's label on it, bought for this weight, is left alone and its paper is made.
 */
export async function weighBoxes(tools: CommandTools, shipment: ShipmentHeader, asked: FinishBody['boxes']): Promise<void> {
  if (!asked) return
  const { lines, parcels } = await readContents(tools.tx, shipment.id)
  for (const box of asked) {
    if (!box.parcelId) finishRefused('NOT_IN_A_BOX', said('Say which box: a new one is made at the packing.', 'Indica quale scatola: una nuova si fa all’imballaggio.'))
    if (box.contents !== undefined && !sameContents(box.contents, countOf(lines.filter((line) => line.parcelId === box.parcelId)))) finishRefused('PACKED_ALREADY', said('What lies in the boxes is said at the packing, not here.', 'Che cosa c’è nelle scatole si dice all’imballaggio, non qui.'))
    if (box.grossWeightKg === undefined || parcels.find((parcel) => parcel.id === box.parcelId)?.grossWeightKg?.equals(box.grossWeightKg)) continue
    await changeParcelInCommand(tools, shipment, box.parcelId, { grossWeightKg: box.grossWeightKg })
  }
}

/** The garments with a number of their own take it: those said, and those where there is no choice (`byItself`). */
export async function takeSerials(tools: CommandTools, shipment: ShipmentHeader, said: readonly string[], byItself: boolean): Promise<void> {
  const { lines } = await readContents(tools.tx, shipment.id)
  const open = lines.filter((line) => line.workOrderSize.workOrder.style.garmentTracking === 'SERIAL' && line.serials.length < line.quantity)
  if (open.length === 0) return
  const needs = serialNeeds(open.map(packLineOf), new Map(open.map((line) => [line.workOrderSizeId, pieceLabel(line)])), await freeSerialsOf(tools.tx, open.map((line) => line.workOrderSizeId)))
  const plan = serialPlan(needs, said)
  const go = byItself ? plan.take : plan.take.filter((entry) => said.includes(entry.serial))
  for (const { serial, lineId } of go) {
    const parcelId = lines.find((line) => line.id === lineId)?.parcelId
    await packSerialInCommand(tools, shipment, { serial, ...(parcelId ? { parcelId } : {}) })
  }
  if (byItself && plan.open.length > 0) finishRefused('SERIALS_NEEDED', serialsNeededWords(plan.open))
}

/** Every box weighed, in the words of the window (a delivery note always says the weight). */
export async function assertWeighed(tx: CommandTx, shipmentId: string): Promise<void> {
  const unweighed = await tx.parcel.findMany({ where: { shipmentId, grossWeightKg: null }, select: { seq: true } })
  if (unweighed.length > 0) finishRefused('WEIGHT_NEEDED', weightsNeededWords(unweighed.map((parcel) => parcel.seq)))
}

const clean = (value: string | null | undefined): string | null => (value === undefined || value === null || value.trim() === '' ? null : value.trim())

const TRANSPORT_OF = { COURIER: 'CARRIER', OUR_DRIVER: 'SENDER', THEY_COLLECT: 'RECIPIENT' } as const satisfies Record<FinishTransport, string>

/** Who brings it, when the person said another than the shipment has (shipping.manage; never once a paper or a label names it). */
export async function sayTransport(tools: CommandTools, context: ShippingContext, shipment: ShipmentHeader, asked: FinishBody['transport']): Promise<void> {
  if (!asked) return
  if (context.audience !== 'office' || !mayOn(context, SHIPPING_MANAGE, shipment)) throw new ForbiddenError()
  const facts = await factsOf(tools.tx, shipment)
  const code = clean(asked.courierCode)
  const name = clean(asked.courierName)
  const number = asked.trackingNumber === undefined ? facts.manualTrackingNumber : clean(asked.trackingNumber)
  const transportBy = TRANSPORT_OF[asked.kind]
  const sameCourier = shipment.transportBy === transportBy && (asked.kind !== 'COURIER' || (code === null && name === null) || (code === shipment.carrierCode && (name === null || name === shipment.carrierName)))
  if (sameCourier && (asked.kind !== 'COURIER' || number === facts.manualTrackingNumber)) return
  if (asked.kind === 'THEY_COLLECT') {
    // A note or a bought label names the courier: first take that back, as for any other change of who brings it.
    const refusal = arrangeRefusal(facts)
    if (refusal) throw new DomainError('conflict', refusal.message, [{ path: `refusal/${refusal.code}`, message: refusal.message }])
    await tools.tx.shipment.update({ where: { id: shipment.id }, data: { transportBy: 'RECIPIENT', carrierCode: null, carrierName: null, serviceCode: null, integrationAccountId: null, manualTrackingNumber: null, manualTrackingUrl: null }, select: { id: true } })
    tools.audit({ action: 'shipping.arrangeTransport', recordType: 'Shipment', recordId: shipment.id, companyId: shipment.companyId, siteId: shipment.siteId, before: { transportBy: shipment.transportBy, carrierCode: shipment.carrierCode, carrierName: shipment.carrierName }, after: { mode: 'CUSTOMER_COLLECTS', transportBy: 'RECIPIENT' } })
    return
  }
  // A courier the site's own connection makes labels for keeps it while no number is typed; any other is booked by hand.
  const body = asked.kind === 'OUR_DRIVER' ? { mode: 'OWN_VAN' as const } : { mode: 'MANUAL_CARRIER' as const, carrierCode: sameCourier ? shipment.carrierCode : code, carrierName: sameCourier ? shipment.carrierName : name, trackingNumber: number }
  const problems = arrangementProblems(body)
  if (problems.length > 0) throw new ValidationError(problems[0]!.message, problems)
  await arrangeInCommand(tools, shipment.id, body)
}
