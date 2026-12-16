/**
 * Outbound T5 — the Ship queue's bulk actions by ORDER id (the queue lists orders, not shipments):
 *
 *   holdOrders(ids, reason, actor)     POST /fulfillment/outbound/orders/hold     — each live shipment → ON_HOLD
 *   releaseOrders(ids, actor)          POST /fulfillment/outbound/orders/release  — each ON_HOLD shipment → DRAFT
 *   snoozeOrders(ids, until, actor)    POST /fulfillment/outbound/orders/snooze   — Order.shipSnoozedUntil/By
 *   wakeOrders(ids)                    POST /fulfillment/outbound/orders/wake     — clears them
 *
 * Hold and release move shipments only through the state table (shipment-state.ts moveShipment), a row at a time,
 * only if it is still in the status read. An order with no live shipment is reported per id in `skipped` (create the
 * shipment first). Snooze touches only the two snooze columns of open orders. `actor` = the signed-in user (the route
 * passes requestUserId); it goes on the audit rows and on shipSnoozedBy. Nothing here touches stock.
 */
import prisma from '../../db.js'
import { canTransition, moveShipment } from './shipment-state.js'

export const SHIP_QUEUE_ACTION_MAX = 200
export const SNOOZE_MAX_DAYS = 30

export type SkipReason = 'NOT_FOUND' | 'NO_SHIPMENT' | 'ALREADY_HELD' | 'NOT_HELD' | 'REFUSED' | 'NOT_OPEN' | 'NOT_SNOOZED'
export interface Skipped { orderId: string; reason: SkipReason; detail?: string }

type Answer<T> = { status: 200; body: T } | { status: 400; body: { error: string } }

/** orderIds from a body: non-empty strings, de-duplicated, 1..200. */
export function readOrderIds(body: unknown): string[] | { error: string } {
  const raw = (body as { orderIds?: unknown } | null)?.orderIds
  if (!Array.isArray(raw)) return { error: 'orderIds[] required' }
  const ids = [...new Set(raw.filter((v): v is string => typeof v === 'string' && v.trim() !== '').map((v) => v.trim()))]
  if (ids.length === 0) return { error: 'orderIds[] required' }
  if (ids.length > SHIP_QUEUE_ACTION_MAX) return { error: `Max ${SHIP_QUEUE_ACTION_MAX} orders per call` }
  return ids
}

async function sideEffects(rows: Array<{ shipmentId: string; orderId: string; before: unknown; after: unknown; action: string; status: string }>, actor: string) {
  if (rows.length === 0) return
  const { publishOutboundEvent } = await import('../outbound-events.service.js')
  const { auditLogService } = await import('../audit-log.service.js')
  for (const r of rows) publishOutboundEvent({ type: 'shipment.updated', shipmentId: r.shipmentId, status: r.status, ts: Date.now() })
  void auditLogService.writeMany(rows.map((r) => ({
    userId: actor,
    entityType: 'Shipment',
    entityId: r.shipmentId,
    action: r.action,
    before: r.before as any,
    after: r.after as any,
    metadata: { bulk: true, byOrder: r.orderId, source: 'ship-queue' },
  })))
}

/** Every live (not CANCELLED, not in the bin) shipment of these orders, grouped by order; orders that do not exist are listed apart. */
async function liveShipmentsByOrder(orderIds: string[]) {
  const [orders, shipments] = await Promise.all([
    prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true } }),
    prisma.shipment.findMany({
      where: { orderId: { in: orderIds }, status: { not: 'CANCELLED' as any }, deletedAt: null },
      select: { id: true, orderId: true, status: true, heldReason: true },
    }),
  ])
  const found = new Set(orders.map((o) => o.id))
  const byOrder = new Map<string, typeof shipments>()
  for (const s of shipments) {
    const list = byOrder.get(s.orderId as string) ?? []
    list.push(s)
    byOrder.set(s.orderId as string, list)
  }
  return { found, byOrder }
}

/**
 * `options.expect` (Claude's hold-orders): only these shipments move, each only while it is still as it was read. A
 * shipment that moved since, or a new one of the same order, is left alone.
 */
export interface MoveOptions { expect?: ReadonlyMap<string, { status: string; pickBatchId: string | null }> }

export async function holdOrders(body: unknown, actor: string, options: MoveOptions = {}): Promise<Answer<{ held: number; shipments: number; skipped: Skipped[] }>> {
  const ids = readOrderIds(body)
  if (!Array.isArray(ids)) return { status: 400, body: ids }
  const reason = String((body as { reason?: unknown }).reason ?? '').trim() || 'Held from the Ship queue'
  const heldAt = new Date()
  const { found, byOrder } = await liveShipmentsByOrder(ids)
  const skipped: Skipped[] = []
  const moved: Parameters<typeof sideEffects>[0] = []
  let heldOrders = 0
  for (const orderId of ids) {
    if (!found.has(orderId)) { skipped.push({ orderId, reason: 'NOT_FOUND' }); continue }
    const list = byOrder.get(orderId) ?? []
    if (list.length === 0) { skipped.push({ orderId, reason: 'NO_SHIPMENT', detail: 'The order has no shipment yet; create one first.' }); continue }
    let movedHere = 0
    let refusal: string | undefined
    for (const s of list) {
      const seen = options.expect?.get(s.id)
      if (s.status === 'ON_HOLD' || (options.expect && seen?.status !== s.status)) continue
      if (!canTransition(s.status, 'ON_HOLD')) { refusal ??= `A ${s.status} shipment cannot be put on hold.`; continue }
      const r = await moveShipment({ id: s.id, from: s.status, to: 'ON_HOLD', where: seen ? { pickBatchId: seen.pickBatchId } : undefined, data: { heldAt, heldReason: reason, version: { increment: 1 } } })
      if (r.ok) {
        movedHere++
        moved.push({ shipmentId: s.id, orderId, action: 'hold', status: 'ON_HOLD', before: { status: s.status }, after: { status: 'ON_HOLD', heldReason: reason } })
      } else refusal ??= r.refusal.error
    }
    if (movedHere > 0) heldOrders++
    else if (list.every((s) => s.status === 'ON_HOLD')) skipped.push({ orderId, reason: 'ALREADY_HELD' })
    else skipped.push({ orderId, reason: 'REFUSED', detail: refusal })
  }
  await sideEffects(moved, actor)
  return { status: 200, body: { held: heldOrders, shipments: moved.length, skipped } }
}

