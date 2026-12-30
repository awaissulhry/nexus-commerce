import { orderHistory, promiseSaidOf } from '../../../../modules/sales/portal-orders/store'
import { SAMPLE_ROUND_RECORD } from '@nexus/factory-domain/approvals-out/kinds'
import { partnerRecordWords, partnerRefsOf } from '../../tasks/partner-label'
import { isPapersOwnMail, newsOfIssued } from '../../../../modules/invoicing/presses/customer-hears'
import { isOrdersOwnMail } from '../../../../modules/purchasing/portal-orders/own-mail'
import { pricesToldOf } from '../../../../modules/sales/order-price/told'
import { heldGrains } from '@nexus/factory-domain/auth/grains/grains'
import { can } from '@nexus/factory-domain/core/permissions'
import { events as invoicingEvents } from '@nexus/factory-domain/invoicing/events'
import { PORTAL_HOME_VIEW } from '@nexus/factory-domain/portal/tasks/permissions'
import { isTaskFor } from '@nexus/factory-domain/portal/tasks/rules' // owr-s3-asks
import { isLaterAct, leavingStands, orderIsConfirmed } from '@nexus/factory-domain/portal/notifications/undo-wait'
import { events as purchasingEvents } from '@nexus/factory-domain/purchasing/events'
import { events as salesEvents } from '@nexus/factory-domain/sales/events'
import { events as shippingEvents } from '@nexus/factory-domain/shipping/events'
import { events as threadEvents } from '@nexus/factory-domain/threads/events'
import { recordLabelOf } from '../../../threads/labels'
// B-TH-045: a company-less thread is news only for a record the customer opens in its portal.
import { partnerViewOf } from '../../../search/partner/views'
import type { CommandTx } from '../../../../core/command'
import type { PartnerReader } from '../../tasks/people'
import { conversationReaders } from './conversation'
import type { PartnerDraft, PartnerRule, PartnerRuleContext } from './types'
import { events as emailEvents } from '@nexus/factory-domain/email/events' // B-TH-048
// B-TH-068: a project's news to its members only; a member added is told.
import { events as projectEvents } from '@nexus/factory-domain/projects/events'
import { PORTAL_PROJECTS_VIEW } from '@nexus/factory-domain/projects/permissions'
import { portalClaimStateOf, readsPortalClaims } from '@nexus/factory-domain/purchasing/claims/portal'
// th2-backend step 7 (§0.5): a customer's order, quote or request by its own number, never the office's series.
import { customerRefOf, type CustomerNumberKind } from '@nexus/factory-domain/sales/customer-numbers'
import { requestYourNumber } from '../../../../modules/sales/portal-ordering/your-number' // owr-s2-22: a sent request's own number
import { repairSeqOf } from '../../../../modules/sales/repairs-depth/their-number'
// B-CP-071: a draft order's conversation is news for those who keep the party's drafts only.
// owr-s1-2 (S1 THE CHAT, D2 a): a group's message is news only for the group's portal readers (its people, the customer's buyer).

/**
 * News of a partner's records from the W1/W2a modules' own events (B-W2b-167, PLT-148; design portal.frame Notifications,
 * E-mail settings topics "orders confirmed, dates changed, shipped, invoices, claims, documents ready, messages"):
 *
 *   purchase_order.sent         ORDERS    "New purchase order PO-…"            to the supplier's people
 *   sales_order.created         ORDERS    "Your order SO-… is confirmed"       to the customer's people; B-TH-006: an order
 *                                         made waiting for our yes (PENDING_APPROVAL) is "received, waiting for our approval"
 *   sales_order.status_changed  ORDERS    "Your order SO-… is confirmed"       B-TH-006: when a waiting order is let go on
 *                                         (PENDING_APPROVAL → CONFIRMED); "… is waiting for our yes again" when a yes the
 *                                         customer was told is taken back
 *   sales_order.promise_changed DATES     "The delivery date of SO-… changed (by 12 Dec)"
 *   shipment.status_changed     SHIPPED   "A delivery of your order 12 has shipped" (to SHIPPED only; th3b follow-up 5: the
 *                                         customer's own order number, never the office's SH-… series)
 *   invoice.issued              INVOICES  "Invoice FT-… was issued"            only to people whose role sees prices
 *   supplier_claim.sent         CLAIMS    "New claim SC-…"                     to the supplier's people
 *   thread.message_posted       MESSAGES  "New message from <Company> on …"   our OUTBOUND message to the partner, to the
 *                                         people who read the record's shared thread (threads.read); B-TH-045: also on a
 *                                         thread with no company (the account conversation), and a batch is one bell item;
 *                                         B-TH-048: a mail from the thread's composer only when it leaves its undo window
 *                                         (email.status_changed SENT or FAILED), never one taken back
 * Each to the record's party's readers (portal ON, active, roles reaching the record's company) who hold portal.home.view.
 * The portal pages of these records come later (B-W2b-174…): a step that adds a page may narrow its record's rule to the
 * roles that open it.
 */

