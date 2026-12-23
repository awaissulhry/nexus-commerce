/**
 * An act that tells somebody outside has an Undo for a few seconds (the message "SO-0108 is confirmed · Undo"). The act and its state are
 * written at once; only its notice and its mail wait, on the server, a little longer than the button stands: a press in the last moment
 * still comes in time, and a closed page loses nothing. When the wait is over the worker reads the record again and says nothing when the
 * act no longer stands (each notice's own check; a job may also run early: a retry, another clock), so an Undo is never followed by the
 * news of what was undone.
 *
 * The rule of a stage set by hand (production-brand/events stageNoticeWaitMs) and of a quiet ask (approvals-out/quiet), with their own
 * ten minutes; the longest wait of an event counts. Pure.
 */
export const UNDO_NOTICE_WAIT_MS = 12_000

/**
 * The events of acts a person takes back with one press. A type joins this list only when every notice of it reads the record again:
 *   sales_order.created, .status_changed   an order confirmed
 *   portal_order_request.refused, inquiry.closed   a request refused or declined
 *   shipment.status_changed                a shipment that left
 *   shipment.part_sent, .part_arrived      pieces that went out of our warehouse on their own, and that they came
 *   payment.recorded, payment_notice.answered   a payment recorded; our answer to "I paid"
 *   repair.stage_changed                   a repaired garment that goes back to its customer (its other stages tell the customer nothing)
 *   package.moved                          our answer to a customer's package, and its own ask (the office is told late enough too)
 * And one kind of message (`undoable` on its event): the office's send of a designer's words. Any other message goes at once.
 */
export const UNDO_NOTICE_EVENTS: readonly string[] = Object.freeze(['sales_order.created', 'sales_order.status_changed', 'portal_order_request.refused', 'inquiry.closed', 'shipment.status_changed', 'shipment.part_sent', 'shipment.part_arrived', 'payment.recorded', 'payment_notice.answered', 'package.moved', 'repair.stage_changed'])

const isUndoableMessage = (event: { readonly type: string; readonly payload?: unknown }): boolean =>
  event.type === 'thread.message_posted' && typeof event.payload === 'object' && event.payload !== null && (event.payload as { readonly undoable?: unknown }).undoable === true

/** How long the notice of an event waits, from the event alone: what is left of the 12 seconds since the act, 0 for any other event. */
export function undoNoticeWaitMs(event: { readonly type: string; readonly occurredAt: string; readonly payload?: unknown }, now: Date): number {
  if (!UNDO_NOTICE_EVENTS.includes(event.type) && !isUndoableMessage(event)) return 0
  const at = Date.parse(event.occurredAt)
  if (!Number.isFinite(at)) return UNDO_NOTICE_WAIT_MS
  return Math.min(UNDO_NOTICE_WAIT_MS, Math.max(0, at + UNDO_NOTICE_WAIT_MS - now.getTime()))
}

/** The act's own time and the time kept on the record are of one clock; a second of grace never hides a true notice. */
const SAME_ACT_MS = 1_000

/** Whether `later` (a time kept on the record) belongs to an act after the one an event tells. */
export function isLaterAct(later: Date | null, event: { readonly occurredAt: string }): boolean {
  const at = Date.parse(event.occurredAt)
  return later !== null && Number.isFinite(at) && later.getTime() > at + SAME_ACT_MS
}

const LEFT: readonly string[] = ['SHIPPED', 'DELIVERED', 'RETURNED']

/**
 * Whether the leaving an event tells still stands: the shipment is out (or arrived meanwhile), and it did not leave AGAIN since. Taken back
 * and shipped once more, the second leaving tells it, so the customer hears it once.
 */
export function leavingStands(shipment: { readonly status: string; readonly shippedAt: Date | null }, event: { readonly occurredAt: string }): boolean {
  return LEFT.includes(shipment.status) && !isLaterAct(shipment.shippedAt, event)
}

/** Whether an order is confirmed: it does not wait for our yes and is not cancelled (made, shipped, closed since: it was confirmed). */
export const orderIsConfirmed = (status: string): boolean => status !== 'PENDING_APPROVAL' && status !== 'CANCELLED'
