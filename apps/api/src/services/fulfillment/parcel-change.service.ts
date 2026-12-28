/**
 * Changes of one parcel before its label, for the Outbound pages (routes/fulfillment.routes.ts) and Claude's
 * update-shipment:
 *
 *   packShipment   POST /fulfillment/shipments/:id/pack   — weight, size, → PACKED (packedBy = the signed-in person)
 *   splitShipment  POST /fulfillment/shipments/:id/split  — units of it move to a new DRAFT parcel of the same order
 *   joinShipment   puts a split back: the parcel's units return to the parcel they came from, and it is cancelled
 *
 * Status moves go through shipment-state.ts. Nothing here touches stock, a carrier or a channel.
 */
import { readExtras } from './label-extras.js'
import prisma from '../../db.js'
import { createOrderShipmentInTx } from './shipment.service.js'
import { BEFORE_LABEL_WHERE, LABEL_BEING_BOUGHT, moveShipment, SHIPMENT_IN_TRASH, shipmentStateRefusal, ShipmentStateError, UNLABELLED_STATUSES } from './shipment-state.js'

export type ParcelAnswer = { status: number; body: any }

const positive = (value: unknown): value is number => typeof value === 'number' && value > 0

const beingBought = (status: string): ParcelAnswer => ({ status: 409, body: shipmentStateRefusal(status, status, LABEL_BEING_BOUGHT) })

/** The packer ticked the goods of an older parcel (another size, a line moved out): read it again, scan again. */
export const PARCEL_CHANGED = 'PARCEL_CHANGED'
const parcelChanged = { status: 409, body: { code: PARCEL_CHANGED, error: 'This parcel changed while it was open. Read it again and compare the goods.' } }

/**
 * `options.where`: an extra condition of the write (Claude's tool: only while no label is bought).
 * `body.version`: the parcel that the packer had on the screen. A newer one is refused, also when it changes in this moment.
 */
export async function packShipment(
  id: string,
  body: { version?: number; weightGrams?: number; lengthCm?: number; widthCm?: number; heightCm?: number; notes?: string; /** The scan log of the pack station, the oldest first ("14:02 SKU 1/1"). */ scans?: unknown },
  packedBy: string,
  options: { where?: Record<string, unknown> } = {},
): Promise<ParcelAnswer> {
  const shipment = await prisma.shipment.findUnique({ where: { id } })
  if (!shipment) return { status: 404, body: { error: 'Shipment not found' } }
  if (shipment.deletedAt) return { status: 409, body: SHIPMENT_IN_TRASH }
  const seen = typeof body.version === 'number' ? body.version : null
  if (seen !== null && seen !== shipment.version) return parcelChanged

  // Allow re-packing PACKED shipments (operator updates measurements
  // after weighing again) but reject post-LABEL_PRINTED — once a
  // label exists the dimensions are committed to the carrier.
  const allowed = ['DRAFT', 'READY_TO_PICK', 'PICKED', 'PACKED']
  if (!allowed.includes(shipment.status)) {
    return { status: 400, body: { error: `Cannot pack a shipment in status ${shipment.status}. Void the label first if you need to repack.` } }
  }
  // The carrier makes a label for the old weight and size in this moment.
  if (shipment.labelAttemptId) return beingBought(shipment.status)
  const data: Record<string, unknown> = { packedAt: shipment.packedAt ?? new Date(), packedBy, version: { increment: 1 } }
  for (const key of ['weightGrams', 'lengthCm', 'widthCm', 'heightCm'] as const) if (positive(body[key])) data[key] = body[key]
  if (body.notes != null) data.notes = body.notes
  const moved = await moveShipment({ id, from: shipment.status, to: 'PACKED', data, where: { ...options.where, labelAttemptId: null, ...(seen !== null ? { version: seen } : {}) } })
  if (!moved.ok) return seen !== null ? parcelChanged : { status: 409, body: moved.refusal }
  const scans = scanLines(body.scans)
  if (scans.length) {
    const { auditLogService } = await import('../audit-log.service.js')
    // `reason` is the line that the history of the order shows beside an act (orders/order-history.ts).
    await auditLogService.write({ entityType: 'Shipment', entityId: id, action: 'packed-by-scan', userId: packedBy, after: { scans, reason: scans.join(' · ') } })
  }
  return { status: 200, body: moved.row }
}

/** What was scanned for this parcel, for the day a buyer says that a piece was missing: at most 200 short lines. */
export const scanLines = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && !!v.trim()).slice(-200).map((v) => v.trim().slice(0, 80)) : []

