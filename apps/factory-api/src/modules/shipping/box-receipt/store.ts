import type { z } from 'zod'
import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { customerRefOrDash } from '@nexus/factory-domain/sales/customer-numbers'
import { boxContents, boxStateOf, deliveredByBoxes, ownLastPress, receiptsFor, receiveRefusal, undoRefusal, type BoxFacts, type BoxPiece, type ReceiptEvent } from '@nexus/factory-domain/shipping/box-receipt/rules'
import { cartonMarkCode } from '@nexus/factory-domain/shipping/cartons/marks'
import type { CommandTx } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { cartonCodeParts } from '../packing/floor-view'
import type { ShipmentHeader } from '../store'
import { legsOf } from '../warehouse-leg/store'
import type { boxesView, officeBoxesView } from './contract'

/**
 * The boxes of shipments as the office and the brand read them. Every read names its columns and asks no price, address, hold or
 * note. `reader` says whose eyes: the office names an order by its own number and any person by name; the brand names an order as
 * its own (its PO, else "#12") and only its own organisation's people — someone of the factory is `factory`, never a name.
 */

type Reader = FactoryClient | CommandTx

/** `personId`: who reads, so their own last press can be offered back for its minute; without it nobody's is. */
export type BoxReader = { readonly personId?: string | undefined; readonly mayReceive: (shipment: BoxShipment) => boolean } & ({ readonly door: 'office' } | { readonly door: 'portal'; readonly partyId: string })

export type BoxShipment = Pick<ShipmentHeader, 'id' | 'number' | 'companyId' | 'siteId' | 'partyId' | 'status' | 'deliveredAt'>

/** A wrong code and another brand's box answer the same words: nobody learns that a box exists. */
export const noBox = (): NotFoundError => new NotFoundError('No box with this code.')

/** The shipment numbers and the box number a label's code names (as written, else in capitals), or a 404. */
export function boxCodeOf(code: string): { readonly numbers: string[]; readonly seq: number } {
  const parts = cartonCodeParts(code)
  if (!parts) throw noBox()
  return { numbers: [...new Set([parts.number, parts.number.toUpperCase()])], seq: parts.seq }
}

const EVENT_SELECT = { id: true, shipmentId: true, parcelId: true, status: true, carrierStatusCode: true, source: true, recordedAt: true, createdById: true } as const satisfies Prisma.TrackingEventSelect

/** The tracking events of these shipments, oldest first (the office scope: the partner role reads no `createdById`). */
export async function receiptEventsOf(db: Reader, shipmentIds: readonly string[]): Promise<Map<string, ReceiptEvent[]>> {
  const out = new Map<string, ReceiptEvent[]>(shipmentIds.map((id) => [id, []]))
  if (shipmentIds.length === 0) return out
  const rows = await db.trackingEvent.findMany({ where: { shipmentId: { in: [...shipmentIds] } }, select: EVENT_SELECT, orderBy: [{ occurredAt: 'asc' }, { recordedAt: 'asc' }, { id: 'asc' }] })
  for (const { shipmentId, ...event } of rows) out.get(shipmentId)?.push(event)
  return out
}

const PIECE_SELECT = {
  parcelId: true,
  size: true,
  quantity: true,
  salesOrderLine: {
    select: {
      order: { select: { id: true, number: true, customerRef: true, customerSeq: true } },
      style: { select: { code: true, name: true, sizes: true } },
      colourway: { select: { code: true, name: true } },
      _count: { select: { sizes: true } },
    },
  },
} as const satisfies Prisma.ShipmentLineSelect

/** What the boxes of these shipments hold: the garments placed in each, scanned at the bench or not, as its label says (cartons/store.ts labelContentsOf). */
async function piecesOf(db: Reader, shipmentIds: readonly string[], door: BoxReader['door']): Promise<Map<string, BoxPiece[]>> {
  const lines = await db.shipmentLine.findMany({ where: { shipmentId: { in: [...shipmentIds] }, parcelId: { not: null } }, select: PIECE_SELECT, orderBy: { id: 'asc' } })
  const out = new Map<string, BoxPiece[]>()
  for (const { parcelId, size, quantity, salesOrderLine } of lines) {
    if (parcelId === null) continue
    const { order, style, colourway, _count } = salesOrderLine
    const piece: BoxPiece = {
      orderId: order.id,
      order: door === 'office' ? order.number : order.customerRef?.trim() || customerRefOrDash('ORDER', order.customerSeq),
      styleCode: style.code,
      styleName: style.name,
      colour: colourway.name,
      size: _count.sizes === 0 ? null : size,
      quantity,
      range: style.sizes,
    }
    out.set(parcelId, [...(out.get(parcelId) ?? []), piece])
  }
  return out
}