export async function releaseOrders(body: unknown, actor: string, options: MoveOptions = {}): Promise<Answer<{ released: number; shipments: number; skipped: Skipped[] }>> {
  const ids = readOrderIds(body)
  if (!Array.isArray(ids)) return { status: 400, body: ids }
  const { found, byOrder } = await liveShipmentsByOrder(ids)
  const skipped: Skipped[] = []
  const moved: Parameters<typeof sideEffects>[0] = []
  let releasedOrders = 0
  for (const orderId of ids) {
    if (!found.has(orderId)) { skipped.push({ orderId, reason: 'NOT_FOUND' }); continue }
    const list = byOrder.get(orderId) ?? []
    if (list.length === 0) { skipped.push({ orderId, reason: 'NO_SHIPMENT', detail: 'The order has no shipment.' }); continue }
    const onHold = list.filter((s) => s.status === 'ON_HOLD' && (!options.expect || options.expect.has(s.id)))
    if (onHold.length === 0) { skipped.push({ orderId, reason: 'NOT_HELD' }); continue }
    let movedHere = 0
    let refusal: string | undefined
    for (const s of onHold) {
      const r = await moveShipment({ id: s.id, from: 'ON_HOLD', to: 'DRAFT', data: { heldAt: null, heldReason: null, version: { increment: 1 } } })
      if (r.ok) {
        movedHere++
        moved.push({ shipmentId: s.id, orderId, action: 'release', status: 'DRAFT', before: { status: 'ON_HOLD', heldReason: s.heldReason }, after: { status: 'DRAFT' } })
      } else refusal ??= r.refusal.error
    }
    if (movedHere > 0) releasedOrders++
    else skipped.push({ orderId, reason: 'REFUSED', detail: refusal })
  }
  await sideEffects(moved, actor)
  return { status: 200, body: { released: releasedOrders, shipments: moved.length, skipped } }
}

const OPEN_ORDER = { status: { in: ['PENDING', 'PROCESSING'] as any[] }, deletedAt: null }

export async function snoozeOrders(body: unknown, actor: string, now = new Date()): Promise<Answer<{ snoozed: number; until: string; skipped: Skipped[] }>> {
  const ids = readOrderIds(body)
  if (!Array.isArray(ids)) return { status: 400, body: ids }
  const rawUntil = (body as { until?: unknown }).until
  const until = typeof rawUntil === 'string' ? new Date(rawUntil) : null
  if (!until || Number.isNaN(until.getTime())) return { status: 400, body: { error: 'until (ISO date-time) required' } }
  if (until.getTime() <= now.getTime()) return { status: 400, body: { error: 'until must be in the future' } }
  if (until.getTime() > now.getTime() + SNOOZE_MAX_DAYS * 86_400_000) return { status: 400, body: { error: `until may be at most ${SNOOZE_MAX_DAYS} days ahead` } }

  const rows = await prisma.order.findMany({ where: { id: { in: ids } }, select: { id: true, status: true, deletedAt: true } })
  const open = new Set(rows.filter((r) => ['PENDING', 'PROCESSING'].includes(String(r.status)) && r.deletedAt == null).map((r) => r.id))
  const skipped: Skipped[] = ids
    .filter((id) => !open.has(id))
    .map((orderId) => ({ orderId, reason: rows.some((r) => r.id === orderId) ? 'NOT_OPEN' as const : 'NOT_FOUND' as const }))
  const { count } = open.size
    ? await prisma.order.updateMany({ where: { id: { in: [...open] }, ...OPEN_ORDER }, data: { shipSnoozedUntil: until, shipSnoozedBy: actor } })
    : { count: 0 }
  return { status: 200, body: { snoozed: count, until: until.toISOString(), skipped } }
}

export async function wakeOrders(body: unknown, now = new Date()): Promise<Answer<{ woken: number; skipped: Skipped[] }>> {
  const ids = readOrderIds(body)
  if (!Array.isArray(ids)) return { status: 400, body: ids }
  const rows = await prisma.order.findMany({ where: { id: { in: ids } }, select: { id: true, shipSnoozedUntil: true } })
  const snoozed = new Set(rows.filter((r) => r.shipSnoozedUntil && r.shipSnoozedUntil.getTime() > now.getTime()).map((r) => r.id))
  const skipped: Skipped[] = ids
    .filter((id) => !snoozed.has(id))
    .map((orderId) => ({ orderId, reason: rows.some((r) => r.id === orderId) ? 'NOT_SNOOZED' as const : 'NOT_FOUND' as const }))
  // Clears every row asked for that carries a snooze (an expired one too), so nothing stale stays behind.
  await prisma.order.updateMany({
    where: { id: { in: ids }, shipSnoozedUntil: { not: null } },
    data: { shipSnoozedUntil: null, shipSnoozedBy: null },
  })
  return { status: 200, body: { woken: snoozed.size, skipped } }
}
