/**
 * Outbound T1 (G14, N5) — the one Shipment status transition table. Every writer that moves `Shipment.status` asks
 * this table first and then writes with a CONDITIONAL update: `updateMany({ where: { id, status: <the status it
 * read> } })`. A count of 0 means another writer moved the shipment in between; the move is refused, never forced.
 *
 * A refused move answers `409 { error, code: 'SHIPMENT_STATE', from, to }`.
 *
 * Self-moves PICKED → PICKED, PACKED → PACKED (re-weigh) and ON_HOLD → ON_HOLD (a new hold reason) are allowed:
 * they were allowed before this table and a repeated click must stay harmless. CANCELLED and RETURNED are terminal.
 */
import prisma from '../../db.js'

export const SHIPMENT_STATES = [
  'DRAFT', 'READY_TO_PICK', 'PICKED', 'PACKED', 'ON_HOLD', 'LABEL_PRINTED', 'SHIPPED', 'IN_TRANSIT', 'DELIVERED', 'CANCELLED', 'RETURNED',
] as const
export type ShipmentState = (typeof SHIPMENT_STATES)[number]

/** From → the states a shipment may move to. Anything not listed is refused. */
export const SHIPMENT_TRANSITIONS: Readonly<Record<ShipmentState, readonly ShipmentState[]>> = {
  DRAFT: ['READY_TO_PICK', 'PICKED', 'PACKED', 'LABEL_PRINTED', 'ON_HOLD', 'CANCELLED'],
  READY_TO_PICK: ['PICKED', 'PACKED', 'LABEL_PRINTED', 'ON_HOLD', 'CANCELLED'],
  // READY_TO_PICK: "Undo" of a picked mark (06-24), only while nothing is packed and no label is there.
  PICKED: ['READY_TO_PICK', 'PICKED', 'PACKED', 'LABEL_PRINTED', 'ON_HOLD', 'CANCELLED'],
  PACKED: ['PACKED', 'LABEL_PRINTED', 'ON_HOLD', 'CANCELLED'],
  ON_HOLD: ['ON_HOLD', 'DRAFT', 'CANCELLED'],
  // void → PACKED / DRAFT; carrier scans → SHIPPED / IN_TRANSIT / DELIVERED; carrier cancel → CANCELLED
  LABEL_PRINTED: ['SHIPPED', 'IN_TRANSIT', 'DELIVERED', 'PACKED', 'DRAFT', 'CANCELLED'],
  SHIPPED: ['IN_TRANSIT', 'DELIVERED', 'RETURNED'],
  IN_TRANSIT: ['DELIVERED', 'RETURNED'],
  DELIVERED: ['RETURNED'],
  CANCELLED: [],
  RETURNED: [],
}

/** States before a label: a shipment can be held, cancelled, split or re-routed in these. */
export const UNLABELLED_STATUSES = ['DRAFT', 'READY_TO_PICK', 'PICKED', 'PACKED', 'ON_HOLD'] as const

/** States print-label accepts (ON_HOLD must be released first). */
export const PRINTABLE_STATUSES = ['DRAFT', 'READY_TO_PICK', 'PICKED', 'PACKED'] as const

export function canTransition(from: string, to: string): boolean {
  const allowed = SHIPMENT_TRANSITIONS[from as ShipmentState]
  return !!allowed && allowed.includes(to as ShipmentState)
}

/** Every state a shipment may come from to reach `to`. */
export function fromStatesFor(to: string): ShipmentState[] {
  return SHIPMENT_STATES.filter((from) => canTransition(from, to))
}

export interface ShipmentStateRefusal {
  error: string
  code: 'SHIPMENT_STATE'
  from: string
  to: string
}

export function shipmentStateRefusal(from: string, to: string, error?: string): ShipmentStateRefusal {
  return { error: error ?? `A shipment cannot move from ${from} to ${to}.`, code: 'SHIPMENT_STATE', from, to }
}

