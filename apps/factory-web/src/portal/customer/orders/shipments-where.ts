import type { OrderRecord, ShipmentRead, ShipmentsRead } from './api'
import { shownLinesOf } from './model'

/**
 * owb-po-lm4 (LOOK MATCH; prototype ship.js `shipWhere` / `shipmentsTab('portal', …)`) — "Where every garment is": every piece of the
 * order in ONE place, so the parts add up to what was ordered. A piece that left sits where its shipment is (delivered · at the factory's
 * warehouse · shipped: the carrier has it); a piece on a shipment that did not leave is ready to ship; every other piece is where the
 * order is (ready to ship · in production · the factory prepares it · not started). Per line and place one row. The customer's own words
 * only: never a basket, a worker or an office number. Pure: the order record and the shipments read.
 */

export const WHERE_PLACES = ['delivered', 'shipped', 'warehouse', 'ready', 'making', 'prepares', 'waiting'] as const
export type WherePlace = (typeof WHERE_PLACES)[number]

/** Each place's tone (DS group tones) and its strength in the bar (three greens of one family say how far a piece is). */
export const WHERE_TONE: Readonly<Record<WherePlace, 'emerald' | 'slate' | 'orange'>> = Object.freeze({ delivered: 'emerald', shipped: 'emerald', warehouse: 'slate', ready: 'emerald', making: 'orange', prepares: 'slate', waiting: 'slate' })
export const WHERE_SHADE: Readonly<Record<WherePlace, '' | 'is-q2' | 'is-q3'>> = Object.freeze({ delivered: '', shipped: 'is-q2', warehouse: '', ready: 'is-q3', making: '', prepares: 'is-q3', waiting: 'is-q3' })

type Line = OrderRecord['lines'][number]

export interface WhereRow {
  readonly key: string
  readonly line: Line
  readonly place: WherePlace
  readonly pieces: number
}

export interface Where {
  readonly ordered: number
  /** The places that hold pieces, in the design's order, with their pieces. */
  readonly parts: readonly { readonly place: WherePlace; readonly pieces: number }[]
  readonly rows: readonly WhereRow[]
  readonly delivered: number
  readonly warehouse: number
  readonly shipped: number
  readonly ready: number
  /** Pieces that left the factory (delivered + at the warehouse + shipped). */
  readonly left: number
}

/** Where a shipment's pieces are: at the factory's warehouse (waiting for the label) · delivered · shipped · null: packed, not left. */
export function shipmentPlaceOf(shipment: Pick<ShipmentRead, 'status' | 'shippedAt' | 'deliveredAt' | 'atWarehouse'>): 'delivered' | 'warehouse' | 'shipped' | null {
  if (shipment.atWarehouse && !shipment.atWarehouse.sentOn) return 'warehouse'
  if (shipment.status === 'DELIVERED' || shipment.deliveredAt) return 'delivered'
  if (shipment.status !== 'PACKED' || shipment.shippedAt) return 'shipped'
  return null
}

/** Where the pieces that did not leave are, by the order's own steps: ready · in production · the factory prepares it · not started. */
export function stayPlaceOf(record: Pick<OrderRecord, 'order' | 'milestones'>): Exclude<WherePlace, 'delivered' | 'shipped' | 'warehouse'> {
  const step = (key: string) => record.milestones.find((milestone) => milestone.key === key)?.state ?? 'TODO'
  const status = record.order.status
  if (status === 'READY' || step('READY') === 'DONE') return 'ready'
  if (status === 'REQUESTED') return 'waiting'
  if (status === 'CONFIRMED' && step('IN_PRODUCTION') === 'TODO') return 'prepares'
  return 'making'
}

/** The order's pieces by place (see the head); a line closed short counts what was kept. */
export function whereOf(record: Pick<OrderRecord, 'order' | 'milestones' | 'lines'>, read: Pick<ShipmentsRead, 'shipments'> | null): Where {
  const stay = stayPlaceOf(record)
  const bySeq = new Map<number, Map<WherePlace, number>>()
  for (const shipment of read?.shipments ?? []) {
    const place = shipmentPlaceOf(shipment) ?? 'ready'
    for (const item of shipment.lines) {
      const places = bySeq.get(item.lineSeq) ?? new Map<WherePlace, number>()
      places.set(place, (places.get(place) ?? 0) + item.quantity)
      bySeq.set(item.lineSeq, places)
    }
  }
  const rows: WhereRow[] = []
  const totals = new Map<WherePlace, number>()
  for (const line of shownLinesOf(record.lines)) {
    const kept = Math.max(0, line.pieces.ordered - (line.closedShort?.quantity ?? 0))
    const placed = bySeq.get(line.seq) ?? new Map<WherePlace, number>()
    let counted = 0
    const pieces = new Map<WherePlace, number>()
    for (const place of WHERE_PLACES) {
      const n = Math.min(placed.get(place) ?? 0, Math.max(0, kept - counted))
      if (n > 0) {
        pieces.set(place, n)
        counted += n
      }
    }
    if (kept - counted > 0) pieces.set(stay, (pieces.get(stay) ?? 0) + (kept - counted))
    for (const place of WHERE_PLACES) {
      const n = pieces.get(place) ?? 0
      if (n === 0) continue
      rows.push({ key: `${line.id}:${place}`, line, place, pieces: n })
      totals.set(place, (totals.get(place) ?? 0) + n)
    }
  }
  const count = (place: WherePlace) => totals.get(place) ?? 0
  const parts = WHERE_PLACES.filter((place) => count(place) > 0).map((place) => ({ place, pieces: count(place) }))
  const delivered = count('delivered')
  const warehouse = count('warehouse')
  const shipped = count('shipped')
  return { ordered: parts.reduce((sum, part) => sum + part.pieces, 0), parts, rows, delivered, warehouse, shipped, ready: count('ready'), left: delivered + warehouse + shipped }
}

/** The tab's ONE sentence (a key of `ship.answer.*`) and its tone (prototype `shipmentsTab` head). */
export function shipAnswerOf(where: Where, record: Pick<OrderRecord, 'order'>): { readonly key: 'cancelled' | 'delivered' | 'allLeft' | 'partly' | 'partlyReady' | 'ready' | 'promised' | 'tellYou'; readonly tone: 'slate' | 'emerald' | 'blue' | 'yellow' } {
  if (record.order.status === 'CANCELLED') return { key: 'cancelled', tone: 'slate' }
  if (where.ordered > 0 && where.delivered === where.ordered) return { key: 'delivered', tone: 'emerald' }
  if (where.ordered > 0 && where.left === where.ordered) return { key: 'allLeft', tone: 'emerald' }
  if (where.left > 0) return { key: where.ready > 0 ? 'partlyReady' : 'partly', tone: 'blue' }
  if (where.ready > 0) return { key: 'ready', tone: 'yellow' }
  return { key: record.order.promiseDate ? 'promised' : 'tellYou', tone: 'slate' }
}

/** The shipments the customer sees on the tab: the ones that left (or wait at the factory's warehouse), oldest first. */
export const shipmentsShownOf = (read: Pick<ShipmentsRead, 'shipments'> | null): ShipmentRead[] => (read?.shipments ?? []).filter((shipment) => shipmentPlaceOf(shipment) !== null)

/** The pieces of THIS order a shipment carries. */
export const piecesOfShipment = (shipment: Pick<ShipmentRead, 'lines'>): number => shipment.lines.reduce((sum, line) => sum + line.quantity, 0)
