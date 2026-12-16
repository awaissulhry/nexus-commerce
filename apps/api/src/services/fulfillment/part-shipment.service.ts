/**
 * Part shipments (PR A, docs/fulfillment-redesign/outbound/part-ship-edit-address/plan.md, Owner approved 2026-12-10) —
 * "Ship what we have": an order on the Ship queue's Waiting for stock tab ships the units there is stock for now; the
 * rest stays on the order in a held parcel ("Waiting for stock") that is released when stock lands.
 *
 * POST /fulfillment/outbound/orders/:id/ship-what-we-have, in ONE transaction through the one shipment creator
 * (createOrderShipmentInTx, under its per-order lock):
 *   · the ROOT shipment (DRAFT) with the covered units of each line;
 *   · a CHILD parcel (splitFromShipmentId = the root), ON_HOLD, heldReason "Waiting for stock", with the rest.
 * Two clicks at once: the second waits on the per-order lock, finds the root and is refused SHIPMENT_EXISTS — never a
 * second split (the partial unique index "Shipment_one_root_per_order" holds the same rule).
 *
 * "Covered" is the Ship queue's own rule (ship-readiness.ts): the order's own holds, then warehouse `available` shared
 * out in ship-by order. A line with no product link is never covered. Refused when nothing is short (create the
 * shipment instead) or nothing is in stock. Each parcel later confirms only its own lines on the channel (Etsy: once,
 * with the last parcel); Nexus moves the order to PARTIALLY_SHIPPED / SHIPPED as the parcels leave.
 */
import prisma from '../../db.js'
import { recordRoutingDecision } from '../order-routing.service.js'
import { createOrderShipmentInTx, isOneRootViolation, resolveShipmentWarehouse } from './shipment.service.js'
import { loadShipReadiness, type ShortLine } from './ship-readiness.js'
import { pendingOrdersWhere } from './shipment-read.service.js'

export const WAITING_FOR_STOCK = 'Waiting for stock'

type Line = { id: string; productId: string | null; sku: string; quantity: number }
export interface PartPlan {
  now: Array<{ orderItemId: string; productId: string | null; sku: string; quantity: number }>
  rest: Array<{ orderItemId: string; productId: string | null; sku: string; quantity: number }>
}

/**
 * The split of an order's lines into what ships now and what waits, from the queue's short lines (per product: `have`
 * units covered; UNLINKED lines cover nothing). Lines of one product share its covered units in line order.
 */
export function planPartShipment(lines: readonly Line[], shortLines: readonly ShortLine[]): PartPlan {
  const covered = new Map<string, number>()
  for (const l of shortLines) if (l.reason === 'SHORT' && l.productId) covered.set(l.productId, Math.max(0, l.have))
  const plan: PartPlan = { now: [], rest: [] }
  for (const line of lines) {
    if (!(line.quantity > 0)) continue
    let now: number
    if (!line.productId) now = 0
    else if (covered.has(line.productId)) {
      now = Math.min(line.quantity, covered.get(line.productId)!)
      covered.set(line.productId, covered.get(line.productId)! - now)
    } else now = line.quantity
    const base = { orderItemId: line.id, productId: line.productId, sku: line.sku }
    if (now > 0) plan.now.push({ ...base, quantity: now })
    if (line.quantity - now > 0) plan.rest.push({ ...base, quantity: line.quantity - now })
  }
  return plan
}

const sameLines = (a: PartPlan['now'], b: PartPlan['now']) => {
  const text = (lines: PartPlan['now']) => JSON.stringify(lines.map((l) => [l.orderItemId, l.quantity]).sort())
  return text(a) === text(b)
}

type Answer = { status: number; body: Record<string, unknown> }

/**
 * POST /fulfillment/outbound/orders/:id/ship-what-we-have — the root with what is in stock, a held parcel with the rest.
 * `expect` = the split a person approved (Claude's create-shipments): another split now is refused, nothing is written.
 */
