import { z } from 'zod'
import { defineEvent } from '../events/define'

/**
 * Portal order requests (B-W2b-190; SAL-074 "portal orders arrive as requests"). apps/factory-api's
 * modules/sales/portal-ordering emits them in the command that makes the move: the customer's send and withdraw (its
 * portal session, the send numbered in the tenant's office scope as that person), the office's decision. Their own
 * module folder (as partners/events.ts): the code is factory-domain sales/portal-ordering. B-CP-071 (customer page plan D10):
 * each change of a draft (one per command: started, filled, its files, discarded) is `draft_changed`, so the office's Drafts
 * of a customer reads it again; nothing else moves on a draft.
 *
 *   portal_order_request.sent       a customer sent a request: it waits for the office in Home › Approvals
 *   portal_order_request.accepted   the office made the order or a quote from it
 *   portal_order_request.refused    the office refused it in words
 *   portal_order_request.open_again  the office took that no back
 *   portal_order_request.withdrawn  the customer withdrew it before the office decided
 *   portal_order_request.send_asked     a person of the customer who may not order asks the colleagues who may to send the draft
 *   portal_order_request.draft_changed  B-CP-071: a customer changed one of its drafts (the office reads drafts, read-only)
 *   portal_order_request.discard_held  the customer deleted a draft and may still bring it back for some seconds: the worker deletes
 *                                    it at `discardAt`; no screen of the office hears it
 *   portal_order_request.taken_back  owb- po1.2: the customer took a sent request back to its draft (number kept) before the
 *                                    office decided it
 *   portal_order_request.picture_set  N9: the order's picture was chosen or cleared on a Draft or Sent order, from either door
 *   payment_notice.sent              owb- po2.2: a customer said it paid for one of its orders ("I paid": a notice, nothing owed moves)
 *   payment_notice.taken_back        the customer took "I paid" back before the office answered
 *   customer_file_ask.withdrawn      next round PR-11b: the customer cancelled its ask for a file (its office notice is settled)
 *   open_order_point.reminded        a colleague of the office was reminded of an order's missing price or design
 *   delivery_address.checked        the office approved or refused an address the customer added (B-W2b-F15)
 *
 * Reach the office's Home › Approvals and sales screens (orders.view over the request's company and customer): ids,
 * numbers and counts only; never a price or a name.
 */

const live = { permission: 'orders.view', fields: ['requestId', 'number', 'partyId'] } as const
const ids = { requestId: z.uuid(), number: z.string(), partyId: z.uuid() }