export async function splitShipment(
  id: string,
  body: { items?: Array<{ shipmentItemId?: string; quantity?: number }> },
  options: { where?: Record<string, unknown> } = {},
): Promise<ParcelAnswer> {
  if (!body.items?.length) return { status: 400, body: { error: 'items[] required' } }
  const shipment = await prisma.shipment.findUnique({ where: { id }, include: { items: true } })
  if (!shipment) return { status: 404, body: { error: 'Shipment not found' } }
  // Only allow splitting before label is printed.
  if (['LABEL_PRINTED', 'SHIPPED', 'IN_TRANSIT', 'DELIVERED'].includes(shipment.status)) {
    return { status: 400, body: { error: 'Cannot split a shipment after the label is printed. Void the label first.' } }
  }
  // Outbound T1 — only a shipment without a label splits (CANCELLED / RETURNED are terminal).
  if (!(UNLABELLED_STATUSES as readonly string[]).includes(shipment.status) || shipment.labelUrl || shipment.sendcloudParcelId) {
    return { status: 409, body: shipmentStateRefusal(shipment.status, shipment.status, `Cannot split a shipment in status ${shipment.status}.`) }
  }
  // The label is bought for all of the pieces (06-13).
  if (shipment.labelAttemptId) return beingBought(shipment.status)
  if (!shipment.orderId) return { status: 400, body: { error: 'Shipment has no order; cannot split.' } }

  // Validate the requested splits and decide what to move vs decrement.
  const moves: Array<{ source: typeof shipment.items[number]; takeQty: number }> = []
  for (const req of body.items) {
    if (!req.shipmentItemId || !req.quantity || req.quantity <= 0) {
      return { status: 400, body: { error: 'Each items[] entry needs shipmentItemId + positive quantity' } }
    }
    const src = shipment.items.find((it) => it.id === req.shipmentItemId)
    if (!src) return { status: 400, body: { error: `Shipment item ${req.shipmentItemId} not in this shipment` } }
    if (req.quantity > src.quantity) {
      return { status: 400, body: { error: `Cannot move ${req.quantity} of ${src.sku}; shipment only has ${src.quantity}` } }
    }
    moves.push({ source: src, takeQty: req.quantity })
  }

  try {
    // Atomic split: create new sibling + decrement / delete source items.
    const created = await prisma.$transaction(async (tx) => {
      // Outbound K4 — the one shipment creator; a split child is not a root (splitFromShipmentId = the set's root).
      const made = await createOrderShipmentInTx(tx, {
        order: { id: shipment.orderId! },
        warehouseId: shipment.warehouseId,
        carrierCode: shipment.carrierCode,
        status: 'DRAFT',
        splitFrom: { id: shipment.id, splitFromShipmentId: shipment.splitFromShipmentId },
        source: 'split',
        // The new parcel gets the signature, the box and the words of its rule too; the insured sum stays with the first one.
        extras: shipment.labelExtras ? { ...readExtras(shipment.labelExtras)!, insuredCents: undefined } : null,
        items: moves.map((m) => ({ orderItemId: m.source.orderItemId, productId: m.source.productId, sku: m.source.sku, quantity: m.takeQty })),
      })
      if (!made.ok) throw new ShipmentStateError(shipment.status, shipment.status, made.refusal.body.error)
      for (const m of moves) {
        if (m.takeQty === m.source.quantity) {
          // Full take — remove the source line entirely.
          await tx.shipmentItem.delete({ where: { id: m.source.id } })
        } else {
          // Partial — decrement the source quantity.
          await tx.shipmentItem.update({ where: { id: m.source.id }, data: { quantity: m.source.quantity - m.takeQty } })
        }
      }
      // Bump source version since its items changed — only if no writer moved it (e.g. a label was bought meanwhile).
      const bumped = await tx.shipment.updateMany({
        where: { ...(options.where ?? {}), id: shipment.id, status: shipment.status, ...BEFORE_LABEL_WHERE },
        data: { version: { increment: 1 } },
      })
      if (bumped.count !== 1) throw new ShipmentStateError(shipment.status, shipment.status, 'The shipment changed while splitting it; reload and try again.')
      return made.shipment
    })
    return { status: 200, body: { ok: true, source: { id: shipment.id }, created } }
  } catch (error) {
    if (error instanceof ShipmentStateError) return { status: 409, body: error.refusal }
    throw error
  }
}

const joinSelect = {
  id: true, orderId: true, status: true, warehouseId: true, splitFromShipmentId: true, version: true, pickBatchId: true, deletedAt: true,
  labelUrl: true, sendcloudParcelId: true, labelAttemptId: true, items: { select: { id: true, orderItemId: true, productId: true, sku: true, quantity: true } },
} as const

