import { inWords } from '@nexus/factory-domain/core/errors'
import type { Prisma } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { standingScans } from '@nexus/factory-domain/production/scans/rules'
import { basketTake, cellsOfPiece, takeInto, takeOutOf, type CartonParcel, type ScannedPiece } from '@nexus/factory-domain/shipping/cartons/rules'
import type { CommandTools, CommandTx } from '../../../core/command'
import { readBundleScans, readOperationsOf } from '../../production/scans/store'
import type { ShipmentHeader } from '../store'
import { actorIdOf, changeContents, moveGarment, refused } from './garments'
import { cartonLinesOf, cartonParcelsOf, readBench, type Bench } from './store'
import { cardNumbers } from '../shipments/held-back'

/**
 * The card of a basket at the packing bench: one scan puts all its garments into the carton (its serials with them), one scan takes them
 * out again. Which basket lies in which carton is kept beside the counts (factory-db ParcelBasket): a card scanned twice counts once, the
 * phone lists the box by its baskets, and the baskets of a closed box are through packing. A garment's own label moves its basket's count
 * too, so a box packed label by label says the same.
 *
 * Everything here runs inside a command on the DRAFT shipment, behind its row lock and the cell's shipping lock.
 */

export type BasketPiece = Extract<ScannedPiece, { kind: 'BASKET' }>
type BasketRef = Pick<BasketPiece, 'bundleId' | 'workOrderId' | 'cellId'>

/** Shipments that still hold what lies in their cartons: a cancelled one gave it back, a returned one brought it home. */
const GOING: Prisma.ShipmentWhereInput = { status: { notIn: ['CANCELLED', 'RETURNED'] } }

/** The basket's count in the carton changed by `by` garments (a row is never changed: the new count is a new row). */
async function changeBasket(tools: CommandTools, shipment: ShipmentHeader, parcelId: string, basket: BasketRef, by: number): Promise<void> {
  const row = await tools.tx.parcelBasket.findFirst({ where: { parcelId, bundleId: basket.bundleId }, select: { id: true, quantity: true } })
  if (row) await tools.tx.parcelBasket.delete({ where: { id: row.id }, select: { id: true } })
  const quantity = (row?.quantity ?? 0) + by
  if (quantity < 1) return
  await tools.tx.parcelBasket.create({
    data: { id: newId(), siteId: shipment.siteId, partyId: shipment.partyId, shipmentId: shipment.id, parcelId, workOrderId: basket.workOrderId, bundleId: basket.bundleId, workOrderSizeId: basket.cellId, quantity, createdAt: tools.now, createdById: actorIdOf(tools) },
    select: { id: true },
  })
}

/**
 * The garments of these baskets that the quality step did not find bad, by basket: a release of the whole lot counts the garments of every
 * basket, also those of one that was sent back for rework or scrapped, and its card must not put them into a box. A basket the quality step
 * has no report of keeps all of its garments (the lot was checked by its sample).
 */
export async function passedInLot(db: CommandTx, baskets: readonly { readonly bundleId: string; readonly workOrderId: string; readonly quantity: number }[]): Promise<Map<string, number>> {
  const passed = new Map(baskets.map((basket) => [basket.bundleId, basket.quantity]))
  if (baskets.length === 0) return passed
  const operations = await readOperationsOf(db, baskets.map((basket) => basket.workOrderId))
  const checks = new Set([...operations.values()].flat().flatMap((operation) => (operation.workCentreKind === 'INSPECTION' ? [operation.id] : [])))
  if (checks.size === 0) return passed
  for (const basket of baskets) {
    for (const report of standingScans(await readBundleScans(db, basket.bundleId)).values()) {
      if (checks.has(report.workOrderOperationId)) passed.set(basket.bundleId, Math.min(passed.get(basket.bundleId)!, report.goodQuantity))
    }
  }
  return passed
}

/** The garments of a basket quality released: its own releases less what was taken back; with a release of the whole lot, those not found bad. */
async function releasedOf(tx: CommandTx, piece: BasketPiece): Promise<number> {
  const releases = await tx.qualityRelease.findMany({ where: { workOrderSizeId: piece.cellId, OR: [{ bundleId: piece.bundleId }, { bundleId: null }] }, select: { bundleId: true, quantity: true, reversals: { select: { quantity: true } } } })
  const net = (own: boolean) => releases.filter((release) => (release.bundleId !== null) === own).reduce((sum, release) => sum + release.quantity - release.reversals.reduce((back, reversal) => back + reversal.quantity, 0), 0)
  return net(false) > 0 ? Math.max(net(true), (await passedInLot(tx, [piece])).get(piece.bundleId)!) : net(true)
}

export interface BasketPlan {
  /** The garments that go in. */
  readonly quantity: number
  /** For garments traced by serial: the serials that go in, one for each. */
  readonly serials: readonly { readonly id: string; readonly shipmentLineId: string | null }[] | null
}

