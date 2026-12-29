import { z } from 'zod'
import { defineEvent, /* B-SA-001 */ livePartyId } from '../events/define'
import { PARTY_TAX_MODES } from '../parties/tax'
import { SALES_ORDER_STATUSES } from './orders/orders'
import { LINK_QUOTE_STATES } from './quotes/acceptance'
import { APPROVAL_REASONS } from './quotes/quotes'
// B-W2a-43: customer returns.
import { RETURN_STATUSES } from './returns/rules'
// B-W2a-57: repairs and alterations.
import { REPAIR_KINDS, REPAIR_STAGES, SAFETY_RESULTS } from './repairs/rules'

/**
 * The sales module's events (plan A1 §3.4, §3.5; B-W1-21 quotes). apps/factory-api's modules/sales emits them in the
 * command that makes the change; the quotes list and record, and Home › Approvals, refetch on them (live: quotes.view).
 * Payloads carry ids, the number, the state and the rules' names only: never an amount, a price, a cost or a margin (a
 * screen refetches what it shows, with its viewer's grains), nor a name.
 *
 *   quote.created             a quote was made (its number from the company's QUOTE series), with its first DRAFT version
 *   quote.updated             its header or its DRAFT version's terms changed (which fields)
 *   quote.lines_changed       a line was added, changed or removed, or the version was recomputed (costs, VAT, rules)
 *   quote.approval_requested  the office asked for an approval: the rules the version breaks (its lines freeze)
 *   quote.approval_decided    an approver approved or rejected it
 *   quote.reopened            the version went back to DRAFT for a change (a waiting request is withdrawn)
 *   quote.cancelled           the office withdrew the quote (a sent one: its accept links revoked)
 *   sales_settings.changed    a company's or the tenant's quote rules changed (which fields)
 * B-W1-24 (send and accept):
 *   quote.sent                a version was frozen and sent: its PDF, its accept link, the versions it replaced
 *   quote.link_sent           the office sent a new accept link for the sent version (the older ones revoked)
 *   quote.revised             a new DRAFT version was made from a sent (or declined) one
 *   quote.accepted            the customer accepted the version through its link: what the order needs (B-W1-25 makes it
 *                             from the ACCEPTED version, in the system step after the acceptance)
 *   quote.declined            the customer declined the version through its link
 *   quote.link_requested      the customer asked for a new link (an ended offer, a replaced version)
 *   quote.proofs_changed      B-W2b-165 (SAL-199): a proof was added to an unsent version, replaced by a new version,
 *                             removed, or carried over from an earlier version (the files named)
 *   deposit_request.created   the deposit request of an accepted version (OPEN), with its fiscal decision
 *   company.bank_details_changed  a company's bank account was set, changed or removed (the IBAN masked): the owners and
 *                             administrators are told (live: companies.bank.view)
 * B-W1-25 (orders; live: orders.view):
 *   sales_order.created         the order of an accepted version was made (CONFIRMED), its deposit requests named
 *   sales_order.status_changed  it moved: production started, ready, partly shipped, shipped, closed or cancelled; `by`
 *                               says whether a person or the system (following work orders, shipments, the settlement)
 *   sales_order.promise_changed its promise date (or some lines') changed; the first promise stays
 * B-W2a-19 (the payment terms library and the price lists; live: paymentterms.view, pricelists.view):
 *   payment_terms.changed        terms were added to the library, edited, archived or reactivated
 *   price_list.changed           a price list was made, edited, archived or reactivated, or given to (or taken from)
 *                                customers
 *   price_list.version_changed   a version was made (the next one, its prices copied), its planned days or note changed,
 *                                its prices edited, it was deleted (a draft) or ended (an active one)
 *   price_list.version_activated a draft went live from a day; the version in force then ended the day before
 * B-W2a-30 (orders every day; live: orders.view):
 *   sales_order.created          also for an order typed by the office (quoteId and versionId null)
 *   sales_order.amended          a confirmed order was amended: its revision, the lines it changed, whether the customer
 *                                must accept it again (never an amount: the screen reads the amendment)
 *   sales_order.lines_closed     lines were closed short (what is left of them will not be made or shipped) or reopened
 *   sales_order.schedule_changed its payment schedule was made, made again after an amendment, a step paid (its
 *                                deposit request), cancelled with the order, or (B-W2a-F2) a before-shipping step's
 *                                deposit request made when the office opened the step (REQUESTED)
 * owb-of1 (order workflow, settle L6; live: orders.view):
 *   sales_order.floor_restricted the order was restricted on the floor (only workers given its baskets by name open them) or
 *                                opened to its departments again (orders.manage)
 * N16 (owner round 2026-12-17, step by hand; live: orders.view; the portal only when `shown`):
 *   sales_order.step_set         the step shown on the order was set by hand (orders.step), alone or in a group of many
 *   sales_order.step_undone      a step set by hand was undone (the order shows its facts again)
 * N9 (owner round 2026-12-17; live: orders.view; the customer's portal too):
 *   sales_order.picture_set      the order's picture was chosen or cleared, from either door
 * B-W2a-43 (customer returns; live: sales.returns.view; the dock's events also reach the floor of the RMA's site):
 *   return.authorised            an RMA was made (AUTHORISED, numbered), with the lines that come back and the deadline
 *   return.lines_changed         lines were added, changed or taken out before the goods arrived; s4 (N28): a taken-out
 *                                line put back (PUT_BACK), a free row linked to a delivered line (LINKED); REMOVED =
 *                                taken out (a line is never deleted)
 *   return.amounts_changed       s4 (N28): the amounts of its rows changed (given, replaced, withdrawn, the other side's
 *                                taken or that taken back): ids only (review #13); live to price holders only (money.price)
 *   return.changed               its owner, deadline, customer reference or note changed (which fields)
 *   return.received              goods arrived at the dock (a receipt): the lines and pieces received
 *   return.graded                received lines were graded (grade, cause, condition)
 *   return.decided               graded lines were decided (what the customer gets, where the goods go); `inspected`
 *                                says the RMA became INSPECTED; the stock moves the outcomes posted
 *   return.credit_due            decided lines carry a credit: the credit note waits (B-W2a-61 listens; it reads the
 *                                lines' credit values itself, never from the payload)
 *   return.status_changed        it moved (received, inspected, more goods came, closed, cancelled)
 *   return.replacement_ordered   the replacement order was made for its REPLACE lines
 *   return_policy.changed        a company's or the tenant's return policy changed (which fields)
 * B-W2a-57 (repairs and alterations; live: sales.repairs.view; office only):
 *   repair.created               a repair or alteration was made (numbered), from an RMA line, a complaint or by hand, in
 *                                its first stage (waiting for the garment, or received)
 *   repair.changed               its problem, garment, owner, the customer's DDT or its note changed (which fields)
 *   repair.stage_changed         it moved: received, estimated, approved, in repair, repaired, back into repair, shipped
 *                                back (with its DDT: ddt.source_issued), cancelled
 *   repair.safety_checked        a repaired protective garment's safety check was signed: PASS or FAIL
 * B-W2b-16 (orders follow-ups; live: orders.view):
 *   deposit_request.created_for_order  a deposit request made on an order without a quote version (a typed order's
 *                                deposit, a balance before shipping): the quote's deposit_request.created needs a quote
 *   deposit_request.waived       the owner waived a deposit request (with its step): the customer need not pay it in
 *                                advance; sales_order.schedule_changed WAIVED names the step
 */
