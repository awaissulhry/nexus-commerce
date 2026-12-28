/**
 * Outbound T5 — the Ship queue's bulk actions by ORDER id (the queue lists orders, not shipments):
 *
 *   holdOrders(ids, reason, actor)     POST /fulfillment/outbound/orders/hold     — each live shipment → ON_HOLD; a LATE order with no
 *                                                                                  shipment stands still itself until it is released
 *                                                                                  (order-wait.ts UNTIL_RELEASED)
 *   releaseOrders(ids, actor)          POST /fulfillment/outbound/orders/release  — each ON_HOLD shipment → DRAFT
 *                                                                                  and the end of the order's wait
 *     … { shipAnyway: true }                                                      — also of a blocked buyer; a plain release
 *                                                                                  of many orders never ships to one
 *     … { labelSettled: true }                                                    — a person says that the paid label which is
 *                                                                                  not in Nexus is void (skipped as PAID_LABEL else)
 *   putBackHolds(ids, actor)           POST …/orders/release/undo                 — the Undo of a release, for ten minutes: the same
 *                                                                                  reason, the same end. `undo` of a release names the
 *                                                                                  orders for which that is possible
 *   snoozeOrders(ids, until, actor)    POST /fulfillment/outbound/orders/snooze   — "hide until": out of the queue
 *     … { hold: true, reason, until? }                                            — the parcel WAITS (order-wait.ts)
 *   wakeOrders(ids, actor)             POST /fulfillment/outbound/orders/wake     — ends either
 *
 * Hold and release move shipments only through the state table (shipment-state.ts moveShipment), a row at a time,
 * only if it is still in the status read. An order with no live shipment that is not late is reported per id in `skipped`: it can only
 * wait until a time (snooze with `hold: true`). `actor` = the signed-in user (the route
 * passes requestUserId); it goes on the audit rows and on shipSnoozedBy. Nothing here touches stock.
 */
import prisma from '../../db.js'
import { blockOf, BLOCKED_WAY_OUT, doesNotWaitWhere, endOrderWait, hiddenUntil, holdUntilReleased, NO_WAIT, openAtChannel, openHoldOf, setOrderWait, unblockOrder, UNTIL_RELEASED, WAIT_KINDS, waitOf, type WaitProblem, waitTime, WAIT_SELECT, type WaitKind } from './order-wait.js'
import { canTransition, moveShipment, releaseHeld } from './shipment-state.js'

export const SHIP_QUEUE_ACTION_MAX = 200
export const SNOOZE_MAX_DAYS = 30

