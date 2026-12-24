/**
 * "Can we ship to this buyer?" — the decision of a person, and what it does. Until 2026-12-24 "Rejected" was a word on a
 * page: the parcel left all the same.
 *
 *   BLOCKED (`REJECTED`)   every open order of the buyer waits, and so does every new one: no label, no "shipped". The wait
 *                          ends 2 hours before ship-by, as every wait does (order-wait.ts), so nobody forgets it in silence:
 *                          Orders › Needs you shows it until somebody ships or cancels. Nothing is cancelled by itself.
 *   SAFE (`APPROVED`)      the parcels this decision stopped may go. A wait somebody else set stays.
 *
 * A buyer whom a person joined into another one is decided together with them.
 */
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { endOrderWait, setOrderWait } from '../fulfillment/order-wait.js'

/** Marks the waits of this decision (`Order.shipSnoozeRunId`), so only these are ended by it. */
export const BLOCKED_MARK = 'buyer-blocked'
const REASON = 'You blocked this buyer. Ship or cancel by hand'
const ENGINE = 'system:buyer-blocked'

/** The buyer this one belongs to: itself, or the one a person joined it into. */
export async function rootBuyerId(customerId: string): Promise<string> {
  const row = await prisma.customer.findUnique({ where: { id: customerId }, select: { joinedIntoId: true } })
  return row?.joinedIntoId ?? customerId
}
export async function buyerIds(rootId: string): Promise<string[]> {
  return [rootId, ...(await prisma.customer.findMany({ where: { joinedIntoId: rootId }, select: { id: true } })).map((c) => c.id)]
}

const stop = (orderId: string, actor: string) => prisma.$transaction((tx) => setOrderWait(tx, { orderId, kind: 'HOLD', reason: REASON, runId: BLOCKED_MARK, actor }))

/** After the decision: stops or frees the open orders of the buyer. Answers how many parcels changed. */
export async function applyBuyerDecision(rootId: string, state: string | null, actor: string): Promise<number> {
  const customerId = { in: await buyerIds(rootId) }
  const blocked = state === 'REJECTED'
  const orders = await prisma.order.findMany({ where: { customerId, deletedAt: null, status: { in: ['PENDING', 'PROCESSING'] }, ...(blocked ? {} : { shipSnoozeRunId: BLOCKED_MARK }) }, select: { id: true } })
  let changed = 0
  for (const { id } of orders) {
    const done = blocked ? (await stop(id, actor)).ok : await prisma.$transaction((tx) => endOrderWait(tx, { orderId: id, runId: BLOCKED_MARK, actor, why: 'the buyer is safe' }))
    if (done) changed++
  }
  return changed
}

/** A new order came in: it waits when its buyer is blocked. Never throws: an order is there whatever happens here. */
export async function stopOrderOfBlockedBuyer(orderId: string): Promise<boolean> {
  try {
    const order = await prisma.order.findUnique({ where: { id: orderId }, select: { customerId: true, shipSnoozeRunId: true, status: true } })
    // Once per order: a person who released it has decided about this parcel.
    if (!order?.customerId || !['PENDING', 'PROCESSING'].includes(order.status) || order.shipSnoozeRunId === BLOCKED_MARK) return false
    const buyer = await prisma.customer.findUnique({ where: { id: await rootBuyerId(order.customerId) }, select: { manualReviewState: true } })
    if (buyer?.manualReviewState !== 'REJECTED') return false
    if (await prisma.auditLog.count({ where: { entityType: 'Order', entityId: orderId, action: 'order.wait', userId: ENGINE } })) return false
    return (await stop(orderId, ENGINE)).ok
  } catch (error) {
    logger.error('orders: an order of a blocked buyer could not be stopped', { orderId, error: error instanceof Error ? error.message : String(error) })
    return false
  }
}