const live = { permission: 'quotes.view', fields: ['quoteId', 'versionId'] } as const
// B-SA-004b (Sales page plan P17'): every quote.* payload names the quote's customer (`partyId`, livePartyId(): set by the emitter
// from the quote row read on the server, never from the caller), so an office person limited to some customers is sent their own
// customers' quote changes live (events/live.ts reachesParties). Never in the live `fields`; optional, so an older event still
// parses (it names no customer: every-customer viewers only). quote.created and quote.accepted always named it.
const orderLive = { permission: 'orders.view', fields: ['orderId', 'number'] } as const
// B-SA-001: every sales_order.* payload names the order's customer (`partyId`, the B-PR-09 livePartyId(): set by the emitter from
// the order row read on the server, never from the caller), so an office person limited to some customers is sent the live
// message of their own customers' orders (events/live.ts reachesParties). Never in the live `fields`: party ids never reach
// the browser. Optional, so an event written before still parses (it names no customer: every-customer viewers only).
const orderStatus = z.enum(SALES_ORDER_STATUSES)
// B-W2a-43: customer returns.
const returnLive = { permission: 'sales.returns.view', fields: ['returnId', 'number'] } as const
const returnStatus = z.enum(RETURN_STATUSES)
// B-SA-004b (Sales page plan P17'): every return.* payload names the RMA's customer (`partyId`, livePartyId(): the RMA row's own,
// read in the command), so an office person limited to some customers is sent their customers' returns live; never in the live
// `fields` (the dock's floor rule never reads it); optional, so an older event still parses (every-customer viewers only).
// B-W2a-57: repairs and alterations.
const repairLive = { permission: 'sales.repairs.view', fields: ['repairId', 'number'] } as const
const repairStage = z.enum(REPAIR_STAGES)
// B-SA-004b (Sales page plan P17'): every repair.* payload names the repair's customer (`partyId`, the repair row's own, read in the
// command), for the office's live wall only; never in the live fields; optional for an older event (every-customer viewers only).
const ids = { quoteId: z.uuid(), versionId: z.uuid() }