export type SkipReason = 'NOT_FOUND' | 'NO_SHIPMENT' | 'ALREADY_HELD' | 'NOT_HELD' | 'REFUSED' | 'NOT_OPEN' | 'NOT_SNOOZED' | 'WAITS' | 'BLOCKED' | 'PAID_LABEL'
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
  // Awaited: the Undo of a release reads here what the hold was. The writer never throws.
  await auditLogService.writeMany(rows.map((r) => ({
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
      select: { id: true, orderId: true, status: true, heldAt: true, heldReason: true, labelUrl: true, sendcloudParcelId: true, carrierShipmentId: true },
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
    if (list.length === 0) {
      const late = options.expect ? null : await prisma.$transaction((tx) => holdUntilReleased(tx, { orderId, reason, actor, now: heldAt }))
      if (late?.ok) heldOrders++
      else skipped.push(late && late.ok === false && late.code !== 'NOT_LATE' ? { orderId, reason: skipOf(late.code), detail: late.words } : { orderId, reason: 'NO_SHIPMENT', detail: 'It has no shipment yet and is not late: choose until when it waits.' })
      continue
    }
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

export async function releaseOrders(body: unknown, actor: string, options: MoveOptions = {}): Promise<Answer<{ released: number; shipments: number; skipped: Skipped[]; undo?: string[] }>> {
  const ids = readOrderIds(body)
  if (!Array.isArray(ids)) return { status: 400, body: ids }
  const { found, byOrder } = await liveShipmentsByOrder(ids)
  const skipped: Skipped[] = []
  const moved: Parameters<typeof sideEffects>[0] = []
  const undo: string[] = []
  let releasedOrders = 0
  const shipAnyway = (body as { shipAnyway?: unknown }).shipAnyway === true && !options.expect
  const labelSettled = (body as { labelSettled?: unknown }).labelSettled === true
  const { holdsUnrecordedLabel, PAID_LABEL_FIRST } = await import('./shipment.service.js')
  const rows = await prisma.order.findMany({ where: { id: { in: ids } }, select: { id: true, status: true, ...WAIT_SELECT } })
  // Moving its parcel lets an order go on that is itself "On hold" (moveShipment): that is the channel's word, and no Undo writes it back.
  const heldByChannel = new Set(rows.filter((o) => o.status === 'ON_HOLD').map((o) => o.id))
  const blocks = new Map(rows.flatMap((o) => { const block = blockOf(o); return block ? [[o.id, block] as const] : [] }))
  for (const orderId of ids) {
    if (!found.has(orderId)) { skipped.push({ orderId, reason: 'NOT_FOUND' }); continue }
    const block = blocks.get(orderId)
    if (block && !shipAnyway) { skipped.push({ orderId, reason: 'BLOCKED', detail: `${block.reason}. ${BLOCKED_WAY_OUT}` }); continue }
    // A label was paid and is not in Nexus: the next press would buy a second one (06-14).
    if (!labelSettled && (byOrder.get(orderId) ?? []).some((s) => s.status === 'ON_HOLD' && (!options.expect || options.expect.has(s.id)) && holdsUnrecordedLabel(s.heldReason))) { skipped.push({ orderId, reason: 'PAID_LABEL', detail: PAID_LABEL_FIRST }); continue }
    const unblocked = !!block && await prisma.$transaction((tx) => unblockOrder(tx, { orderId, actor, why: 'ship anyway' }))
    const list = byOrder.get(orderId) ?? []
    // Claude's release names shipments it read (`expect`): it ends no wait it did not show.
    const ended = !options.expect && await prisma.$transaction((tx) => endOrderWait(tx, { orderId, actor, why: 'released' }))
    const onHold = list.filter((s) => s.status === 'ON_HOLD' && (!options.expect || options.expect.has(s.id)))
    if (onHold.length === 0) {
      if (ended && !unblocked) undo.push(orderId)
      if (ended || unblocked) releasedOrders++
      else if (list.length === 0) skipped.push({ orderId, reason: 'NO_SHIPMENT', detail: 'The order has no shipment.' })
      else skipped.push({ orderId, reason: 'NOT_HELD' })
      continue
    }
    const exact = !unblocked && !options.expect && !heldByChannel.has(orderId)
    let movedHere = 0
    let drafts = 0
    let refusal: string | undefined
    for (const s of onHold) {
      const r = await releaseHeld(s)
      if (r.ok) {
        movedHere++
        const status = String(r.row?.status ?? 'DRAFT')
        if (status === 'DRAFT') drafts++
        // `heldAt` is what the Undo needs: without it nobody puts this hold back.
        moved.push({ shipmentId: s.id, orderId, action: 'release', status, before: { status: 'ON_HOLD', heldReason: s.heldReason, ...(exact ? { heldAt: s.heldAt?.toISOString() ?? null } : {}) }, after: { status } })
      } else refusal ??= r.refusal.error
    }
    // A parcel with a label goes on to "Label printed", and from there nobody can hold it again.
    if (exact && drafts === onHold.length) undo.push(orderId)
    if (movedHere > 0) releasedOrders++
    else skipped.push({ orderId, reason: 'REFUSED', detail: refusal })
  }
  await sideEffects(moved, actor)
  return { status: 200, body: { released: releasedOrders, shipments: moved.length, skipped, ...(undo.length ? { undo } : {}) } }
}

/** The word of a skipped order for a refusal of order-wait.ts. */
const skipOf = (code: WaitProblem): SkipReason => (code === 'NOT_FOUND' ? 'NOT_FOUND' : code === 'NOT_OPEN' || code === 'HAS_LEFT' ? 'NOT_OPEN' : code === 'ALREADY_HELD' ? 'ALREADY_HELD' : 'REFUSED')

/** So long a release can be taken back: after that somebody else may count on it. */
const PUT_BACK_MS = 10 * 60_000
const NOT_FRESH = 'Nobody released it in the last ten minutes, or it cannot come back as it was. Hold it again.'
type Written = Record<string, unknown> | null
const wordOf = (value: unknown) => (typeof value === 'string' && value ? value : null)

/**
 * The Undo of `releaseOrders`: the wait of the order and the hold of its parcels stand again as they were, with their reason, their end and
 * the person who set them. What they were is read from the history, never from the browser. A parcel that went on meanwhile stays as it is.
 */
export async function putBackHolds(body: unknown, actor: string, now = new Date()): Promise<Answer<{ held: number; skipped: Skipped[] }>> {
  const ids = readOrderIds(body)
  if (!Array.isArray(ids)) return { status: 400, body: ids }
  const since = new Date(now.getTime() - PUT_BACK_MS)
  const { found, byOrder } = await liveShipmentsByOrder(ids)
  const orders = new Map((await prisma.order.findMany({ where: { id: { in: ids } }, select: { id: true, ...WAIT_SELECT } })).map((o) => [o.id, o]))
  const skipped: Skipped[] = []
  const moved: Parameters<typeof sideEffects>[0] = []
  let heldOrders = 0
  for (const orderId of ids) {
    if (!found.has(orderId)) { skipped.push({ orderId, reason: 'NOT_FOUND' }); continue }
    const parcels = byOrder.get(orderId) ?? []
    const [waits, acts] = await Promise.all([
      prisma.auditLog.findMany({ where: { entityType: 'Order', entityId: orderId, action: { in: ['order.wait', 'order.wait.end'] } }, orderBy: { createdAt: 'desc' }, take: 2, select: { action: true, userId: true, before: true, after: true, createdAt: true } }),
      parcels.length ? prisma.auditLog.findMany({ where: { entityType: 'Shipment', entityId: { in: parcels.map((s) => s.id) }, action: { in: ['hold', 'release'] }, createdAt: { gte: since } }, orderBy: { createdAt: 'desc' }, select: { entityId: true, action: true, before: true } }) : [],
    ])
    let back = 0
    let refusal: string | undefined
    const [end, set] = waits
    if (end?.action === 'order.wait.end' && end.createdAt >= since && (end.after as Written)?.why === 'released' && !waitOf(orders.get(orderId)!, now)) {
      const was = end.before as Written
      if (was?.kind === UNTIL_RELEASED) {
        const answer = await prisma.$transaction(async (tx) => {
          const again = await holdUntilReleased(tx, { orderId, reason: wordOf(was.reason) ?? '', since: wordOf(was.heldAt) ? new Date(was.heldAt as string) : null, actor, now })
          if (again.ok && set?.action === 'order.wait' && set.userId) await tx.order.update({ where: { id: orderId }, data: { shipSnoozedBy: set.userId } })
          return again
        })
        if (answer.ok === true) back++
        else refusal ??= answer.words
      }
      const kind = WAIT_KINDS.find((one) => one === was?.kind)
      const until = wordOf(was?.until)
      // The row that set it knows who, and which question to the buyer it belongs to.
      const by = set?.action === 'order.wait' && (set.after as Written)?.kind === kind ? set : null
      if (kind && until && (kind === 'HOLD' || by)) {
        const answer = await prisma.$transaction(async (tx) => {
          const again = await setOrderWait(tx, { orderId, kind: kind as WaitKind, reason: by ? wordOf((by.after as Written)?.reason) : wordOf(was?.reason), until: new Date(until), runId: wordOf((by?.after as Written)?.runId), actor, now })
          if (again.ok && by?.userId) await tx.order.update({ where: { id: orderId }, data: { shipSnoozedBy: by.userId } })
          return again
        })
        if (answer.ok === true) back++
        else refusal ??= answer.words
      }
    }
    for (const s of parcels) {
      const last = acts.find((act) => act.entityId === s.id)
      const was = last?.action === 'release' ? last.before as Written : null
      if (!was || !('heldAt' in was) || s.status === 'ON_HOLD') continue
      if (s.status !== 'DRAFT') { refusal ??= 'Its parcel went on meanwhile.'; continue }
      const heldReason = wordOf(was.heldReason)
      const r = await moveShipment({ id: s.id, from: 'DRAFT', to: 'ON_HOLD', data: { heldAt: wordOf(was.heldAt) ? new Date(was.heldAt as string) : now, heldReason, version: { increment: 1 } } })
      if (r.ok) { back++; moved.push({ shipmentId: s.id, orderId, action: 'hold', status: 'ON_HOLD', before: { status: 'DRAFT' }, after: { status: 'ON_HOLD', heldReason } }) } else refusal ??= r.refusal.error
    }
    if (back && !refusal) heldOrders++
    else skipped.push({ orderId, reason: 'REFUSED', detail: refusal ?? NOT_FRESH })
  }
  await sideEffects(moved, actor)
  return { status: 200, body: { held: heldOrders, skipped } }
}

const OPEN_ORDER = { status: { in: ['PENDING', 'PROCESSING'] as any[] }, deletedAt: null }

/**
 * "Hide until" (the order leaves the Ship queue, nothing is stopped), or with `hold: true` a real wait: no parcel, no
 * label, no "shipped" until it is released, until `until`, or until 2 hours before ship-by, whatever comes first.
 */
export async function snoozeOrders(body: unknown, actor: string, now = new Date()): Promise<Answer<{ snoozed: number; until: string | null; skipped: Skipped[] }>> {
  const ids = readOrderIds(body)
  if (!Array.isArray(ids)) return { status: 400, body: ids }
  const input = body as { until?: unknown; hold?: unknown; reason?: unknown }
  const until = typeof input.until === 'string' ? new Date(input.until) : null
  if (input.hold === true) return holdUntil(ids, { until: until && !Number.isNaN(until.getTime()) ? until : null, asked: input.until != null, reason: typeof input.reason === 'string' ? input.reason.trim() : '' }, actor, now)
  if (!until || Number.isNaN(until.getTime())) return { status: 400, body: { error: 'until (ISO date-time) required' } }
  if (until.getTime() <= now.getTime()) return { status: 400, body: { error: 'until must be in the future' } }
  if (until.getTime() > now.getTime() + SNOOZE_MAX_DAYS * 86_400_000) return { status: 400, body: { error: `until may be at most ${SNOOZE_MAX_DAYS} days ahead` } }

  const rows = await prisma.order.findMany({ where: { id: { in: ids } }, select: { id: true, status: true, deletedAt: true, ...WAIT_SELECT } })
  const open = new Set(rows.filter((r) => ['PENDING', 'PROCESSING'].includes(String(r.status)) && r.deletedAt == null && !openAtChannel(r) && !blockOf(r) && !openHoldOf(r) && !waitOf(r, now)).map((r) => r.id))
  const skipped: Skipped[] = ids.filter((id) => !open.has(id)).map((orderId) => {
    const row = rows.find((r) => r.id === orderId)
    const cancel = row && openAtChannel(row)
    if (cancel) return { orderId, reason: 'WAITS' as const, detail: `${cancel.reason}. Do not ship it.` }
    const block = row && blockOf(row)
    if (block) return { orderId, reason: 'BLOCKED' as const, detail: `${block.reason}. ${BLOCKED_WAY_OUT}` }
    if (row && openHoldOf(row)) return { orderId, reason: 'WAITS' as const, detail: 'Somebody holds it until it is released: release it first.' }
    const wait = row && waitOf(row, now)
    // Hiding it would end the wait without a word, and the parcel could leave before the buyer answered.
    return wait ? { orderId, reason: 'WAITS' as const, detail: `Its parcel waits until ${waitTime(wait.until)}: release it first.` } : { orderId, reason: row ? 'NOT_OPEN' as const : 'NOT_FOUND' as const }
  })
  const { count } = open.size
    ? await prisma.order.updateMany({ where: { AND: [{ id: { in: [...open] }, ...OPEN_ORDER }, doesNotWaitWhere(now)] }, data: { ...NO_WAIT, shipSnoozedUntil: until, shipSnoozedBy: actor, shipSnoozeKind: 'PERSON' } })
    : { count: 0 }
  return { status: 200, body: { snoozed: count, until: until.toISOString(), skipped } }
}

async function holdUntil(ids: string[], input: { until: Date | null; asked: boolean; reason: string }, actor: string, now: Date): Promise<Answer<{ snoozed: number; until: string | null; skipped: Skipped[] }>> {
  if (!input.reason) return { status: 400, body: { error: 'Write why the parcel waits, so the next person knows.' } }
  if (input.asked && !input.until) return { status: 400, body: { error: 'until must be a date and time' } }
  if (input.until && input.until.getTime() <= now.getTime()) return { status: 400, body: { error: 'until must be in the future' } }
  const skipped: Skipped[] = []
  let last: Date | null = null
  let held = 0
  for (const orderId of ids) {
    const answer = await prisma.$transaction((tx) => setOrderWait(tx, { orderId, kind: 'HOLD', reason: input.reason, until: input.until, actor, now }))
    if (answer.ok === true) { held++; last = !last || answer.until > last ? answer.until : last }
    else skipped.push({ orderId, reason: skipOf(answer.code), detail: answer.words })
  }
  return { status: 200, body: { snoozed: held, until: last?.toISOString() ?? null, skipped } }
}

export async function wakeOrders(body: unknown, actor: string, now = new Date()): Promise<Answer<{ woken: number; skipped: Skipped[] }>> {
  const ids = readOrderIds(body)
  if (!Array.isArray(ids)) return { status: 400, body: ids }
  const rows = await prisma.order.findMany({ where: { id: { in: ids } }, select: { id: true, ...WAIT_SELECT } })
  const snoozed = new Set(rows.filter((r) => hiddenUntil(r, now) || openHoldOf(r)).map((r) => r.id))
  const skipped: Skipped[] = ids
    .filter((id) => !snoozed.has(id))
    .map((orderId) => ({ orderId, reason: rows.some((r) => r.id === orderId) ? 'NOT_SNOOZED' as const : 'NOT_FOUND' as const }))
  // A wait ends with a line in the history: it said why the parcel stood still.
  for (const row of rows) if (waitOf(row, now) || openHoldOf(row)) await prisma.$transaction((tx) => endOrderWait(tx, { orderId: row.id, actor, why: 'woken', now }))
  // Clears every row asked for that carries a snooze (an expired one too), so nothing stale stays behind.
  await prisma.order.updateMany({ where: { id: { in: ids }, shipSnoozedUntil: { not: null } }, data: { ...NO_WAIT } })
  return { status: 200, body: { woken: snoozed.size, skipped } }
}

/**
 * "Release" from a chat (the size is right): ends the wait and frees a parcel somebody put on hold. A parcel that stands
 * still for another reason stays: one that waits for stock, or one whose paid label Nexus could not write down.
 */
export async function releaseForBuyer(orderId: string, actor: string): Promise<{ ok: true } | { ok: false; words: string }> {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: WAIT_SELECT })
  const block = order && blockOf(order)
  if (block) return { ok: false, words: `${block.reason}. ${BLOCKED_WAY_OUT}` }
  await prisma.$transaction((tx) => endOrderWait(tx, { orderId, actor, why: 'the buyer answered' }))
  const parcels = await prisma.shipment.findMany({ where: { orderId, status: 'ON_HOLD', deletedAt: null }, select: { id: true, status: true, heldReason: true, pickBatchId: true } })
  const { holdsUnrecordedLabel } = await import('./shipment.service.js')
  const { WAITING_FOR_STOCK } = await import('./part-shipment.service.js')
  const free = parcels.filter((p) => p.heldReason !== WAITING_FOR_STOCK && !holdsUnrecordedLabel(p.heldReason))
  if (!free.length) return { ok: true }
  const answer = await releaseOrders({ orderIds: [orderId] }, actor, { expect: new Map(free.map((p) => [p.id, { status: String(p.status), pickBatchId: p.pickBatchId }])) })
  const refused = 'skipped' in answer.body ? answer.body.skipped.find((skip) => skip.reason === 'REFUSED') : null
  return refused ? { ok: false, words: refused.detail ?? 'The parcel could not be released.' } : { ok: true }
}
