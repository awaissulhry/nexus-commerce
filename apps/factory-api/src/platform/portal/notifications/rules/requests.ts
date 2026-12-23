import { can } from '@nexus/factory-domain/core/permissions'
import { events as portalOrderingEvents } from '@nexus/factory-domain/portal-ordering/events'
import { isLaterAct } from '@nexus/factory-domain/portal/notifications/undo-wait'
import { PORTAL_HOME_VIEW } from '@nexus/factory-domain/portal/tasks/permissions'
import { events as inquiryEvents } from '@nexus/factory-domain/sales-inquiries/events'
import { PORTAL_ORDER_REQUESTS_MANAGE } from '@nexus/factory-domain/sales/portal-ordering/permissions'
import { PORTAL_SALES_ORDERS_VIEW } from '@nexus/factory-domain/sales/portal-orders/permissions'
import type { PartnerDraft, PartnerRule } from './types'
// th2-backend step 7 (§0.5): the customer's own number, never the office's series.
import { customerRefOf } from '@nexus/factory-domain/sales/customer-numbers'
import { requestYourNumber } from '../../../../modules/sales/portal-ordering/your-number' // owr-s2-22: a sent request's own number

/**
 * A customer's requests in its portal news and mail (B-TH-011; threads plan N24, L2-G05, L2-G19; design P-CUS-NEW.receipt-F02,
 * X-P-CUS-REQ.state). Each names ONE party (the request's) and its readers who see requests in the portal (portal.home.view and
 * portal.salesOrders.view over the request's company and party): never another party (W06), never an office person, the close
 * words or an amount. Topic ORDERS (transactional: mailed at once).
 *
 *   inquiry.received   a request the customer sent from the portal: "We received your request 7" — the copy of what was sent
 *                      (the receipt mail, P-CUS-NEW.receipt-F02), the one news a partner gets of its own act
 *   inquiry.changed    NEED_INFO: "We need something from you on your request 7" (the question is the thread's message)
 *   inquiry.closed     DECLINED: "Your request 7 was declined" (our message, if any, is the thread's); B-TH-043: never for "Not
 *                      an order" (nothing is sent; the request reads "Closed")
 * th2-backend step 7 (threads plan §0.5, counts do not leak): the customer reads only its own number — the notice's record chip is
 * "#7" (customerRefOf), the sentence "your request 7" in the reader's language; never the office's series (INQ-…).
 *   portal_order_request.refused   a catalogue order we did not accept (its words are on its page), to who may order
 *   portal_order_request.send_asked   a colleague who may not order filled a draft: whoever may order reads who asks, while it is still a draft
 *   portal_order_request.open_again   the same people, when that no is taken back and they had been told of it
 */

const payloadOf = <T>(list: readonly { readonly type: string; readonly payload: { parse(value: unknown): unknown } }[], type: string) => (raw: unknown) => list.find((event) => event.type === type)!.payload.parse(raw) as T
const received = payloadOf<{ inquiryId: string; source: string; partyId: string | null }>(inquiryEvents, 'inquiry.received')
const changed = payloadOf<{ inquiryId: string; status: string; change: string; partyId: string | null }>(inquiryEvents, 'inquiry.changed')
const closed = payloadOf<{ inquiryId: string; status: string; partyId: string | null; declineReason: string | null }>(inquiryEvents, 'inquiry.closed')
const refused = payloadOf<{ requestId: string; number: string; partyId: string }>(portalOrderingEvents, 'portal_order_request.refused')
const sendAsked = payloadOf<{ requestId: string; partyId: string; askedById: string }>(portalOrderingEvents, 'portal_order_request.send_asked')
const openAgain = payloadOf<{ requestId: string; number: string; partyId: string }>(portalOrderingEvents, 'portal_order_request.open_again')

type RequestKey = 'portal.request.received' | 'portal.request.need_info' | 'portal.request.declined'

async function requestNews(context: Parameters<PartnerRule['drafts']>[0], inquiryId: string, messageKey: RequestKey, expected: (status: string) => boolean): Promise<PartnerDraft[]> {
  const inquiry = await context.tx.inquiry.findUnique({ where: { id: inquiryId }, select: { id: true, number: true, companyId: true, partyId: true, status: true, customerSeq: true } })
  // A prospect's request has nobody in a portal; a request that moved on meanwhile is not told stale news.
  if (!inquiry || inquiry.partyId === null || !expected(inquiry.status)) return []
  const place = { companyId: inquiry.companyId, partyId: inquiry.partyId }
  return [
    {
      partyId: inquiry.partyId,
      companyId: inquiry.companyId,
      record: { type: 'Inquiry', id: inquiry.id, label: customerRefOf('REQUEST', inquiry.customerSeq) ?? '—' },
      messageKey,
      params: { yourKind: 'REQUEST', yourSeq: inquiry.customerSeq },
      anchor: null,
      forReader: (reader) => can(reader.actor, PORTAL_HOME_VIEW, place) && can(reader.actor, PORTAL_SALES_ORDERS_VIEW, place),
    },
  ]
}

