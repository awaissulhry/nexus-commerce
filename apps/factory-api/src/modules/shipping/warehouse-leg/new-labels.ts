import type { Prisma } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { heardOf, notOnPaper, ownLabelJobs } from '../cartons/label-jobs'
import { BOX_LABEL_NOT_OUT, BOX_LABEL_OLD_ON } from '@nexus/factory-domain/shipping/leaving/door'
import { askedAddressesOf } from '../packages/store'
import { partsStand } from '../warehouse-parts/store'
import { addressMark, sentToOf } from './way'

/**
 * The new label of goods that go on from our own warehouse to the customer: the label on the box says our warehouse's address, so a new one with
 * the customer's prints with "Send on" itself and goes over the old one. A box is good once a label with the address it goes to NOW was printed
 * after it arrived there (../cartons/marks keeps a mark of the address), and that print came out. Once it is on the road the address is the one it was
 * sent on to, whatever the order says since; goods sent on before there was such a label kept no address, and none is missing. The customer's own label wins: then none of
 * ours is made. Pieces that leave on their own have a label of their own (../warehouse-parts/label).
 */

export interface NewLabelBox {
  readonly id: string
  readonly seq: number
  readonly cartonNumber: number | null
  readonly marksPrintedAt: Date | null
  /** The new label is on paper, as far as the app knows. */
  readonly good: boolean
  /** It says the right address, and never came out of the printer. */
  readonly notOut: boolean
}

export interface Sent {
  readonly id: string
  readonly number: string
  readonly salesOrderId: string
}

/** The boxes that need a new label, by shipment; a shipment that needs none (not there yet, the customer's own label, gone piece by piece) is left out. */
export async function newLabelsOf(db: CommandTx, shipments: readonly Sent[]): Promise<Map<string, readonly NewLabelBox[]>> {
  const legs = shipments.length === 0 ? [] : await db.shipmentWarehouseLeg.findMany({ where: { shipmentId: { in: shipments.map((shipment) => shipment.id) }, arrivedAt: { not: null }, customerLabelFileId: null }, select: { shipmentId: true, arrivedAt: true, forwardedAt: true } })
  if (legs.length === 0) return new Map()
  const ids = legs.map((leg) => leg.shipmentId)
  const theirs = new Set(
    (await db.packageLine.findMany({ where: { warehouseShipmentId: { in: ids }, boxPieces: false, takenOutAt: null, package: { courier: 'OWN_LABEL', labelFileId: { not: null }, state: { notIn: ['REFUSED', 'TAKEN_BACK'] } } }, select: { warehouseShipmentId: true } })).map((line) => line.warehouseShipmentId),
  )
  const sent = shipments.filter((shipment) => ids.includes(shipment.id) && !theirs.has(shipment.id))
  const asked = await askedAddressesOf(db, sent.map((shipment) => shipment.id))
  const orders = new Map((await db.salesOrder.findMany({ where: { id: { in: [...new Set(sent.map((shipment) => shipment.salesOrderId))] } }, select: { id: true, shipTo: true } })).map((order) => [order.id, order.shipTo]))
  const since = new Date(Math.min(...legs.map((leg) => leg.arrivedAt!.getTime())))
  const parcels = await db.parcel.findMany({ where: { shipmentId: { in: sent.map((shipment) => shipment.id) }, OR: [{ cartonNumber: { not: null } }, { lines: { some: {} } }] } satisfies Prisma.ParcelWhereInput, select: { id: true, seq: true, shipmentId: true, cartonNumber: true, marksPrintedAt: true }, orderBy: { seq: 'asc' } })
  const prints = await db.auditLog.findMany({ where: { recordType: 'Shipment', recordId: { in: sent.map((shipment) => shipment.id) }, action: { in: ['shipping.printMarks', 'shipping.marksPdf'] }, at: { gte: since } }, select: { recordId: true, action: true, at: true, after: true }, orderBy: [{ at: 'desc' }, { id: 'desc' }] })
  // Who let the goods go saying that the label is on the box, or was put right by hand, settled it: no other one is printed or asked for.
  const settled = await db.auditLog.findMany({
    where: { recordType: 'Shipment', recordId: { in: sent.map((shipment) => shipment.id) }, at: { gte: since }, OR: [BOX_LABEL_OLD_ON, BOX_LABEL_NOT_OUT].map((code) => ({ after: { path: ['overridden', 'codes'], array_contains: [code] } })) },
    select: { recordId: true, at: true },
  })
  const jobs = await heardOf(db, await db.printJob.findMany({ where: { recordType: 'Parcel', recordId: { in: parcels.map((parcel) => parcel.id) }, labelKind: 'CARTON', createdAt: { gte: since } }, select: { recordId: true, printerId: true, scanId: true, labelKind: true, status: true, createdAt: true, lastError: true, printedAt: true } }))
  const gone = legs.flatMap((leg) => (leg.forwardedAt ? [leg.shipmentId] : []))
  const sentTo = await sentToOf(db, gone)
  const now = serverClock.now()
  const found = new Map<string, readonly NewLabelBox[]>()
  for (const shipment of sent) {
    if (await partsStand(db, shipment.id)) continue
    if (gone.includes(shipment.id) && !sentTo.has(shipment.id)) continue
    const arrived = legs.find((leg) => leg.shipmentId === shipment.id)!.arrivedAt!
    const to = addressMark(sentTo.get(shipment.id) ?? asked.get(shipment.id) ?? orders.get(shipment.salesOrderId) ?? null)
    const own = ownLabelJobs(jobs, shipment.number)
    found.set(
      shipment.id,
      parcels
        .filter((parcel) => parcel.shipmentId === shipment.id)
        .map(({ shipmentId: _, ...parcel }) => {
          const last = prints.find((row) => row.recordId === shipment.id && row.at >= arrived && ((row.after as { cartons?: readonly { parcelId: string }[] } | null)?.cartons ?? []).some((carton) => carton.parcelId === parcel.id))
          const says = last !== undefined && (last.after as { to?: unknown }).to === to
          const onIt = says && settled.some((row) => row.recordId === shipment.id && row.at >= last.at)
          const notOut = says && !onIt && last.action === 'shipping.printMarks' && notOnPaper(own, { id: parcel.id, marksPrintedAt: last.at }, now)
          return { ...parcel, good: says && !notOut, notOut }
        }),
    )
  }
  return found
}

/** What a page says of it: how many boxes need one, and which have none yet. */
export const newLabelView = (boxes: readonly NewLabelBox[]) => ({ boxes: boxes.length, missing: boxes.filter((box) => !box.good).map((box) => ({ parcelId: box.id, seq: box.cartonNumber ?? box.seq })) })

/** Whether the warehouse has a printer the labels come out of by themselves; else the page opens them as one PDF. */
export async function printsLabelsAt(db: CommandTx, siteIds: readonly string[]): Promise<ReadonlySet<string>> {
  const settings = await db.shippingSettings.findMany({ where: { id: { in: [...new Set(siteIds)] }, labelPrinterId: { not: null } }, select: { id: true, labelPrinterId: true } })
  const printers = new Set((await db.printer.findMany({ where: { id: { in: settings.map((row) => row.labelPrinterId!) }, kind: 'LABEL_ZPL', status: 'ACTIVE', mode: { not: 'PDF' } }, select: { id: true } })).map((printer) => printer.id))
  return new Set(settings.filter((row) => printers.has(row.labelPrinterId!)).map((row) => row.id))
}