export type BoxesView = z.input<typeof boxesView>
export type OfficeBoxesView = z.input<typeof officeBoxesView>

/** One shipment's boxes for the office: each with the code printed on it. */
export async function officeBoxesOf(db: Reader, shipment: BoxShipment, reader: Extract<BoxReader, { door: 'office' }>): Promise<OfficeBoxesView> {
  const view = (await boxesOf(db, [shipment], reader)).get(shipment.id)!
  return { ...view, boxes: view.boxes.map((box) => ({ ...box, code: cartonMarkCode(shipment.number, box.seq) })) }
}

/** The boxes of each shipment (sales/portal-orders reads several at once), by shipment. */
export async function boxesOf(db: Reader, shipments: readonly BoxShipment[], reader: BoxReader, now: Date = serverClock.now()): Promise<Map<string, BoxesView>> {
  // The brand wall, once more: the rows the caller found are the party's own.
  const own = reader.door === 'portal' ? shipments.filter((shipment) => shipment.partyId === reader.partyId) : shipments
  const ids = own.map((shipment) => shipment.id)
  if (ids.length === 0) return new Map()
  // One query after another: a transaction's client has one connection.
  const parcels = await db.parcel.findMany({ where: { shipmentId: { in: ids } }, select: { id: true, shipmentId: true, seq: true }, orderBy: [{ shipmentId: 'asc' }, { seq: 'asc' }] })
  const pieces = await piecesOf(db, ids, reader.door)
  const legs = await legsOf(db, ids)
  const events = await receiptEventsOf(db, ids)
  const read = own.map((shipment) => {
    const facts: BoxFacts = { status: shipment.status, leg: legs.get(shipment.id) ?? null, door: reader.door }
    const said = events.get(shipment.id) ?? []
    return { shipment, facts, said, receipts: receiptsFor(said, facts) }
  })
  const personIds = [...new Set(read.flatMap(({ receipts }) => [...receipts.values()].flatMap((receipt) => (receipt.byId === null ? [] : [receipt.byId]))))]
  const people = new Map((personIds.length > 0 ? await db.user.findMany({ where: { id: { in: personIds } }, select: { id: true, displayName: true, partyId: true } }) : []).map((person) => [person.id, person]))
  const byOf = (byId: string | null): { name: string | null; factory: boolean } => {
    const person = byId === null ? undefined : people.get(byId)
    const factory = (person?.partyId ?? null) === null
    if (reader.door === 'portal') return person?.partyId === reader.partyId ? { name: person.displayName, factory: false } : { name: null, factory: true }
    return { name: person?.displayName ?? null, factory }
  }
  return new Map(
    read.map(({ shipment, facts, said, receipts }) => {
      const boxes = parcels
        .filter((parcel) => parcel.shipmentId === shipment.id)
        .map((parcel) => {
          const inside = pieces.get(parcel.id) ?? []
          const receipt = receipts.get(parcel.id)
          return {
            parcelId: parcel.id,
            seq: parcel.seq,
            pieces: inside.reduce((sum, piece) => sum + piece.quantity, 0),
            contents: boxContents(inside),
            received: receipt ? { at: toUtcIso(receipt.at), by: byOf(receipt.byId) } : null,
          }
        })
      return [
        shipment.id,
        {
          shipmentId: shipment.id,
          state: boxStateOf(facts),
          boxes,
          received: boxes.filter((box) => box.received !== null).length,
          may: { receive: reader.mayReceive(shipment), held: receiveRefusal(facts), undoHeld: undoRefusal({ ...facts, byBoxes: deliveredByBoxes(said, shipment.deliveredAt), ownPress: reader.personId !== undefined && ownLastPress(said, shipment.deliveredAt, reader.personId, now) }) },
        },
      ] as const
    }),
  )
}