export const REQUEST_NEWS_RULES: readonly PartnerRule[] = Object.freeze([
  {
    name: 'portalNews.requestReceived',
    events: ['inquiry.received'],
    async drafts(context, raw) {
      const event = received(raw)
      if (event.source !== 'PORTAL') return []
      return requestNews(context, event.inquiryId, 'portal.request.received', () => true)
    },
  },
  {
    name: 'portalNews.requestNeedInfo',
    events: ['inquiry.changed'],
    async drafts(context, raw) {
      const event = changed(raw)
      if (event.change !== 'NEED_INFO') return []
      return requestNews(context, event.inquiryId, 'portal.request.need_info', (status) => status === 'NEED_INFO')
    },
  },
  {
    name: 'portalNews.requestDeclined',
    events: ['inquiry.closed'],
    async drafts(context, raw) {
      const event = closed(raw)
      if (event.status !== 'DECLINED' || event.declineReason === 'NOT_AN_ORDER') return [] // B-TH-043: "Not an order" sends nothing
      return requestNews(context, event.inquiryId, 'portal.request.declined', (status) => status === 'DECLINED')
    },
  },
  {
    name: 'portalNews.orderRequestRefused',
    events: ['portal_order_request.refused'],
    async drafts(context, raw) {
      const row = await sentOrderOf(context.tx, refused(raw).requestId)
      // Taken back and refused once more: the second no tells it, so the customer hears it once.
      if (!row || row.status !== 'REFUSED' || isLaterAct(row.decidedAt, context.event)) return []
      return [sentOrderNews(row, 'portal.order_request.refused')]
    },
  },
  {
    name: 'portalNews.orderRequestSendAsked',
    events: ['portal_order_request.send_asked'],
    async drafts(context, raw) {
      const event = sendAsked(raw)
      const row = await context.tx.portalOrderRequest.findUnique({ where: { id: event.requestId }, select: { id: true, companyId: true, partyId: true, status: true, subject: true, customerRef: true, discardAt: true } })
      const asker = await context.tx.user.findUnique({ where: { id: event.askedById }, select: { displayName: true, partyId: true } })
      if (!row || row.status !== 'DRAFT' || row.discardAt !== null || !asker || asker.partyId !== row.partyId) return []
      const place = { companyId: row.companyId, partyId: row.partyId }
      const name = row.subject ?? row.customerRef
      return [
        {
          ...place,
          record: { type: 'PortalOrderRequest', id: row.id, label: name ?? 'without a name' },
          ...(name === null ? { labels: { it: 'senza nome', en: 'without a name' } } : {}),
          messageKey: 'portal.order_request.ask_to_send',
          params: { who: asker.displayName },
          anchor: null,
          forReader: (reader) => reader.personId !== event.askedById && can(reader.actor, PORTAL_HOME_VIEW, place) && can(reader.actor, PORTAL_ORDER_REQUESTS_MANAGE, place),
        },
      ]
    },
  },
  // The no taken back: told only to a customer who was told of the no, and only while the order still waits for our answer.
  {
    name: 'portalNews.orderRequestOpenAgain',
    events: ['portal_order_request.open_again'],
    async drafts(context, raw) {
      const row = await sentOrderOf(context.tx, openAgain(raw).requestId)
      if (!row || row.status !== 'SENT') return []
      const last = await context.tx.notification.findFirst({ where: { recordType: 'PortalOrderRequest', recordId: row.id, messageKey: { in: ['portal.order_request.refused', 'portal.order_request.open_again'] } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { messageKey: true } })
      return last?.messageKey === 'portal.order_request.refused' ? [sentOrderNews(row, 'portal.order_request.open_again')] : []
    },
  },
])


const sentOrderOf = (tx: Parameters<PartnerRule['drafts']>[0]['tx'], requestId: string) =>
  tx.portalOrderRequest.findUnique({ where: { id: requestId }, select: { id: true, customerRef: true, companyId: true, partyId: true, status: true, decidedAt: true, customerSeq: true /* owr-s2-22 */ } })

/** The news of an order the customer sent, to who may order there. */
function sentOrderNews(row: NonNullable<Awaited<ReturnType<typeof sentOrderOf>>>, messageKey: 'portal.order_request.refused' | 'portal.order_request.open_again'): PartnerDraft {
  const place = { companyId: row.companyId, partyId: row.partyId }
  return {
    partyId: row.partyId,
    companyId: row.companyId,
    // owr-s2-9c (the portal series wall): never the office's RQ- number. owr-s2-22: its own number ("#7", given at its Send), else its PO.
    record: { type: 'PortalOrderRequest', id: row.id, label: customerRefOf('ORDER', requestYourNumber(row)?.seq) ?? row.customerRef ?? '—' },
    messageKey,
    params: {},
    anchor: null,
    forReader: (reader) => can(reader.actor, PORTAL_HOME_VIEW, place) && can(reader.actor, PORTAL_ORDER_REQUESTS_MANAGE, place),
  }
}