export const events = [
  defineEvent({
    type: 'portal_order_request.sent',
    context: 'portal-ordering',
    description: 'A customer sent an order request from the portal (picked styles, a reorder or an uploaded sheet): it waits for the office to make the order or a quote from it, or to refuse it.',
    // od-fx1: Send needs nothing (the Owner's addendum R1 of 2026-11-25): a request may be sent with no line (lines 0; pieces stays
    // at least one, as the send counts it).
    payload: z.strictObject({ ...ids, source: z.enum(['PICKER', 'REORDER', 'UPLOAD']), lines: z.number().int().min(0), pieces: z.number().int().min(1) }),
    live,
  }),
  defineEvent({
    type: 'portal_order_request.accepted',
    context: 'portal-ordering',
    description: 'The office accepted a portal order request: it made the sales order (prices again) or a quote from it.',
    payload: z.strictObject({ ...ids, salesOrderId: z.uuid().nullable(), quoteId: z.uuid().nullable() }),
    live,
  }),
  defineEvent({
    type: 'portal_order_request.refused',
    context: 'portal-ordering',
    description: 'The office refused a portal order request, saying why (the customer reads it).',
    payload: z.strictObject(ids),
    live,
  }),
  defineEvent({
    type: 'portal_order_request.open_again',
    context: 'portal-ordering',
    description: 'The office took its no back: the request waits for its answer again.',
    payload: z.strictObject(ids),
    live,
  }),
  defineEvent({
    type: 'portal_order_request.withdrawn',
    context: 'portal-ordering',
    description: 'The customer withdrew a portal order request before the office decided it.',
    payload: z.strictObject(ids),
    live,
  }),
  // ---- B-CP-071 (customer page plan D10; review C2): a draft changed. Its party only ROUTES the message (live.ts LIVE_PARTY_KEYS: a
  // person limited to another customer is never told); the screen is given the request's id alone, never the party.
  defineEvent({
    type: 'portal_order_request.draft_changed',
    context: 'portal-ordering',
    description: 'A draft order was started, changed or discarded — in the portal or by the office (od-s: both doors write it; nothing waits for it).',
    payload: z.strictObject({ requestId: z.uuid(), partyId: z.uuid() }),
    live: { permission: 'orders.view', fields: ['requestId'] },
  }),
  // ---- end B-CP-071
  defineEvent({
    type: 'portal_order_request.send_asked',
    context: 'portal-ordering',
    description: 'A person of the customer filled a draft order and may not send it (a designer, for example): the colleagues who may order read it in their bell.',
    payload: z.strictObject({ requestId: z.uuid(), partyId: z.uuid(), askedById: z.uuid() }),
  }),
  defineEvent({
    type: 'portal_order_request.discard_held',
    context: 'portal-ordering',
    description: 'A customer deleted a draft order in its portal and can bring it back for some seconds; the worker deletes it at `discardAt`.',
    payload: z.strictObject({ requestId: z.uuid(), partyId: z.uuid(), discardAt: z.string() }),
  }),
  // ---- owb- po1.2 (order workflow, "Take it back"; design § 5zi): a SENT request went back to its DRAFT before the office decided it
  // (its number kept). The office's Incoming reads it again (it lists no draft) and the customer's sheet and draft page read again.
  // Ids only; the party only ROUTES the message (as draft_changed).
  defineEvent({
    type: 'portal_order_request.taken_back',
    context: 'portal-ordering',
    description: 'The customer took a sent order request back to its draft before the office decided it: it leaves Incoming and is edited again; a later Send keeps its number.',
    payload: z.strictObject({ requestId: z.uuid(), partyId: z.uuid() }),
    live: { permission: 'orders.view', fields: ['requestId'] },
  }),
  // ---- end owb- po1.2
  // ---- N9 (owner round 2026-12-17, Session 3 PR 2): the picture of a Draft or Sent order was chosen or cleared, by the customer or the
  // office: both doors read it again. Ids only, and whether it was sent (the customer's colleagues who do not keep drafts hear of a Sent
  // order only: live.ts `onlyWhen`; a draft also says `draft_changed` to those who keep them). The party only ROUTES the message.
  defineEvent({
    type: 'portal_order_request.picture_set',
    context: 'portal-ordering',
    description: "The picture of a draft or sent order was chosen or cleared, by the customer or by the office: every list and page that shows it reads it again.",
    payload: z.strictObject({ requestId: z.uuid(), sent: z.boolean(), partyId: z.uuid() }),
    live: { permission: 'orders.view', fields: ['requestId', 'sent'] },
  }),
  // ---- end N9
  // ---- owb- po2.2 (order workflow, "I paid: tell the factory…"): the customer told us it paid for one of its orders (a notice; nothing
  // owed changes): the office's Waiting and Money read it (S2 answers it). Ids only, never the amount; the party only routes it.
  defineEvent({
    type: 'payment_notice.sent',
    context: 'portal-ordering',
    description: 'A customer told the factory it paid for one of its orders (a notice the office records or dismisses; nothing owed changes by it).',
    payload: z.strictObject({ noticeId: z.uuid(), salesOrderId: z.uuid(), partyId: z.uuid() }),
    live: { permission: 'orders.view', fields: ['noticeId', 'salesOrderId'] },
  }),
  defineEvent({
    type: 'payment_notice.taken_back',
    context: 'portal-ordering',
    description: 'A customer took back that it paid, before the office answered (what it owes waits again; nothing owed changes by it).',
    payload: z.strictObject({ noticeId: z.uuid(), salesOrderId: z.uuid(), partyId: z.uuid() }),
    live: { permission: 'orders.view', fields: ['noticeId', 'salesOrderId'] },
  }),
  // ---- end owb- po2.2
  // ---- owr-s3-asks (N14 items 4 and 5): the office answered "I paid" (recorded, or not found), and a customer's ask of ours for a file
  // (asked, asked again; answered with a file). Ids and states only: never the amount, the words of either side, a file's name or a
  // person; the party only ROUTES the message.
  defineEvent({
    type: 'payment_notice.answered',
    context: 'portal-ordering',
    description: 'The office answered a customer who said it paid: the payment was recorded, or it was not found (the customer is told; nothing owed changes by it).',
    payload: z.strictObject({ noticeId: z.uuid(), salesOrderId: z.uuid(), partyId: z.uuid(), answer: z.enum(['RECORDED', 'DISMISSED']) }),
    live: { permission: 'orders.view', fields: ['noticeId', 'salesOrderId'] },
  }),
  defineEvent({
    type: 'customer_file_ask.asked',
    context: 'portal-ordering',
    description: 'A customer asked the factory for a file on one of its orders, or asked again because the file that came was not right.',
    payload: z.strictObject({ askId: z.uuid(), recordType: z.enum(['SalesOrder', 'PortalOrderRequest']), recordId: z.uuid(), partyId: z.uuid(), again: z.boolean() }),
    live: { permission: 'orders.view', fields: ['askId', 'recordType', 'recordId'] },
  }),
  defineEvent({
    type: 'customer_file_ask.answered',
    context: 'portal-ordering',
    description: "The office answered a customer's ask for a file with a file shared with it.",
    payload: z.strictObject({ askId: z.uuid(), recordType: z.enum(['SalesOrder', 'PortalOrderRequest']), recordId: z.uuid(), partyId: z.uuid() }),
    live: { permission: 'orders.view', fields: ['askId', 'recordType', 'recordId'] },
  }),
  // ---- end owr-s3-asks
  // ---- next round PR-11b (the Owner's answer D3 = A, 2026-12-18): the customer cancelled its ask for a file ("Cancel this ask"): the
  // office's notice of that ask is settled, so the bell goes down by 1. Ids only, as `asked` (never the words, a file or a person); the
  // party only ROUTES the message.
  defineEvent({
    type: 'customer_file_ask.withdrawn',
    context: 'portal-ordering',
    description: "A customer cancelled its ask for a file before the factory sent the file: the office's notice of that ask no longer waits.",
    payload: z.strictObject({ askId: z.uuid(), recordType: z.enum(['SalesOrder', 'PortalOrderRequest']), recordId: z.uuid(), partyId: z.uuid() }),
    live: { permission: 'orders.view', fields: ['askId', 'recordType', 'recordId'] },
  }),
  // ---- end PR-11b
  // Somebody of the office asks a colleague once more for what an order still needs before it can be made: its price, its design.
  defineEvent({
    type: 'open_order_point.reminded',
    context: 'portal-ordering',
    description: 'A colleague was reminded of what an order still needs from them: its price or its design.',
    payload: z.strictObject({ recordType: z.enum(['SalesOrder', 'PortalOrderRequest']), recordId: z.uuid(), partyId: z.uuid(), what: z.enum(['PRICE', 'DESIGN']) }),
    live: { permission: 'orders.view', fields: ['recordType', 'recordId', 'what'] },
  }),
  // B-W2b-F15: the office decided a delivery address a customer added in the portal (sales/portal-ordering address-check.ts:
  // approved or refused by hand, or approved by accepting a request that names it). The customer's person who asked hears it
  // (platform/portal/notifications rules/addresses.ts). Ids and the decision only: never the address, the reason or a name.
  defineEvent({
    type: 'delivery_address.checked',
    context: 'portal-ordering',
    description: 'The office approved or refused a delivery address a customer added in the portal (the customer who asked is told).',
    payload: z.strictObject({ addressId: z.uuid(), partyId: z.uuid(), decision: z.enum(['APPROVED', 'REFUSED']) }),
    live: { permission: 'orders.view', fields: ['addressId', 'partyId', 'decision'] },
  }),
]
