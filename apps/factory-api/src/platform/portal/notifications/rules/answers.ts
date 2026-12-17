import { heldGrains } from '@nexus/factory-domain/auth/grains/grains'
import { PORTAL_UPLOAD } from '@nexus/factory-domain/auth/partners/permissions'
import { can } from '@nexus/factory-domain/core/permissions'
import { events as orderingEvents } from '@nexus/factory-domain/portal-ordering/events'
import { PORTAL_HOME_VIEW } from '@nexus/factory-domain/portal/tasks/permissions'
import { customerRefOf } from '@nexus/factory-domain/sales/customer-numbers'
import { PORTAL_SALES_ORDERS_VIEW } from '@nexus/factory-domain/sales/portal-orders/permissions'
import { requestYourNumber } from '../../../../modules/sales/portal-ordering/your-number'
import type { PartnerReader } from '../../tasks/people'
import { orderNamed } from './records'
import type { PartnerDraft, PartnerRule, PartnerRuleContext } from './types'

/**
 * owr-s3-asks (Owner round 2026-12-17, N14 items 4 and 5): what WE answer the customer, where it heard nothing until now.
 *
 *   payment_notice.answered       "We received the payment you told us about for your order 12" / "We did not find …", with the
 *                                 office's words when it wrote any (the answer's audit row keeps them; an amount in them is refused by
 *                                 the office's step) — only to the customer's people who see prices and its orders
 *   customer_file_ask.answered    "The file you asked for on your order 12 is here: check it" — to its people who ask us for files
 *
 * Each by the record's own row (W06: its customer, never the event's word), only while the answer stands; the customer's own number,
 * never the office's; never an amount, a file's name or an office person.
 */

type Place = { readonly companyId: string; readonly partyId: string }
const payloadOf = <T>(type: string, raw: unknown): T => orderingEvents.find((event) => event.type === type)!.payload.parse(raw) as T
const seesOrders = (reader: PartnerReader, place: Place): boolean => can(reader.actor, PORTAL_HOME_VIEW, place) && can(reader.actor, PORTAL_SALES_ORDERS_VIEW, place)

/** The office's words of the answer (the one audit row of it), or null: none written. */
async function wordsOfAnswer(context: PartnerRuleContext, orderId: string, noticeId: string): Promise<string | null> {
  const row = await context.tx.auditLog.findFirst({ where: { action: 'orders.paymentNotice.answer', recordType: 'SalesOrder', recordId: orderId, after: { path: ['noticeId'], equals: noticeId } }, orderBy: { createdAt: 'desc' }, select: { after: true } })
  const words = (row?.after as { words?: unknown } | null)?.words
  return typeof words === 'string' && words.trim() !== '' ? words.trim() : null
}

export const ANSWER_RULES: readonly PartnerRule[] = Object.freeze([
  {
    name: 'portalNews.paymentNoticeAnswered',
    events: ['payment_notice.answered'],
    async drafts(context, raw): Promise<PartnerDraft[]> {
      const event = payloadOf<{ noticeId: string; salesOrderId: string; partyId: string; answer: 'RECORDED' | 'DISMISSED' }>('payment_notice.answered', raw)
      const notice = await context.tx.paymentNotice.findUnique({ where: { id: event.noticeId }, select: { id: true, partyId: true, salesOrderId: true, state: true } })
      if (!notice || notice.state !== event.answer || notice.salesOrderId !== event.salesOrderId) return []
      const order = await context.tx.salesOrder.findUnique({ where: { id: notice.salesOrderId }, select: { id: true, companyId: true, partyId: true, customerSeq: true } })
      if (!order || order.partyId !== notice.partyId) return []
      const place = { companyId: order.companyId, partyId: order.partyId }
      const named = orderNamed(order)
      const words = await wordsOfAnswer(context, order.id, notice.id)
      return [
        {
          ...place,
          record: named.record,
          messageKey: event.answer === 'RECORDED' ? 'portal.payment.recorded' : 'portal.payment.not_found',
          params: { ...named.params, ...(words ? { reason: words } : {}) },
          anchor: null,
          // The money wall: a payment is told to the people who see prices only.
          forReader: (reader) => seesOrders(reader, place) && heldGrains(reader.actor).has('price'),
        },
      ]
    },
  },
  {
    name: 'portalNews.fileAskAnswered',
    events: ['customer_file_ask.answered'],
    async drafts(context, raw): Promise<PartnerDraft[]> {
      const event = payloadOf<{ askId: string }>('customer_file_ask.answered', raw)
      const ask = await context.tx.customerFileAsk.findUnique({ where: { id: event.askId }, select: { id: true, recordType: true, recordId: true, partyId: true, answeredAt: true, answeredFileId: true, withdrawnAt: true } })
      if (!ask || ask.answeredAt === null || ask.answeredFileId === null || ask.withdrawnAt !== null) return []
      // Still there for the customer: not removed from the order since (s3-files, N11), nor no longer shared with it.
      const file = await context.tx.storedFile.findFirst({ where: { id: ask.answeredFileId, partyId: ask.partyId, status: 'AVAILABLE', visibility: { has: 'PARTNER' } }, select: { id: true } })
      if (!file) return []
      const tell = (place: Place, record: PartnerDraft['record'], params: PartnerDraft['params']): PartnerDraft[] => [
        { ...place, record, messageKey: 'portal.file.sent', params, anchor: null, forReader: (reader) => seesOrders(reader, place) && can(reader.actor, PORTAL_UPLOAD, place) },
      ]
      if (ask.recordType === 'SalesOrder') {
        const order = await context.tx.salesOrder.findUnique({ where: { id: ask.recordId }, select: { id: true, companyId: true, partyId: true, customerSeq: true } })
        if (!order || order.partyId !== ask.partyId) return []
        const named = orderNamed(order)
        return tell({ companyId: order.companyId, partyId: order.partyId }, named.record, named.params)
      }
      const request = await context.tx.portalOrderRequest.findUnique({ where: { id: ask.recordId }, select: { id: true, status: true, companyId: true, partyId: true, customerRef: true, customerSeq: true, salesOrder: { select: { customerSeq: true } } } })
      if (!request || request.partyId !== ask.partyId) return []
      const seq = requestYourNumber(request, request.salesOrder?.customerSeq ?? null)?.seq ?? null
      return tell({ companyId: request.companyId, partyId: request.partyId }, { type: 'PortalOrderRequest', id: request.id, label: customerRefOf('ORDER', seq) ?? request.customerRef ?? '—' }, { yourKind: 'ORDER', yourSeq: seq })
    },
  },
])
