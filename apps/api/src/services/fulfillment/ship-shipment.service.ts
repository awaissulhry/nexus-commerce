/**
 * Outbound K5 (G4, Q1, Q4) — the ONE writer of "this shipment left": Shipment.status → SHIPPED (or, for a carrier's
 * first scan, straight to IN_TRANSIT / DELIVERED). Every path goes through `shipShipment`:
 *   · Outbound's single Mark shipped (POST /fulfillment/shipments/:id/mark-shipped, `markShipmentShipped`) and with it
 *     Claude's confirm-shipment tool;
 *   · Outbound's bulk (POST /fulfillment/shipments/bulk-mark-shipped);
 *   · the Orders page's bulk (POST /api/orders/bulk-mark-shipped: the order's labelled shipments);
 *   · the Sendcloud webhook's first scan that says the parcel left.
 *
 * A parcel that waits (order-wait.ts) is refused 409 ORDER_WAITS; a carrier's scan is not: it proves the parcel left.
 *
 * One shipment per transaction: the order's row is locked (FOR NO KEY UPDATE) and the shipment re-read under it, so
 * a second Mark shipped of the same shipment waits, sees it left and is skipped: no second take, no second tracking
 * row. The status moves through the state table (shipment-state.ts moveShipment, T1): from LABEL_PRINTED, or — a shipment
 * with no paid label that is MANUAL or has a tracking number (`shipsWithoutLabel`) — DRAFT…PACKED → LABEL_PRINTED → SHIPPED.
 *
 * Stock (Q1) — only with NEXUS_SHIP_TAKES_STOCK=1 (default off). Then the order's held warehouse stock is taken for
 * what left: per product, the units of ALL the order's shipments that left (a running total, so split parcels and
 * partial shipments each take their share), through `takeShippedUnitsInTx` with side 'warehouse'. It is capped by
 * what the order still owes (`owedToOrder`), so a later channel "shipped" read, the reconcile or a second ship takes
 * nothing more. Units the order still owes with no hold to take them from (it was short: stock fix #3, #3100) are
 * reported as `untaken` and left to the shortfall path. Flag off: no stock is touched; the channel's shipped read
 * takes it as before.
 * An OWN order (channel MANUAL: the new size of a swap, an order a person typed) has no channel that reports it, so its
 * stock always leaves here, whatever the flag says (25 December 2026: its piece stayed held for ever).
 *
 * D2 — Order.status is NOT written for an order of one parcel (the channel owns it; a local SHIPPED would be flipped
 * back by the next poll). An own order is ours: SHIPPED when its parcel left, PARTIALLY_SHIPPED while it still owes pieces. Part shipments (PR A, Owner 2026-12-10): an order of SEVERAL live parcels (a part shipment or
 * a split) is moved by Nexus — PARTIALLY_SHIPPED when a parcel leaves and another has not, SHIPPED when the last one
 * leaves — only forward (PENDING / PROCESSING → PARTIALLY_SHIPPED → SHIPPED), never over a closed status.
 * Order.shippedAt is still set on the first shipment that leaves (the SLA milestone), as before; the transaction whose
 * set-once write changed it also writes `order.shipped` to the outbox (Outbound T7: once per order).
 */
import { personNow } from '../../lib/auth/person-now.js'
import prisma from '../../db.js'
import { recordRoutingDecision } from '../order-routing.service.js'
import { logger } from '../../utils/logger.js'
import { afterOrderHoldsCommit, nothingAfter, owedToOrder, takeShippedUnitsInTx, type OrderHoldsAfterCommit } from '../stock-level.service.js'
import { canTransition, moveShipment, shipmentStateRefusal, type ShipmentStateRefusal } from './shipment-state.js'
import { enqueueTrackingUpload } from './tracking-upload.service.js'
import { AMAZON_FULFILLED_CODE, MCF_NOT_SHIPPING_STATUSES } from './amazon-fulfilled-order.js'
import { hasPrintedLabel, waitRefusal, WAIT_SELECT } from './order-wait.js'
import { isVoidUnconfirmed, voidUnconfirmedRefusal } from './void-unconfirmed.js'
import { publishEvent } from '../../lib/events/publish.js'