/** B-TH-045: the most companies of a tenant a company-less thread's news is drafted for (a tenant has a handful). */
const MAX_COMPANIES = 50

const payload = <T>(list: readonly { type: string; payload: { parse(raw: unknown): unknown } }[], type: string, raw: unknown): T => list.find((event) => event.type === type)!.payload.parse(raw) as T

const home = (draft: { companyId: string; partyId: string }) => (reader: PartnerReader) => can(reader.actor, PORTAL_HOME_VIEW, { companyId: draft.companyId, partyId: draft.partyId })
const withPrice = (draft: { companyId: string; partyId: string }) => (reader: PartnerReader) => home(draft)(reader) && heldGrains(reader.actor).has('price')

// ── B-TH-006 ──
/**
 * Whether the order was MADE waiting for our yes (PENDING_APPROVAL). The order's own audit rows say so: the first one that names the
 * wait is its making (`after.status`, nothing before) or the first move out of it (`before.status`: the yes, the credit let go, the
 * measures checked, the cancel). An order made confirmed whose yes was taken back later waits too, but its first such row comes from
 * another status. No row names it: the state it is in.
 */
async function madeWaiting(tx: CommandTx, order: { readonly id: string; readonly status: string }): Promise<boolean> {
  const first = await tx.auditLog.findFirst({
    where: { recordType: 'SalesOrder', recordId: order.id, OR: [{ after: { path: ['status'], equals: 'PENDING_APPROVAL' } }, { before: { path: ['status'], equals: 'PENDING_APPROVAL' } }] },
    orderBy: [{ at: 'asc' }, { id: 'asc' }],
    select: { before: true },
  })
  if (!first) return order.status === 'PENDING_APPROVAL'
  const from = (first.before as { status?: unknown } | null)?.status ?? null
  return from === null || from === 'PENDING_APPROVAL'
}

/**
 * Whether the yes an event tells still stands when its notice is made (12 seconds after the act: portal/notifications/undo-wait): the
 * order is confirmed, and no later yes followed — taken back and given again, the later one tells it, so the customer hears it once.
 */
async function yesStands(tx: CommandTx, order: { readonly id: string; readonly status: string }, event: { readonly occurredAt: string }): Promise<boolean> {
  if (!orderIsConfirmed(order.status)) return false
  const last = await tx.auditLog.findFirst({
    where: { recordType: 'SalesOrder', recordId: order.id, before: { path: ['status'], equals: 'PENDING_APPROVAL' }, after: { path: ['status'], equals: 'CONFIRMED' } },
    orderBy: [{ at: 'desc' }, { id: 'desc' }],
    select: { at: true },
  })
  return !isLaterAct(last?.at ?? null, event)
}

