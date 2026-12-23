import { THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { HOME_VIEW } from '@nexus/factory-domain/insights/permissions'
import { holds } from '@nexus/factory-domain/core/permissions'
import { events as notificationEvents } from '@nexus/factory-domain/notifications/events'
import { orderChangeBatch } from '@nexus/factory-domain/notifications/rules' // B-SA-051
import { followersOf } from '../../threads/followers'
import { recordLabelOf } from '../../threads/labels'
import { mayOnThread, resolveRecord } from '../../threads/records'
import { hearOfArrival } from '../rules/return-people'
import type { Draft, FanOutRule, RuleContext } from '../fan-out'

/**
 * Following, in depth (B-W2b-385; PLT-151 "Follow a record or a saved view: told when it changes or when an item enters or
 * leaves the view"):
 *
 *   notification.view_changed   FOLLOWING to the person whose followed saved view holds other rows (evaluate.ts): how many now,
 *                               what came in and what left when known; while they still follow it and reach Home
 *   a record's status or stage  FOLLOWING to the record's followers who did not mute it and may read it (W2a's followers got its
 *                               messages only): one sentence "<record>, which you follow, changed"; never the person who changed
 *                               it (the request's office actor, read from its audit row)
 *
 * The record changes are the moves a follower waits for (RECORD_CHANGES): a status or a stage, a quote or a purchase order
 * answered, an inquiry closed. A change that always comes with a message on the record's thread (a quote or an order sent) is
 * left out: its message tells the followers already. So is who hears of a return's arrival by its own bell (rules/arrivals.ts). B-CQ-040: N quotes cancelled or N requests ended in one act (their events'
 * `batchId`) are ONE bell item per follower.
 */

const viewPayload = notificationEvents.find((event) => event.type === 'notification.view_changed')!.payload

/** The record events a follower is told about: the record type and the payload key naming the record. */
export const RECORD_CHANGES: Readonly<Record<string, { readonly type: string; readonly key: string }>> = Object.freeze({
  'sales_order.status_changed': { type: 'SalesOrder', key: 'orderId' },
  'sales_order.promise_changed': { type: 'SalesOrder', key: 'orderId' },
  'workorder.status_changed': { type: 'WorkOrder', key: 'workOrderId' },
  'shipment.status_changed': { type: 'Shipment', key: 'shipmentId' },
  'return.status_changed': { type: 'ReturnAuthorisation', key: 'returnId' },
  'complaint.status_changed': { type: 'Complaint', key: 'complaintId' },
  'service_case.status_changed': { type: 'ServiceCase', key: 'caseId' },
  'safety_report.status_changed': { type: 'ProductSafetyReport', key: 'reportId' },
  'ncr.stage_changed': { type: 'Nonconformance', key: 'ncrId' },
  'quote.accepted': { type: 'Quote', key: 'quoteId' },
  'quote.declined': { type: 'Quote', key: 'quoteId' },
  'quote.expired': { type: 'Quote', key: 'quoteId' },
  'quote.cancelled': { type: 'Quote', key: 'quoteId' },
  'purchase_order.confirmed': { type: 'PurchaseOrder', key: 'purchaseOrderId' },
  'purchase_order.declined': { type: 'PurchaseOrder', key: 'purchaseOrderId' },
  'purchase_order.changes_proposed': { type: 'PurchaseOrder', key: 'purchaseOrderId' },
  'purchase_order.cancelled': { type: 'PurchaseOrder', key: 'purchaseOrderId' },
  'inquiry.closed': { type: 'Inquiry', key: 'inquiryId' },
})

/** The office person whose request made an event about a record (its audit row), or null (the system, the floor, a partner). */
export async function officeActorOf(context: RuleContext, recordType: string, recordId: string): Promise<string | null> {
  const correlationId = context.event?.correlationId
  if (!correlationId) return null
  const row = await context.tx.auditLog.findFirst({ where: { recordType, recordId, requestId: correlationId, audience: 'OFFICE' }, orderBy: [{ at: 'asc' }, { id: 'asc' }], select: { actorId: true } })
  return row?.actorId ?? null
}

/** Who hears of this move of a return by its own bell: the goods came, or it was a mistake (then only who knew hears it, and nobody else has news). */
async function toldOfArrival(context: RuleContext, type: string, raw: unknown): Promise<ReadonlySet<string>> {
  const move = raw as { readonly returnId?: unknown; readonly from?: unknown; readonly to?: unknown }
  if (type !== 'return.status_changed' || typeof move.returnId !== 'string') return new Set()
  // A second arrival taken back when all that is here was decided makes the return "inspected", as a decision does: the act says which of the two it was.
  const correlationId = context.event?.correlationId
  const wasBack = async () => Boolean(correlationId && (await context.tx.outboxEvent.findFirst({ where: { type: 'return.received_back', subject: move.returnId as string, correlationId }, select: { id: true } })))
  if (move.to !== 'RECEIVED' && !(move.from === 'RECEIVED' && (move.to === 'AUTHORISED' || (move.to === 'INSPECTED' && (await wasBack()))))) return new Set()
  const row = await context.tx.returnAuthorisation.findUnique({ where: { id: move.returnId }, select: { companyId: true, siteId: true, partyId: true, ownerId: true } })
  return new Set(row ? await hearOfArrival(context, row) : [])
}

export const FOLLOWING_RULES: readonly FanOutRule[] = Object.freeze([
  {
    name: 'following.view',
    events: ['notification.view_changed'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const payload = viewPayload.parse(raw)
      const follow = await context.tx.viewFollower.findUnique({ where: { id: payload.followerId }, select: { userId: true, view: { select: { id: true, name: true, companyId: true } } } })
      // Unfollowed (or the view deleted) meanwhile: nothing to tell.
      if (!follow || follow.userId !== payload.userId) return []
      const reader = await context.reader(payload.userId)
      if (!reader || !holds(reader.actor, HOME_VIEW)) return []
      const counts = payload.entered !== null && payload.left !== null
      return [
        {
          userId: payload.userId,
          category: 'FOLLOWING',
          record: { type: 'SavedView', id: follow.view.id, label: follow.view.name },
          companyId: follow.view.companyId,
          anchor: null,
          messageKey: counts ? 'notifications.following.view' : 'notifications.following.viewCount',
          params: { count: payload.count, previousCount: payload.previousCount, capped: payload.capped, ...(counts ? { entered: payload.entered, left: payload.left } : {}) },
          actorId: null,
        },
      ]
    },
  },
  {
    name: 'following.recordChanged',
    events: Object.keys(RECORD_CHANGES),
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const type = context.event?.type
      const change = type ? RECORD_CHANGES[type] : undefined
      const recordId = change ? (raw as Record<string, unknown> | null)?.[change.key] : undefined
      if (!change || typeof recordId !== 'string') return []
      const followers = await followersOf(context.tx, { type: change.type, id: recordId })
      if (followers.length === 0) return []
      const scope = await resolveRecord(context.tx, change.type, recordId)
      const label = scope ? await recordLabelOf(context.tx, change.type, recordId) : null
      if (!scope || label === null) return []
      const actorId = await officeActorOf(context, change.type, recordId)
      // ---- B-SA-051 (Sales page plan R9 "ONE bell mechanism per change"): an order's status or promise moved by a command folds
      // into that command's change of the order — the system line on its thread and the floor notes of its work orders
      // (rules/threads.ts, the same batch) — so a reader told of all of them has ONE bell item, not one per event.
      const correlationId = context.event?.correlationId
      // ---- B-CQ-040 (customer page › Quotes & incoming, C10): a quote or a request changed as one of N in one act (Cancel N, Decline
      // N, Mark N lost) carries the act's `batchId`: each follower's bell folds the N into ONE item.
      const stamped = (raw as Record<string, unknown> | null)?.batchId
      const actBatch = (change.type === 'Quote' || change.type === 'Inquiry') && typeof stamped === 'string' ? stamped : null
      const batchId = change.type === 'SalesOrder' && correlationId ? orderChangeBatch(correlationId, recordId) : actBatch
      // ---- end B-SA-051 / B-CQ-040
      const told = await toldOfArrival(context, type!, raw)
      const drafts: Draft[] = []
      for (const userId of followers) {
        if (userId === actorId || told.has(userId)) continue
        const reader = await context.reader(userId)
        if (!reader || !mayOnThread(reader.actor, THREADS_READ, change.type, scope)) continue
        drafts.push({ userId, category: 'FOLLOWING', record: { type: change.type, id: recordId, label }, companyId: scope.companyId, anchor: null, messageKey: 'notifications.following.changed', params: { change: type! }, actorId, ...(batchId ? { batchId } : {}) /* B-SA-051 */ })
      }
      return drafts
    },
  },
])