/** NEXUS_SHIP_TAKES_STOCK=1 — Mark shipped takes the order's held stock (Owner flips it in Railway; default off). */
export const shipTakesStock = () => process.env.NEXUS_SHIP_TAKES_STOCK === '1'
/** An order that lives only in Nexus: no channel will ever say that it was shipped. */
export const isOwnOrder = (channel: string | null | undefined) => channel === 'MANUAL'
/** Does the stock of an order of this channel leave when its parcel is marked shipped? */
export const takesStockAtShip = (channel: string | null | undefined) => shipTakesStock() || isOwnOrder(channel)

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

/** Has a part of the order no parcel that left? Parcels that name no product tell nothing: then what left is all of it. */
async function owesPiecesInTx(tx: any, orderId: string): Promise<boolean> {
  const left = await leftUnitsInTx(tx, orderId)
  if (left.size === 0) return false
  const lines = await tx.orderItem.findMany({ where: { orderId, productId: { not: null } }, select: { productId: true, quantity: true } }) as Array<{ productId: string; quantity: number }>
  const sold = new Map<string, number>()
  for (const l of lines) sold.set(l.productId, (sold.get(l.productId) ?? 0) + l.quantity)
  return [...sold].some(([productId, units]) => (left.get(productId) ?? 0) < units)
}

/** The statuses Nexus moves an order of several parcels from (never back, never over a closed one). */
const PARTIAL_FROM = ['PENDING', 'PROCESSING']
const SHIPPED_FROM = ['PENDING', 'PROCESSING', 'PARTIALLY_SHIPPED']

/**
 * Part shipments — after a parcel left (in the ship transaction, the order's row locked): with several live parcels
 * (not cancelled, not deleted), PARTIALLY_SHIPPED while one has not left, SHIPPED once all have. One parcel: nothing
 * (D2), but for an own order, which nobody else moves. Returns the status written, or null.
 */
export async function partShipmentStatusInTx(tx: any, orderId: string, own = false): Promise<'PARTIALLY_SHIPPED' | 'SHIPPED' | null> {
  const parcels = await tx.shipment.findMany({ where: { orderId, deletedAt: null, status: { not: 'CANCELLED' } }, select: { status: true } }) as Array<{ status: string }>
  if (parcels.length < 2 && !own) return null
  const anyLeft = parcels.some((p) => LEFT.includes(p.status))
  if (!anyLeft) return null
  const all = parcels.every((p) => LEFT.includes(p.status)) && !(own && await owesPiecesInTx(tx, orderId))
  const status = all ? 'SHIPPED' : 'PARTIALLY_SHIPPED'
  const moved = await tx.order.updateMany({ where: { id: orderId, status: { in: all ? SHIPPED_FROM : PARTIAL_FROM } }, data: { status } })
  return moved.count > 0 ? status : null
}

/** States a shipment without a paid label may be marked shipped from (a MANUAL carrier buys none). */
const PROMOTE_FROM = ['DRAFT', 'READY_TO_PICK', 'PICKED', 'PACKED']

/**
 * K5 review — a shipment with no paid label (no label URL, no Sendcloud parcel, no carrier shipment id) that is a MANUAL
 * carrier or already carries a tracking number may be marked shipped before LABEL_PRINTED, as before K5. It is moved
 * DRAFT…PACKED → LABEL_PRINTED → SHIPPED through the state table, in one transaction (no new transition).
 */
export function shipsWithoutLabel(s: { status: string; carrierCode?: string | null; trackingNumber?: string | null; labelUrl?: string | null; sendcloudParcelId?: string | null; carrierShipmentId?: string | null }): boolean {
  return PROMOTE_FROM.includes(s.status) && !s.labelUrl && !s.sendcloudParcelId && !s.carrierShipmentId && (s.carrierCode === 'MANUAL' || !!s.trackingNumber)
}

type Done = { result: ShipOutcome; after: OrderHoldsAfterCommit; from?: string; orderId?: string | null; channel?: string | null }