/** Whether the last thing the customer's people heard about this order's yes is that it is confirmed. */
async function toldConfirmed(tx: CommandTx, orderId: string): Promise<boolean> {
  const last = await tx.notification.findFirst({
    where: { recordType: 'SalesOrder', recordId: orderId, messageKey: { in: ['portal.order.confirmed', 'portal.order.waiting_again'] } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { messageKey: true },
  })
  return last?.messageKey === 'portal.order.confirmed'
}
// ── end B-TH-006 ──

// ── th2-backend step 7 (threads plan §0.5): what a customer's notice names — its own number ("#12" on the chip, "your order 12" in
// the sentence through params.yourKind / yourSeq), never SO-…, QT-… or INQ-… — nor RMA-… or CMP-… (the brand wall). A shipment and a request
// to change an order are named by the order they are of. A supplier's or another record keeps its label.
const CUSTOMER_KINDS: Readonly<Record<string, CustomerNumberKind>> = Object.freeze({ SalesOrder: 'ORDER', Quote: 'QUOTE', Inquiry: 'REQUEST', ReturnAuthorisation: 'RETURN', Complaint: 'COMPLAINT', Shipment: 'ORDER', OrderChangeRequest: 'ORDER' })

/** The confirmed news with what it says about the price (never an amount): the customer who read none hears that it is there now, or still comes. */
async function confirmedNamed(tx: CommandTx, order: Parameters<typeof orderNamed>[0]) {
  const named = orderNamed(order)
  // The order of a return (a replacement, another size) is free: it says its return, not a price.
  const madeFor = await tx.returnAuthorisation.findFirst({ where: { replacementOrderId: order.id }, select: { customerSeq: true } })
  if (madeFor?.customerSeq) return { ...named, params: { ...named.params, forReturn: madeFor.customerSeq } }
  const prices = await pricesToldOf(tx, order.id)
  return { ...named, params: { ...named.params, ...(prices ? { prices } : {}) } }
}

/** The customer's own number of an order (the chip and the sentence's params). */
export function orderNamed(order: { readonly id: string; readonly customerSeq: number | null }) {
  return { record: { type: 'SalesOrder', id: order.id, label: customerRefOf('ORDER', order.customerSeq) ?? '—' }, params: { yourKind: 'ORDER', yourSeq: order.customerSeq } }
}

/** A record of a customer by its own number (CUSTOMER_KINDS), read in the fan-out's scope; null: not one of those. */
async function customerNamed(tx: CommandTx, recordType: string, recordId: string): Promise<{ label: string; params: Record<string, string | number | null> } | null> {
  if (recordType === 'RepairOrder') {
    const repair = await tx.repairOrder.findUnique({ where: { id: recordId }, select: { id: true, companyId: true, partyId: true } })
    const seq = repair && (await repairSeqOf(tx, repair))
    return { label: customerRefOf('REPAIR', seq) ?? '—', params: { yourKind: 'REPAIR', yourSeq: seq } }
  }
  const kind = CUSTOMER_KINDS[recordType]
  if (!kind) return null
  const row =
    recordType === 'SalesOrder'
      ? await tx.salesOrder.findUnique({ where: { id: recordId }, select: { customerSeq: true } })
      : recordType === 'Quote'
        ? await tx.quote.findUnique({ where: { id: recordId }, select: { customerSeq: true } })
        : recordType === 'ReturnAuthorisation'
          ? await tx.returnAuthorisation.findUnique({ where: { id: recordId }, select: { customerSeq: true } })
          : recordType === 'Complaint'
            ? await tx.complaint.findUnique({ where: { id: recordId }, select: { customerSeq: true } })
            : recordType === 'Shipment'
              ? (await tx.shipment.findUnique({ where: { id: recordId }, select: { salesOrder: { select: { customerSeq: true } } } }))?.salesOrder
              : recordType === 'OrderChangeRequest'
                ? (await tx.orderChangeRequest.findUnique({ where: { id: recordId }, select: { order: { select: { customerSeq: true } } } }))?.order
                : await tx.inquiry.findUnique({ where: { id: recordId }, select: { customerSeq: true } })
  return { label: customerRefOf(kind, row?.customerSeq ?? null) ?? '—', params: { yourKind: kind, yourSeq: row?.customerSeq ?? null } }
}
// ── end th2-backend step 7 ──

function draft(input: Omit<PartnerDraft, 'forReader'>, forReader: (draft: { companyId: string; partyId: string }) => (reader: PartnerReader) => boolean = home): PartnerDraft {
  return { ...input, forReader: forReader(input) }
}

const PART_TOLD = { partyId: true, companyId: true, shipmentId: true, carrierName: true, sentAt: true, takenBackAt: true, packageLines: { select: { id: true }, take: 1 }, shipment: { select: { salesOrder: { select: { id: true, customerSeq: true } } } } } as const

export const RECORD_RULES: readonly PartnerRule[] = Object.freeze([
  {
    name: 'portalNews.purchaseOrderSent',
    events: ['purchase_order.sent'],
    async drafts(context, raw) {
      const event = payload<{ purchaseOrderId: string; number: string; revision: number; goodsAreHere?: boolean }>(purchasingEvents, 'purchase_order.sent', raw)
      // Written afterwards for goods that lie here: a "new order" would bring them a second time.
      if (event.goodsAreHere) return []
      const order = await context.tx.purchaseOrder.findUnique({ where: { id: event.purchaseOrderId }, select: { id: true, number: true, companyId: true, partyId: true } })
      if (!order) return []
      // Whoever may confirm it has the request ("<Company> asks you: confirm the order", ./tasks): one order, one notice. The others who read orders hear of it.
      const ask = await context.tx.partnerTask.findFirst({ where: { recordType: 'PurchaseOrder', recordId: order.id, partyId: order.partyId, kind: 'CONFIRM_PO', status: 'OPEN' }, select: { kind: true, companyId: true, partyId: true, sourceKey: true } })
      const news = draft({ partyId: order.partyId, companyId: order.companyId, record: { type: 'PurchaseOrder', id: order.id, label: order.number }, messageKey: 'portal.order.sent', params: { revision: event.revision }, anchor: null })
      return [{ ...news, forReader: (reader: PartnerReader) => news.forReader(reader) && (ask === null || !isTaskFor(reader.actor, ask)) }]
    },
  },
  {
    name: 'portalNews.salesOrderConfirmed',
    events: ['sales_order.created'],
    async drafts(context, raw) {
      const event = payload<{ orderId: string }>(salesEvents, 'sales_order.created', raw)
      const order = await context.tx.salesOrder.findUnique({ where: { id: event.orderId }, select: { id: true, number: true, companyId: true, partyId: true, status: true, customerSeq: true } })
      if (!order) return []
      // ── B-TH-006 (L2-G06): "confirmed" only for an order made confirmed. One made waiting for our yes is received; its
      // confirmed news follows the yes (the rule below). Decided by how the order was MADE, not by its state when the worker
      // reads it: a yes given before this event is handled sends the confirmed news once, from its own event.
      if (await madeWaiting(context.tx, order)) {
        if (order.status === 'CANCELLED') return []
        return [draft({ partyId: order.partyId, companyId: order.companyId, ...orderNamed(order), messageKey: 'portal.order.received', anchor: null })]
      }
      // ── end B-TH-006 ──
      // Made confirmed, and the yes was taken back (or the order cancelled) before this notice was made: nothing is told.
      if (!(await yesStands(context.tx, order, context.event))) return []
      return [draft({ partyId: order.partyId, companyId: order.companyId, ...(await confirmedNamed(context.tx, order)), messageKey: 'portal.order.confirmed', anchor: null })]
    },
  },
  // ── B-TH-006 (L2-G06): the yes on a waiting order (credit, a SALES_ORDER rule, measures checked) is the confirmed news. ──
  {
    name: 'portalNews.salesOrderApproved',
    events: ['sales_order.status_changed'],
    async drafts(context, raw) {
      const event = payload<{ orderId: string; from: string; to: string }>(salesEvents, 'sales_order.status_changed', raw)
      if (event.from !== 'PENDING_APPROVAL' || event.to !== 'CONFIRMED') return []
      // The party from the record, never from the event (W06).
      const order = await context.tx.salesOrder.findUnique({ where: { id: event.orderId }, select: { id: true, number: true, companyId: true, partyId: true, status: true, customerSeq: true } })
      if (!order || !(await yesStands(context.tx, order, context.event))) return []
      return [draft({ partyId: order.partyId, companyId: order.companyId, ...(await confirmedNamed(context.tx, order)), messageKey: 'portal.order.confirmed', anchor: null })]
    },
  },
  // ── end B-TH-006 ──
  // The yes taken back later (CONFIRMED → PENDING_APPROVAL): told only to a customer who was told it is confirmed, and only while the
  // order still waits. Taken back before the "confirmed" was made, the customer heard neither.
  {
    name: 'portalNews.salesOrderWaitingAgain',
    events: ['sales_order.status_changed'],
    async drafts(context, raw) {
      const event = payload<{ orderId: string; from: string; to: string }>(salesEvents, 'sales_order.status_changed', raw)
      if (event.from === 'PENDING_APPROVAL' || event.to !== 'PENDING_APPROVAL') return []
      const order = await context.tx.salesOrder.findUnique({ where: { id: event.orderId }, select: { id: true, companyId: true, partyId: true, status: true, customerSeq: true } })
      if (!order || order.status !== 'PENDING_APPROVAL' || !(await toldConfirmed(context.tx, order.id))) return []
      return [draft({ partyId: order.partyId, companyId: order.companyId, ...orderNamed(order), messageKey: 'portal.order.waiting_again', anchor: null })]
    },
  },
  // A cancel the customer had asked for and was told of, taken back: the order goes on. A cancel nobody of the customer was told of says nothing.
  {
    name: 'portalNews.salesOrderGoesOn',
    events: ['sales_order.status_changed'],
    async drafts(context, raw) {
      const event = payload<{ orderId: string; from: string; to: string }>(salesEvents, 'sales_order.status_changed', raw)
      if (event.from !== 'CANCELLED') return []
      const order = await context.tx.salesOrder.findUnique({ where: { id: event.orderId }, select: { id: true, companyId: true, partyId: true, status: true, customerSeq: true } })
      if (!order || order.status === 'CANCELLED') return []
      const last = await context.tx.notification.findFirst({ where: { recordType: 'SalesOrder', recordId: order.id, messageKey: { in: ['portal.order.cancel_accepted', 'portal.order.goes_on'] } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { messageKey: true } })
      return last?.messageKey === 'portal.order.cancel_accepted' ? [draft({ partyId: order.partyId, companyId: order.companyId, ...orderNamed(order), messageKey: 'portal.order.goes_on', anchor: null })] : []
    },
  },
  {
    name: 'portalNews.promiseChanged',
    events: ['sales_order.promise_changed'],
    async drafts(context, raw) {
      const event = payload<{ orderId: string; promiseDate: string }>(salesEvents, 'sales_order.promise_changed', raw)
      const order = await context.tx.salesOrder.findUnique({ where: { id: event.orderId }, select: { id: true, number: true, status: true, promiseDate: true, originalPromiseDate: true, companyId: true, partyId: true, customerSeq: true } })
      // Only the change of a day they had been told: none before our yes, also when this is read after it.
      if (!order || !promiseSaidOf(order, await orderHistory(context.tx, order.id)).moves.some((move) => move.to === event.promiseDate)) return []
      // The new date at noon Rome time: the sentence's "(by 12 Dec)" is a day.
      const named = orderNamed(order)
      return [draft({ partyId: order.partyId, companyId: order.companyId, record: named.record, messageKey: 'portal.order.dates_changed', params: { ...named.params, dueAt: `${event.promiseDate}T11:00:00.000Z` }, anchor: null })]
    },
  },
  {
    name: 'portalNews.shipped',
    events: ['shipment.status_changed'],
    async drafts(context, raw) {
      const event = payload<{ shipmentId: string; from: string; to: string }>(shippingEvents, 'shipment.status_changed', raw)
      if (event.to !== 'SHIPPED') return []
      // owr-ov-dundo (BLOCKS D47): a delivery or a return undone is no news of shipping.
      if (event.from === 'DELIVERED' || event.from === 'RETURNED') return []
      // ── th3b follow-up 5 (threads plan §0.5, counts do not leak): the customer reads its own order's number ("A delivery of your
      // order 12 has shipped", chip "#12"), never the office's shipment series (SH-…); the link stays the shipment's.
      // B-OP-044 (order page N6): fine as the first order — the fan-out makes ONE notice per person per event, so a shared
      // shipment's notice names the order it was made for (its own customer's), like the tracking link (R-18).
      const shipment = await context.tx.shipment.findUnique({ where: { id: event.shipmentId }, select: { id: true, companyId: true, partyId: true, status: true, shippedAt: true, packageId: true, salesOrder: { select: { id: true, customerSeq: true } } } })
      // A shipment of a package is told as that package (packages.ts): one notice, never both.
      if (shipment?.packageId) return []
      // Taken back since (packed again): it did not leave. Left again since: its own event tells it.
      if (!shipment || !leavingStands(shipment, context.event)) return []
      const named = orderNamed(shipment.salesOrder)
      return [draft({ partyId: shipment.partyId, companyId: shipment.companyId, record: { type: 'Shipment', id: shipment.id, label: named.record.label }, messageKey: 'portal.shipment.shipped', params: named.params, anchor: null })]
      // ── end th3b follow-up 5
    },
  },
  {
    // It was marked as left and is here still: who was told "shipped" hears it. A leaving undone before it was told says nothing at all.
    name: 'portalNews.notLeft',
    events: ['shipment.status_changed'],
    async drafts(context, raw) {
      const event = payload<{ shipmentId: string; from: string; to: string }>(shippingEvents, 'shipment.status_changed', raw)
      if (event.from !== 'SHIPPED' || event.to !== 'PACKED') return []
      const shipment = await context.tx.shipment.findUnique({ where: { id: event.shipmentId }, select: { id: true, companyId: true, partyId: true, status: true, shippedAt: true, packageId: true, salesOrder: { select: { id: true, customerSeq: true } } } })
      if (!shipment || shipment.packageId || shipment.shippedAt !== null) return []
      const last = await context.tx.notification.findFirst({ where: { recordType: 'Shipment', recordId: shipment.id, partyId: { not: null }, messageKey: { in: ['portal.shipment.shipped', 'portal.shipment.not_left'] } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { messageKey: true } })
      if (last?.messageKey !== 'portal.shipment.shipped') return []
      const named = orderNamed(shipment.salesOrder)
      return [draft({ partyId: shipment.partyId, companyId: shipment.companyId, record: { type: 'Shipment', id: shipment.id, label: named.record.label }, messageKey: 'portal.shipment.not_left', params: named.params, anchor: null })]
    },
  },
  {
    // Some pieces left our warehouse on their own; one taken back inside the Undo's seconds is never told.
    name: 'portalNews.partSent',
    events: ['shipment.part_sent'],
    async drafts(context, raw) {
      const event = payload<{ partId: string }>(shippingEvents, 'shipment.part_sent', raw)
      const part = await context.tx.shipmentWarehousePart.findUnique({ where: { id: event.partId }, select: PART_TOLD })
      // Pieces a package asked for: the package is told instead (packages.ts).
      if (!part || part.takenBackAt !== null || part.packageLines.length > 0) return []
      const named = orderNamed(part.shipment.salesOrder)
      return [draft({ partyId: part.partyId, companyId: part.companyId, record: { type: 'Shipment', id: part.shipmentId, label: named.record.label }, messageKey: 'portal.shipment.part_sent', params: { ...named.params, carrier: part.carrierName }, anchor: null })]
    },
  },
  {
    // Marked too early: only for who was told that pieces left, and once.
    name: 'portalNews.partNotSent',
    events: ['shipment.part_taken_back'],
    async drafts(context, raw) {
      const event = payload<{ partId: string; packageId?: string | null }>(shippingEvents, 'shipment.part_taken_back', raw)
      const part = event.packageId ? null : await context.tx.shipmentWarehousePart.findUnique({ where: { id: event.partId }, select: PART_TOLD })
      if (!part) return []
      const told = await context.tx.notification.findFirst({ where: { recordType: 'Shipment', recordId: part.shipmentId, partyId: { not: null }, messageKey: 'portal.shipment.part_sent', createdAt: { gte: part.sentAt } }, select: { id: true } })
      if (!told) return []
      const named = orderNamed(part.shipment.salesOrder)
      return [draft({ partyId: part.partyId, companyId: part.companyId, record: { type: 'Shipment', id: part.shipmentId, label: named.record.label }, messageKey: 'portal.shipment.part_not_sent', params: named.params, anchor: null })]
    },
  },
  {
    name: 'portalNews.invoiceIssued',
    events: ['invoice.issued'],
    async drafts(context, raw) {
      const event = payload<{ invoiceId: string; number: string; partyId: string }>(invoicingEvents, 'invoice.issued', raw)
      const news = await newsOfIssued(context.tx, event.invoiceId)
      if (!news) return []
      const told = (params: PartnerDraft['params']) => draft({ partyId: news.partyId, companyId: news.companyId, record: { type: 'Invoice', id: event.invoiceId, label: event.number }, messageKey: news.messageKey, params, anchor: null }, withPrice)
      if (news.params.toPay !== true) return [told(news.params)]
      // "Please pay it" only for whom Home asks the same; who reads the invoice and may not pay it is told, and asked for nothing.
      const asked = told(news.params)
      const pays = (reader: PartnerReader) => isTaskFor(reader.actor, { kind: 'PAY_INVOICE', companyId: news.companyId, partyId: news.partyId })
      return [{ ...asked, forReader: (reader: PartnerReader) => asked.forReader(reader) && pays(reader) }, told({ ...news.params, pays: false })]
    },
  },
  {
    name: 'portalNews.claimSent',
    events: ['supplier_claim.sent'],
    async drafts(context, raw) {
      const event = payload<{ supplierClaimId: string }>(purchasingEvents, 'supplier_claim.sent', raw)
      const claim = await context.tx.supplierClaim.findUnique({ where: { id: event.supplierClaimId }, select: { id: true, number: true, companyId: true, partyId: true } })
      if (!claim) return []
      // Whoever may answer it has the request ("<Company> asks you: answer our claim", ./tasks): one claim, one bell item. The others who read orders hear of it.
      const ask = await context.tx.partnerTask.findFirst({ where: { recordType: 'SupplierClaim', recordId: claim.id, partyId: claim.partyId, kind: 'ANSWER_MESSAGE', status: 'OPEN' }, select: { kind: true, companyId: true, partyId: true, sourceKey: true } })
      const news = draft({ partyId: claim.partyId, companyId: claim.companyId, record: { type: 'SupplierClaim', id: claim.id, label: claim.number }, messageKey: 'portal.claim.sent', params: {}, anchor: null })
      return [{ ...news, forReader: (reader: PartnerReader) => news.forReader(reader) && readsClaims(reader, claim) && (ask === null || !isTaskFor(reader.actor, ask)) }]
    },
  },
  {
    name: 'portalNews.messagePosted',
    events: ['thread.message_posted'],
    async drafts(context, raw) {
      const event = payload<{ threadId: string; messageId: string; recordType: string; recordId: string; direction: string; audience: string; batchId?: string }>(threadEvents, 'thread.message_posted', raw)
      if (event.direction !== 'OUTBOUND' || event.audience !== 'PARTNER') return []
      // B-TH-048: a mail that waits in its undo window is news only once it leaves (portalNews.mailLeft): never one taken back.
      if (await windowedMail(context.tx, event.messageId)) return []
      return messageDrafts(context, event)
    },
  },
  // The reader's own message that could not go when its ten seconds were over: told to its writer alone, never to a colleague.
  {
    name: 'portalNews.messageNotSent',
    events: ['thread.message_not_sent'],
    async drafts(context, raw) {
      const { waitId } = payload<{ waitId: string }>(threadEvents, 'thread.message_not_sent', raw)
      const row = await context.tx.chatWait.findUnique({ where: { id: waitId }, select: { state: true, fromPortal: true, authorId: true, companyId: true, portalCompanyId: true, partyId: true, recordType: true, recordId: true } })
      if (!row?.fromPortal || row.state !== 'FAILED') return []
      const drafts = await chatDrafts(context, { companyId: row.companyId, partyId: row.partyId, recordType: row.recordType, recordId: row.recordId }, { messageKey: 'portal.message.not_sent', anchor: 'messages', batchId: null, messageId: null })
      return drafts.filter((one) => one.companyId === row.portalCompanyId).map((one) => ({ ...one, forReader: (reader: PartnerReader) => reader.personId === row.authorId && one.forReader(reader) }))
    },
  },
  // ── B-TH-048 (undo send, threads plan TH-3): the news of our mail from a thread's composer comes when it leaves its 10 seconds
  // (sent, or failed: its message is no longer held, so the customer reads it in its portal); a mail taken back never tells anyone.
  {
    name: 'portalNews.mailLeft',
    events: ['email.status_changed'],
    async drafts(context, raw) {
      const event = payload<{ outboundId: string; status: string }>(emailEvents, 'email.status_changed', raw)
      if (event.status !== 'SENT' && event.status !== 'FAILED') return []
      const mail = await context.tx.emailOutbound.findUnique({ where: { id: event.outboundId }, select: { threadId: true, messageId: true, sendAfter: true } })
      if (!mail?.threadId || !mail.messageId || mail.sendAfter === null) return []
      const message = await context.tx.message.findUnique({ where: { id: mail.messageId }, select: { direction: true, audience: true, held: true } })
      if (!message || message.direction !== 'OUTBOUND' || message.audience !== 'PARTNER' || message.held) return []
      return messageDrafts(context, { threadId: mail.threadId, messageId: mail.messageId })
    },
  },
  // ── end B-TH-048
  // ── B-TH-068 (PROJ.members-F04, F07): a portal person the office added to a project of their company is told so, in their portal
  // and by their mail setting — that person only (never their colleagues: a project is per member).
  {
    name: 'portalNews.projectAdded',
    events: ['project.person_added'],
    async drafts(context, raw) {
      const event = payload<{ projectId: string; userId: string; outside: boolean }>(projectEvents, 'project.person_added', raw)
      if (!event.outside) return []
      const project = await context.tx.project.findUnique({ where: { id: event.projectId }, select: { id: true, companyId: true, partyId: true, name: true, status: true } })
      if (!project?.partyId || project.status === 'CLOSED') return []
      const scope = { companyId: project.companyId, partyId: project.partyId }
      return [
        draft(
          // fix-portal-numbers-1 (B-TH-303, as B-TH-253's Messages card): the project by its name, never the office's project series.
          { partyId: project.partyId, companyId: project.companyId, record: { type: 'Project', id: project.id, label: project.name }, messageKey: 'portal.project.added', params: {}, anchor: null },
          (target) => (reader) => home(target)(reader) && reader.personId === event.userId && can(reader.actor, PORTAL_PROJECTS_VIEW, scope),
        ),
      ]
    },
  },
  // ── end B-TH-068
])

// ── B-TH-048: the mail of a message that waited in an undo window (sendAfter), if any.
async function windowedMail(tx: CommandTx, messageId: string): Promise<boolean> {
  return (await tx.emailOutbound.findFirst({ where: { messageId, sendAfter: { not: null } }, select: { id: true } })) !== null
}

/** The news of our OUTBOUND shared message to the thread's party (portalNews.messagePosted; B-TH-048's portalNews.mailLeft). */
/** Whoever opens our claims in the portal. */
const readsClaims = (reader: PartnerReader, claim: { readonly companyId: string; readonly partyId: string }): boolean => readsPortalClaims(reader.actor, { companyId: claim.companyId, partyId: claim.partyId })

async function messageDrafts(context: PartnerRuleContext, event: { readonly threadId: string; readonly messageId: string; readonly batchId?: string }): Promise<readonly PartnerDraft[]> {
  const thread = await context.tx.thread.findUnique({ where: { id: event.threadId }, select: { companyId: true, partyId: true, recordType: true, recordId: true } })
  if (!thread?.partyId) return []
  // Deleted for everyone before it was told (an Undo, or a delete while the notice waited): there is nothing to tell.
  if (await context.tx.messageErasure.findFirst({ where: { messageId: event.messageId }, select: { id: true } })) return []
  // The mail an invoice or a credit note went out with is the paper itself: its own news tells it (invoiceIssued), never a "new message" beside.
  if (thread.recordType === 'Invoice' && (await isPapersOwnMail(context.tx, thread.recordId, event.messageId))) return []
  // The mail an order went out with is the order itself: the request to confirm it tells it.
  if (thread.recordType === 'PurchaseOrder' && (await isOrdersOwnMail(context.tx, thread.recordId, event.messageId))) return []
  // What our system mailed by itself (a parcel's page and its papers) stands in the chat for everybody to read, and is no new word to anybody: the parcel's
  // own news tells it.
  const message = await context.tx.message.findUnique({ where: { id: event.messageId }, select: { channel: true, authorKind: true } })
  if (message?.channel === 'EMAIL' && message.authorKind === 'SYSTEM') return []
  // A batch of ours (one answer to several records of the customer) is one bell item.
  return chatDrafts(context, thread, { messageKey: 'portal.message.posted', anchor: `message:${event.messageId}`, batchId: event.batchId ?? null, messageId: event.messageId })
}

/** News of one chat of a customer for the people of theirs who read that chat: which record it names, and the walls of its kind. */
async function chatDrafts(
  context: PartnerRuleContext,
  thread: { readonly companyId: string | null; readonly partyId: string | null; readonly recordType: string; readonly recordId: string },
  news: { readonly messageKey: 'portal.message.posted' | 'portal.message.not_sent'; readonly anchor: string; readonly batchId: string | null; readonly messageId: string | null },
): Promise<readonly PartnerDraft[]> {
  if (!thread.partyId) return []
  const partyId = thread.partyId
  // th2-backend step 7: a customer's order, quote or request by its own number; any other record by its label.
  const named = await customerNamed(context.tx, thread.recordType, thread.recordId)
  // ---- B-CP-071 (customer page plan D10): a draft order's conversation (it has one from its first save) is news only for the party's
  // people who keep its drafts — the partner view opens it to them alone; a draft has no number: its label is the customer's own PO.
  const draftOf = thread.recordType === 'PortalOrderRequest' ? await context.tx.portalOrderRequest.findUnique({ where: { id: thread.recordId }, select: { status: true, customerRef: true, customerSeq: true /* owr-s2-22 */, salesOrder: { select: { customerSeq: true } } } }) : null
  // owr-s2-9c (the portal series wall; owr-s2-9b finding): EVERY catalogue order, not only a draft, is named for the customer by its own
  // words — the order it became ("#12"), else its PO — never the office's RQ- number (recordLabelOf's, the office's label).
  // owr-s2-22: a SENT one by its own number first ("#7", the ONE rule requestYourNumber); a draft none (D7), its PO.
  const draftLabel = draftOf ? (customerRefOf('ORDER', requestYourNumber(draftOf, draftOf.salesOrder?.customerSeq ?? null)?.seq) ?? draftOf.customerRef ?? '—') : null
  // ---- end B-CP-071
  // A sample round by the order it is for and its own words ("#2 · Pre-production · round 1"), never the factory's number of it.
  const sample = thread.recordType === SAMPLE_ROUND_RECORD ? partnerRecordWords(await partnerRefsOf(context.tx, partyId, [{ type: SAMPLE_ROUND_RECORD, id: thread.recordId }], []), { type: SAMPLE_ROUND_RECORD, id: thread.recordId }, { it: 'Campione', en: 'Sample' }) : null
  // A project by the name they gave it with us, as its page does: never by our number of it.
  const project = thread.recordType === 'Project' ? (await context.tx.project.findUnique({ where: { id: thread.recordId }, select: { name: true } }))?.name : null
  const label = named?.label ?? sample?.en ?? draftLabel ?? project ?? (await recordLabelOf(context.tx, thread.recordType, thread.recordId)) ?? thread.recordType
  // ── B-TH-045 (threads plan TH-3, thread-G04): a thread with no company — the account conversation of a customer every company
  // serves (its Party record is tenant-wide) — tells the party's people too: one draft per company whose portal they may use (the
  // fan-out tells each person once, under the first). The party is the thread's, never the event's (W06).
  // Only a record the customer opens in its portal (its partner view: the account itself): a company-less thread of a record with
  // no portal page (a rider's measurements: data about one person's body, which the portal has no right for) stays news for the office
  // alone; what the office writes to the customer there goes by e-mail, to a person it chooses (factory-domain portal/records).
  if (!thread.companyId && !partnerViewOf(thread.recordType)) return []
  if (thread.recordType === 'SupplierClaim') {
    // A draft or a cancelled claim does not exist for the supplier (factory-domain purchasing/claims/portal): what we write on it opens nothing there.
    const claim = await context.tx.supplierClaim.findUnique({ where: { id: thread.recordId }, select: { status: true } })
    if (!claim || portalClaimStateOf(claim.status) === null) return []
    // The mail a claim went out with is the claim itself: its own news and its request tell it (claimSent, modules/purchasing/claims/tasks), never a "new message" beside.
    if (news.messageId !== null && (await context.tx.partnerTask.findFirst({ where: { recordType: 'SupplierClaim', recordId: thread.recordId, sourceKey: { endsWith: `:${news.messageId}` } }, select: { id: true } }))) return []
  }
  const companies = thread.companyId ? [thread.companyId] : (await context.tx.company.findMany({ orderBy: { id: 'asc' }, take: MAX_COMPANIES, select: { id: true } })).map((row) => row.id)
  // Who of the party reads it: the walls of the record's kind (./conversation.ts); a chat group that is gone tells nobody.
  const reads = await conversationReaders(context.tx, thread, partyId)
  if (reads === null) return []
  // owr-s3-asks (N14 item 3): a question from the floor is a request of its own ("<Company> asks you: …", ./tasks.ts): whoever that
  // request tells is not told again as a new message — one question, one bell item.
  const floorAsk = thread.recordType === 'SalesOrder' && news.messageId !== null ? await context.tx.partnerTask.findFirst({ where: { recordType: 'SalesOrder', recordId: thread.recordId, partyId, kind: 'ANSWER_MESSAGE', sourceKey: { startsWith: 'FloorAsk:', endsWith: `:${news.messageId}` } }, select: { kind: true, companyId: true, partyId: true, sourceKey: true } }) : null
  return companies.map((companyId) => ({
    partyId,
    companyId,
    record: { type: thread.recordType, id: thread.recordId, label },
    ...(sample ? { labels: sample } : {}),
    messageKey: news.messageKey,
    params: named?.params ?? {},
    anchor: news.anchor,
    batchId: news.batchId,
    forReader: (reader: PartnerReader) => reads(reader, companyId) && (floorAsk === null || !isTaskFor(reader.actor, floorAsk)), // owr-s3-asks
  }))
  // ── end B-TH-045
}

