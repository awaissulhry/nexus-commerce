import { can, type Actor, type Permission } from '../../core/permissions'
import type { EventCatalogue } from '../../events/catalogue'
import { isMoneyField } from '../../events/define'
import type { LiveMessage, LiveView } from '../../events/envelope'
import { PORTAL_HOME_VIEW } from '../tasks/permissions'
// B-W2b-176: the workshop's jobs.
import { PORTAL_JOBS_VIEW } from '../../purchasing/portal-jobs/permissions'
// B-W2b-182: the supplier's ship notices.
import { PORTAL_CLAIM_READS } from '../../purchasing/claims/portal'
import { PORTAL_SHIP_NOTICES_VIEW } from '../../purchasing/ship-notices/permissions'
import { PORTAL_SUPPLIER_DOCUMENTS_VIEW, PORTAL_SUPPLIER_PROFILE_VIEW } from '../../purchasing/portal-profile/permissions'
// B-W2b-196: the customer's Account page (its colleagues, its delivery addresses).
import { PORTAL_COLLEAGUES_VIEW } from '../../auth/partners/permissions'
import { PORTAL_ADDRESSES_VIEW, PORTAL_ORDER_DRAFTS_EDIT } from '../../sales/portal-ordering/permissions'
// B-TH-011: a customer's requests (its list, tiles and request page update).
import { PORTAL_PAYMENTS_NOTIFY /* owr-s3-asks */, PORTAL_SALES_ORDERS_VIEW } from '../../sales/portal-orders/permissions'
// B-PR-16: the customer's own production (stage, health, urgency, hold).
import { PORTAL_PRODUCTION_VIEW } from '../../production-brand/permissions'

/**
 * The partner's live channel (B-W2b-167; design portal.frame live "One live channel per partner session, scoped to the
 * party: badges, the task list, record status and promise dates, thread messages"), the pure part. The office's live rule
 * (events/live.ts liveViewFor) says nothing to a partner; an event reaches a partner session only when it is listed here:
 *
 *   permission   the partner permission the viewer needs (can() over the event's company and the viewer's party)
 *   party        the payload field (copied into the live message by the event's own live rule) that names the party: the
 *                message reaches only that party's sessions; an event without it reaches no partner. B-SA-055 `partyFrom:
 *                'payload'`: a party the office rule keeps out of its fields is the message's server-side parties instead
 *                (exactly one, the viewer's; never sent)
 *   fields       what of the message's fields the partner receives (never a money field, never more than the event's live
 *                rule copied)
 *
 * A portal step that shows its records live adds its events here (one entry each; a merge point): e.g. a promise date
 * changed, a shipment shipped, a message posted in a shared thread, each with the party in its live fields.
 */

export interface PartnerLiveRule {
  readonly permission: Permission
  /** Rights that open the record as well as `permission` does: any one of them is enough. */
  readonly or?: readonly Permission[]
  readonly party: string
  readonly fields: readonly string[]
  // ---- B-SA-055 (review BW-7: party ids never reach an office browser): where the party is read. 'fields' (left out): the live
  // fields — the event's own live rule copies `party` into them. 'payload': the event's office live rule keeps its party out of
  // its fields, so `party` names the PAYLOAD key, and the message's server-side parties (events/live.ts liveMessageFor's
  // `partyIds`, from the payload's party keys; never sent to any screen) must be exactly that one party: the viewer's.
  readonly partyFrom?: 'fields' | 'payload'
  // ---- end B-SA-055
  // ---- N16 (owner round 2026-12-17, step by hand, D1): a live field that must be `true` for the message to reach a partner at all
  // (a step set by hand reaches the customer only when the office showed it); left out: always.
  readonly onlyWhen?: string
}

const tasks = (fields: readonly string[]): PartnerLiveRule => ({ permission: PORTAL_HOME_VIEW, party: 'partyId', fields: ['taskId', 'partyId', 'kind', ...fields] })