/** The ship inside the caller's transaction. Call `finishShip` with its answer after the commit. */
export async function shipShipmentInTx(tx: any, input: ShipInput): Promise<Done> {
  const to = input.to ?? 'SHIPPED'
  const after = nothingAfter()
  if (to !== 'SHIPPED' && input.source !== 'carrier-scan') {
    return { result: { outcome: 'refused', status: 409, refusal: shipmentStateRefusal('?', to, 'Only a carrier scan moves a shipment straight to ' + to + '.') }, after }
  }
  const occurredAt = input.occurredAt ?? new Date()
  const actor = `ship:${input.source}`
  const head = await tx.shipment.findFirst({ where: { id: input.id, deletedAt: null }, select: { orderId: true } })
  if (!head) return { result: { outcome: 'not_found' }, after }
  let orderStatus: string | null = null
  let orderChannel: string | null = null
  if (head.orderId) {
    // The channel writers' order: the order's row, then its products (nexus_lock_order_stock) — no deadlock with them.
    const rows = await tx.$queryRaw`SELECT status::text AS status, channel::text AS channel FROM "Order" WHERE id = ${head.orderId} FOR NO KEY UPDATE` as Array<{ status: string; channel: string | null }>
    orderStatus = rows[0]?.status ?? null
    orderChannel = rows[0]?.channel ?? null
  }
  const shipment = await tx.shipment.findFirst({ where: { id: input.id, deletedAt: null } })
  if (!shipment) return { result: { outcome: 'not_found' }, after }
  if (LEFT.includes(shipment.status)) return { result: { outcome: 'skipped', shipment }, after }
  if (head.orderId && input.source !== 'carrier-scan') {
    const waits = waitRefusal((await tx.order.findUnique({ where: { id: head.orderId }, select: WAIT_SELECT })) ?? {}, undefined, { printed: hasPrintedLabel(shipment) })
    if (waits) return { result: { outcome: 'refused', status: waits.status, refusal: waits.body }, after }
    // Amazon sends the same goods (Multi-Channel): two parcels would leave (06-2).
    const amazonSends = await tx.mCFShipment.count({ where: { orderId: head.orderId, status: { notIn: [...MCF_NOT_SHIPPING_STATUSES] } } })
    if (amazonSends > 0) return { result: { outcome: 'refused', status: 409, refusal: { error: 'Amazon ships this order (Multi-Channel Fulfilment). Do not send this parcel too. To send it yourself, cancel it at Amazon first.', code: AMAZON_FULFILLED_CODE } }, after }
  }
  // A void of this label has no known outcome: the label may be cancelled at the carrier, so a person checks it there
  // first (void-unconfirmed.ts). A carrier scan is not held: it proves the parcel travels.
  if (input.source !== 'carrier-scan' && shipment.status === 'LABEL_PRINTED' && await isVoidUnconfirmed(tx, shipment)) {
    return { result: { outcome: 'refused', status: 409, refusal: voidUnconfirmedRefusal() }, after }
  }
  const promote = to === 'SHIPPED' && input.source !== 'carrier-scan' && shipsWithoutLabel(shipment)
  if (!promote && !canTransition(shipment.status, to)) {
    const error = shipment.status === 'ON_HOLD'
      ? 'This shipment is on hold: release it first.'
      : `A ${shipment.status} shipment cannot be marked shipped: print its label first.`
    return { result: { outcome: 'refused', status: 409, refusal: shipmentStateRefusal(shipment.status, to, error) }, after }
  }
  if (orderStatus && CLOSED_ORDER.includes(orderStatus) && input.source !== 'carrier-scan') {
    return { result: { outcome: 'refused', status: 409, refusal: { error: `The order is ${orderStatus}: its shipment is not marked shipped.`, code: 'ORDER_CLOSED' } }, after }
  }

  let from: string = shipment.status
  if (promote) {
    const labelled = await moveShipment({ id: shipment.id, from, to: 'LABEL_PRINTED', data: { version: { increment: 1 } }, client: tx })
    if (!labelled.ok) return { result: { outcome: 'refused', status: 409, refusal: labelled.refusal }, after }
    from = 'LABEL_PRINTED'
  }
  const data: Record<string, unknown> = { ...(input.data ?? {}), version: { increment: 1 } }
  if (!shipment.shippedAt) data.shippedAt = occurredAt
  const moved = await moveShipment({ id: shipment.id, from, to, data, client: tx })
  if (!moved.ok) return { result: { outcome: 'refused', status: 409, refusal: moved.refusal }, after }

  let taken = 0
  const untaken: Array<{ productId: string; units: number }> = []
  if (shipment.orderId) {
    // O.4 — the order's first ship-out (SLA milestone); later shipments leave it.
    const first = await tx.order.updateMany({ where: { id: shipment.orderId, shippedAt: null }, data: { shippedAt: occurredAt } })
    // Outbound T7 — `order.shipped` once per order: only the write that set Order.shippedAt publishes it. The order's
    // row is locked above, so of two parcels shipped at once the second waits, finds shippedAt set (count 0) and
    // publishes nothing. In this transaction, through the outbox: a rolled-back ship publishes nothing.
    if (first.count === 1) {
      const left = await tx.shipment.findMany({
        where: { orderId: shipment.orderId, deletedAt: null, status: { in: [...LEFT_STATUSES] } },
        select: { id: true },
        orderBy: { createdAt: 'asc' },
        take: 200,
      }) as Array<{ id: string }>
      const shipmentIds = [...new Set([shipment.id, ...left.map((r) => r.id)])].slice(0, 200)
      await publishEvent(tx, 'order.shipped', {
        orderId: shipment.orderId,
        shipmentId: shipment.id,
        ...(orderChannel ? { channel: orderChannel } : {}),
        shippedAt: occurredAt.toISOString(),
        shipmentIds,
      })
    }
    await partShipmentStatusInTx(tx, shipment.orderId, isOwnOrder(orderChannel))
    if (takesStockAtShip(orderChannel)) {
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
  return { result: { outcome: 'shipped', shipment: moved.row, taken, untaken }, after, from: shipment.status, orderId: shipment.orderId, channel: orderChannel }
}

/** After the commit: stock follow-up, the event, the audit row and the MANUAL tracking upload. */
export async function finishShip(input: ShipInput, done: Done): Promise<ShipOutcome> {
  const result = done.result
  if (result.outcome !== 'shipped') return result
  const to = input.to ?? 'SHIPPED'
  const occurredAt = input.occurredAt ?? new Date()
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
      userId: personNow(),
      action: 'mark-shipped',
      before: { status: done.from },
      after: { status: to, shippedAt: result.shipment?.shippedAt ?? occurredAt },
      metadata: { source: input.source, stockTaken: takesStockAtShip(done.channel) ? result.taken : null, untaken: result.untaken.length ? result.untaken : undefined },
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

const TX_OPTIONS = { isolationLevel: 'ReadCommitted' as const, maxWait: 5_000, timeout: 30_000 }

/** Move one shipment to SHIPPED (the one writer); with the flag, or for an own order, take the held stock for what left. */
export async function shipShipment(input: ShipInput): Promise<ShipOutcome> {
  const done = await prisma.$transaction((tx) => shipShipmentInTx(tx, input), TX_OPTIONS)
  return finishShip(input, done)
}

/**
 * K5 review — the Orders page's bulk for an order with no shipment (before K5 it marked the order shipped with none):
 * one transaction creates its MANUAL shipment (createOrderShipmentInTx: the lock, the closed-order and Amazon-ships
 * checks) and ships it through the one writer.
 */
export async function createAndShipOrder(orderId: string, source: ShipSource): Promise<ShipOutcome & { shipmentId?: string }> {
  const { createOrderShipmentInTx, resolveShipmentWarehouse } = await import('./shipment.service.js')
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, channel: true, marketplace: true, shippingAddress: true, shippingAddressOverride: true } })
  if (!order) return { outcome: 'refused', status: 404, refusal: { error: 'Order not found', code: 'ORDER_NOT_FOUND' } }
  // Resolved before the transaction, as bulk-create does (the routing engine reads through the request's client).
  const choice = await resolveShipmentWarehouse(prisma as never, order, null)
  const warehouseId = choice.warehouseId
  let input: ShipInput | null = null
  const done = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR NO KEY UPDATE`
    const made = await createOrderShipmentInTx(tx as never, { order: { id: orderId }, carrierCode: 'MANUAL', warehouseId, source: 'ship' })
    if (!made.ok) return { result: { outcome: 'refused', status: made.refusal.status === 404 ? 404 : 409, refusal: made.refusal.body } as ShipOutcome, after: nothingAfter() }
    input = { id: made.shipment.id, source }
    return shipShipmentInTx(tx, input)
  }, TX_OPTIONS)
  if (!input) return done.result
  await recordRoutingDecision(orderId, choice) // the shipment was created and committed; never throws
  const out = await finishShip(input, done)
  return { ...out, shipmentId: (input as ShipInput).id }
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
