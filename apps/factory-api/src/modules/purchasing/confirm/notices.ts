import { can, holds } from '@nexus/factory-domain/core/permissions'
import { HOME_VIEW } from '@nexus/factory-domain/insights/permissions'
import type { MessageKey } from '@nexus/factory-domain/notifications/rules'
import { events as purchasingEvents } from '@nexus/factory-domain/purchasing/events'
import { PURCHASING_VIEW } from '@nexus/factory-domain/purchasing/permissions'
import type { Draft, FanOutRule, RuleContext } from '../../../platform/notifications/fan-out'
import { openNoticesOn } from '../../../platform/notifications/store'

/**
 * What a supplier answered to an order of ours (its confirm link or its portal), to the person who sent the order, by the supplier's name:
 *
 *   purchase_order.confirmed          it said yes, everything as asked: news, it asks for nothing (an answer the office typed in, or a yes of
 *                                     ours to its changes, tells nobody)
 *   purchase_order.changes_proposed   it asks for changes: they are accepted or refused
 *   purchase_order.declined           it does not take the order
 *
 * Each opens the order at the supplier's answer. While something is to be done the order stands on Today by itself (insights PO_PROPOSAL). The
 * next step of the order, whoever made it, ends the two that ask for one. The words of the answer are in the note on the order's conversation
 * (./handler.ts), which names nobody: a person is told once.
 */
const KEYS = {
  'purchase_order.confirmed': 'notifications.purchasing.confirmed',
  'purchase_order.changes_proposed': 'notifications.purchasing.changesProposed',
  'purchase_order.declined': 'notifications.purchasing.declined',
} as const satisfies Readonly<Record<string, MessageKey>>
type Answered = keyof typeof KEYS

const ASKING: readonly MessageKey[] = [KEYS['purchase_order.changes_proposed'], KEYS['purchase_order.declined']]
const STATUS: Readonly<Partial<Record<Answered, string>>> = { 'purchase_order.changes_proposed': 'CHANGES_PROPOSED', 'purchase_order.declined': 'DECLINED' }

const payloadOf = <T>(type: string, raw: unknown): T => purchasingEvents.find((event) => event.type === type)!.payload.parse(raw) as T

const answered = (type: Answered): FanOutRule => ({
  name: `purchasing.supplierAnswered.${type.slice('purchase_order.'.length)}`,
  events: [type],
  async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
    const payload = payloadOf<{ purchaseOrderId: string; channel?: string; proposalAccepted?: boolean }>(type, raw)
    if (type === 'purchase_order.confirmed' && (payload.channel === 'OFFICE' || payload.proposalAccepted)) return []
    const order = await context.tx.purchaseOrder.findUnique({ where: { id: payload.purchaseOrderId }, select: { id: true, number: true, companyId: true, siteId: true, partyId: true, status: true, sentById: true } })
    // Decided, changed or cancelled meanwhile: nothing asks any more.
    if (!order?.sentById || (STATUS[type] && order.status !== STATUS[type])) return []
    const reader = await context.reader(order.sentById)
    if (!reader || !holds(reader.actor, HOME_VIEW) || !can(reader.actor, PURCHASING_VIEW, { companyId: order.companyId, siteId: order.siteId, partyId: order.partyId })) return []
    const supplier = await context.tx.party.findUnique({ where: { id: order.partyId }, select: { legalName: true, tradeName: true } })
    if (!supplier) return []
    return [
      {
        userId: order.sentById,
        category: 'APPROVAL',
        record: { type: 'PurchaseOrder', id: order.id, label: order.number },
        companyId: order.companyId,
        anchor: `answer:${order.id}`,
        messageKey: KEYS[type],
        params: { supplier: supplier.tradeName ?? supplier.legalName },
        actorId: null,
      },
    ]
  },
})

/** What ends a notice that asked for a step: that step. */
const STEPS = ['purchase_order.confirmed', 'purchase_order.proposal_refused', 'purchase_order.revision_started', 'purchase_order.cancelled'] as const

export const SUPPLIER_ANSWER_NOTICES: readonly FanOutRule[] = Object.freeze([
  ...(Object.keys(KEYS) as Answered[]).map(answered),
  {
    name: 'purchasing.supplierAnswerSettled',
    events: [...STEPS],
    async drafts() {
      return []
    },
    async settles(context: RuleContext, raw: unknown): Promise<readonly string[]> {
      const { purchaseOrderId } = raw as { purchaseOrderId: string }
      const open = await openNoticesOn(context.tx, { eventTypes: Object.keys(KEYS), messageKeys: ASKING, recordType: 'PurchaseOrder', recordIds: [purchaseOrderId] })
      return open.map((row) => row.id)
    },
  },
])