/** Thrown inside a transaction to roll it back; the caller answers 409 with `refusal`. */
export class ShipmentStateError extends Error {
  readonly code = 'SHIPMENT_STATE'
  constructor(readonly from: string, readonly to: string, message?: string) {
    super(message ?? `A shipment cannot move from ${from} to ${to}.`)
  }
  get refusal(): ShipmentStateRefusal {
    return shipmentStateRefusal(this.from, this.to, this.message)
  }
}

export function assertTransition(from: string, to: string): void {
  if (!canTransition(from, to)) throw new ShipmentStateError(from, to)
}

/**
 * print-label (N5): a label is bought only for a shipment in DRAFT…PACKED that has no label yet. A second click, or a
 * retry after the first label landed, is refused before any carrier call — it must never buy a second label.
 */
export function printLabelRefusal(shipment: { status: string; labelUrl?: string | null; sendcloudParcelId?: string | null }): ShipmentStateRefusal | null {
  if (shipment.labelUrl || shipment.sendcloudParcelId) {
    return shipmentStateRefusal(shipment.status, 'LABEL_PRINTED', 'This shipment already has a label. Void it first to buy a new one.')
  }
  if (!(PRINTABLE_STATUSES as readonly string[]).includes(shipment.status)) {
    return shipmentStateRefusal(shipment.status, 'LABEL_PRINTED', `Cannot print a label for a shipment in status ${shipment.status}.`)
  }
  return null
}

/** An old tab or link of a parcel in the trash: its order can have another parcel by now, so a second label would be paid and a second box packed. */
export const SHIPMENT_IN_TRASH = { error: 'This parcel is in the trash, so nothing was done. Look at the order: it can have another parcel. Or put this one back in Shipments › Trash.', code: 'SHIPMENT_IN_TRASH' } as const

/**
 * The one rule for a change that may only happen before a label (carrier, service, cancel): no label, and no label being
 * bought. Goes in the `where` of the write itself, so a purchase that starts after the caller's read still refuses it.
 */
export const BEFORE_LABEL_WHERE = { labelUrl: null, sendcloudParcelId: null, labelAttemptId: null } as const

type ShipmentClient = {
  shipment: {
    updateMany: (args: any) => Promise<{ count: number }>
    findUnique?: (args: any) => Promise<any>
  }
  order?: { updateMany: (args: any) => Promise<{ count: number }> }
}

// Both arms name both fields: apps/api is not strict, so `if (!r.ok) r.refusal` must type-check without narrowing.
export type MoveResult<Row> = { ok: true; row: Row; refusal?: undefined } | { ok: false; row?: undefined; refusal: ShipmentStateRefusal }

/**
 * Outbound B1 (P4 §B3) — a shipment that goes ON_HOLD or CANCELLED leaves its pick batch: the batch never picks it, and
 * a released shipment goes back to the queue, free for a new batch. moveShipment writes it with the move.
 */
export const LEAVES_PICK_BATCH: readonly ShipmentState[] = ['ON_HOLD', 'CANCELLED']

export const LABEL_BEING_BOUGHT = 'A label is being bought for this parcel right now. Wait a minute, then try again.'

/**
 * ON_HOLD back to work. A parcel whose label was bought before it was held goes on to "Label printed": as a draft with a label
 * nobody could print, void or ship it.
 */
export async function releaseHeld(shipment: { id: string; labelUrl?: string | null; sendcloudParcelId?: string | null; carrierShipmentId?: string | null }): Promise<MoveResult<any>> {
  const { id } = shipment
  const free = await moveShipment({ id, from: 'ON_HOLD', to: 'DRAFT', data: { heldAt: null, heldReason: null, version: { increment: 1 } } })
  if (!free.ok || !(shipment.labelUrl || shipment.sendcloudParcelId || shipment.carrierShipmentId)) return free
  const on = await moveShipment({ id, from: 'DRAFT', to: 'LABEL_PRINTED', data: { version: { increment: 1 } } })
  return on.ok ? on : free
}

