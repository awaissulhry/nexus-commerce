import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { addedReason, type FollowReason } from '@nexus/factory-domain/threads/followers'
import { followInCommand, type FollowedRecord, type FollowTools } from '../../../platform/threads/followers'
import { notFound } from './not-found'
import { ORDER_RECORD, REQUEST_RECORD } from './on-the-order'

/**
 * owb-of1a (order workflow, plan.md § 5 D; S3 ss6 "Confirm gives the office people", S2's own People): puts office people ON a
 * sales order inside the caller's command — a RecordFollower row through the threads' own `followInCommand` (its audit row
 * `threads.follow` and its `thread.followers_changed` event), so they see the order (on-the-order.ts) and its news. No route, no
 * permission check: the calling command decided who may be put on it.
 *
 *   - A person already on it (any follow row, muted too) is kept as it is, never doubled (`followInCommand` adds only when no row).
 *   - The reason is ADDED, naming who put them on (`byUserId`). The database wants an ADDED row's adder to be someone else
 *     (RecordFollower guard), so the person putting themselves on is CHOSE (threads' `addedReason`), and a put by the system
 *     (`byUserId` null) is ASSIGNEE.
 *   - Only ACTIVE office users are put on; any other id is skipped (a portal user follows only a project of its own party).
 * Answers how many people are new on the order.
 */
export async function putPeopleOnOrder(tools: FollowTools, input: { salesOrderId: string; userIds: readonly string[]; byUserId: string | null }): Promise<number> {
  const order = isUuid(input.salesOrderId) ? await tools.tx.salesOrder.findUnique({ where: { id: input.salesOrderId }, select: { id: true, companyId: true } }) : null
  if (!order) throw new NotFoundError('Sales order not found.')
  // The live message's customer is read by the threads from the order itself (records.ts), never passed in.
  return putPeopleOn(tools, { type: ORDER_RECORD, id: order.id, companyId: order.companyId, siteId: null }, input.userIds, input.byUserId)
}

/**
 * owr-s2-fl2 (full list row 7, the Owner's yes 2026-12-02; prototype rec.js:104 / sheet.js:152 — "Give the graphics to the designer" on a
 * draft or sent order too): the SAME writer on a Draft or Sent order (a PortalOrderRequest) — its follow row counts for the order made
 * from it (on-the-order.ts), as the thread's own Add people writes it.
 */
export async function putPeopleOnRequest(tools: FollowTools, input: { requestId: string; userIds: readonly string[]; byUserId: string | null }): Promise<number> {
  const request = isUuid(input.requestId) ? await tools.tx.portalOrderRequest.findUnique({ where: { id: input.requestId }, select: { id: true, companyId: true } }) : null
  if (!request) throw notFound('Order request')
  return putPeopleOn(tools, { type: REQUEST_RECORD, id: request.id, companyId: request.companyId, siteId: null }, input.userIds, input.byUserId)
}

async function putPeopleOn(tools: FollowTools, record: FollowedRecord, userIds: readonly string[], byUserId: string | null): Promise<number> {
  const asked = [...new Set(userIds.filter((userId) => isUuid(userId)))]
  if (asked.length === 0) return 0
  const people = await tools.tx.user.findMany({ where: { id: { in: asked }, status: 'ACTIVE', audience: 'OFFICE' }, select: { id: true } })
  const office = new Set(people.map((person) => person.id))
  let added = 0
  for (const userId of asked) {
    if (!office.has(userId)) continue
    const reason: FollowReason = byUserId === null ? 'ASSIGNEE' : addedReason(userId, byUserId)
    if (await followInCommand(tools, record, userId, reason, byUserId)) added += 1
  }
  return added
}
