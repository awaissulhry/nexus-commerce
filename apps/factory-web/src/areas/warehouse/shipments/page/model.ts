import type { Shipment } from '../api'

/** One shipment on one page: its four steps, its boxes, and what happened. Pure. */

export const PAGE_NS = 'shipment-page'

export type StepKey = 'made' | 'packed' | 'left' | 'arrived'
export interface PageStep {
  readonly key: StepKey
  /** done: with its time. next: what comes now. later: after it. */
  readonly state: 'done' | 'next' | 'later'
  readonly at: string | null
  /** Under a step that waits: papers it can not leave without. */
  readonly stops: number
}

/** Ready · Packed · Left · Arrived: where it is, and what comes next. */
export function stepsOf(shipment: Pick<Shipment, 'status' | 'createdAt' | 'packedAt' | 'shippedAt' | 'deliveredAt'>, stops: number): PageStep[] {
  const reached = shipment.status === 'DRAFT' ? 1 : shipment.status === 'PACKED' ? 2 : shipment.status === 'SHIPPED' ? 3 : shipment.status === 'CANCELLED' ? 1 : 4
  const times = [shipment.createdAt, shipment.packedAt, shipment.shippedAt, shipment.deliveredAt]
  return (['made', 'packed', 'left', 'arrived'] as const).map((key, index) => ({
    key,
    state: index < reached ? 'done' : index === reached && shipment.status !== 'CANCELLED' ? 'next' : 'later',
    at: index < reached ? (times[index] ?? null) : null,
    stops: key === 'left' && index >= reached ? stops : 0,
  }))
}

export interface PageBox {
  readonly id: string | null
  readonly seq: number | null
  readonly weightKg: string | null
  readonly pieces: readonly { readonly key: string; readonly styleId: string; readonly name: string; readonly colour: string; readonly size: string; readonly quantity: number; readonly orderId: string | null; readonly order: string | null }[]
}

/** The boxes with their pieces, each kind of piece once; what lies in none stands first, as not in a box yet. */
export function boxesOf(shipment: Pick<Shipment, 'lines' | 'parcels' | 'salesOrders' | 'salesOrder' | 'salesOrderId'>): PageBox[] {
  const numbers = new Map<string, string>([[shipment.salesOrderId, shipment.salesOrder.number], ...(shipment.salesOrders ?? []).map((order): [string, string] => [order.id, order.number])])
  const piecesIn = (parcelId: string | null): PageBox['pieces'] => {
    const out = new Map<string, PageBox['pieces'][number]>()
    for (const line of shipment.lines) {
      if (line.parcelId !== parcelId) continue
      const orderId = line.salesOrderId ?? null
      const key = [line.styleId, line.colourwayId, line.size, orderId].join('|')
      out.set(key, { key, styleId: line.styleId, name: line.styleName, colour: line.colourwayName, size: line.size, quantity: (out.get(key)?.quantity ?? 0) + line.quantity, orderId, order: orderId ? (numbers.get(orderId) ?? null) : null })
    }
    return [...out.values()]
  }
  const loose = piecesIn(null)
  return [
    ...(loose.length > 0 ? [{ id: null, seq: null, weightKg: null, pieces: loose }] : []),
    ...[...shipment.parcels].sort((a, b) => a.seq - b.seq).map((parcel) => ({ id: parcel.id, seq: parcel.seq, weightKg: parcel.grossWeightKg, pieces: piecesIn(parcel.id) })),
  ]
}

export interface PageEvent {
  readonly key: 'made' | 'packed' | 'note' | 'left' | 'arrived' | 'cancelled' | 'back'
  readonly at: string
  readonly number?: string
  /** Why it was taken back, in the person's own words. */
  readonly why?: string | null
}

/** What happened, the newest first; who did it stands in the history beside the page. */
export function eventsOf(shipment: Pick<Shipment, 'createdAt' | 'packedAt' | 'shippedAt' | 'deliveredAt' | 'cancelledAt' | 'cameBack'>, note: { readonly number: string; readonly at: string } | null): PageEvent[] {
  const out: PageEvent[] = [{ key: 'made', at: shipment.createdAt }]
  if (shipment.packedAt) out.push({ key: 'packed', at: shipment.packedAt })
  if (note) out.push({ key: 'note', at: note.at, number: note.number })
  if (shipment.shippedAt) out.push({ key: 'left', at: shipment.shippedAt })
  if (shipment.deliveredAt) out.push({ key: 'arrived', at: shipment.deliveredAt })
  for (const back of shipment.cameBack ?? []) {
    if (back.leftAt) out.push({ key: 'left', at: back.leftAt })
    out.push({ key: 'back', at: back.at, why: back.reason })
  }
  if (shipment.cancelledAt) out.push({ key: 'cancelled', at: shipment.cancelledAt })
  return out.map((event, index) => ({ event, index })).sort((a, b) => b.event.at.localeCompare(a.event.at) || b.index - a.index).map(({ event }) => event)
}
