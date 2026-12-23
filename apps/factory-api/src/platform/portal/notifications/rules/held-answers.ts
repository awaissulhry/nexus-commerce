import { events } from '@nexus/factory-domain/approvals-out/events'
import type { HoldLost } from '@nexus/factory-domain/approvals-out/hold'
import type { ApprovalKind } from '@nexus/factory-domain/approvals-out/kinds'
import { heldGrains } from '@nexus/factory-domain/auth/grains/grains'
import { agreedPriceYesNotTaken } from '@nexus/factory-domain/pricing/events'
import { PORTAL_SALES_ORDERS_ASK } from '@nexus/factory-domain/sales/change-requests/permissions'
import { PORTAL_COLLEAGUES_MANAGE } from '@nexus/factory-domain/auth/partners/permissions'
import { can } from '@nexus/factory-domain/core/permissions'
import { PORTAL_HOME_VIEW } from '@nexus/factory-domain/portal/tasks/permissions'
import type { PartnerMessageKey } from '@nexus/factory-domain/portal/notifications/messages'
import { customerRefOf } from '@nexus/factory-domain/sales/customer-numbers'
import { requestYourNumber } from '../../../../modules/sales/portal-ordering/your-number'
import { sameWords } from '../../../approvals-out/adapter'
import { mayAnswerPriced } from '../../../approvals-out/ask-colleague'
import { adapterOf } from '../../../approvals-out/records'
import { partnerRecordWords, partnerRefsOf } from '../../tasks/partner-label'
import { orderNamed } from './records'
import type { PartnerDraft, PartnerRule, PartnerRuleContext } from './types'

/**
 * Two news of the customer's own answers.
 *
 * An answer of the customer that waited its seconds and could not become the answer (approvals-out/hold-give.ts): the page said "the factory
 * gets it", so the person who gave it reads that it did not, and why. When that person may not answer any more, the customer's own admins
 * read it too: the question waits again and somebody has to answer it. By the kept answer's own row, only while it ended so; the customer's
 * own number of the order, never the office's, never what was answered.
 */
const lost = events.find((event) => event.type === 'approval_request.answer_not_taken')!
const asked = events.find((event) => event.type === 'approval_request.colleague_asked')!
const KEYS: Readonly<Record<HoldLost, PartnerMessageKey>> = { WITHDRAWN: 'portal.answer.withdrawn', CHANGED: 'portal.answer.changed', ANSWERED: 'portal.answer.answered', NO_RIGHT: 'portal.answer.no_right' }

type Named = Pick<PartnerDraft, 'record' | 'params' | 'labels'>

/** The order the question is about, by the customer's number; a question of no order: its own words. */
async function namedOf(context: PartnerRuleContext, request: { readonly id: string; readonly kind: string; readonly recordType: string; readonly recordId: string; readonly partyId: string }): Promise<Named | null> {
  const { tx } = context
  const kind = request.kind as ApprovalKind
  const read = await adapterOf(kind, request.recordType)?.read(tx, request.recordId, kind, { partyId: request.partyId, now: context.now })
  if (!read) return null
  if (read.thread?.type === 'SalesOrder') {
    const order = await tx.salesOrder.findUnique({ where: { id: read.thread.id }, select: { id: true, partyId: true, customerSeq: true } })
    if (order?.partyId === request.partyId) return orderNamed(order)
  }
  if (read.thread?.type === 'PortalOrderRequest') {
    const draft = await tx.portalOrderRequest.findUnique({ where: { id: read.thread.id }, select: { id: true, status: true, partyId: true, customerRef: true, customerSeq: true, salesOrder: { select: { customerSeq: true } } } })
    if (draft?.partyId === request.partyId) {
      const seq = requestYourNumber(draft, draft.salesOrder?.customerSeq ?? null)?.seq ?? null
      return { record: { type: 'PortalOrderRequest', id: draft.id, label: customerRefOf('ORDER', seq) ?? draft.customerRef ?? '—' }, params: { yourKind: 'ORDER', yourSeq: seq } }
    }
  }
  // As the customer reads it everywhere (never an office number).
  const refs = await partnerRefsOf(tx, request.partyId, [{ type: request.recordType, id: request.recordId }], [])
  const words = partnerRecordWords(refs, { type: request.recordType, id: request.recordId }, read.label ?? sameWords(''))
  return { record: { type: 'ApprovalRequest', id: request.id, label: words.en }, labels: { it: words.it, en: words.en }, params: {} }
}