/**
 * Moves one shipment `from` (the status the caller read) `to`, writing `data` with it — only if the table allows it
 * and the row is still in `from` (plus any extra `where`). `client` defaults to the request's prisma; pass a
 * transaction client inside `$transaction`. The updated row comes back when the client can read it. A move to ON_HOLD
 * or CANCELLED also takes the shipment out of its pick batch (LEAVES_PICK_BATCH).
 */
export async function moveShipment<Row = any>(args: {
  id: string
  from: string
  to: string
  data?: Record<string, unknown>
  where?: Record<string, unknown>
  client?: ShipmentClient
}): Promise<MoveResult<Row>> {
  const { id, from, to } = args
  if (!canTransition(from, to)) return { ok: false, refusal: shipmentStateRefusal(from, to) }
  const client = args.client ?? (prisma as unknown as ShipmentClient)
  // Nobody holds a parcel in the seconds in which its label is bought: it would be a held parcel with a paid label (06-13).
  const holds = to === 'ON_HOLD' && from !== 'ON_HOLD'
  const { count } = await client.shipment.updateMany({
    where: { ...(args.where ?? {}), ...(holds ? { labelAttemptId: null } : {}), id, status: from },
    data: { ...(args.data ?? {}), ...(LEAVES_PICK_BATCH.includes(to as ShipmentState) ? { pickBatchId: null } : {}), status: to },
  })
  if (count !== 1) {
    const now = holds ? await client.shipment.findUnique?.({ where: { id }, select: { status: true, labelAttemptId: true } }) : null
    if (now?.labelAttemptId && now.status === from) return { ok: false, refusal: shipmentStateRefusal(from, to, LABEL_BEING_BOUGHT) }
    return { ok: false, refusal: shipmentStateRefusal(from, to, `The shipment changed while moving it from ${from} to ${to}; reload and try again.`) }
  }
  const row = client.shipment.findUnique ? await client.shipment.findUnique({ where: { id } }) : null
  // An order that is itself "On hold" goes on with its released parcel: left there, it never became shipped.
  const orderId = (row as { orderId?: string | null } | null)?.orderId
  if (from === 'ON_HOLD' && to === 'DRAFT' && orderId) await client.order?.updateMany({ where: { id: orderId, status: 'ON_HOLD' }, data: { status: 'PROCESSING' } })
  return { ok: true, row: row as Row }
}

/**
 * Outbound T2 (S2, G13) — the bin takes only a shipment that never got a label: no label file, no Sendcloud parcel,
 * no carrier shipment id, no label purchase in flight (labelAttemptId), and a status before a label (or CANCELLED).
 * A labelled one is voided first; a parcel that moves is never binned. Hard delete applies the same rule.
 */
export const BINNABLE_STATUSES = [...UNLABELLED_STATUSES, 'CANCELLED'] as const

export type BinRefusalReason = 'LABELLED' | 'LABEL_IN_PROGRESS' | 'STATUS'

export function binRefusalReason(shipment: {
  status: string
  labelUrl?: string | null
  sendcloudParcelId?: string | null
  carrierShipmentId?: string | null
  labelAttemptId?: string | null
}): BinRefusalReason | null {
  if (shipment.labelUrl || shipment.sendcloudParcelId || shipment.carrierShipmentId) return 'LABELLED'
  if (shipment.labelAttemptId) return 'LABEL_IN_PROGRESS'
  if (!(BINNABLE_STATUSES as readonly string[]).includes(shipment.status)) return 'STATUS'
  return null
}

/** The same rule as a where clause, for the conditional write (a label bought in between makes the count fall short). */
export const BINNABLE_WHERE = {
  labelUrl: null,
  sendcloudParcelId: null,
  carrierShipmentId: null,
  labelAttemptId: null,
  status: { in: [...BINNABLE_STATUSES] },
}

/** An order in one of these is not shipped by a person (a carrier scan is still recorded: it is a physical fact). */
export const CLOSED_ORDER = ['CANCELLED', 'REFUNDED']
