import { inWords, ConflictError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { believedTime } from '@nexus/factory-domain/production/offstandard/rules'
import { cartonRefusal, cellsOfPiece, openCarton, takeInto, type CartonParcel } from '@nexus/factory-domain/shipping/cartons/rules'
import { MAX_PARCELS, nextParcelSeq } from '@nexus/factory-domain/shipping/shipments'
import { command } from '../../../core/command'
import { holdOnPacking } from '../../quality/holds/checks'
import { floorUnreleasedReason, lockCells, tenantOf, type PackCallers } from '../cells'
import { readShipment } from '../store'
import { basketIntoCarton, changeBasketOfLabel, planBasket } from '../cartons/baskets'
import { actorIdOf, benchShipment, changeContents, codesOf, moveGarment, pieceNamed, refused, refuseIfHeld } from '../cartons/garments'
import { benchView, cartonLinesOf, cartonParcelsOf, draftLabelsDue, pdfPrintedBoxes, readBench, renumberCartons } from '../cartons/store'
import { cardNumbers } from '../shipments/held-back'

/**
 * Scan into the carton (B-W2b-384; LOG-007, LOG-003, LOG-010; design floor.pack "Scan into the carton"): each garment the
 * packer scans — the card of its basket (all garments of the basket at once), its serial label, its SKU or barcode, or its batch label (with the colour and size chosen on the grid when
 * the batch has more than one left) — goes into the carton named, else the bench's open carton, else a new carton. It is
 * counted per size against the shipment's lines; a wrong style, colour or size, an extra piece, a garment not released, a
 * serial packed elsewhere, a held shipment are refused in words with their code (`refusal/<CODE>`, factory-domain
 * shipping/cartons/rules). A serial goes into its line and its carton with when (the tablet's time when believable) and
 * who (LOG-003: the serial traces back to its lots and operators and forward to its carton, shipment and customer).
 *
 * Office and floor (shipping.pack; a floor device at its own site), one command on the Shipment; the floor's offline queue
 * applies the same command (platform/floor-sync kind `shipping.carton.scan`, its key `<device>.<client event id>`).
 */

export interface ScanBody {
  readonly version?: number | undefined
  /** The serial, SKU, barcode or batch label as scanned. */
  readonly code: string
  /** The cell chosen on the size grid (a batch label names no size). */
  readonly cellId?: string | undefined
  /** The carton; default the bench's open carton, else a new one. */
  readonly parcelId?: string | undefined
  /** When the tablet scanned it (a queued scan). */
  readonly occurredAt?: string | undefined
}

export async function scanIntoCarton(callers: PackCallers, shipmentId: string, body: ScanBody, idempotencyKey?: string) {
  const { caller } = callers
  // The device's time is no part of what was asked: a scan tried online and kept for later (its answer was lost) comes again under the same
  // key with its time, and is the same scan.
  const { occurredAt, ...asked } = body
  const { shipment } = await benchShipment(caller, shipmentId)
  const codes = await codesOf(caller, body.code, shipment.siteId)
  const floorReason = await floorUnreleasedReason(callers, shipment.id)
  const pdfPrinted = await pdfPrintedBoxes(callers, shipment.id)
  const { result } = await command(
    caller,
    { name: 'shipping.scanIntoCarton', idempotencyKey, input: { shipmentId, ...asked }, record: { type: 'Shipment', id: shipment.id, expectedVersion: body.version } },
    async (tools) => {
      const current = (await readShipment(tools.tx, shipment.id))!
      if (current.status !== 'DRAFT') refused(cartonRefusal('NOT_DRAFT', { status: current.status }))
      await refuseIfHeld(tools.tx, current.id)
      const bench = await readBench(tools.tx, current.id)
      const lines = cartonLinesOf(bench)
      const parcels = cartonParcelsOf(bench)
      const seqOf = (parcelId: string) => parcels.find((parcel) => parcel.id === parcelId)?.seq ?? null

      const piece = await pieceNamed(tools.tx, codes, body.cellId ?? null, bench.lines)
      if (!piece) refused({ code: 'UNKNOWN_CODE', ...inWords(`Code ${body.code.trim()} is not a garment label of this factory: no serial, SKU, barcode or batch has it.`, `Il codice ${body.code.trim()} non è l’etichetta di un capo di questa fabbrica: nessuna matricola, SKU, codice a barre o lotto lo ha.`) })
      // The barcode of a hang tag names the product, not this garment: on the floor, where the camera is always on, it would count one garment
      // twice (its tag, then the card of its basket). The office's table counts by it, one press for one garment.
      if (piece.kind === 'SKU' && tools.context.audience === 'floor') refused(cartonRefusal('CARD_NEEDED'))
      const cells = cellsOfPiece(piece, lines, seqOf)
      if (!cells.ok) refused(cells.refusal)

      const openOrNamed = (): CartonParcel | null => {
        if (body.parcelId === undefined) return openCarton(parcels)
        const named = parcels.find((parcel) => parcel.id === body.parcelId)
        if (!named) throw new NotFoundError('Carton not found in this shipment.', 'Scatola non trovata in questa spedizione.')
        if (named.labelled) refused(cartonRefusal('CARTON_LABELLED', { seq: named.seq }))
        if (named.closed) refused(cartonRefusal('CARTON_CLOSED', { seq: named.seq }))
        return named
      }
      const newCarton = async (cartonId: string): Promise<void> => {
        const existing = await tools.tx.parcel.findMany({ where: { shipmentId: current.id }, select: { seq: true } })
        if (existing.length >= MAX_PARCELS) refused(cartonRefusal('TOO_MANY_CARTONS', { max: MAX_PARCELS }))
        await tools.tx.parcel.create({ data: { id: cartonId, siteId: current.siteId, partyId: current.partyId, shipmentId: current.id, seq: nextParcelSeq(existing), createdById: actorIdOf(tools) }, select: { id: true } })
      }
      // Goods on a quality hold are not packed (the hold's own words).
      const refuseQualityHold = async (cartonId: string | null, workOrderId: string, serialIds: readonly string[]): Promise<void> => {
        const quality = await holdOnPacking(tools.tx, tools.context, { shipmentId: current.id, parcelIds: cartonId ? [cartonId] : [], workOrderIds: [workOrderId], serialIds })
        if (quality) refused({ code: 'QUALITY_HOLD', message: quality })
      }
      const packedAt = believedTime(occurredAt ? new Date(occurredAt) : null, tools.now)

      if (piece.kind === 'BASKET') {
        const carton = openOrNamed()
        const all = await tools.tx.garmentSerial.findMany({ where: { bundleId: piece.bundleId, parcelId: null }, select: { id: true, serial: true } })
        // Those of its numbers that wait for Quality, or were scrapped, stay out of the box (planBasket): they stop none of the others.
        const leftOut = all.length > 0 ? (await cardNumbers(tools.tx, piece.cellId)).leftOut : new Set<string>()
        const labels = all.filter((label) => !leftOut.has(label.serial))
        await refuseQualityHold(carton?.id ?? null, piece.workOrderId, labels.map((label) => label.id))
        await lockCells(tools.tx, tenantOf(tools.context), [piece.cellId])
        const plan = await planBasket(tools.tx, bench, piece, carton, floorReason !== null)
        const cartonId = carton?.id ?? newId()
        if (!carton) await newCarton(cartonId)
        const put = await basketIntoCarton(tools, current, piece, plan, cartonId, { packedAt, floorReason })
        return done({ carton, cartonId, cellId: piece.cellId, lineId: put.lineId, serialId: null, quantity: plan.quantity, basket: piece.code, due: put.moved ? [...put.leftParcels, cartonId] : [] })
      }

      const serialLineId = piece.kind === 'SERIAL' && piece.onThisShipment ? piece.shipmentLineId : null
      // A serial whose garment is counted in its line's carton without it goes into that carton, open or closed (its
      // contents, and so its marks, stay as they are).
      const own = lines.find((line) => line.id === serialLineId)
      const countedIn = own && own.parcelId !== null && own.scanned > own.serialsInCarton ? (parcels.find((parcel) => parcel.id === own.parcelId) ?? null) : null
      const carton = countedIn && (body.parcelId === undefined || body.parcelId === countedIn.id) ? countedIn : openOrNamed()
      const cartonId = carton?.id ?? newId()
      const decided = takeInto(lines, cells.cellIds, parcels, cartonId, { serial: piece.kind === 'SERIAL', serialLineId })
      if (!decided.ok) refused(decided.refusal)
      const take = decided.take
      const sourceId = take.kind === 'MOVE' ? take.fromLineId : take.lineId
      const source = bench.lines.find((line) => line.id === sourceId)!

      await refuseQualityHold(carton?.id ?? null, source.workOrderId, piece.kind === 'SERIAL' ? [piece.serialId] : [])
      await lockCells(tools.tx, tenantOf(tools.context), [source.workOrderSizeId])
      if (!carton) await newCarton(cartonId)

      // A serial on the line that gives up its garment leaves it first (its carton clears with it), then follows the garment.
      if (piece.kind === 'SERIAL' && serialLineId !== null && take.kind === 'MOVE' && !take.whole) {
        await tools.tx.garmentSerial.update({ where: { id: piece.serialId }, data: { shipmentLineId: null, version: { increment: 1 } }, select: { id: true } })
      }
      const holder =
        take.kind === 'MOVE'
          ? await moveGarment(tools, current, source, take.intoLineId ? bench.lines.find((line) => line.id === take.intoLineId)! : null, cartonId, take.whole, floorReason)
          : { id: source.id, parcelId: cartonId, size: source.size }
      // An ATTACH only gives the serial its carton: the garment is counted there already.
      if (take.kind !== 'ATTACH') await changeContents(tools, current, { id: holder.id, parcelId: cartonId, size: holder.size }, 1)
      if (piece.kind === 'SERIAL') {
        await tools.tx.garmentSerial.update({ where: { id: piece.serialId }, data: { shipmentLineId: holder.id, parcelId: cartonId, packedAt, packedById: actorIdOf(tools), version: { increment: 1 } }, select: { id: true } })
        // Its basket lies in the box as far as its garments do.
        await changeBasketOfLabel(tools, current, cartonId, piece, 1)
      }
      return done({ carton, cartonId, cellId: source.workOrderSizeId, lineId: holder.id, serialId: piece.kind === 'SERIAL' ? piece.serialId : null, quantity: 1, basket: null, due: take.kind === 'MOVE' ? [source.parcelId, cartonId] : [] })

      /** The rest of a scan, whatever was scanned: the numbers and labels it makes due, the history, the bench after it. */
      async function done(put: { readonly carton: CartonParcel | null; readonly cartonId: string; readonly cellId: string; readonly lineId: string; readonly serialId: string | null; readonly quantity: number; readonly basket: string | null; readonly due: readonly (string | null)[] }) {
        // A new carton changes N: the closed cartons take the new count (their marks to print again).
        const renumberedIds = put.carton ? [] : await renumberCartons(tools, current.id)
        // So do the labels printed in the DRAFT of boxes without a number; or of the boxes a garment left and went into.
        if (!put.carton || put.due.length > 0) await draftLabelsDue(tools.tx, { shipmentId: current.id, ...(put.carton ? { parcelIds: put.due } : {}) })
        const after = (await readShipment(tools.tx, current.id))!
        const seq = put.carton?.seq ?? (await tools.tx.parcel.findUnique({ where: { id: put.cartonId }, select: { seq: true } }))?.seq
        if (seq === undefined) throw new ConflictError('The carton is gone.', 'La scatola non c’è più.')
        const scan = { kind: piece!.kind, cellId: put.cellId, parcelId: put.cartonId, cartonSeq: seq, shipmentLineId: put.lineId, serialId: put.serialId, newCarton: put.carton === null, quantity: put.quantity, basket: put.basket }
        tools.audit({ action: 'shipping.scanIntoCarton', recordType: 'Shipment', recordId: current.id, companyId: current.companyId, siteId: current.siteId, after: { code: body.code.trim(), ...scan, renumbered: renumberedIds } })
        tools.emit({ type: 'shipment.packing_changed', subject: current.id, companyId: current.companyId, siteId: current.siteId, payload: { shipmentId: current.id, number: current.number, status: after.status, change: put.serialId ? 'serials' : 'lines', partyId: current.partyId /* B-SA-004 */ } })
        return { scan, bench: await benchView(tools.tx, after, pdfPrinted) }
      }
    },
  )
  return result
}