export const HELD_ANSWER_RULES: readonly PartnerRule[] = Object.freeze([
  {
    // A yes to our new prices that was not taken (at its end: modules/pricing/held-yes.ts; our price changed: office-agreed.ts): the person, and the colleagues who may say it.
    name: 'portalNews.priceYesNotTaken',
    events: ['agreed_price.yes_not_taken'],
    async drafts(context, raw): Promise<PartnerDraft[]> {
      const event = agreedPriceYesNotTaken.payload.parse(raw) as { readonly heldById: string; readonly rowId: string; readonly why?: string }
      const price = await context.tx.agreedPrice.findUnique({ where: { id: event.rowId }, select: { id: true, partyId: true, companyId: true } })
      const person = await context.tx.user.findUnique({ where: { id: event.heldById }, select: { displayName: true, partyId: true } })
      if (!price || !person || person.partyId !== price.partyId) return []
      const place = { companyId: price.companyId, partyId: price.partyId }
      return [
        {
          ...place,
          record: { type: 'AgreedPrice', id: price.id, label: 'Agreed prices' },
          labels: { it: 'Prezzi concordati', en: 'Agreed prices' },
          messageKey: event.why === 'PRICE_CHANGED' ? 'portal.prices.yes_price_changed' : 'portal.prices.yes_not_taken',
          params: { who: person.displayName },
          anchor: null,
          forReader: (reader) => heldGrains(reader.actor).has('price') && can(reader.actor, PORTAL_HOME_VIEW, place) && (reader.personId === event.heldById || can(reader.actor, PORTAL_SALES_ORDERS_ASK, place)),
        },
      ]
    },
  },
  {
    // "Ask Bianca": to the colleagues who may answer it (approvals-out/ask-colleague.ts), while it still waits; never to the one who asks.
    name: 'portalNews.colleagueAsked',
    events: ['approval_request.colleague_asked'],
    async drafts(context, raw): Promise<PartnerDraft[]> {
      const event = asked.payload.parse(raw) as { readonly requestId: string; readonly askedById: string }
      const request = await context.tx.approvalRequest.findUnique({ where: { id: event.requestId }, select: { id: true, kind: true, recordType: true, recordId: true, partyId: true, companyId: true, status: true } })
      const asker = await context.tx.user.findUnique({ where: { id: event.askedById }, select: { displayName: true, partyId: true } })
      if (!request || request.status !== 'OPEN' || !asker || asker.partyId !== request.partyId) return []
      const named = await namedOf(context, request)
      if (!named) return []
      const place = { companyId: request.companyId, partyId: request.partyId }
      return [{ ...place, ...named, params: { ...named.params, who: asker.displayName }, messageKey: 'portal.answer.asked', anchor: null, forReader: (reader) => reader.personId !== event.askedById && mayAnswerPriced(reader.actor, place) }]
    },
  },
  {
    name: 'portalNews.answerNotTaken',
    events: ['approval_request.answer_not_taken'],
    async drafts(context, raw): Promise<PartnerDraft[]> {
      const event = lost.payload.parse(raw) as { readonly holdId: string; readonly requestId: string; readonly reason: HoldLost }
      const hold = await context.tx.approvalAnswerHold.findUnique({
        where: { id: event.holdId },
        select: { state: true, partyId: true, companyId: true, heldById: true, heldBy: { select: { displayName: true } }, request: { select: { id: true, kind: true, recordType: true, recordId: true, partyId: true } } },
      })
      if (!hold || hold.state !== 'REFUSED' || hold.request.id !== event.requestId) return []
      const named = await namedOf(context, hold.request)
      if (!named) return []
      const place = { companyId: hold.companyId, partyId: hold.partyId }
      const toAdmins = event.reason === 'NO_RIGHT'
      return [
        {
          ...place,
          ...named,
          params: { ...named.params, ...(toAdmins ? { who: hold.heldBy.displayName } : {}) },
          messageKey: KEYS[event.reason],
          anchor: null,
          forReader: (reader) => can(reader.actor, PORTAL_HOME_VIEW, place) && (reader.personId === hold.heldById || (toAdmins && can(reader.actor, PORTAL_COLLEAGUES_MANAGE, place))),
        },
      ]
    },
  },
])
