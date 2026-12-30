import type { MessageKey } from '@nexus/factory-domain/notifications/rules'
import type { FanOutRule, RuleContext } from '../../../platform/notifications/fan-out'
import { openNoticesOn } from '../../../platform/notifications/store'

/**
 * A note of the system that asks for a step (./tell-person, ../po-approvals/approved-send) stands in the bell and on Today until the step is done,
 * whoever does it: the order went, or it was cancelled; a mail that had not left was sent again.
 */
const settled = (events: readonly string[], keys: readonly MessageKey[], name: string): FanOutRule => ({
  name,
  events,
  async drafts() {
    return []
  },
  async settles(context: RuleContext, raw: unknown): Promise<readonly string[]> {
    const { purchaseOrderId } = raw as { purchaseOrderId: string }
    return (await openNoticesOn(context.tx, { eventTypes: ['thread.user_mentioned'], messageKeys: keys, recordType: 'PurchaseOrder', recordIds: [purchaseOrderId] })).map((row) => row.id)
  },
})

export const ORDER_HELD_NOTICES: readonly FanOutRule[] = Object.freeze([
  settled(['purchase_order.sent', 'purchase_order.cancelled'], ['notifications.purchasing.notGone', 'notifications.purchasing.approvedNotGone'], 'purchasing.orderHeldSettled'),
  settled(['purchase_order.link_sent', 'purchase_order.cancelled'], ['notifications.purchasing.mailNotGone'], 'purchasing.orderMailSettled'),
])
