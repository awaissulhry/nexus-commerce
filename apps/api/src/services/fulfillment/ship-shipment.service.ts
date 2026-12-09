/**
 * Outbound K5 (G4, Q1, Q4) — the ONE writer of "this shipment left": Shipment.status → SHIPPED (or, for a carrier's
 * first scan, straight to IN_TRANSIT / DELIVERED). Every path goes through `shipShipment`:
 *   · Outbound's single Mark shipped (POST /fulfillment/shipments/:id/mark-shipped, `markShipmentShipped`) and with it
 *     Claude's confirm-shipment tool;
 *   · Outbound's bulk (POST /fulfillment/shipments/bulk-mark-shipped);
 *   · the Orders page's bulk (POST /api/orders/bulk-mark-shipped: the order's labelled shipments);
 *   · the Sendcloud webhook's first scan that says the parcel left.
 *
 * One shipment per transaction: the order's row is locked (FOR NO KEY UPDATE) and the shipment re-read under it, so
 * a second Mark shipped of the same shipment waits, sees it left and is skipped: no second take, no second tracking
 * row. The status moves through the state table (shipment-state.ts moveShipment, T1); only LABEL_PRINTED may move.
 *
 * Stock (Q1) — only with NEXUS_SHIP_TAKES_STOCK=1 (default off). Then the order's held warehouse stock is taken for
 * what left: per product, the units of ALL the order's shipments that left (a running total, so split parcels and
 * partial shipments each take their share), through `takeShippedUnitsInTx` with side 'warehouse'. It is capped by
 * what the order still owes (`owedToOrder`), so a later channel "shipped" read, the reconcile or a second ship takes
 * nothing more. Units the order still owes with no hold to take them from (it was short: stock fix #3, #3100) are
 * reported as `untaken` and left to the shortfall path. Flag off: no stock is touched; the channel's shipped read
 * takes it as before.
 *
 * D2 — Order.status is NOT written (the channel owns it; a local SHIPPED would be flipped back by the next poll).
 * Order.shippedAt is still set on the first shipment that leaves (the SLA milestone), as before.
 */
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { afterOrderHoldsCommit, nothingAfter, owedToOrder, takeShippedUnitsInTx, type OrderHoldsAfterCommit } from '../stock-level.service.js'
import { canTransition, moveShipment, shipmentStateRefusal, type ShipmentStateRefusal } from './shipment-state.js'
import { enqueueTrackingUpload } from './tracking-upload.service.js'

/** NEXUS_SHIP_TAKES_STOCK=1 — Mark shipped takes the order's held stock (Owner flips it in Railway; default off). */
export const shipTakesStock = () => process.env.NEXUS_SHIP_TAKES_STOCK === '1'

export type ShipSource = 'outbound' | 'outbound-bulk' | 'orders-bulk' | 'agent' | 'carrier-scan'

/** States after which a shipment has left the shelf (its units count in the running total). */
export const LEFT_STATUSES = ['SHIPPED', 'IN_TRANSIT', 'DELIVERED', 'RETURNED'] as const
const LEFT = LEFT_STATUSES as readonly string[]
/** An order in one of these is not shipped by a person (a carrier scan is still recorded: it is a physical fact). */
const CLOSED_ORDER = ['CANCELLED', 'REFUNDED']

export interface ShipInput {
  id: string
  source: ShipSource
  /** When it left (a carrier scan's time); default now. */
  occurredAt?: Date
  /** Default SHIPPED. Only a carrier scan may jump straight to IN_TRANSIT or DELIVERED. */
  to?: 'SHIPPED' | 'IN_TRANSIT' | 'DELIVERED'
  /** Extra columns written with the move (the webhook's tracking number, deliveredAt …). */
  data?: Record<string, unknown>
}