export const PARTNER_LIVE_EVENTS: Readonly<Record<string, PartnerLiveRule>> = Object.freeze({
  // B-TH-011 (W07): a request came in, changed or ended; the live message names its party (B-TH-015), never who in the office
  // took it or why it was declined: the request's id, number and state code only.
  ...Object.fromEntries(['inquiry.received', 'inquiry.changed', 'inquiry.closed'].map((event) => [event, { permission: PORTAL_SALES_ORDERS_VIEW, party: 'partyId', fields: ['inquiryId', 'number', 'status', 'partyId'] }])),
  // B-W2b-167: the task list and the badges; the bell.
  'partner_task.opened': tasks(['recordType', 'recordId']),
  'partner_task.closed': tasks(['status']),
  'partner_task.reopened': tasks([]),
  'partner_task.due_moved': tasks([]),
  // B-W2b-F14: taken, handed to a colleague or back to everyone (the "Mine" filter reads again).
  'partner_task.assigned': tasks(['assigned']),
  // An answer that waited its seconds and could not be given: the page reads what waits again at once (the bell says why).
  'approval_request.answer_not_taken': { permission: PORTAL_HOME_VIEW, party: 'partyId', fields: ['requestId', 'partyId'] },
  'partner_notification.created': { permission: PORTAL_HOME_VIEW, party: 'partyId', fields: ['partyId', 'count'] },
  // B-W2b-176: a workshop's jobs (its answer, our answer to a proposed date, the kit, progress, send-backs): the cards update.
  ...Object.fromEntries(
    ['job_sent', 'job_answered', 'date_decided', 'kit_checked', 'progress_reported', 'return_announced', 'return_cancelled'].map((event) => [
      `subcontract_order.${event}`,
      { permission: PORTAL_JOBS_VIEW, party: 'partyId', fields: ['subcontractOrderId', 'number', 'status', 'partyId'] },
    ]),
  ),
  // B-W2b-182: a supplier's ship notices (sent, changed, cancelled, received by our warehouse, reopened): its list updates.
  ...Object.fromEntries(
    ['sent', 'changed', 'cancelled', 'received', 'reopened'].map((event) => [`ship_notice.${event}`, { permission: PORTAL_SHIP_NOTICES_VIEW, party: 'partyId', fields: ['shipNoticeId', 'number', 'purchaseOrderId', 'status', 'partyId'] }]),
  ),
  // Our claim on the supplier, while its page is open: we closed it, or the goods went back. The claim's id only (never how it was settled), the
  // party from the payload; whoever opens claims there (purchasing/claims/portal). A send and an answer say it by the request (partner_task.*).
  ...Object.fromEntries(
    ['closed', 'goods_returned'].map((event) => [`supplier_claim.${event}`, { permission: PORTAL_CLAIM_READS[0]!, or: PORTAL_CLAIM_READS.slice(1), party: 'partyId', partyFrom: 'payload' as const, fields: ['supplierClaimId'] }]),
  ),
  // B-W2b-189: our check of a supplier's document, and of its profile change (the page's status and values update).
  'supplier_document.uploaded': { permission: PORTAL_SUPPLIER_DOCUMENTS_VIEW, party: 'partyId', fields: ['fileId', 'partyId', 'recordType', 'recordId', 'category'] },
  'supplier_document.accepted': { permission: PORTAL_SUPPLIER_DOCUMENTS_VIEW, party: 'partyId', fields: ['fileId', 'partyId', 'documentFileId', 'category'] },
  'supplier_document.refused': { permission: PORTAL_SUPPLIER_DOCUMENTS_VIEW, party: 'partyId', fields: ['fileId', 'partyId'] },
  'supplier_profile.change_requested': { permission: PORTAL_SUPPLIER_PROFILE_VIEW, party: 'partyId', fields: ['requestId', 'partyId'] },
  'supplier_profile.change_withdrawn': { permission: PORTAL_SUPPLIER_PROFILE_VIEW, party: 'partyId', fields: ['requestId', 'partyId'] },
  'supplier_profile.change_decided': { permission: PORTAL_SUPPLIER_PROFILE_VIEW, party: 'partyId', fields: ['requestId', 'partyId', 'outcome'] },
  // B-W2b-196: the Account page — our check of an address they added (its status updates), and their colleagues invited or
  // changed by their admin or by us (the Colleagues list reads again). Ids and states only.
  'delivery_address.checked': { permission: PORTAL_ADDRESSES_VIEW, party: 'partyId', fields: ['addressId', 'partyId', 'decision'] },
  'partner_user.invited': { permission: PORTAL_COLLEAGUES_VIEW, party: 'partyId', fields: ['userId', 'partyId'] },
  'partner_user.changed': { permission: PORTAL_COLLEAGUES_VIEW, party: 'partyId', fields: ['userId', 'partyId', 'status'] },
  // ── B-PR-16 (production plan §6; PW-P07, PW-15; R-41, R-48): My production updates — a stage reached, the health, its own
  // urgency (marked, put in order, or changed by us) and a hold, each only to the party it names, ids and states only. Never
  // brand_production.supervisor_changed (the customer is never told who supervises), production_issue.* (office only) or
  // work_order_hold.* (the customer reads a hold through hold_changed); never an office person, an urgent place or a count.
  'brand_production.stage_reached': { permission: PORTAL_PRODUCTION_VIEW, party: 'partyId', fields: ['orderId', 'partyId', 'stage'] },
  'brand_production.health_changed': { permission: PORTAL_PRODUCTION_VIEW, party: 'partyId', fields: ['orderId', 'partyId', 'health'] },
  'brand_production.urgency_changed': { permission: PORTAL_PRODUCTION_VIEW, party: 'partyId', fields: ['partyId', 'orderIds', 'urgency', 'by', 'change', 'locked', 'batchId'] },
  'brand_production.hold_changed': { permission: PORTAL_PRODUCTION_VIEW, party: 'partyId', fields: ['orderId', 'partyId', 'held'] },
  // ── end B-PR-16
  // ── B-SA-055 (Sales page plan R6, P17'; 14-change-flow §6.1; review OW-5): the customer learns of its OWN request's answer at
  // once — accepted or refused, or answered with a counter-offer it now answers — without waiting for the bell's hop
  // (partner_notification.created). Only to the request's own customer (the payload's `partyId`, the request row's; its own
  // request, so no timing of another customer's), ids, kind and answer only: never who answered, why, the counter's date, fee or
  // words. Never thread.message_posted: an office note must never wake a portal tab.
  'order_change_request.answered': { permission: PORTAL_SALES_ORDERS_VIEW, party: 'partyId', partyFrom: 'payload', fields: ['requestId', 'orderId', 'kind', 'answer'] },
  'order_change_request.countered': { permission: PORTAL_SALES_ORDERS_VIEW, party: 'partyId', partyFrom: 'payload', fields: ['requestId', 'orderId', 'kind'] },
  // ── end B-SA-055
  // ── s2-lines-tabs (session 2 PR 3, O1): the factory answered new lines the customer asked for — its OWN order's only (the payload's
  // `partyId`, the order row's), the order's id and the answer only: never the reason, the line's words or a price (its page reads them again).
  'order_line_ask.answered': { permission: PORTAL_SALES_ORDERS_VIEW, party: 'partyId', partyFrom: 'payload', fields: ['orderId', 'answer'] },
  // ── end s2-lines-tabs
  // ── od-s s.3 (order start, W3): a draft order changed — by the office too — reaches the SAME customer's portal sessions that keep
  // drafts (portal.orderDrafts.edit), so the open draft reads again; the request's id only (never who changed it or what), the
  // party from the payload (the office rule keeps it out of its fields), never another customer's session.
  'portal_order_request.draft_changed': { permission: PORTAL_ORDER_DRAFTS_EDIT, party: 'partyId', partyFrom: 'payload', fields: ['requestId'] },
  // ── end od-s s.3
  // ── owb- po1.2 (order workflow, "Take it back"): a sent order taken back to its draft reaches the SAME customer's sessions that keep
  // drafts (its sheet row and its page read again); the request's id only, the party from the payload, never another customer's.
  'portal_order_request.taken_back': { permission: PORTAL_ORDER_DRAFTS_EDIT, party: 'partyId', partyFrom: 'payload', fields: ['requestId'] },
  // ── end owb- po1.2
  // ── N16 (owner round 2026-12-17, Session 3 PR 3; D1; review 14): a step set by hand, or undone, that the office showed to the customer
  // (or one not shown that took the place of a shown one: their page must leave the old step)
  // reaches the SAME customer's sessions that see its orders, so its list and order page read again; the order's id only (never the
  // step, the reason, who or the group), the party from the payload, never another customer's; an unshown one reaches no partner.
  'sales_order.step_set': { permission: PORTAL_SALES_ORDERS_VIEW, party: 'partyId', partyFrom: 'payload', fields: ['orderId'], onlyWhen: 'customerReads' },
  'sales_order.step_undone': { permission: PORTAL_SALES_ORDERS_VIEW, party: 'partyId', partyFrom: 'payload', fields: ['orderId'], onlyWhen: 'shown' },
  // ── end N16
  // ── N9 (owner round 2026-12-17, Session 3 PR 2): the order's picture chosen or cleared, by the office or a colleague, reaches the SAME
  // customer's sessions that see its orders, so the list and the order page draw it at once. The id only (never the file or who), the
  // party from the payload, never another customer's. A draft's reaches nobody here (`sent` false): it says `draft_changed` above.
  'sales_order.picture_set': { permission: PORTAL_SALES_ORDERS_VIEW, party: 'partyId', partyFrom: 'payload', fields: ['orderId'] },
  'portal_order_request.picture_set': { permission: PORTAL_SALES_ORDERS_VIEW, party: 'partyId', partyFrom: 'payload', fields: ['requestId'], onlyWhen: 'sent' },
  // ── end N9
  // ── owr-s3-asks (N14 items 4, 5): our answer to "I paid" (to who tells us so), the file the customer asked us for: its order page reads
  // again. Ids only, the party from the payload, never another customer's session.
  'payment_notice.answered': { permission: PORTAL_PAYMENTS_NOTIFY, party: 'partyId', partyFrom: 'payload', fields: ['noticeId', 'salesOrderId'] },
  'customer_file_ask.answered': { permission: PORTAL_SALES_ORDERS_VIEW, party: 'partyId', partyFrom: 'payload', fields: ['askId', 'recordType', 'recordId'] },
  // ── end owr-s3-asks
  // ── box labels (2026-12-22): a box received or taken back, or the carrier's news, on a shipment of the customer's own orders: its
  // Shipments tab reads again. No field at all (never the shipment's number, the status, or how many), the party from the payload.
  'shipment.tracking_recorded': { permission: PORTAL_SALES_ORDERS_VIEW, party: 'partyId', partyFrom: 'payload', fields: [] },
  // A package of the customer moved (our yes, a change, a no, a piece that joined it): its pages of packages read again at once, before the
  // bell's words come. No field at all (never the act, or who), the party from the payload.
  'package.moved': { permission: PORTAL_SALES_ORDERS_VIEW, party: 'partyId', partyFrom: 'payload', fields: [] },
  // ── end box labels
})

