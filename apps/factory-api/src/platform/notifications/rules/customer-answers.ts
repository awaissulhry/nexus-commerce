import { events as approvalEvents } from '@nexus/factory-domain/approvals-out/events'
import { isAnswered, type ApprovalDecision, type ApprovalKind, type ApprovalStatus } from '@nexus/factory-domain/approvals-out/kinds'
import { THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { QUOTES_VIEW } from '@nexus/factory-domain/sales/quotes/permissions'
import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import { can } from '@nexus/factory-domain/core/permissions'
import { PAYMENTS_RECORD } from '@nexus/factory-domain/payments/permissions'
import { events as portalEvents } from '@nexus/factory-domain/portal/events'
import { events as orderingEvents } from '@nexus/factory-domain/portal-ordering/events'
import { answerOfficeNotice, FILE_ASK_OFFICE_KEYS, fileAskNoticeParams, fileAskNoticeSettled, fileAskOfficeNotice, paidOfficeNotice, taskDoneOfficeNotice, YES_WAITS_OFFICE_KEY, yesWaitsOfficeNotice } from '@nexus/factory-domain/sales/orders/office-notices'
import type { OfficeNotice } from '@nexus/factory-domain/production-brand/office-notices'
import type { OrderRequestKind } from '@nexus/factory-domain/sales/change-requests/rules'
import { recordLabelOf } from '../../threads/labels'
import { isContactRecord } from '@nexus/factory-domain/threads/designer/contact'
import { mayOnThread, readsCustomerWords } from '../../threads/records'
import type { Draft, FanOutRule, Reader, RuleContext } from '../fan-out'
import { openNoticesOn } from '../store' // next round PR-11b (D3 = A)
import { ACCEPTED_WITHOUT_ORDER, orderWaitReason } from '../../../modules/sales/quotes/order-wait'
import { approvalAbout, BRAND_PRODUCTION_RULES, customerOf, orderManagersOf, ownOrders, type AnsweredRequest, type ApprovalAbout, type Customer } from './brand-production'

/**
 * owr-s3-asks (Owner round 2026-12-17, N14 "The asks that break", items 2, 4, 5 and 8): the office gets ONE bell when a customer
 * answers. Which act makes which sentence is factory-domain sales/orders/office-notices.ts (pure); this file reads the records and
 * decides who is told:
 *
 *   approval_request.answered    a design (ARTWORK, PROOF), a changed order (REVISED_ORDER), a sample that is no production round, a
 *                                colour or a leather — exactly the answers production's notices (./brand-production.ts) say nothing
 *                                about, so an answer makes one or the other, never both
 *   payment_notice.sent          "I paid", while it waits for our answer
 *   quote.accepted               yes to our quote, when its order cannot be made at once (sales/quotes/order-wait.ts), to who may make it and reads
 *                                the quote. An order that follows the yes by itself tells nothing here. The notice is settled when the order is made,
 *                                or when somebody says that no order comes of it
 *   partner_task.closed          what an office person asked of the customer by hand (the task source `Ask`), marked done by the customer
 *   customer_file_ask.asked      the customer asks us for a file, or asks again, while it waits
 *   customer_file_ask.withdrawn  next round PR-11b (the Owner's answer D3 = A, 2026-12-18): the customer cancelled that ask — the ask's
 *                                own notice (it names the ask: params `requestIds`) is SETTLED (fan-out `settles`), so the bell goes
 *                                down by 1; file asks have no "withdrew" line, nothing new is told. Settled: only this rule's file-ask
 *                                sentences, office rows, on the customer's own records; a notice made before (no ask named): as it is
 *
 * WHO: every active office person with orders.manage over the record's company and customer who reads the record, and the office
 * person who asked, when they read the customer's words there (a factory designer does not: the designer's wall); "I paid": payments.record AND the price grain
 * over them. Each person once per event; the answer's own line in the order's thread tells the followers not told here
 * (rules/threads.ts, `toldOfAnswer`), so one answer is one bell item.
 *
 * THE WALL: the record is read by its own row and kept only when it is the event's customer's; nobody limited to another customer is
 * told. THE MONEY WALL: the customer's name and our order's number only, never an amount.
 */

const approvalAnswered = approvalEvents[1] satisfies { readonly type: 'approval_request.answered' }
const taskClosed = portalEvents[1] satisfies { readonly type: 'partner_task.closed' }
const orderingPayload = <T>(type: string, raw: unknown): T => orderingEvents.find((event) => event.type === type)!.payload.parse(raw) as T

const PRICE = grainPermission('price')

/** The office person `userId` when they read the record there now (who asked the customer), else nobody. */
async function askerWhoReads(context: RuleContext, userId: string | null, record: { readonly type: string; readonly id: string }, companyId: string, partyId: string): Promise<string[]> {
  const reader = userId === null ? null : await context.reader(userId)
  // The designer's wall: a customer's answer goes to the office (a design asked by a designer before the wall too), never straight to them.
  // One the office lets write on this very order reads it: the order is part of the question.
  const at = { companyId, siteId: null, partyId, ...(isContactRecord(record.type) ? { wallOrderId: record.id } : {}) }
  return reader && mayOnThread(reader.actor, THREADS_READ, record.type, at) && readsCustomerWords(reader.actor, record.type, at) ? [userId!] : []
}

function draftsFor(people: readonly string[], about: Pick<ApprovalAbout, 'record' | 'companyId'>, notice: OfficeNotice, customer: Customer, anchor: string | null = null): Draft[] {
  return [...new Set(people)].map((userId): Draft => ({ userId, category: notice.category, record: about.record, companyId: about.companyId, anchor, messageKey: notice.key, params: { customer: customer.name }, actorId: null }))
}

/** What an answer is about, for these notices: an order (its line's, its change's), a Draft or Sent order, else as production reads it. */
async function answerAbout(context: RuleContext, request: AnsweredRequest): Promise<ApprovalAbout | null> {
  const { tx } = context
  const orderOf = async (orderId: string | undefined): Promise<ApprovalAbout | null> => {
    const [order] = orderId ? await ownOrders(context, request.partyId, [orderId]) : []
    return order ? { record: { type: 'SalesOrder', id: order.id, label: order.number }, companyId: order.companyId, orderIds: [order.id] } : null
  }
  switch (request.recordType) {
    case 'SalesOrderLine':
      return orderOf((await tx.salesOrderLine.findUnique({ where: { id: request.recordId }, select: { orderId: true } }))?.orderId)
    case 'SalesOrderAmendment':
      return orderOf((await tx.salesOrderAmendment.findUnique({ where: { id: request.recordId }, select: { orderId: true } }))?.orderId)
    case 'PortalOrderRequest':
      return requestAbout(context, request.recordId, request.partyId)
    default:
      return approvalAbout(context, request)
  }
}

/**
 * Next round PR-11b (D3 = A): the customer's own records a notice of its file ask may stand on (as the ask's rule above chose it): its
 * order; or its Draft or Sent order and the order it became (once confirmed the notice names the order). Read by their own rows.
 */
async function fileAskRecords(context: RuleContext, ask: { readonly partyId: string; readonly recordType: string; readonly recordId: string }): Promise<{ readonly type: string; readonly id: string }[]> {
  const ordersOf = async (orderIds: readonly string[]) => (await ownOrders(context, ask.partyId, orderIds)).map((order) => ({ type: 'SalesOrder', id: order.id }))
  if (ask.recordType === 'SalesOrder') return ordersOf([ask.recordId])
  const request = ask.recordType === 'PortalOrderRequest' ? await context.tx.portalOrderRequest.findUnique({ where: { id: ask.recordId }, select: { partyId: true, salesOrderId: true } }) : null
  if (!request || request.partyId !== ask.partyId) return []
  return [{ type: 'PortalOrderRequest', id: ask.recordId }, ...(await ordersOf(request.salesOrderId ? [request.salesOrderId] : []))]
}

/** A Draft or Sent order of the customer — the order it became, once confirmed. */
async function requestAbout(context: RuleContext, requestId: string, partyId: string): Promise<ApprovalAbout | null> {
  const row = await context.tx.portalOrderRequest.findUnique({ where: { id: requestId }, select: { id: true, number: true, companyId: true, partyId: true, salesOrderId: true } })
  if (!row || row.partyId !== partyId) return null
  if (row.salesOrderId) {
    const [order] = await ownOrders(context, partyId, [row.salesOrderId])
    if (order) return { record: { type: 'SalesOrder', id: order.id, label: order.number }, companyId: order.companyId, orderIds: [order.id] }
  }
  return { record: { type: 'PortalOrderRequest', id: row.id, label: row.number ?? '—' }, companyId: row.companyId, orderIds: [] }
}

export const CUSTOMER_ANSWER_RULES: readonly FanOutRule[] = Object.freeze([
  {
    name: 'orders.customerAnswered',
    events: ['approval_request.answered'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const event = approvalAnswered.payload.parse(raw)
      // A kind that never tells here: nothing to read (a sample's round is read below).
      if (answerOfficeNotice({ kind: event.kind, recordType: event.recordType, sampleKind: null, status: event.status }) === null) return []
      const row = await context.tx.approvalRequest.findUnique({ where: { id: event.requestId }, select: { id: true, companyId: true, partyId: true, kind: true, recordType: true, recordId: true, status: true, decidedForPartyById: true, createdById: true } })
      // Still answered so, by the customer (a decision for it, or a reversal, is the office's own act).
      if (!row || row.partyId !== event.partyId || row.kind !== event.kind || row.recordType !== event.recordType || row.recordId !== event.recordId || row.status !== event.status || row.decidedForPartyById !== null) return []
      const round = row.recordType === 'SampleRound' ? await context.tx.sampleRound.findUnique({ where: { id: row.recordId }, select: { kind: true } }) : null
      const notice = answerOfficeNotice({ kind: event.kind, recordType: row.recordType, sampleKind: round?.kind ?? null, status: event.status })
      const customer = notice === null ? null : await customerOf(context, row.partyId)
      const about = customer ? await answerAbout(context, row) : null
      if (notice === null || !customer || !about) return []
      return draftsFor([...(await orderManagersOf(context, about.record.type, about.companyId, customer.id)), ...(await askerWhoReads(context, row.createdById, about.record, about.companyId, customer.id))], about, notice, customer)
    },
  },
  {
    name: 'orders.customerPaid',
    events: ['payment_notice.sent'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const event = orderingPayload<{ noticeId: string; salesOrderId: string; partyId: string }>('payment_notice.sent', raw)
      const row = await context.tx.paymentNotice.findUnique({ where: { id: event.noticeId }, select: { partyId: true, salesOrderId: true, state: true } })
      if (!row || row.partyId !== event.partyId || row.salesOrderId !== event.salesOrderId || row.state !== 'OPEN') return []
      const customer = await customerOf(context, row.partyId)
      const [order] = customer ? await ownOrders(context, customer.id, [row.salesOrderId]) : []
      if (!customer || !order) return []
      const place = { companyId: order.companyId, siteId: null, partyId: customer.id }
      const answers = (reader: Reader): boolean => can(reader.actor, PAYMENTS_RECORD, place) && can(reader.actor, PRICE, place) && mayOnThread(reader.actor, THREADS_READ, 'SalesOrder', place)
      const people: string[] = []
      for (const userId of await context.people()) {
        const reader = await context.reader(userId)
        if (reader && answers(reader)) people.push(userId)
      }
      return draftsFor(people, { record: { type: 'SalesOrder', id: order.id, label: order.number }, companyId: order.companyId }, paidOfficeNotice(), customer)
    },
  },
  {
    name: 'orders.customerSaidYes',
    events: ['quote.accepted'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const event = raw as { readonly quoteId: string; readonly partyId: string }
      const quote = await context.tx.quote.findFirst({ where: { id: event.quoteId, partyId: event.partyId, ...ACCEPTED_WITHOUT_ORDER }, select: { id: true, number: true, companyId: true, partyId: true, customerRef: true } })
      // Held back by nothing: its order is being made in this moment.
      if (!quote || (await orderWaitReason(context.tx, quote)) === 'NOT_MADE') return []
      const customer = await customerOf(context, quote.partyId)
      if (!customer) return []
      const place = { companyId: quote.companyId, siteId: null, partyId: quote.partyId }
      const people: string[] = []
      for (const userId of await orderManagersOf(context, 'Quote', quote.companyId, quote.partyId)) {
        const reader = await context.reader(userId)
        if (reader && can(reader.actor, QUOTES_VIEW, place)) people.push(userId)
      }
      return draftsFor(people, { record: { type: 'Quote', id: quote.id, label: quote.number }, companyId: quote.companyId }, yesWaitsOfficeNotice(), customer)
    },
  },
  {
    name: 'orders.yesWaitsNoMore',
    // The order is made, the quote is cancelled, or somebody put the row on Today away: no order comes of this yes.
    events: ['sales_order.created', 'quote.cancelled', 'attention.resolved'],
    async drafts(): Promise<Draft[]> {
      return []
    },
    async settles(context: RuleContext, raw: unknown): Promise<string[]> {
      const event = raw as { readonly quoteId?: string | null; readonly kind?: string; readonly recordId?: string }
      const away = event.kind === 'QUOTE_ORDER_WAITS'
      const quoteId = away ? event.recordId : event.quoteId
      if (!quoteId || (!away && (await context.tx.quote.findFirst({ where: { id: quoteId, ...ACCEPTED_WITHOUT_ORDER }, select: { id: true } })))) return []
      return (await openNoticesOn(context.tx, { eventTypes: ['quote.accepted'], messageKeys: [YES_WAITS_OFFICE_KEY], recordType: 'Quote', recordIds: [quoteId] })).map((row) => row.id)
    },
  },
  {
    name: 'orders.customerDidTask',
    events: ['partner_task.closed'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const event = taskClosed.payload.parse(raw)
      if (!event.byPartner || event.status !== 'DONE') return []
      const task = await context.tx.partnerTask.findUnique({ where: { id: event.taskId }, select: { partyId: true, companyId: true, kind: true, status: true, sourceKey: true, recordType: true, recordId: true, askedById: true } })
      // Only what an office person asked by hand (its source `Ask:<id>`), still done (the customer may undo it).
      if (!task || task.partyId !== event.partyId || task.status !== 'DONE' || !task.sourceKey.startsWith('Ask:')) return []
      const customer = await customerOf(context, task.partyId)
      const label = customer ? await recordLabelOf(context.tx, task.recordType, task.recordId) : null
      if (!customer || label === null) return []
      const people = [...(await orderManagersOf(context, task.recordType, task.companyId, customer.id)), ...(await askerWhoReads(context, task.askedById, { type: task.recordType, id: task.recordId }, task.companyId, customer.id))]
      return draftsFor(people, { record: { type: task.recordType, id: task.recordId, label }, companyId: task.companyId }, taskDoneOfficeNotice(task.kind), customer)
    },
  },
  {
    name: 'orders.customerAskedFile',
    events: ['customer_file_ask.asked'],
    async drafts(context: RuleContext, raw: unknown): Promise<Draft[]> {
      const event = orderingPayload<{ askId: string; recordType: string; recordId: string; partyId: string; again: boolean }>('customer_file_ask.asked', raw)
      const ask = await context.tx.customerFileAsk.findUnique({ where: { id: event.askId }, select: { partyId: true, recordType: true, recordId: true, answeredAt: true, withdrawnAt: true } })
      if (!ask || ask.partyId !== event.partyId || ask.recordType !== event.recordType || ask.recordId !== event.recordId || ask.answeredAt !== null || ask.withdrawnAt !== null) return []
      const customer = await customerOf(context, ask.partyId)
      if (!customer) return []
      const [order] = ask.recordType === 'SalesOrder' ? await ownOrders(context, customer.id, [ask.recordId]) : []
      const about: Pick<ApprovalAbout, 'record' | 'companyId'> | null = order ? { record: { type: 'SalesOrder', id: order.id, label: order.number }, companyId: order.companyId } : ask.recordType === 'PortalOrderRequest' ? await requestAbout(context, ask.recordId, customer.id) : null
      if (!about) return []
      // PR-11b (D3 = A): the notice names its ask, so the ask's withdrawal settles it (below).
      return draftsFor(await orderManagersOf(context, about.record.type, about.companyId, customer.id), about, fileAskOfficeNotice(event.again), customer).map((draft): Draft => ({ ...draft, params: fileAskNoticeParams(customer.name, event.askId) }))
    },
  },
  // Next round PR-11b (the Owner's answer D3 = A): the customer cancelled its ask for a file — the open notices of THAT ask (first or again)
  // are settled. No line of its own (as before).
  {
    name: 'orders.customerWithdrewFileAsk',
    events: ['customer_file_ask.withdrawn'],
    async drafts(): Promise<Draft[]> {
      return []
    },
    async settles(context: RuleContext, raw: unknown): Promise<string[]> {
      const event = orderingPayload<{ askId: string; recordType: string; recordId: string; partyId: string }>('customer_file_ask.withdrawn', raw)
      const ask = await context.tx.customerFileAsk.findUnique({ where: { id: event.askId }, select: { id: true, partyId: true, recordType: true, recordId: true, withdrawnAt: true } })
      // Still withdrawn, the event's own customer's, on the record it names (an event naming another customer settles nothing).
      if (!ask || ask.partyId !== event.partyId || ask.recordType !== event.recordType || ask.recordId !== event.recordId || ask.withdrawnAt === null) return []
      const settled: string[] = []
      for (const record of await fileAskRecords(context, ask)) {
        const open = await openNoticesOn(context.tx, { eventTypes: ['customer_file_ask.asked'], messageKeys: Object.values(FILE_ASK_OFFICE_KEYS), recordType: record.type, recordIds: [record.id] })
        settled.push(...open.filter((row) => fileAskNoticeSettled(row.params, ask.id)).map((row) => row.id))
      }
      return settled
    },
  },
])

// ---- one act, one bell item: who an act's own notice tells, for the thread's line of the same act (rules/threads.ts) --------------

const ruleNamed = (rules: readonly FanOutRule[], name: string): FanOutRule => rules.find((rule) => rule.name === name)!

/** Who the notice of this answered approval tells (production's, or the one above). */
export async function toldOfAnswer(context: RuleContext, requestId: string): Promise<ReadonlySet<string>> {
  const row = await context.tx.approvalRequest.findUnique({ where: { id: requestId }, select: { id: true, kind: true, recordType: true, recordId: true, partyId: true, status: true } })
  if (!row || !isAnswered(row.status as ApprovalStatus)) return new Set()
  const payload = { requestId: row.id, kind: row.kind as ApprovalKind, recordType: row.recordType, recordId: row.recordId, partyId: row.partyId, status: row.status as ApprovalDecision, via: 'PORTAL' as const, markedUp: false }
  const told = [...(await ruleNamed(BRAND_PRODUCTION_RULES, 'production.customerApprovalAnswered').drafts(context, payload)), ...(await ruleNamed(CUSTOMER_ANSWER_RULES, 'orders.customerAnswered').drafts(context, payload))]
  return new Set(told.map((draft) => draft.userId))
}

/** Who the notice of the customer's ask tells, when the message is the ask itself (OrderChangeRequest.askMessageId); else nobody. */
export async function toldOfAsk(context: RuleContext, messageId: string): Promise<ReadonlySet<string>> {
  const row = await context.tx.orderChangeRequest.findFirst({ where: { askMessageId: messageId }, select: { id: true, orderId: true, partyId: true, kind: true, batchId: true, lines: { select: { id: true } } } })
  if (!row) return new Set()
  const kind = row.kind as OrderRequestKind
  const told = row.batchId
    ? await ruleNamed(BRAND_PRODUCTION_RULES, 'production.customerAskedBatch').drafts(context, { batchId: row.batchId, partyId: row.partyId, kind, count: 1 })
    : await ruleNamed(BRAND_PRODUCTION_RULES, 'production.customerAsked').drafts(context, { requestId: row.id, orderId: row.orderId, partyId: row.partyId, kind, lines: row.lines.length, wholeOrder: kind === 'CANCEL' && row.lines.length === 0 })
  return new Set(told.map((draft) => draft.userId))
}
