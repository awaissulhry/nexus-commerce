/**
 * "Can we ship to this buyer?" — a PERSON decides, and it does something. Until 2026-12-24 "Rejected" was a word on a page
 * (nothing in shipping read it): the parcel left all the same.
 *
 *   BLOCKED (`REJECTED`)   no NEW label for the buyer's open orders, and none for every order that comes later: each one
 *                          stands still (order-wait.ts `blockOf`) until a person presses "Ship anyway" or cancels it. A label
 *                          that is printed or being bought goes. Nothing is cancelled by itself, nothing reaches the buyer.
 *   SAFE (`APPROVED`)      the orders this decision stopped may go; a wait one of them stood in before goes on.
 *
 * Nobody is blocked by a rule or a score: the risk score only asks (`PENDING`), and Claude's request waits for a person
 * (order-desk.tools.ts). The words name who blocked the buyer and on which day. A mark "Rejected" from before that date has
 * neither: it stops nothing (`blockedBy` answers null), and Orders › Needs you asks a person to block the buyer or to take the
 * mark away. A buyer whom a person joined into another one is decided together with them.
 */
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { blockOrder, BLOCKED, unblockOrder } from '../fulfillment/order-wait.js'
import { userNames } from '../supply/inbound-user-names.js'

/** Who stopped an order that came in later: the decision of a person, carried out by the import. */
const ENGINE = 'system:buyer-blocked'
const OPEN = ['PENDING', 'PROCESSING', 'PARTIALLY_SHIPPED'] as const

/** The buyer this one belongs to: itself, or the one a person joined it into. */
export async function rootBuyerId(customerId: string): Promise<string> {
  const row = await prisma.customer.findUnique({ where: { id: customerId }, select: { joinedIntoId: true } })
  return row?.joinedIntoId ?? customerId
}
export async function buyerIds(rootId: string): Promise<string[]> {
  return [rootId, ...(await prisma.customer.findMany({ where: { joinedIntoId: rootId }, select: { id: true } })).map((c) => c.id)]
}

/** Every e-mail address of the person behind this one: also of the buyers a person joined with them. A request to forget them means all. */
export async function emailsOfPerson(email: string): Promise<string[]> {
  // `equals` without case is an ILIKE: the `_` of "a_b@…" also finds "axb@…". Only the same letters are the same person.
  const own = (await prisma.customer.findMany({ where: { email: { equals: email, mode: 'insensitive' } }, select: { id: true, email: true, joinedIntoId: true } })).filter((c) => c.email.toLowerCase() === email.toLowerCase())
  const roots = [...new Set(own.map((c) => c.joinedIntoId ?? c.id))]
  const all = roots.length ? await prisma.customer.findMany({ where: { OR: [{ id: { in: roots } }, { joinedIntoId: { in: roots } }] }, select: { email: true } }) : []
  return [...new Set([email, ...all.map((c) => c.email)].map((address) => address.toLowerCase()))]
}

const day = (at: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', day: 'numeric', month: 'short', year: 'numeric' }).format(at)
/** The block of these buyers that has a person and a day behind it: "This buyer is blocked by M. Prova, on 24 Dec 2026". A buyer without one has no entry, whatever their mark says. */
export async function blockedBy(rootIds: readonly string[]): Promise<Map<string, { words: string }>> {
  if (!rootIds.length) return new Map()
  const rows = await prisma.auditLog.findMany({ where: { entityType: 'Customer', entityId: { in: [...rootIds] }, action: 'buyer.decision' }, orderBy: { createdAt: 'desc' }, distinct: ['entityId'], select: { entityId: true, userId: true, createdAt: true, after: true } })
  const blocks = rows.filter((row) => row.userId && (row.after as { state?: unknown } | null)?.state === 'REJECTED')
  const names = await userNames(blocks.map((row) => row.userId))
  return new Map(blocks.map((row) => [row.entityId, { words: `This buyer is blocked by ${names.get(row.userId!) ?? 'a person of your team'}, on ${day(row.createdAt)}` }]))
}

/** After the decision: stops or frees the open orders of the buyer. Answers how many changed. */
export async function applyBuyerDecision(rootId: string, state: string | null, actor: string): Promise<number> {
  const customerId = { in: await buyerIds(rootId) }
  const blocked = state === 'REJECTED'
  const reason = blocked ? (await blockedBy([rootId])).get(rootId)?.words : ''
  if (reason === undefined) return 0
  const orders = await prisma.order.findMany({ where: { customerId, deletedAt: null, status: { in: [...OPEN] }, ...(blocked ? {} : { shipSnoozeKind: BLOCKED }) }, select: { id: true } })
  let changed = 0
  for (const { id: orderId } of orders) {
    if (await prisma.$transaction((tx) => (blocked ? blockOrder(tx, { orderId, reason, actor }) : unblockOrder(tx, { orderId, actor, why: 'the buyer is safe', goOn: true })))) changed++
  }
  return changed
}

/** An order came in: it stands still when its buyer is blocked. Never throws: an order is there whatever happens here. */
export async function stopOrderOfBlockedBuyer(orderId: string): Promise<boolean> {
  try {
    const order = await prisma.order.findUnique({ where: { id: orderId }, select: { customerId: true, status: true } })
    if (!order?.customerId || !(OPEN as readonly string[]).includes(order.status)) return false
    const rootId = await rootBuyerId(order.customerId)
    const buyer = await prisma.customer.findUnique({ where: { id: rootId }, select: { manualReviewState: true } })
    if (buyer?.manualReviewState !== 'REJECTED') return false
    // Once per order: the channel sends an order many times, and a person may have said "Ship anyway" meanwhile.
    if (await prisma.auditLog.count({ where: { entityType: 'Order', entityId: orderId, action: 'order.block' } })) return false
    const reason = (await blockedBy([rootId])).get(rootId)?.words
    if (!reason) return false
    return await prisma.$transaction((tx) => blockOrder(tx, { orderId, reason, actor: ENGINE }))
  } catch (error) {
    logger.error('orders: an order of a blocked buyer could not be stopped', { orderId, error: error instanceof Error ? error.message : String(error) })
    return false
  }
}
