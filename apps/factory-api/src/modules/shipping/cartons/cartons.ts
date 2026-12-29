import { inWords, DomainError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { cartonRefusal, cellsOfPiece, takeOutOf } from '@nexus/factory-domain/shipping/cartons/rules'
import { isParcelPackaging, overweight } from '@nexus/factory-domain/shipping/packaging/rules'
import { typedSizeProblems, type BoxSize } from '@nexus/factory-domain/shipping/packaging/typed-sizes'
import { SHIPPING_VIEW } from '@nexus/factory-domain/shipping/permissions'
import { parcelMeasureProblems } from '@nexus/factory-domain/shipping/shipments'
import { command, type CommandCaller } from '../../../core/command'
import { floorUnreleasedReason, lockCells, tenantOf, type PackCallers } from '../cells'
import { readShipment } from '../store'
import { basketOutOfCarton, changeBasketOfLabel } from './baskets'
import { benchShipment, changeContents, codesOf, moveGarment, pieceNamed, refused, refuseIfHeld } from './garments'
import { removeParcelInCommand } from '../packing/packing'
import { printMarks } from './marks'
import { benchView, cartonLinesOf, cartonParcelsOf, defaultCartonFor, draftLabelsDue, pdfPrintedBoxes, readBench, renumberCartons, scannedOf, settleBaskets } from './store'
import { hasBoxTypes } from './typed-sizes'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/**
 * The packing bench's cartons (B-W2b-384; LOG-007, LOG-010, LOG-013, LOG-008; design floor.pack "Scan into the carton",
 * "Close carton", warehouse.shipments "Cartons", "Carton 2 of 3"):
 *
 *   getBench            the bench's view (shipping.pack; office and the site's floor): the size grid, the cartons and
 *                       their contents with serials and batches, the open carton, the packaging to choose and the default
 *   getShipmentCartons  the same for the office's shipment record (shipping.view)
 *   takeOut             one garment out of a carton (its serial, SKU, barcode or batch label), or every garment of a basket (its
 *                       card): back to its cell's loose line, its serial out of the shipment; a closed carton opens again
 *   closeCarton         stores the carton's contents: every garment of it scanned, its packaging (the one chosen, its own,
 *                       or the default for its garments; a carton, box or pallet in use of the shipment's company; a box of no
 *                       type says its own size, and in a company that has no box types yet it may say none), its gross
 *                       weight when given, its number "n of N" (the other closed cartons take the count); then prints its
 *                       marks on the site's label printer unless asked not to (cartons/marks.ts)
 *
 * Every write is one command on the Shipment while it is a DRAFT and not held. The scan itself is packing/scan.ts.
 */

export async function getBench(callers: PackCallers, shipmentId: string) {
  const { caller } = callers
  const { shipment } = await benchShipment(caller, shipmentId)
  const pdfPrinted = await pdfPrintedBoxes(callers, shipment.id)
  return caller.withClient((client) => benchView(client, shipment, pdfPrinted))
}

export async function getShipmentCartons(callers: PackCallers, shipmentId: string) {
  const { caller } = callers
  const { shipment } = await benchShipment(caller, shipmentId, SHIPPING_VIEW, SHIPPING_VIEW)
  const pdfPrinted = await pdfPrintedBoxes(callers, shipment.id)
  return caller.withClient((client) => benchView(client, shipment, pdfPrinted, { placed: true }))
}

/** shipping.pack: one scanned garment, or a whole basket by its card, out of the carton. */
export async function takeOut(callers: PackCallers, shipmentId: string, parcelId: string, body: { version?: number | undefined; code: string; cellId?: string | undefined }, idempotencyKey?: string) {
  const { caller } = callers
  const { shipment } = await benchShipment(caller, shipmentId)
  const codes = await codesOf(caller, body.code, shipment.siteId)
  const floorReason = await floorUnreleasedReason(callers, shipment.id)
  const pdfPrinted = await pdfPrintedBoxes(callers, shipment.id)
  const { result } = await command(caller, { name: 'shipping.takeOutOfCarton', idempotencyKey, input: { shipmentId, parcelId, ...body }, record: { type: 'Shipment', id: shipment.id, expectedVersion: body.version } }, async (tools) => {
    const current = (await readShipment(tools.tx, shipment.id))!
    if (current.status !== 'DRAFT') refused(cartonRefusal('NOT_DRAFT', { status: current.status }))
    const bench = await readBench(tools.tx, current.id)
    const parcels = cartonParcelsOf(bench)
    const carton = parcels.find((parcel) => parcel.id === parcelId)
    if (!carton) throw new NotFoundError('Carton not found in this shipment.', 'Scatola non trovata in questa spedizione.')
    if (carton.labelled) refused(cartonRefusal('CARTON_LABELLED', { seq: carton.seq }))
    const lines = cartonLinesOf(bench)
    const piece = await pieceNamed(tools.tx, codes, body.cellId ?? null, bench.lines)
    if (!piece) refused({ code: 'UNKNOWN_CODE', ...inWords(`Code ${body.code.trim()} is not a garment label of this factory: no serial, SKU, barcode or batch has it.`, `Il codice ${body.code.trim()} non è l’etichetta di un capo di questa fabbrica: nessuna matricola, SKU, codice a barre o lotto lo ha.`) })
    const outOf = async (): Promise<{ readonly cellId: string; readonly fromLineId: string; readonly toLineId: string; readonly quantity: number }> => {
      if (piece.kind === 'BASKET') {
        await lockCells(tools.tx, tenantOf(tools.context), [piece.cellId])
        return { cellId: piece.cellId, ...(await basketOutOfCarton(tools, current, piece, carton.id, floorReason)) }
      }
      // A serial in this carton is taken out whatever its state now; any other piece must be one this shipment carries.
      const inThisCarton = piece.kind === 'SERIAL' && piece.onThisShipment && piece.parcelId === carton.id
      const cells = inThisCarton ? { ok: true as const, cellIds: [piece.cellId] } : cellsOfPiece(piece, lines, (id) => parcels.find((parcel) => parcel.id === id)?.seq ?? null)
      if (!cells.ok) refused(cells.refusal)
      const decided = takeOutOf(lines, cells.cellIds, carton.id, piece.kind === 'SERIAL' ? { serialLineId: piece.shipmentLineId, serialParcelId: piece.parcelId } : { serialLineId: null, serialParcelId: null }, piece.kind === 'SERIAL' ? `Serial ${piece.serial}` : `Code ${body.code.trim()}`)
      if (!decided.ok) refused(decided.refusal)
      const line = bench.lines.find((entry) => entry.id === decided.out.lineId)!
      await lockCells(tools.tx, tenantOf(tools.context), [line.workOrderSizeId])
      // Its contents and its serial first (a line is removed only without contents), then the garment back to the loose line.
      await changeContents(tools, current, { id: line.id, parcelId: carton.id, size: line.size }, -1)
      if (piece.kind === 'SERIAL') await tools.tx.garmentSerial.update({ where: { id: piece.serialId }, data: { shipmentLineId: null, version: { increment: 1 } }, select: { id: true } })
      const into = decided.out.intoLineId ? bench.lines.find((entry) => entry.id === decided.out.intoLineId)! : null
      const holder = await moveGarment(tools, current, line, into, null, decided.out.whole, floorReason)
      if (piece.kind === 'SERIAL') await changeBasketOfLabel(tools, current, carton.id, piece, -1)
      else await settleBaskets(tools.tx, current.id)
      return { cellId: line.workOrderSizeId, fromLineId: line.id, toLineId: holder.id, quantity: 1 }
    }
    const out = await outOf()
    // A closed carton opens again: its contents changed, so its number and marks no longer say what it holds.
    const reopened = carton.closed
    if (reopened) await tools.tx.parcel.update({ where: { id: carton.id }, data: { cartonNumber: null, cartonCount: null, marksPrintedAt: null, version: { increment: 1 } }, select: { id: true } })
    else await draftLabelsDue(tools.tx, { shipmentId: current.id, parcelIds: [carton.id] })
    // An open box with nothing in it any more is no box: it would keep the shipment from being packed, and every label would count it. The
    // only box stays, the next scan goes into it.
    const gone = parcels.length > 1 && (await tools.tx.shipmentLine.count({ where: { parcelId: carton.id } })) === 0
    if (gone) {
      await removeParcelInCommand(tools, current, carton.id)
      await renumberCartons(tools, current.id)
    }
    tools.audit({
      action: 'shipping.takeOutOfCarton',
      recordType: 'Shipment',
      recordId: current.id,
      companyId: current.companyId,
      siteId: current.siteId,
      after: { code: body.code.trim(), kind: piece.kind, parcelId: carton.id, cartonSeq: carton.seq, fromLineId: out.fromLineId, toLineId: out.toLineId, quantity: out.quantity, serialId: piece.kind === 'SERIAL' ? piece.serialId : null, reopened, ...(gone ? { boxGone: true } : {}) },
    })
    tools.emit({ type: 'shipment.packing_changed', subject: current.id, companyId: current.companyId, siteId: current.siteId, payload: { shipmentId: current.id, number: current.number, status: current.status, change: piece.kind === 'SERIAL' ? 'serials' : 'lines', partyId: current.partyId /* B-SA-004 */ } })
    const after = (await readShipment(tools.tx, current.id))!
    return { takenOut: { parcelId: carton.id, cartonSeq: carton.seq, cellId: out.cellId, serialId: piece.kind === 'SERIAL' ? piece.serialId : null, quantity: out.quantity, reopened }, bench: await benchView(tools.tx, after, pdfPrinted) }
  })
  return result
}

export interface CloseBody {
  readonly version?: number | undefined
  readonly packagingTypeId?: string | undefined
  readonly size?: BoxSize | undefined
  readonly grossWeightKg?: string | undefined
  /** Print its marks on the site's label printer (or the one named) after closing it; default yes. */
  readonly print?: boolean | undefined
  readonly printerId?: string | undefined
  readonly copies?: number | undefined
  /** Another box follows (./marks.ts): its label says no count. */
  readonly more?: boolean | undefined
}

/** shipping.pack: closes a carton (its contents, packaging, weight and "n of N"), then prints its marks. */
export async function closeCarton(callers: { caller: CommandCaller; system: (tenantId: string) => CommandCaller }, shipmentId: string, parcelId: string, body: CloseBody, idempotencyKey?: string) {
  const caller = callers.caller
  if (body.grossWeightKg !== undefined) {
    const problems = parcelMeasureProblems({ grossWeightKg: body.grossWeightKg })
    if (problems.length > 0) throw new ValidationError(problems[0]!.message, problems)
  }
  const { size } = body
  if (size) {
    const problems = body.packagingTypeId ? [{ path: 'body/size', ...inWords('A box type or its own size, not both.', 'Un tipo di scatola o una misura sua, non tutti e due.') }] : typedSizeProblems(size)
    if (problems.length > 0) throw new ValidationError(problems[0]!.message, problems)
  }
  const { shipment } = await benchShipment(caller, shipmentId)
  const { result } = await command(
    caller,
    { name: 'shipping.closeCarton', idempotencyKey, input: { shipmentId, parcelId, ...body }, record: { type: 'Shipment', id: shipment.id, expectedVersion: body.version } },
    async (tools) => {
      const current = (await readShipment(tools.tx, shipment.id))!
      if (current.status !== 'DRAFT') refused(cartonRefusal('NOT_DRAFT', { status: current.status }))
      await refuseIfHeld(tools.tx, current.id)
      const bench = await readBench(tools.tx, current.id)
      const parcel = bench.parcels.find((entry) => entry.id === parcelId)
      if (!parcel) throw new NotFoundError('Carton not found in this shipment.', 'Scatola non trovata in questa spedizione.')
      if (parcel.trackingNumber !== null || parcel.labelledAt !== null) refused(cartonRefusal('CARTON_LABELLED', { seq: parcel.seq }))
      const inCarton = bench.lines.filter((line) => line.parcelId === parcel.id)
      const garments = bench.contents.filter((content) => content.parcelId === parcel.id).reduce((sum, content) => sum + content.quantity, 0)
      if (garments === 0) refused(cartonRefusal('EMPTY_CARTON', { seq: parcel.seq }))
      const unscanned = inCarton.filter((line) => scannedOf(bench, line.id) < line.quantity)
      if (unscanned.length > 0) {
        const what = unscanned.map((line) => `${line.quantity - scannedOf(bench, line.id)} × ${line.workOrderSize.workOrder.style.code} ${line.workOrderSize.colourway.code} ${sizeShown(line.size)}`).join(', ')
        refused({ code: 'NOT_SCANNED', ...inWords(`Carton ${parcel.seq} holds garments not scanned (${what}): scan them, or take them out of the carton.`, `La scatola ${parcel.seq} contiene capi non scansionati (${what}): scansionali, o toglili dalla scatola.`) })
      }

      const typeId = size ? null : (body.packagingTypeId ?? parcel.packagingTypeId ?? (await defaultCartonFor(tools.tx, current.companyId, inCarton[0])))
      if (!typeId && !size && (await hasBoxTypes(tools.tx, current.companyId))) refused(cartonRefusal('PACKAGING_NEEDED'))
      const type = typeId ? await tools.tx.packagingType.findUnique({ where: { id: typeId }, select: { id: true, companyId: true, kind: true, active: true, maxWeightKg: true, name: true } }) : null
      if (typeId && (!type || type.companyId !== current.companyId)) throw new NotFoundError('Packaging type not found.', 'Tipo di imballo non trovato.')
      if (type && !isParcelPackaging(type.kind)) refused(cartonRefusal('PACKAGING_NOT_PARCEL'))
      if (type && !type.active && type.id !== parcel.packagingTypeId) refused(cartonRefusal('PACKAGING_OFF'))

      const count = bench.parcels.length
      const gross = body.grossWeightKg ?? parcel.grossWeightKg?.toFixed(4) ?? null
      const changes = {
        packagingTypeId: type?.id ?? null,
        // A box of a type has that type's size: one typed for the box it was before goes.
        ...(size ?? (body.packagingTypeId && parcel.packagingTypeId === null && parcel.lengthCm !== null ? { lengthCm: null, widthCm: null, heightCm: null } : {})),
        cartonNumber: parcel.seq,
        cartonCount: count,
        ...(body.grossWeightKg !== undefined ? { grossWeightKg: body.grossWeightKg } : {}),
      }
      const sized = !size || (['lengthCm', 'widthCm', 'heightCm'] as const).every((key) => parcel[key] !== null && Number(parcel[key]) === Number(size[key]))
      const same = sized && parcel.packagingTypeId === (type?.id ?? null) && parcel.cartonNumber === parcel.seq && parcel.cartonCount === count && (body.grossWeightKg === undefined || body.grossWeightKg === parcel.grossWeightKg?.toFixed(4))
      // Marks printed for what the carton was stay true only when nothing they show moved.
      await tools.tx.parcel.update({ where: { id: parcel.id }, data: { ...changes, ...(same ? {} : { marksPrintedAt: null }), version: { increment: 1 } }, select: { id: true } })
      const renumberedIds = await renumberCartons(tools, current.id)
      tools.audit({
        action: 'shipping.closeCarton',
        recordType: 'Parcel',
        recordId: parcel.id,
        companyId: current.companyId,
        siteId: current.siteId,
        before: { packagingTypeId: parcel.packagingTypeId, cartonNumber: parcel.cartonNumber, cartonCount: parcel.cartonCount, grossWeightKg: parcel.grossWeightKg?.toFixed(4) ?? null },
        after: { ...changes, garments, renumbered: renumberedIds },
      })
      tools.emit({ type: 'shipping.carton_packed', subject: current.id, companyId: current.companyId, siteId: current.siteId, payload: { shipmentId: current.id, number: current.number, parcelId: parcel.id, cartonNumber: parcel.seq, cartonCount: count, garments } })
      tools.emit({ type: 'shipment.packing_changed', subject: current.id, companyId: current.companyId, siteId: current.siteId, payload: { shipmentId: current.id, number: current.number, status: current.status, change: 'parcels', partyId: current.partyId /* B-SA-004 */ } })
      return { closed: { parcelId: parcel.id, cartonNumber: parcel.seq, cartonCount: count, packagingTypeId: type?.id ?? null, garments, warnings: overweight(gross, type?.maxWeightKg?.toFixed(4) ?? null) ? ['OVERWEIGHT' as const] : [] } }
    },
  )
  // Close carton prints its marks (the bench's one tap); a carton closed without them says why, and prints them later.
  let marks: { printed: boolean; jobIds: string[]; problem: { code: string; message: string } | null } = { printed: false, jobIds: [], problem: null }
  if (body.print !== false) {
    try {
      const printed = await printMarks(callers, shipmentId, { parcelIds: [parcelId], ...(body.printerId ? { printerId: body.printerId } : {}), ...(body.copies ? { copies: body.copies } : {}), ...(body.more ? { more: true } : {}) }, idempotencyKey ? `${idempotencyKey}.marks` : undefined)
      marks = { printed: true, jobIds: printed.jobs.map((job) => job.jobId), problem: null }
    } catch (error) {
      if (!(error instanceof DomainError)) throw error
      marks = { printed: false, jobIds: [], problem: { code: error.code, message: error.message } }
    }
  }
  const after = await caller.withClient((client) => readShipment(client, shipment.id))
  const pdfPrinted = await pdfPrintedBoxes(callers, shipment.id)
  return { ...result, marks, bench: await caller.withClient((client) => benchView(client, after!, pdfPrinted)) }
}