export type ShipOutcome =
  | { outcome: 'shipped'; shipment: any; taken: number; untaken: Array<{ productId: string; units: number }> }
  /** It had left already: nothing written (idempotent). */
  | { outcome: 'skipped'; shipment: any }
  | { outcome: 'refused'; status: 404 | 409; refusal: ShipmentStateRefusal | { error: string; code: string } }
  | { outcome: 'not_found' }

/** Per product, the units of the order's shipments that left (not deleted). */
async function leftUnitsInTx(tx: any, orderId: string): Promise<Map<string, number>> {
  const items = await tx.shipmentItem.findMany({
    where: { productId: { not: null }, shipment: { orderId, deletedAt: null, status: { in: [...LEFT_STATUSES] } } },
    select: { productId: true, quantity: true },
  })
  const units = new Map<string, number>()
  for (const item of items as Array<{ productId: string; quantity: number }>) {
    if (item.quantity > 0) units.set(item.productId, (units.get(item.productId) ?? 0) + item.quantity)
  }
  return units
}

/** Move one shipment to SHIPPED (the one writer); with the flag, take the order's held stock for what left. */
export async function shipShipment(input: ShipInput): Promise<ShipOutcome> {
  const to = input.to ?? 'SHIPPED'
  if (to !== 'SHIPPED' && input.source !== 'carrier-scan') {
    return { outcome: 'refused', status: 409, refusal: shipmentStateRefusal('?', to, 'Only a carrier scan moves a shipment straight to ' + to + '.') }
  }
  const occurredAt = input.occurredAt ?? new Date()
  const takes = shipTakesStock()
  const actor = `ship:${input.source}`

  const head = await prisma.shipment.findFirst({ where: { id: input.id, deletedAt: null }, select: { orderId: true } })
  if (!head) return { outcome: 'not_found' }

  type Done = { result: ShipOutcome; after: OrderHoldsAfterCommit; from?: string; orderId?: string | null }
  const done: Done = await prisma.$transaction(async (tx) => {
    const after = nothingAfter()
    let orderStatus: string | null = null
    if (head.orderId) {
      // The channel writers' order: the order's row, then its products (nexus_lock_order_stock) — no deadlock with them.
      const rows = await tx.$queryRaw<Array<{ status: string }>>`SELECT status::text AS status FROM "Order" WHERE id = ${head.orderId} FOR NO KEY UPDATE`
      orderStatus = rows[0]?.status ?? null
    }
    const shipment = await tx.shipment.findFirst({ where: { id: input.id, deletedAt: null } })
    if (!shipment) return { result: { outcome: 'not_found' } as ShipOutcome, after }
    if (LEFT.includes(shipment.status)) return { result: { outcome: 'skipped', shipment } as ShipOutcome, after }
    if (!canTransition(shipment.status, to)) {
      const error = shipment.status === 'ON_HOLD'
        ? 'This shipment is on hold: release it first.'
        : `A ${shipment.status} shipment cannot be marked shipped: print its label first.`
      return { result: { outcome: 'refused', status: 409, refusal: shipmentStateRefusal(shipment.status, to, error) } as ShipOutcome, after }
    }
    if (orderStatus && CLOSED_ORDER.includes(orderStatus) && input.source !== 'carrier-scan') {
      return { result: { outcome: 'refused', status: 409, refusal: { error: `The order is ${orderStatus}: its shipment is not marked shipped.`, code: 'ORDER_CLOSED' } } as ShipOutcome, after }
    }

    const data: Record<string, unknown> = { ...(input.data ?? {}), version: { increment: 1 } }
    if (!shipment.shippedAt) data.shippedAt = occurredAt
    const moved = await moveShipment({ id: shipment.id, from: shipment.status, to, data, client: tx as never })
    if (!moved.ok) return { result: { outcome: 'refused', status: 409, refusal: moved.refusal } as ShipOutcome, after }

    let taken = 0
    const untaken: Array<{ productId: string; units: number }> = []
    if (shipment.orderId) {
      // O.4 — the order's first ship-out (SLA milestone); later shipments leave it.
      await tx.order.updateMany({ where: { id: shipment.orderId, shippedAt: null }, data: { shippedAt: occurredAt } })
      if (takes) {
        const left = await leftUnitsInTx(tx, shipment.orderId)
        const products = [...left.keys()].sort()
        if (products.length > 0) {
          await tx.$executeRaw`SELECT nexus_lock_order_stock(${products}::text[], ${shipment.orderId})`
          const out = await takeShippedUnitsInTx(tx, { orderId: shipment.orderId, shipped: left, actor, side: 'warehouse' })
          taken = out.taken
          Object.assign(after, out.after)
          for (const productId of products) {
            const due = await owedToOrder(tx, shipment.orderId, productId)
            const units = Math.max(0, Math.min(left.get(productId)!, due.ordered ?? left.get(productId)!) - due.taken)
            if (units > 0) untaken.push({ productId, units })
          }
        }
      }
    }
    return { result: { outcome: 'shipped', shipment: moved.row, taken, untaken } as ShipOutcome, after, from: shipment.status, orderId: shipment.orderId }
  }, { isolationLevel: 'ReadCommitted', maxWait: 5_000, timeout: 30_000 })

  const result = done.result
  if (result.outcome !== 'shipped') return result
  await afterOrderHoldsCommit(done.after)
  if (result.untaken.length > 0) {
    logger.warn('[ship-shipment] shipped units the order holds no stock for (left to the shortfall path)', { shipmentId: input.id, orderId: done.orderId, untaken: result.untaken })
  }
  const { publishOutboundEvent } = await import('../outbound-events.service.js')
  publishOutboundEvent({ type: 'shipment.updated', shipmentId: input.id, status: to, ts: Date.now() })
  if (input.source !== 'carrier-scan') {
    const { auditLogService } = await import('../audit-log.service.js')
    void auditLogService.write({
      entityType: 'Shipment',
      entityId: input.id,
      action: 'mark-shipped',
      before: { status: done.from },
      after: { status: to, shippedAt: result.shipment?.shippedAt ?? occurredAt },
      metadata: { source: input.source, stockTaken: takes ? result.taken : null, untaken: result.untaken.length ? result.untaken : undefined },
    })
  }
  // 07 O9 — a MANUAL-carrier shipment gets no carrier webhook: its tracking upload is queued here (one per shipment
  // and channel; the writer refuses a second). A Sendcloud parcel's comes with the carrier's scan (the webhook).
  if (result.shipment?.carrierCode === 'MANUAL') {
    await enqueueTrackingUpload(input.id, {
      shippedAt: result.shipment.shippedAt ?? occurredAt, trackingNumber: result.shipment.trackingNumber, trackingUrl: result.shipment.trackingUrl, carrierCode: 'MANUAL',
    }, { explicit: true })
  }
  return result
}

export interface ShipManyResult {
  shipped: Array<{ id: string; taken: number }>
  skipped: string[]
  refused: Array<{ id: string; error: string }>
  untaken: Array<{ id: string; productId: string; units: number }>
}

/** Several shipments, one at a time (each its own transaction); a failure of one never stops the rest. */
export async function shipShipments(ids: string[], source: ShipSource): Promise<ShipManyResult> {
  const out: ShipManyResult = { shipped: [], skipped: [], refused: [], untaken: [] }
  for (const id of [...new Set(ids)]) {
    try {
      const r = await shipShipment({ id, source })
      if (r.outcome === 'shipped') {
        out.shipped.push({ id, taken: r.taken })
        for (const u of r.untaken) out.untaken.push({ id, ...u })
      } else if (r.outcome === 'skipped') out.skipped.push(id)
      else if (r.outcome === 'not_found') out.refused.push({ id, error: 'Shipment not found' })
      else out.refused.push({ id, error: r.refusal.error })
    } catch (error) {
      out.refused.push({ id, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return out
}