type JoinRow = {
  id: string; orderId: string | null; status: string; warehouseId: string | null; splitFromShipmentId: string | null; pickBatchId: string | null; deletedAt: Date | null
  labelUrl: string | null; sendcloudParcelId: string | null; labelAttemptId: string | null
}

/** Why `parcel` cannot go back into `into`, or null. Only a parcel nobody worked on goes back: the rest would be lost. */
export function joinRefusal(parcel: JoinRow, into: JoinRow): string | null {
  const labelled = (s: JoinRow) => !!s.labelUrl || !!s.sendcloudParcelId || !!s.labelAttemptId
  if (parcel.id === into.id) return 'a parcel cannot go into itself'
  if (parcel.deletedAt || into.deletedAt) return 'one of the two is in Trash'
  if (!parcel.splitFromShipmentId) return 'it is the first parcel of its order, not one that was split off'
  if (!parcel.orderId || parcel.orderId !== into.orderId || parcel.splitFromShipmentId !== (into.splitFromShipmentId ?? into.id)) return 'the two parcels do not come from one split'
  if (parcel.warehouseId !== into.warehouseId) return 'the two parcels ship from different warehouses'
  if (parcel.status !== 'DRAFT' || parcel.pickBatchId) return `work on it has started (${parcel.pickBatchId ? 'it is in a pick batch' : parcel.status})`
  if (labelled(parcel) || labelled(into)) return 'one of the two has a label, or a label is being bought'
  if (!['DRAFT', 'READY_TO_PICK', 'PICKED', 'PACKED'].includes(into.status)) return `the other parcel is ${into.status}`
  return null
}

/** Puts the units of a split-off parcel back into `intoId` and cancels the empty parcel. Both must still be as read. */
export async function joinShipment(id: string, intoId: string, actor: string | null): Promise<ParcelAnswer> {
  const rows = await prisma.shipment.findMany({ where: { id: { in: [id, intoId] } }, select: joinSelect })
  const parcel = rows.find((r) => r.id === id)
  const into = rows.find((r) => r.id === intoId)
  if (!parcel || !into) return { status: 404, body: { error: 'Shipment not found' } }
  const refusal = joinRefusal(parcel, into)
  if (refusal) return { status: 409, body: shipmentStateRefusal(parcel.status, 'CANCELLED', `Shipment ${id} cannot go back into ${intoId}: ${refusal}.`) }
  const changed = 'A parcel changed while putting the units back; reload and try again.'
  try {
    await prisma.$transaction(async (tx) => {
      // Both rows first: the row locks serialise this with a label purchase or a second join.
      const moved = await moveShipment({
        id, from: 'DRAFT', to: 'CANCELLED', client: tx as never,
        where: { ...BEFORE_LABEL_WHERE, version: parcel.version, pickBatchId: null, deletedAt: null },
        data: { cancelledAt: new Date(), version: { increment: 1 } },
      })
      if (!moved.ok) throw new ShipmentStateError('DRAFT', 'CANCELLED', changed)
      const bumped = await tx.shipment.updateMany({
        where: { ...BEFORE_LABEL_WHERE, id: intoId, status: into.status, version: into.version, deletedAt: null },
        data: { version: { increment: 1 } },
      })
      if (bumped.count !== 1) throw new ShipmentStateError(into.status, into.status, changed)
      for (const line of parcel.items) {
        const there = into.items.find((it) => it.orderItemId === line.orderItemId && it.productId === line.productId && it.sku === line.sku)
        if (there) await tx.shipmentItem.update({ where: { id: there.id }, data: { quantity: { increment: line.quantity } } })
        else await tx.shipmentItem.create({ data: { shipmentId: intoId, orderItemId: line.orderItemId, productId: line.productId, sku: line.sku, quantity: line.quantity } })
      }
    })
  } catch (error) {
    if (error instanceof ShipmentStateError) return { status: 409, body: error.refusal }
    throw error
  }
  const { publishOutboundEvent } = await import('../outbound-events.service.js')
  publishOutboundEvent({ type: 'shipment.updated', shipmentId: id, status: 'CANCELLED', ts: Date.now() })
  publishOutboundEvent({ type: 'shipment.updated', shipmentId: intoId, status: into.status, ts: Date.now() })
  const { auditLogService } = await import('../audit-log.service.js')
  void auditLogService.write({
    entityType: 'Shipment', entityId: id, action: 'join', userId: actor,
    before: { status: 'DRAFT', items: parcel.items }, after: { status: 'CANCELLED', intoShipmentId: intoId },
  })
  return { status: 200, body: { ok: true, shipmentId: intoId, cancelled: id } }
}