/** What the basket's card puts into this carton (null: a new one), or its refusal in words. `beyond`: the shipment carries garments before their release, with a reason. */
export async function planBasket(tx: CommandTx, bench: Bench, piece: BasketPiece, carton: CartonParcel | null, beyond: boolean): Promise<BasketPlan> {
  const lines = cartonLinesOf(bench)
  const cells = cellsOfPiece(piece, lines, () => null)
  if (!cells.ok) refused(cells.refusal)
  const own = lines.filter((line) => line.cellId === piece.cellId)
  const rows = await tx.parcelBasket.findMany({ where: { bundleId: piece.bundleId, shipment: GOING }, select: { parcelId: true, quantity: true } })
  const sum = (inThis: boolean) => rows.filter((row) => (row.parcelId === carton?.id) === inThis).reduce((total, row) => total + row.quantity, 0)
  const decided = basketTake({ code: piece.code, quantity: piece.quantity, released: beyond ? piece.quantity : await releasedOf(tx, piece), here: sum(true), elsewhere: sum(false), wanted: own.reduce((left, line) => left + line.quantity - line.scanned, 0) })
  if (!decided.ok) refused(decided.refusal)
  if (!own.some((line) => line.serialTracked)) return { quantity: decided.quantity, serials: null }

  const serials = await tx.garmentSerial.findMany({ where: { bundleId: piece.bundleId, parcelId: null }, select: { id: true, serial: true, status: true, shipmentLineId: true }, orderBy: { serial: 'asc' } })
  const packable = serials.filter((serial) => serial.status === 'RELEASED' && (serial.shipmentLineId === null || own.some((line) => line.id === serial.shipmentLineId)))
  // Each of these garments ships under its own number: without its label nobody can say which one it is.
  if (serials.length === 0) refused({ code: 'SERIAL_NEEDED', ...inWords(`The garments of basket ${piece.code} are traced by serial and have no label yet: print their labels, then scan the card again.`, `I capi del cesto ${piece.code} si seguono per matricola e non hanno ancora l’etichetta: stampa le etichette, poi scansiona di nuovo il cartellino.`) })
  if (packable.length === 0) refused({ code: 'NOT_RELEASED', ...inWords(`No garment of basket ${piece.code} is released: only garments quality released are packed (QHS-073).`, `Nessun capo del cesto ${piece.code} è rilasciato: si imballano solo i capi rilasciati dalla qualità.`) })
  // Garments of this size came back, or were put back by hand: the numbers that wait or were scrapped stay out. One whose number nobody knows: the card
  // cannot say which one it is, so each garment in the hand says its own.
  const { leftOut, unknown } = await cardNumbers(tx, piece.cellId)
  if (unknown === 'WAITS') refused({ code: 'SERIAL_NEEDED', ...inWords(`A garment like those of basket ${piece.code} came back and waits for Quality: scan each garment's own number, not the card.`, `Un capo come quelli del cesto ${piece.code} è tornato e aspetta la qualità: scansiona il numero di ogni capo, non il cartellino.`) })
  if (unknown === 'SCRAPPED') refused({ code: 'SERIAL_NEEDED', ...inWords(`A garment like those of basket ${piece.code} was scrapped, and nobody said which number it had: scan each garment's own number, not the card.`, `Un capo come quelli del cesto ${piece.code} è stato scartato e nessuno ha detto che numero aveva: scansiona il numero di ogni capo, non il cartellino.`) })
  const chosen = packable.filter((serial) => !leftOut.has(serial.serial)).slice(0, decided.quantity)
  if (chosen.length === 0) refused({ code: 'SERIAL_NEEDED', ...inWords(`The garments of basket ${piece.code} came back: each one waits for Quality or was scrapped. If you have a good one in your hand, scan its own number.`, `I capi del cesto ${piece.code} sono tornati: ognuno aspetta la qualità o è stato scartato. Se ne hai in mano uno buono, scansiona il suo numero.`) })
  return { quantity: chosen.length, serials: chosen.map((serial) => ({ id: serial.id, shipmentLineId: serial.shipmentLineId })) }
}

/** The basket a garment's own label belongs to, when that is a live basket of the garment's cell (else nothing is listed). */
export async function changeBasketOfLabel(tools: CommandTools, shipment: ShipmentHeader, parcelId: string, basket: { readonly bundleId: string | null; readonly workOrderId: string; readonly cellId: string }, by: 1 | -1): Promise<void> {
  if (basket.bundleId === null) return
  const live = await tools.tx.bundle.findFirst({ where: { id: basket.bundleId, workOrderSizeId: basket.cellId, status: { not: 'VOID' } }, select: { id: true } })
  if (live) await changeBasket(tools, shipment, parcelId, { bundleId: live.id, workOrderId: basket.workOrderId, cellId: basket.cellId }, by)
}