export async function shipWhatWeHave(orderId: string, actor: string | null, expect?: PartPlan): Promise<Answer> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: { id: true, channel: true, marketplace: true, shippingAddress: true, shippingAddressOverride: true, items: { select: { id: true, productId: true, sku: true, quantity: true }, orderBy: { id: 'asc' } } },
  })
  if (!order) return { status: 404, body: { error: 'Order not found', code: 'ORDER_NOT_FOUND' } }

  // The Ship queue's own readiness (the whole competing queue shares the stock), so the split matches what the
  // Waiting for stock tab showed.
  const { readiness } = await loadShipReadiness(pendingOrdersWhere({}).where, pendingOrdersWhere({}, { shipments: 'onHold' }).where, new Date())
  const ready = readiness.get(orderId)
  if (!ready) {
    return { status: 409, body: { error: 'This order is not waiting for stock in the Ship queue (it has a shipment, is closed, or Amazon ships it).', code: 'NOT_IN_QUEUE' } }
  }
  if (ready.stockState === 'READY') {
    return { status: 409, body: { error: 'Every line is in stock: create the shipment instead.', code: 'NOTHING_SHORT' } }
  }
  const plan = planPartShipment(order.items, ready.shortLines)
  if (plan.now.length === 0) return { status: 409, body: { error: 'Nothing of this order is in stock yet: there is nothing to ship now.', code: 'NOTHING_IN_STOCK' } }
  if (plan.rest.length === 0) return { status: 409, body: { error: 'Every line is in stock: create the shipment instead.', code: 'NOTHING_SHORT' } }
  if (expect && (!sameLines(plan.now, expect.now) || !sameLines(plan.rest, expect.rest))) {
    return { status: 409, body: { error: 'What is in stock for this order changed.', code: 'PLAN_CHANGED' } }
  }

  const warehouse = await resolveShipmentWarehouse(prisma, order, null)
  let made: { ok: true; root: any; held: any } | { ok: false; status: number; body: Record<string, unknown> }
  try {
    made = await prisma.$transaction(async (tx) => {
      const root = await createOrderShipmentInTx(tx, { order: { id: orderId }, warehouseId: warehouse.warehouseId, items: plan.now, source: 'part-ship' })
      if (!root.ok) return { ok: false as const, status: root.refusal.status, body: root.refusal.body as unknown as Record<string, unknown> }
      const held = await createOrderShipmentInTx(tx, {
        order: { id: orderId },
        warehouseId: root.shipment.warehouseId,
        carrierCode: root.shipment.carrierCode,
        status: 'ON_HOLD',
        held: { reason: WAITING_FOR_STOCK },
        splitFrom: { id: root.shipment.id, splitFromShipmentId: null },
        items: plan.rest,
        source: 'part-ship',
      })
      if (!held.ok) throw new Error(held.refusal.body.error)
      return { ok: true as const, root: root.shipment, held: held.shipment }
    }, { isolationLevel: 'ReadCommitted', maxWait: 5_000, timeout: 30_000 })
  } catch (error) {
    if (!isOneRootViolation(error)) throw error
    made = { ok: false, status: 409, body: { error: 'This order already has a shipment.', code: 'SHIPMENT_EXISTS' } }
  }
  if (made.ok === false) return { status: made.status, body: made.body }

  await recordRoutingDecision(orderId, warehouse) // after the commit; never throws
  const { auditLogService } = await import('../audit-log.service.js')
  void auditLogService.write({
    entityType: 'Shipment',
    entityId: made.held.id,
    action: 'hold',
    userId: actor,
    after: { status: 'ON_HOLD', heldReason: WAITING_FOR_STOCK },
    metadata: { source: 'part-ship', rootShipmentId: made.root.id, units: plan.rest.reduce((n, l) => n + l.quantity, 0) },
  })
  const { publishOutboundEvent } = await import('../outbound-events.service.js')
  publishOutboundEvent({ type: 'shipment.updated', shipmentId: made.root.id, ts: Date.now() })

  const units = (lines: PartPlan['now']) => lines.reduce((n, l) => n + l.quantity, 0)
  return {
    status: 200,
    body: {
      ok: true,
      shipment: { id: made.root.id, units: units(plan.now), items: plan.now },
      held: { id: made.held.id, units: units(plan.rest), items: plan.rest, reason: WAITING_FOR_STOCK },
    },
  }
}