/**
 * What one partner viewer receives of a live message, or null. Fails closed: another tenant's message, an event this
 * catalogue does not declare or this list does not name, a message without the party or of another party, a viewer without
 * the permission over the event's company: nothing.
 */
export function partnerLiveViewFor(message: LiveMessage, viewer: Actor, catalogue: EventCatalogue): LiveView | null {
  if (viewer.audience !== 'partner' || !viewer.tenantId || !viewer.partyId || message.tenantId !== viewer.tenantId) return null
  if (!catalogue.find(message.type, message.version)?.live) return null
  const rule = Object.hasOwn(PARTNER_LIVE_EVENTS, message.type) ? PARTNER_LIVE_EVENTS[message.type] : undefined
  if (!rule) return null
  // N16: only when the named live field is true (a step set by hand the office did not show reaches no partner).
  if (rule.onlyWhen !== undefined && message.fields[rule.onlyWhen] !== true) return null
  // B-SA-055: a party kept out of the live fields is the message's server-side parties — exactly one, the viewer's.
  const party = rule.partyFrom === 'payload' ? (message.partyIds?.length === 1 ? message.partyIds[0] : undefined) : message.fields[rule.party]
  if (party !== viewer.partyId) return null
  if (![rule.permission, ...(rule.or ?? [])].some((permission) => can(viewer, permission, { companyId: message.companyId, partyId: viewer.partyId }))) return null
  const fields: Record<string, unknown> = {}
  for (const key of rule.fields) if (!isMoneyField(key) && Object.hasOwn(message.fields, key)) fields[key] = message.fields[key]
  const { tenantId: _tenant, siteId: _site, partyIds: _parties, ...rest } = message
  return { ...rest, siteId: null, fields }
}