export const events = [
  defineEvent({
    type: 'quote.created',
    context: 'sales',
    description: 'A quote was made for a customer, with its number and a first draft version.',
    payload: z.strictObject({ ...ids, number: z.string(), partyId: z.uuid() }),
    live: { permission: 'quotes.view', fields: ['quoteId', 'versionId', 'number'] },
  }),
  defineEvent({
    type: 'quote.updated',
    context: 'sales',
    description: "A quote's header or its draft version's terms changed.",
    payload: z.strictObject({ ...ids, fields: z.array(z.string()), partyId: livePartyId() /* B-SA-004b */ }),
    live,
  }),
  defineEvent({
    type: 'quote.lines_changed',
    context: 'sales',
    description: "A draft quote's lines changed (added, changed, removed) or it was recomputed: totals, costs, VAT and the approval rules follow.",
    payload: z.strictObject({ ...ids, change: z.enum(['added', 'changed', 'removed', 'recomputed']), lineId: z.uuid().nullable(), partyId: livePartyId() /* B-SA-004b */ }),
    live,
  }),
  defineEvent({
    type: 'quote.approval_requested',
    context: 'sales',
    description: 'The office asked for an approval of a quote version that breaks a rule (margin floor, discount limit); its lines are frozen while it waits.',
    payload: z.strictObject({ ...ids, approvalId: z.uuid(), reasons: z.array(z.enum(APPROVAL_REASONS)), partyId: livePartyId() /* B-SA-004b */ }),
    live: { permission: 'quotes.view', fields: ['quoteId', 'versionId', 'approvalId', 'reasons'] },
  }),
  defineEvent({
    type: 'quote.approval_decided',
    context: 'sales',
    description: "An approver approved or rejected a quote version's approval request.",
    payload: z.strictObject({ ...ids, approvalId: z.uuid(), status: z.enum(['APPROVED', 'REJECTED']), partyId: livePartyId() /* B-SA-004b */ }),
    live: { permission: 'quotes.view', fields: ['quoteId', 'versionId', 'approvalId', 'status'] },
  }),
  defineEvent({
    type: 'quote.reopened',
    context: 'sales',
    description: 'A quote version waiting for approval, or approved, went back to draft for a change; a waiting request was withdrawn.',
    payload: z.strictObject({ ...ids, withdrawnApprovalId: z.uuid().nullable(), partyId: livePartyId() /* B-SA-004b */ }),
    live,
  }),
  defineEvent({
    type: 'sales_settings.changed',
    context: 'sales',
    description: "A company's (or the tenant-wide) sales settings changed: the quote rules new quotes and every draft's next change are checked against.",
    payload: z.strictObject({ settingsId: z.uuid(), fields: z.array(z.string()) }),
    live: { permission: 'quotes.view', fields: ['settingsId'] },
  }),
  defineEvent({
    type: 'quote.cancelled',
    context: 'sales',
    description: 'The office withdrew a quote: before it was sent, or after (its accept links revoked, with a reason). B-CQ-040: `batchId` when it is one of N quotes cancelled in one act (the followers get one bell for them).',
    // B-CQ-040 (customer page › Quotes & incoming, settle C10): the act's batch, never live (office notifications only).
    payload: z.strictObject({ ...ids, partyId: livePartyId() /* B-SA-004b */, batchId: z.uuid().optional() }),
    live,
  }),
  defineEvent({
    type: 'quote.sent',
    context: 'sales',
    description: 'A quote version was frozen and sent to the customer: its PDF stored, its one-off accept link mailed; older sent versions are superseded.',
    payload: z.strictObject({ ...ids, revision: z.number().int(), number: z.string(), documentFileId: z.uuid(), linkId: z.uuid(), supersededVersionIds: z.array(z.uuid()), partyId: livePartyId() /* B-SA-004b */ }),
    live: { permission: 'quotes.view', fields: ['quoteId', 'versionId', 'revision', 'number'] },
  }),
  defineEvent({
    type: 'quote.link_sent',
    context: 'sales',
    description: "The office sent the customer a new accept link for the quote's sent version; the older live links were revoked.",
    payload: z.strictObject({ ...ids, linkId: z.uuid(), revokedLinkIds: z.array(z.uuid()), partyId: livePartyId() /* B-SA-004b */ }),
    live,
  }),
  defineEvent({
    type: 'quote.revised',
    context: 'sales',
    description: 'A new draft version of a sent (or declined) quote was made from it: its lines, sizes and costs copied.',
    payload: z.strictObject({ ...ids, fromVersionId: z.uuid(), revision: z.number().int(), partyId: livePartyId() /* B-SA-004b */ }),
    live,
  }),
  defineEvent({
    type: 'quote.accepted',
    context: 'sales',
    description: 'The customer accepted a sent quote version through its one-off link (typed name, evidence stored): the order and the deposit request are made from it.',
    payload: z.strictObject({
      ...ids,
      revision: z.number().int(),
      number: z.string(),
      companyId: z.uuid(),
      partyId: z.uuid(),
      acceptanceId: z.uuid(),
      channel: z.enum(['LINK', 'OFFICE']),
      acceptedAt: z.iso.datetime(),
      /** Null: the customer has no tax details yet, so the VAT is undecided. */
      taxMode: z.enum(PARTY_TAX_MODES).nullable(),
      currency: z.string(),
      promiseDate: z.iso.date().nullable(),
      /** The version asks a deposit: a deposit request follows (deposit_request.created). */
      depositAsked: z.boolean(),
      noWithdrawal: z.boolean(),
    }),
    live: { permission: 'quotes.view', fields: ['quoteId', 'versionId', 'revision', 'number'] },
  }),
  defineEvent({
    type: 'quote.declined',
    context: 'sales',
    description: 'The customer declined a sent quote version through its one-off link.',
    payload: z.strictObject({ ...ids, revision: z.number().int(), partyId: livePartyId() /* B-SA-004b */ }),
    live,
  }),
  defineEvent({
    type: 'quote.link_requested',
    context: 'sales',
    description: "The customer asked, through the quote's link, for a new one (the offer ended, or a newer version replaced it).",
    payload: z.strictObject({ ...ids, linkId: z.uuid(), state: z.enum(LINK_QUOTE_STATES), partyId: livePartyId() /* B-SA-004b */ }),
    live,
  }),
  // B-W2b-165 (SAL-199): the proofs of an unsent version.
  defineEvent({
    type: 'quote.proofs_changed',
    context: 'sales',
    description: "A quote version's proofs changed before it was sent: a proof added, replaced by a new version, removed, or carried over from an earlier version.",
    payload: z.strictObject({ ...ids, change: z.enum(['added', 'replaced', 'removed', 'carried']), fileIds: z.array(z.uuid()), partyId: livePartyId() /* B-SA-004b */ }),
    live,
  }),
  defineEvent({
    type: 'deposit_request.created',
    context: 'sales',
    description: 'The deposit request of an accepted quote version was made (OPEN), with its due date and fiscal decision.',
    payload: z.strictObject({ depositRequestId: z.uuid(), quoteId: z.uuid(), versionId: z.uuid(), partyId: z.uuid(), fiscalDocument: z.enum(['TD02', 'NONE']), dueDate: z.iso.date() }),
    live: { permission: 'quotes.view', fields: ['depositRequestId', 'quoteId', 'versionId', 'partyId' /* F-CM-S1 */] },
  }),
  defineEvent({
    type: 'company.bank_details_changed',
    context: 'sales',
    description: "A company's bank account (where every customer pays) was set, changed or removed. Every Owner is told at once (platform/notifications/rules/bank-account). The IBAN is shown masked.",
    // The last four of the account's number (an IBAN's, or a number's outside the IBAN countries), and who did it: for the Owners' notice only, never live.
    payload: z.strictObject({ companyId: z.uuid(), fields: z.array(z.string()), ibanBefore: z.string().nullable(), ibanAfter: z.string().nullable(), endsBefore: z.string().nullable().optional(), endsAfter: z.string().nullable().optional(), byId: z.uuid().nullable().optional() }),
    live: { permission: 'companies.bank.view', fields: ['companyId', 'fields', 'ibanBefore', 'ibanAfter'] },
  }),
  defineEvent({
    type: 'sales_order.created',
    context: 'sales',
    description: 'The sales order of an accepted quote version was made (CONFIRMED), with its number; its deposit requests name it.',
    payload: z.strictObject({ orderId: z.uuid(), number: z.string(), quoteId: z.uuid().nullable(), versionId: z.uuid().nullable(), partyId: z.uuid(), depositRequestIds: z.array(z.uuid()) }),
    live: { permission: 'orders.view', fields: ['orderId', 'number', 'quoteId'] },
  }),
  defineEvent({
    type: 'sales_order.status_changed',
    context: 'sales',
    description: 'A sales order moved: production started, ready, partly shipped, shipped, closed or cancelled.',
    payload: z.strictObject({ orderId: z.uuid(), number: z.string(), from: orderStatus, to: orderStatus, by: z.enum(['person', 'system']), partyId: livePartyId() /* B-SA-001 */ }),
    live: { ...orderLive, fields: ['orderId', 'number', 'from', 'to'] },
  }),
  defineEvent({
    type: 'sales_order.promise_changed',
    context: 'sales',
    description: "A sales order's promise date (or some of its lines') changed; its first promise stays.",
    payload: z.strictObject({ orderId: z.uuid(), number: z.string(), promiseDate: z.iso.date(), previous: z.iso.date().nullable(), lineIds: z.array(z.uuid()), partyId: livePartyId() /* B-SA-001 */ }),
    live: orderLive,
  }),
  // B-W2a-19: the payment terms library and the price lists (ids, codes and what changed; never a price).
  defineEvent({
    type: 'payment_terms.changed',
    context: 'sales',
    description: 'Payment terms were added to the library, edited, archived or reactivated (documents already made keep their own copy).',
    payload: z.strictObject({ paymentTermsId: z.uuid(), code: z.string(), change: z.enum(['CREATED', 'UPDATED', 'ARCHIVED', 'REACTIVATED']), fields: z.array(z.string()) }),
    live: { permission: 'paymentterms.view', fields: ['paymentTermsId', 'code', 'change'] },
  }),
  defineEvent({
    type: 'price_list.changed',
    context: 'sales',
    description: 'A price list was made, edited, archived or reactivated, or given to customers or taken from them.',
    payload: z.strictObject({ listId: z.uuid(), code: z.string(), change: z.enum(['CREATED', 'UPDATED', 'ARCHIVED', 'REACTIVATED', 'CUSTOMERS']), fields: z.array(z.string()), partyIds: z.array(z.uuid()) }),
    live: { permission: 'pricelists.view', fields: ['listId', 'code', 'change'] },
  }),
  defineEvent({
    type: 'price_list.version_changed',
    context: 'sales',
    description: "A price list version was made (its prices copied from another), its planned days or note changed, a draft's prices edited, a draft deleted or an active version ended.",
    payload: z.strictObject({ listId: z.uuid(), versionId: z.uuid(), revision: z.number().int(), change: z.enum(['CREATED', 'UPDATED', 'PRICES', 'DELETED', 'ENDED']) }),
    live: { permission: 'pricelists.view', fields: ['listId', 'versionId', 'revision', 'change'] },
  }),
  defineEvent({
    type: 'price_list.version_activated',
    context: 'sales',
    description: 'A price list version went live from a day (its prices fixed for good); the version in force then ended the day before.',
    payload: z.strictObject({ listId: z.uuid(), versionId: z.uuid(), revision: z.number().int(), validFrom: z.iso.date(), validTo: z.iso.date().nullable(), endedVersionId: z.uuid().nullable() }),
    live: { permission: 'pricelists.view', fields: ['listId', 'versionId', 'revision', 'validFrom', 'validTo'] },
  }),
  // B-W2a-30: orders every day (ids, the revision and what changed; never an amount).
  defineEvent({
    type: 'sales_order.amended',
    context: 'sales',
    // B-OL-005 (order lines plan D3): `reacceptanceNeeded` carries the office's choice (its tick; not said: the total went up).
    description: 'A confirmed sales order was amended (its lines, sizes or prices): the amendment keeps the order before and after; the customer accepts it again when the office asked it.',
    payload: z.strictObject({ orderId: z.uuid(), number: z.string(), amendmentId: z.uuid(), revision: z.number().int(), reacceptanceNeeded: z.boolean(), lineIds: z.array(z.uuid()), partyId: livePartyId() /* B-SA-001 */ }),
    live: { ...orderLive, fields: ['orderId', 'number', 'revision', 'reacceptanceNeeded'] },
  }),
  defineEvent({
    type: 'sales_order.priced',
    context: 'sales',
    description: 'Lines of an order that were saved with their price to follow got their first price (never an amount here): no change of the order, its lines and pieces stand.',
    payload: z.strictObject({ orderId: z.uuid(), number: z.string(), lineIds: z.array(z.uuid()), partyId: livePartyId() }),
    live: { ...orderLive, fields: ['orderId', 'number'] },
  }),
  defineEvent({
    type: 'sales_order.price_not_asked',
    context: 'sales',
    description: 'A second person of the factory said yes to a price that the customer was to be asked about after it, but nobody of the customer can answer (no portal person, no mail): who set the price asks them. DEPOSIT: the deposit that was to be asked with it is of a kind that is switched off now. DEPOSIT_IN_WHOLE: it is a part of the one on the whole order, asked instead. Never an amount.',
    payload: z.strictObject({ orderId: z.uuid(), number: z.string(), what: z.enum(['PRICE', 'DEPOSIT', 'DEPOSIT_IN_WHOLE']), setById: z.uuid(), partyId: livePartyId() }),
    live: { ...orderLive, fields: ['orderId', 'number'] },
  }),
  defineEvent({
    type: 'sales_order.lines_closed',
    context: 'sales',
    description: "Lines of a sales order were closed short (what is left of them will not be made or shipped), or reopened.",
    payload: z.strictObject({ orderId: z.uuid(), number: z.string(), change: z.enum(['CLOSED', 'REOPENED']), lineIds: z.array(z.uuid()), partyId: livePartyId() /* B-SA-001 */ }),
    live: { ...orderLive, fields: ['orderId', 'number', 'change'] },
  }),
  defineEvent({
    type: 'sales_order.schedule_changed',
    context: 'sales',
    description: "A sales order's payment schedule was made, made again after an amendment, a step paid with its deposit request, its open steps cancelled with the order, a before-shipping step's deposit request made when the office opened the step, a step waived by the owner, a paid step open again with its deposit request, or changed by hand (B-OM-011…016: the money plan's hand acts).",
    payload: z.strictObject({ orderId: z.uuid(), number: z.string(), change: z.enum(['MADE', 'REMADE', 'PAID', 'CANCELLED', 'REQUESTED', 'WAIVED', 'REOPENED', /* B-OM-011 */ 'BY_HAND']), milestoneIds: z.array(z.uuid()), partyId: livePartyId() /* B-SA-001 */ }),
    live: { ...orderLive, fields: ['orderId', 'number', 'change'] },
  }),
  // owb-of1 (order workflow, plan.md § 5k "Restrict"; settle L6: orders.manage): an order restricted on the floor or opened again.
  defineEvent({
    type: 'sales_order.floor_restricted',
    context: 'sales',
    description: 'A sales order was restricted on the floor (a worker opens its baskets only when given them by name) or opened to its departments again.',
    payload: z.strictObject({ orderId: z.uuid(), number: z.string(), restricted: z.boolean(), partyId: livePartyId() }),
    live: { ...orderLive, fields: ['orderId', 'number', 'restricted'] },
  }),
  // N16 (owner round 2026-12-17, Session 3 PR 3; D1): the step SHOWN on an order set by hand, or undone — never status_changed, so no
  // stock, mail, milestone, shipment or invoice moves. Ids, the step and `shown` only (never the reason or who: the audit row). The
  // customer's portal reads again only when the step was shown to it, or took the place of one that was (`customerReads`); an Undo, when
  // the undone one was shown (dom/portal/notifications/live.ts; the party from the payload).
  defineEvent({
    type: 'sales_order.step_set',
    context: 'sales',
    description: "A person of the office set the step shown on a sales order by hand (one order, or one move of many: the group); its real step and everything that follows it did not move.",
    payload: z.strictObject({ orderId: z.uuid(), number: z.string(), step: orderStatus, factStatus: orderStatus, shown: z.boolean(), customerReads: z.boolean(), groupId: z.uuid().nullable(), partyId: livePartyId() }),
    live: { ...orderLive, fields: ['orderId', 'number', 'step', 'shown', 'customerReads'] },
  }),
  defineEvent({
    type: 'sales_order.step_undone',
    context: 'sales',
    description: 'A step set by hand on a sales order was undone (one order, or a move of many as one group): the order shows its facts again.',
    payload: z.strictObject({ orderId: z.uuid(), number: z.string(), step: orderStatus, shown: z.boolean(), groupId: z.uuid().nullable(), partyId: livePartyId() }),
    live: { ...orderLive, fields: ['orderId', 'number', 'shown'] },
  }),
  // N9 (owner round 2026-12-17, Session 3 PR 2; the Owner's words: "the picture I change here must change there at once"): the order's
  // chosen picture was set or cleared, from either door. Ids only (never the file, who or a name); both doors' lists and pages read again.
  defineEvent({
    type: 'sales_order.picture_set',
    context: 'sales',
    description: "A sales order's picture was chosen or cleared, by the office or by its customer: every list and page that shows the order reads it again.",
    payload: z.strictObject({ orderId: z.uuid(), number: z.string(), partyId: livePartyId() }),
    live: { ...orderLive, fields: ['orderId', 'number'] },
  }),
  // B-W2a-43: customer returns (ids, numbers and what changed; never an amount, a price or a credit value).
  defineEvent({
    type: 'return.authorised',
    context: 'sales',
    description: 'A customer return (RMA) was made and authorised: what comes back, from which invoiced or shipped lines, and by when the goods are due.',
    payload: z.strictObject({ returnId: z.uuid(), number: z.string(), partyId: z.uuid(), salesOrderId: z.uuid().nullable(), lineIds: z.array(z.uuid()), goodsDueBy: z.iso.date().nullable() }),
    live: { ...returnLive, floor: 'sales.returns.receive' },
  }),
  defineEvent({
    type: 'return.lines_changed',
    context: 'sales',
    description: "Lines of a customer return were added, changed, taken out or put back before the goods arrived, or a free row was linked to a delivered line (the dock's expected lines change).",
    // s4 (N28): PUT_BACK (a taken-out line came back) and LINKED (a free row now names what was sold); REMOVED = taken out.
    payload: z.strictObject({ returnId: z.uuid(), number: z.string(), change: z.enum(['ADDED', 'CHANGED', 'REMOVED', /* s4 */ 'PUT_BACK', 'LINKED']), lineIds: z.array(z.uuid()), partyId: livePartyId() /* B-SA-004b */ }),
    live: { ...returnLive, floor: 'sales.returns.receive', fields: ['returnId', 'number', 'change'] },
  }),
  // s4 (N28; review #13, the money wall as sales_order.brand_price_changed, ../brand-prices/events.ts): the two amounts of a
  // return's rows changed. Names the return and its customer only: never an amount, a side, an act, a state ("agreed",
  // "differs"), the lines or a number. Live only to an office viewer who holds the PRICE grain (money.price) over the return's
  // company and customer, so the MONEY columns re-read; never the floor, never a person without prices. `partyId` (livePartyId,
  // the RMA row's own) for the office's live wall, never in the live fields.
  defineEvent({
    type: 'return.amounts_changed',
    context: 'sales',
    description: "The amounts of a customer return's rows changed (an amount given, replaced or withdrawn, the other side's amount taken, or that taken back): its amount check reads differently now.",
    payload: z.strictObject({ returnId: z.uuid(), partyId: livePartyId() }),
    live: { permission: 'money.price', fields: ['returnId'] },
  }),
  defineEvent({
    type: 'return.changed',
    context: 'sales',
    description: "A customer return's owner, deadline for the goods, customer reference or internal note changed.",
    payload: z.strictObject({ returnId: z.uuid(), number: z.string(), fields: z.array(z.string()), partyId: livePartyId() /* B-SA-004b */ }),
    live: returnLive,
  }),
  defineEvent({
    type: 'return.received',
    context: 'sales',
    description: "A customer return's goods arrived at the dock: the receipt (parcels, condition, the customer's DDT) and the pieces of each line.",
    payload: z.strictObject({ returnId: z.uuid(), number: z.string(), receiptId: z.uuid(), lineIds: z.array(z.uuid()), pieces: z.number().int(), first: z.boolean(), partyId: livePartyId() /* B-SA-004b */ }),
    live: { ...returnLive, floor: 'sales.returns.receive' },
  }),
  defineEvent({
    type: 'return.received_back',
    context: 'sales',
    description: "The arrival of a customer return's goods was said by mistake and taken back a moment later by who said it: that receipt counts nowhere any more.",
    payload: z.strictObject({ returnId: z.uuid(), number: z.string(), receiptId: z.uuid(), pieces: z.number().int(), partyId: livePartyId() }),
    live: { ...returnLive, floor: 'sales.returns.receive' },
  }),
  defineEvent({
    type: 'return.graded',
    context: 'sales',
    description: "Received lines of a customer return were graded: the garments' grade, the cause found and their condition.",
    payload: z.strictObject({ returnId: z.uuid(), number: z.string(), lineIds: z.array(z.uuid()), partyId: livePartyId() /* B-SA-004b */ }),
    live: { ...returnLive, floor: 'sales.returns.receive' },
  }),
  defineEvent({
    type: 'return.decided',
    context: 'sales',
    description: 'Graded lines of a customer return were decided: what the customer gets and where the goods go (the stock moves it posted); the return is inspected once every received line is decided.',
    payload: z.strictObject({ returnId: z.uuid(), number: z.string(), lineIds: z.array(z.uuid()), inspected: z.boolean(), moveIds: z.array(z.uuid()), partyId: livePartyId() /* B-SA-004b */ }),
    live: { ...returnLive, floor: 'sales.returns.receive', fields: ['returnId', 'number', 'inspected'] },
  }),
  defineEvent({
    type: 'return.credit_due',
    context: 'sales',
    description: "Decided lines of a customer return carry a credit for the customer: the credit note can be made (the lines' credit values are read from the return).",
    payload: z.strictObject({ returnId: z.uuid(), number: z.string(), partyId: z.uuid(), lineIds: z.array(z.uuid()) }),
    live: returnLive,
  }),
  defineEvent({
    type: 'return.status_changed',
    context: 'sales',
    description: 'A customer return moved: goods received, inspected and decided, more goods came, closed with its finish reason, or cancelled.',
    payload: z.strictObject({ returnId: z.uuid(), number: z.string(), from: returnStatus, to: returnStatus, partyId: livePartyId() /* B-SA-004b */ }),
    live: { ...returnLive, floor: 'sales.returns.receive', fields: ['returnId', 'number', 'from', 'to'] },
  }),
  defineEvent({
    type: 'return.replacement_ordered',
    context: 'sales',
    description: "The replacement order of a customer return was made (a sales order of the same customer) for its lines decided Replace.",
    payload: z.strictObject({ returnId: z.uuid(), number: z.string(), orderId: z.uuid(), orderNumber: z.string(), lineIds: z.array(z.uuid()), partyId: livePartyId() /* B-SA-004: the return's customer (the RMA row's own) */ }),
    live: { ...returnLive, fields: ['returnId', 'number', 'orderId', 'orderNumber'] },
  }),
  defineEvent({
    type: 'return_policy.changed',
    context: 'sales',
    description: "A company's or the tenant's return policy changed: the return window, the days for the goods, who pays the freight back, the restocking fee or the conditions.",
    payload: z.strictObject({ companyId: z.uuid().nullable(), fields: z.array(z.string()) }),
    live: { permission: 'sales.returns.view', fields: ['companyId', 'fields'] },
  }),
  // B-W2a-57: repairs and alterations (ids, numbers, stages and results; never an amount or a name).
  defineEvent({
    type: 'repair.created',
    context: 'sales',
    description: "A repair or alteration of a customer's garment was made (numbered from the company's REPAIR series), from a return line decided Repair, a complaint or by hand, in its first stage.",
    payload: z.strictObject({ repairId: z.uuid(), number: z.string(), partyId: z.uuid(), kind: z.enum(REPAIR_KINDS), stage: repairStage, returnLineId: z.uuid().nullable(), complaintId: z.uuid().nullable(), safetyCheckRequired: z.boolean() }),
    live: { ...repairLive, fields: ['repairId', 'number', 'stage'] },
  }),
  defineEvent({
    type: 'repair.changed',
    context: 'sales',
    description: "A repair's problem, garment, owner, the customer's transport document or its internal note changed.",
    payload: z.strictObject({ repairId: z.uuid(), number: z.string(), fields: z.array(z.string()), partyId: livePartyId() /* B-SA-004b */ }),
    live: repairLive,
  }),
  defineEvent({
    type: 'repair.stage_changed',
    context: 'sales',
    description: 'A repair moved to another stage: the garment arrived, estimated, approved, in repair, repaired, back into repair, shipped back to the customer, or cancelled.',
    payload: z.strictObject({ repairId: z.uuid(), number: z.string(), from: repairStage, to: repairStage, workOrderId: z.uuid().nullable(), ddtId: z.uuid().nullable(), partyId: livePartyId() /* B-SA-004b */ }),
    live: { ...repairLive, fields: ['repairId', 'number', 'from', 'to'] },
  }),
  defineEvent({
    type: 'repair.safety_checked',
    context: 'sales',
    description: "A repaired protective garment's safety check was signed (seams, abrasion zones, closures, protectors, the certificate still covers it): passed, so it may go back, or failed.",
    payload: z.strictObject({ repairId: z.uuid(), number: z.string(), result: z.enum(SAFETY_RESULTS), partyId: livePartyId() /* B-SA-004b */ }),
    live: { ...repairLive, fields: ['repairId', 'number', 'result'] },
  }),
  // B-W2b-16: deposit requests of an order (ids, the step's kind and the fiscal decision; never an amount).
  defineEvent({
    type: 'deposit_request.created_for_order',
    context: 'sales',
    description: "A deposit request was made on an order without a quote version (OPEN): a typed order's deposit, or a balance before shipping (an advance invoiced with a TD02 when paid before the goods leave).",
    payload: z.strictObject({ depositRequestId: z.uuid(), orderId: z.uuid(), number: z.string(), partyId: z.uuid(), stepKind: z.enum(['DEPOSIT', 'BEFORE_SHIPPING']), fiscalDocument: z.enum(['TD02', 'NONE']), dueDate: z.iso.date() }),
    live: { ...orderLive, fields: ['depositRequestId', 'orderId', 'number', 'stepKind', 'partyId' /* F-CM-S1 */] },
  }),
  defineEvent({
    type: 'deposit_request.waived',
    context: 'sales',
    description: "The owner waived an order's deposit request with a reason and a fresh step-up (nothing was paid on it): the customer need not pay it in advance; a waived deposit lets production start.",
    payload: z.strictObject({ depositRequestId: z.uuid(), orderId: z.uuid(), number: z.string(), partyId: z.uuid(), milestoneIds: z.array(z.uuid()) }),
    live: { ...orderLive, fields: ['depositRequestId', 'orderId', 'number', 'partyId' /* F-CM-S1 */] },
  }),
  // ---- s3-files (owner round 2026-12-17, Session 3 PR 1, N11): the customer replaced, removed or put back one of its own files on a
  // printed, open order (a rename is a quiet chat line only). The change-note writer (sales.orderChangeNotes) tells the office (a note,
  // the bell) and the floor of the line's open work orders ("Line n: the design changed. Check before you cut."); the order's notice
  // and its list chip "File changed after print" read it. Ids only: never the file's name, never a person.
  defineEvent({
    type: 'sales_order.customer_file_changed',
    context: 'sales',
    description: 'The customer replaced, removed or put back one of its own files on an order, or put a new design on a line, after the order was printed.',
    payload: z.strictObject({ orderId: z.uuid(), fileId: z.uuid(), act: z.enum(['REPLACED', 'REMOVED', 'PUT_BACK', 'ADDED']), lineId: z.uuid().nullable(), partyId: livePartyId() }),
    live: { ...orderLive, fields: ['orderId', 'fileId', 'act', 'lineId'] },
  }),
  // ---- end s3-files
] as const