/** Puts the planned garments into the carton. Answers the line that holds them now. */
export async function basketIntoCarton(tools: CommandTools, shipment: ShipmentHeader, piece: BasketPiece, plan: BasketPlan, cartonId: string, options: { readonly packedAt: Date; readonly floorReason: string | null }): Promise<{ readonly lineId: string; readonly moved: boolean; readonly leftParcels: readonly string[] }> {
  const { tx } = tools
  const serials = plan.serials ? [...plan.serials] : null
  const leftParcels: string[] = []
  let left = plan.quantity
  let lineId = ''
  let moved = false
  while (left > 0) {
    const bench = await readBench(tx, shipment.id)
    const lines = cartonLinesOf(bench)
    const serial = serials?.shift() ?? null
    const decided = takeInto(lines, [piece.cellId], cartonParcelsOf(bench), cartonId, { serial: serial !== null, serialLineId: serial?.shipmentLineId ?? null })
    if (!decided.ok) refused(decided.refusal)
    const { take } = decided
    const sourceId = take.kind === 'MOVE' ? take.fromLineId : take.lineId
    const source = bench.lines.find((line) => line.id === sourceId)!
    const facts = lines.find((line) => line.id === sourceId)!
    const count = serial ? 1 : Math.min(left, facts.quantity - facts.scanned)
    if (take.kind === 'MOVE') {
      if (source.parcelId !== null) leftParcels.push(source.parcelId)
      const whole = take.intoLineId === null && count === source.quantity && facts.scanned === 0
      // A serial on the line that gives up its garment leaves it first, then follows the garment.
      if (serial?.shipmentLineId && !whole) await tx.garmentSerial.update({ where: { id: serial.id }, data: { shipmentLineId: null, version: { increment: 1 } }, select: { id: true } })
      const holder = await moveGarment(tools, shipment, source, take.intoLineId ? bench.lines.find((line) => line.id === take.intoLineId)! : null, cartonId, whole, options.floorReason, count)
      lineId = holder.id
      moved = true
    } else lineId = source.id
    // An ATTACH only gives the serial its carton: the garment is counted there already.
    if (take.kind !== 'ATTACH') await changeContents(tools, shipment, { id: lineId, parcelId: cartonId, size: source.size }, count)
    if (serial) await tx.garmentSerial.update({ where: { id: serial.id }, data: { shipmentLineId: lineId, parcelId: cartonId, packedAt: options.packedAt, packedById: actorIdOf(tools), version: { increment: 1 } }, select: { id: true } })
    left -= count
  }
  await changeBasket(tools, shipment, cartonId, piece, plan.quantity)
  return { lineId, moved, leftParcels }
}

/** Takes every garment of the basket out of the carton, back to the cell's loose line. Answers how many. */
export async function basketOutOfCarton(tools: CommandTools, shipment: ShipmentHeader, piece: BasketPiece, cartonId: string, floorReason: string | null): Promise<{ readonly quantity: number; readonly fromLineId: string; readonly toLineId: string }> {
  const { tx } = tools
  const row = await tx.parcelBasket.findFirst({ where: { parcelId: cartonId, bundleId: piece.bundleId }, select: { quantity: true } })
  if (!row) refused({ code: 'NOT_IN_CARTON', ...inWords(`Basket ${piece.code} is not in this carton.`, `Il cesto ${piece.code} non è in questa scatola.`) })
  const serials = await tx.garmentSerial.findMany({ where: { bundleId: piece.bundleId, parcelId: cartonId }, select: { id: true, shipmentLineId: true, parcelId: true } })
  let left = row.quantity
  let last = { fromLineId: '', toLineId: '' }
  while (left > 0) {
    const bench = await readBench(tx, shipment.id)
    const serial = serials.shift() ?? null
    const decided = takeOutOf(cartonLinesOf(bench), [piece.cellId], cartonId, serial ? { serialLineId: serial.shipmentLineId, serialParcelId: serial.parcelId } : { serialLineId: null, serialParcelId: null }, `Basket ${piece.code}`)
    if (!decided.ok) refused(decided.refusal)
    const line = bench.lines.find((entry) => entry.id === decided.out.lineId)!
    const scanned = bench.contents.filter((content) => content.shipmentLineId === line.id).reduce((sum, content) => sum + content.quantity, 0)
    const count = serial ? 1 : Math.min(left, scanned)
    await changeContents(tools, shipment, { id: line.id, parcelId: cartonId, size: line.size }, -count)
    if (serial) await tx.garmentSerial.update({ where: { id: serial.id }, data: { shipmentLineId: null, version: { increment: 1 } }, select: { id: true } })
    const into = decided.out.intoLineId ? bench.lines.find((entry) => entry.id === decided.out.intoLineId)! : null
    const holder = await moveGarment(tools, shipment, line, into, null, into === null && line.quantity === count, floorReason, count)
    last = { fromLineId: line.id, toLineId: holder.id }
    left -= count
  }
  await changeBasket(tools, shipment, cartonId, piece, -row.quantity)
  return { quantity: row.quantity, ...last }
}
