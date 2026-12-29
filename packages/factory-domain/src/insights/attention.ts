import { ACCOUNTING_EXPORT } from '../accounting/permissions'
import { SALES_RETURNS_DECIDE, SALES_RETURNS_INSPECT, SALES_RETURNS_MANAGE, SALES_RETURNS_VIEW } from '../sales/returns/permissions'
import { SAFETY_INCIDENTS_MANAGE, SAFETY_INCIDENTS_PEOPLE, SAFETY_INCIDENTS_VIEW } from '../safety/incidents/permissions'
import { PAYABLES_APPROVE, PAYABLES_VIEW } from '../payables/permissions'
import { RECEIVABLES_REMINDERS_MANAGE, RECEIVABLES_VIEW } from '../receivables/permissions'
import { PLANT_JOBS_WORK, PLANT_REQUESTS_TRIAGE, PLANT_VIEW } from '../plant/permissions'
import { ALERTS_HANDLE, ALERTS_VIEW } from '../alerts/permissions'
// B-W2b-307: the approval engine's requests, change orders, SMV changes and inspection plan versions in the inbox.
import { APPROVALS_DECIDE, APPROVALS_REQUEST, APPROVALS_VIEW } from '../approvals/permissions'
import { PRODUCT_STYLES_MANAGE, PRODUCT_STYLES_VIEW } from '../product/styles/permissions'
import { PRODUCT_CHANGES_APPROVE, PRODUCT_CHANGES_VIEW } from '../product/changes/permissions'
import { PRODUCT_SMV_APPROVE } from '../product/minutes/permissions'
import { PRODUCT_ROUTING_VIEW } from '../product/routing/permissions'
import { QUALITY_PLANS_APPROVE, QUALITY_PLANS_VIEW } from '../quality/plans/permissions'
import { heldGrains, type Grain } from '../auth/grains/grains'
import { EMAIL_TRIAGE, INTEGRATIONS_MANAGE, INTEGRATIONS_VIEW, THREADS_READ } from '../auth/permissions/catalogue'
import { REGISTER_MANAGE, REGISTER_VIEW } from '../compliance/register/permissions'
import { CERTIFICATES_MANAGE, CERTIFICATES_VIEW } from '../compliance/certificates/permissions'
import { LABELS_MANAGE } from '../compliance/labels/permissions'
import { fromMinorUnits, minorPlaces } from '../core/money'
import { can, holds, type Actor, type Permission, type ScopedRecord } from '../core/permissions'
import type { BusinessDate } from '../core/time'
import type { EventType } from '../events/catalogue'
import { INVOICES_ISSUE, INVOICES_MANAGE, INVOICES_VIEW } from '../invoicing/permissions'
import { PRIVACY_MANAGE, PRIVACY_VIEW } from '../privacy/permissions'
import { PRIVACY_REQUESTS_MANAGE, PRIVACY_REQUESTS_VIEW } from '../privacy/retention/permissions'
import { PRODUCT_BOM_RELEASE } from '../product/bom/permissions'
import { DECLARATIONS_MANAGE } from '../product/compliance/permissions'
import { PRODUCTION_SCAN_CORRECT } from '../production/scans/permissions'
import { WORKORDERS_MANAGE, WORKORDERS_RELEASE, WORKORDERS_VIEW } from '../production/work-orders/permissions'
import { PURCHASING_SEND, PURCHASING_VIEW } from '../purchasing/permissions'
import { INVENTORY_RECEIVE, INVENTORY_STOCK_VIEW } from '../inventory/permissions'
import { QUALITY_LOTS_REJECT, QUALITY_LOTS_RELEASE, QUALITY_LOTS_VIEW } from '../quality/lab/permissions'
import { QUALITY_INSPECTIONS_RECORD, QUALITY_INSPECTIONS_VIEW } from '../quality/final/permissions'
import { QUALITY_NCR_APPROVE, QUALITY_NCR_VIEW } from '../quality/ncr/permissions'
import { SALES_REPAIRS_CHECK, SALES_REPAIRS_MANAGE, SALES_REPAIRS_RECEIVE, SALES_REPAIRS_SHIP, SALES_REPAIRS_VIEW } from '../sales/repairs/permissions'
import { ORDERS_MANAGE, ORDERS_VIEW } from '../sales/orders/permissions'
import { QUOTES_APPROVE, QUOTES_VIEW } from '../sales/quotes/permissions'
// B-W2b-385 (NT1:02): an inquiry waiting for us over a working day.
import { SALES_INQUIRIES_MANAGE, SALES_INQUIRIES_VIEW } from '../sales/inquiries/permissions'
// B-W2b-386: shipments at risk of missing their promise.
import { SHIPPING_DDT_ISSUE, SHIPPING_MANAGE, SHIPPING_VIEW } from '../shipping/permissions'
import { PARTIES_VIEW } from '../parties/permissions'
import { SUPPLIER_CHANGES_DECIDE, SUPPLIER_DOCUMENTS_REVIEW } from '../purchasing/portal-profile/permissions'
import { Dec } from '../tax/decimal'
import { TASKS_MANAGE } from '../tasks/permissions'
import { HOME_VIEW } from './permissions'
// B-PR-26: a customer's request goes to the people who answer its kind.
import { PRODUCTION_BRAND_MANAGE } from '../production-brand/permissions'
import { SALES_SAMPLES_MANAGE } from '../sales/samples/permissions'
import { THREADS_GROUPS_MANAGE, THREADS_GROUPS_MANAGE_OWN } from '../threads/chat/permissions'
import { phrase, whyKey, type Phrase, type WordParams } from './words'

/**
 * Needs attention (B-W1-52; ANA-037; A2 SCR-029 "Today › Needs me now"; design home.today). ONE ranked list of what waits
 * for a person, from every area and company, COMPUTED from the records' own states at read time: nothing is stored, so
 * the list cannot drift from the records (no Alert, Task or Notification table exists in W1; ANA-036's exception rules
 * and PLT-138's notification centre are W2a).
 *
 * Each source (apps/factory-api modules/insights/sources) reads the rows its kind's VIEW permission reaches (scopeWhere)
 * and turns each one that needs a person into a candidate. `whyMine` then keeps only what THIS person may act on: the
 * kind's view and one of its act permissions over the record's company, site and party (can()), never the person who
 * asked (four eyes), and only with the grain the decision rests on. A row nobody may act on is not shown to a viewer
 * (design: "sources the person cannot see are simply not sources"; never an item without the right to act on it).
 *
 * Rank (stable): where a person was hurt (FIRST_KINDS), then severity, then due date (none last), then age (oldest first), then the row's key. Amounts follow the
 * reader's grains twice: `presentItem` (insights/present) adds an amount to the sentence and to the row only for a reader holding its grain,
 * and the API's grain filter drops the marked fields again (money.<grain> in the contract).
 *
 * Owner answer O3 = A: approve straight from Today only a one-field change shown in the row, with no signature; anything
 * else opens the review. No W1 kind is a one-field change (a quote approval rests on its rules, a supplier's proposal on
 * its lines, a scan correction on its quantities), so every W1 approval `decide`s by REVIEW and every alert by OPEN.
 */

export const ATTENTION_KINDS = [
  'ORDER_PROMISE',
  'WORK_ORDER_HELD',
  'LOT_HOLD',
  'INVOICE_SDI',
  'QUOTE_APPROVAL',
  'PO_PROPOSAL',
  'PO_NOT_CONFIRMED',
  'SCAN_CORRECTION',
  'SCAN_REFUSAL',
  'INVOICE_TO_ISSUE',
  'REGISTER_DUTY',
  'PRIVACY_DUTY',
  'STYLE_COMPLIANCE',
  'MAIL_TO_SORT',
  // B-W2a-20 (design home.today needs-me "tasks due or overdue (W2a) · @mentions (W2a)"): the person's OWN rows, read only
  // when Today is asked for them (`include`): my open tasks due today or overdue, and the notes that mentioned me and
  // that I have not finished.
  'TASK_DUE',
  'MENTION',
  // B-W2a-33 (design home.alerts conn "Today's Needs me shows my open alerts"): the exception rules' stored alerts that are
  // mine (assigned to me, or nobody's yet and their rule tells me), read only when Today is asked for them (`include`).
  'RULE_ALERT',
  // B-W2b-17 (B-W2a-47's gap, design home.approvals "every request that needs my yes"): NCR decisions that wait for an
  // approval (four eyes: never the person who decided them), in the Approvals tile; decided on the NCR's own record.
  'NCR_DECISION',
  // B-W2b-190 (SAL-074 "portal orders arrive as requests"): order requests customers sent from the portal, waiting for the
  // office to make the order or a quote from them, or to refuse them; in the Approvals tile, decided on the request's record.
  'PORTAL_ORDER_REQUEST',
  // The customer said yes to our quote, and no order was made.
  'QUOTE_ORDER_WAITS',
  // A return a customer asked for (from the portal or a claim link) that nobody answered: for who answers their returns, until our yes or no.
  'RETURN_REQUEST',
  // B-W2b-183 (design home.approvals "every request that needs my yes", portal.customer.orders conn "the change request
  // lands" in the office): a customer's change or cancel request from the portal, waiting for the office's answer.
  'ORDER_CHANGE_REQUEST',
  // B-W2b-189 (design home.approvals; portal.supplier.profile "a change goes to the buyer in Home › Approvals",
  // portal.supplier.documents "a buyer or quality person accepts it"): a supplier's change of its addresses and contacts
  // waiting for the buyer's yes, and a document a supplier sent waiting for our check.
  'SUPPLIER_CHANGE',
  'SUPPLIER_DOCUMENT',
  // B-W2b-F13b (design portal.customer.neworder "Add a new address (waits for our approval)", home.approvals): a delivery
  // address a customer added in the portal, waiting for the check of whoever takes the customer's orders.
  'DELIVERY_ADDRESS',
  // B-W2b-307 (PLT-085, design home.approvals "every request that needs my yes"; follow-ups AW2:01-03): a change order that
  // waits for my approval (decided in Products › Changes & versions, `?decide=order:`), an SMV change proposed by someone
  // else (`?decide=smv:`), an inspection plan version submitted for approval (decided on the plan), and a request of the
  // approval engine (B-W2b-282) addressed to me (decided in Home › Approvals' review).
  'CHANGE_ORDER',
  'SMV_CHANGE',
  'PLAN_VERSION',
  'APPROVAL_TASK',
  // B-W2b-385 (NT1:02, B-W2b-322's gap "Today has no inquiry source"): an open inquiry that waits for us over one working day
  // (the inquiries list's WAITING_US tile), for whoever has it, or — nobody has it yet — whoever answers the company's
  // inquiries; opened on the inquiry.
  'INQUIRY_WAITING',
  // B-W2b-386 (LOG-110 "At-risk shipment queue"; design warehouse.shipments "At risk of missing the promise"): open shipments
  // that will miss their promise (late, held, past their carrier's cut-off) or may (not packed with the cut-off near), for
  // whoever works the dispatch desk; opened on the shipment.
  'SHIPMENT_AT_RISK',
  // B-W2b-388 (COL-041; design home.today needs-me "reminders that came back (W2b)"): a reminder the person set on a record or
  // one of its messages that came back (its time came, or the record changed), until they finish it or put it off; read only
  // when Today is asked for the person's own rows (`include=TASKS`).
  'REMINDER',
  // B-SA-044 (sales page plan R1, P5; review F-8, C-11): a work-order change an accepted change of a sales order proposed, waiting
  // for who may apply it (workorders.manage over the work order's site and customer); applied or left as is on the work order.
  'WORK_ORDER_CHANGE',
  // The designer's wall: what a factory designer handed over for a customer (words, a finished design, the wish to write) and waits for one
  // press of whoever may pass it on; answered in the order's chat.
  'DESIGNER_WAITS',
  // A worker's question to the designer: for the designers on the order, else for the office, which answers it or puts a designer on the order.
  'FLOOR_ASK',
  // The floor calls: a machine that is broken, or a call for help about one, and nobody goes there yet; for maintenance and who answers the
  // reports. Gone when somebody presses "I go".
  'MACHINE_BROKEN',
  // The factory's own mailbox lets no mail out (its service no longer takes the password, or the day's mails are used up): for who
  // manages the connections, repaired on Connections.
  'MAIL_STOPPED',
  // An accident that nobody read, or read and did not say how serious it is: for who keeps the accidents of the site.
  'ACCIDENT_REPORTED',
  // The hours the law gives for the report to INAIL, from the certificate to the report: for who keeps those reports.
  'INAIL_DEADLINE',
  // Finished garments that are checked with a check of the whole order (a sampling plan): they wait for it, for whoever may do it; opened on
  // the Quality check page.
  'FINAL_INSPECTION',
  // A repaired protective garment whose safety check nobody signed since the repair: for whoever may sign it, until they do.
  'REPAIR_TO_CHECK',
  // A yes the person asked for, and the thing changed since: nobody can say yes to it any more, so it is asked again.
  'YES_AGAIN',
  // A call for a hurt person is closed and has no report: for the safety people, until they make it or say why not.
  'HURT_REPORT',
  // Somebody who left can still sign in to the office: for whoever may close it, until they do.
  'LEFT_SIGN_IN_OPEN',
  'SAID_ALONE',
  // No mail reaches an Owner, or the news of the bank account did not: for the other Owners, until they know.
  'OWNER_UNREACHED',
  // Pieces passed their check and lie still because a paper is missing: for the one who adds it, until it is there.
  'PAPER_MISSING',
  // Somebody outside who is no customer wrote and waits for our answer (the accountant, a supplier, a workshop): for who answers there.
  'OUTSIDE_ASKS',
  // Goods of a customer's return are here and nobody looked at them yet: for whoever grades them, until every piece has its grade.
  'RETURN_TO_INSPECT',
  // Finished garments on a hold place, until Quality said what comes next: for who says that stock is good.
  'GARMENT_ON_HOLD',
  // A return or a repair that waits for the next act of ours: for whoever may do that act, until it is done.
  // Packed goods without their delivery note: for whoever writes it, until it is there.
  'NOTE_MISSING',
  'RETURN_TURN',
  'REPAIR_TURN',
  // Goods that came, have their yes and could not be posted: they stand there and are in no stock.
  'RECEIPT_STOPPED',
  // An invoice of a supplier waits for one more person's yes: for whoever may say it, until they do (or say no).
  'SUPPLIER_INVOICE_YES',
  // A customer is late with an invoice, and no reminder is written: for whoever may write one, until it is paid, reminded or stopped.
  'CUSTOMER_LATE',
  // Supplier invoices that need work before anybody can say yes (no order named, a difference nobody answered): one row for each company with
  // how many; opened on We must pay. The ones that are ready stand one by one above (SUPPLIER_INVOICE_YES), so no invoice is told twice.
  'SUPPLIER_INVOICES',
  // Bills from abroad without VAT whose Italian document (TD16 to TD19) is not at the tax office and whose day of the law is near: one row for
  // each company, opened on the bill with the soonest day. Not while the accountant makes them.
  'SELF_INVOICE_DUE',
  // Products about which nobody said yet if they protect their rider: one row with the number, for who edits products.
  'PRODUCT_PROTECTION',
  // People asked for their own data, a correction or to be forgotten, and the time the law gives runs out: for whoever answers them, until
  // they do.
  'DATA_ASKED',
] as const
export type AttentionKind = (typeof ATTENTION_KINDS)[number]

export const isAttentionKind = (value: unknown): value is AttentionKind => typeof value === 'string' && (ATTENTION_KINDS as readonly string[]).includes(value)

/**
 * The kinds that are the person's own (B-W2a-20): their tasks and their mentions; B-W2a-33: their open alerts. Today lists
 * them only when asked (`GET /home/today?include=TASKS,MENTIONS,ALERTS`), so a screen built before them (W1) reads the
 * same answer as before.
 */
export const PERSONAL_KINDS = ['TASK_DUE', 'MENTION', 'RULE_ALERT', /* B-W2b-388 */ 'REMINDER'] as const satisfies readonly AttentionKind[]
export type PersonalKind = (typeof PERSONAL_KINDS)[number]
export const isPersonalKind = (kind: AttentionKind): kind is PersonalKind => (PERSONAL_KINDS as readonly string[]).includes(kind)

/**
 * A person was hurt: these rows stand before every other one, whatever its severity, and each answer of Today carries them beside its page
 * (`first`), so a page that asks for one category alone still says them.
 */
export const FIRST_KINDS: ReadonlySet<AttentionKind> = new Set<AttentionKind>(['INAIL_DEADLINE', 'ACCIDENT_REPORTED', 'HURT_REPORT'])

export const SEVERITIES = ['HIGH', 'MEDIUM', 'LOW'] as const
export type Severity = (typeof SEVERITIES)[number]
export const SEVERITY_WORDS: Readonly<Record<Severity, string>> = Object.freeze({ HIGH: 'Urgent', MEDIUM: 'Needs action', LOW: 'When you can' })

/** The design's groups: Now (overdue or urgent) · Today · This week · Later. */
export const GROUPS = ['NOW', 'TODAY', 'THIS_WEEK', 'LATER'] as const
export type Group = (typeof GROUPS)[number]

/**
 * The design's tiles (home.today `focus-strip`, W1): "Needs me now" (every row) · "Approvals" (the decisions a person
 * reviews: decide REVIEW) · "Alerts on my records" (late, on hold, rejected, a duty open: every other row). W2a adds the
 * person's own rows: TASK (my tasks due or overdue) and MENTION (notes that mentioned me).
 */
export const CATEGORIES = ['APPROVAL', 'ALERT', 'TASK', 'MENTION'] as const
export type Category = (typeof CATEGORIES)[number]

/** How a row is decided from Today (O3 = A): the review of an approval, or the record of an alert or task. */
export const DECIDE_MODES = ['REVIEW', 'OPEN'] as const
export type DecideMode = (typeof DECIDE_MODES)[number]

/** Due within this many days: "Soon". */
export const SOON_DAYS = 7

export interface KindRule {
  readonly kind: AttentionKind
  readonly category: Category
  /** The tile's label: says exactly what it counts. */
  readonly label: string
  /** Seeing the record (the source reads only rows this reaches). */
  readonly view: Permission
  /** Acting on it: any one of these over the record. */
  readonly act: readonly Permission[]
  readonly decide: DecideMode
  /** The events after which the row may have changed: the web refreshes Today on them (GET /live). */
  readonly live: readonly EventType[]
}

const rule = (content: KindRule): KindRule => Object.freeze({ ...content, act: Object.freeze([...content.act]), live: Object.freeze([...content.live]) })

export const KIND_RULES: Readonly<Record<AttentionKind, KindRule>> = Object.freeze({
  ORDER_PROMISE: rule({
    kind: 'ORDER_PROMISE',
    category: 'ALERT',
    label: 'Orders late or due in 3 days and not ready',
    view: ORDERS_VIEW,
    act: [ORDERS_MANAGE],
    decide: 'OPEN',
    live: ['sales_order.created', 'sales_order.status_changed', 'sales_order.promise_changed', 'shipment.status_changed'],
  }),
  WORK_ORDER_HELD: rule({
    kind: 'WORK_ORDER_HELD',
    category: 'ALERT',
    label: 'Draft work orders the release check holds',
    view: WORKORDERS_VIEW,
    act: [WORKORDERS_RELEASE],
    decide: 'OPEN',
    live: ['workorder.created', 'workorder.changed', 'workorder.released', 'workorder.status_changed', 'lot.released', 'inventory.receipt_posted', 'payment.deposit_paid', 'style.revision_released', 'compliance.label_template_activated'],
  }),
  LOT_HOLD: rule({
    kind: 'LOT_HOLD',
    category: 'ALERT',
    label: 'Lots in quarantine or blocked',
    view: QUALITY_LOTS_VIEW,
    act: [QUALITY_LOTS_RELEASE, QUALITY_LOTS_REJECT],
    decide: 'OPEN',
    live: ['inventory.receipt_posted', 'inventory.opening_posted', 'lot.test_recorded', 'lot.document_attached', 'lot.released', 'lot.rejected', 'lot.blocked', 'lot.hold_cleared'],
  }),
  INVOICE_SDI: rule({
    kind: 'INVOICE_SDI',
    category: 'ALERT',
    label: 'Invoices SDI rejected or did not take, not delivered, or without their files; credit notes nobody issued; drafts whose delivery note was annulled',
    view: INVOICES_VIEW,
    act: [INVOICES_ISSUE],
    decide: 'OPEN',
    live: ['invoice.draft_saved', 'invoice.draft_deleted', 'ddt.cancelled', 'ddt.source_cancelled', 'invoice.sent_elsewhere', 'invoice.issued', 'invoice.files_attached', 'invoice.sdi_status_changed', 'invoice.sdi_corrected', 'invoice.courtesy_copy_queued', 'invoice.courtesy_copy_missing'],
  }),
  QUOTE_APPROVAL: rule({
    kind: 'QUOTE_APPROVAL',
    category: 'APPROVAL',
    label: 'Quotes waiting for your approval',
    view: QUOTES_VIEW,
    act: [QUOTES_APPROVE],
    decide: 'REVIEW',
    live: ['quote.approval_requested', 'quote.approval_decided', 'quote.reopened', 'quote.cancelled'],
  }),
  PO_PROPOSAL: rule({
    kind: 'PO_PROPOSAL',
    category: 'APPROVAL',
    label: "Suppliers' proposed changes to decide",
    view: PURCHASING_VIEW,
    act: [PURCHASING_SEND],
    decide: 'REVIEW',
    live: ['purchase_order.changes_proposed', 'purchase_order.declined', 'purchase_order.confirmed', 'purchase_order.proposal_refused', 'purchase_order.revision_started', 'purchase_order.cancelled'],
  }),
  PO_NOT_CONFIRMED: rule({
    kind: 'PO_NOT_CONFIRMED',
    category: 'ALERT',
    label: 'Purchase orders not confirmed 48 hours after sending',
    view: PURCHASING_VIEW,
    act: [PURCHASING_SEND],
    decide: 'OPEN',
    live: ['purchase_order.sent', 'purchase_order.link_sent', 'purchase_order.confirmed', 'purchase_order.declined', 'purchase_order.changes_proposed', 'purchase_order.cancelled'],
  }),
  SCAN_CORRECTION: rule({
    kind: 'SCAN_CORRECTION',
    category: 'APPROVAL',
    label: 'Scan corrections to decide',
    view: PRODUCTION_SCAN_CORRECT,
    act: [PRODUCTION_SCAN_CORRECT],
    decide: 'REVIEW',
    live: ['production.scan_correction_requested', 'production.scan_correction_decided'],
  }),
  SCAN_REFUSAL: rule({
    kind: 'SCAN_REFUSAL',
    category: 'ALERT',
    label: 'Refused floor scans to look at',
    view: PRODUCTION_SCAN_CORRECT,
    act: [PRODUCTION_SCAN_CORRECT],
    decide: 'OPEN',
    live: ['production.scan_refused', 'production.scan_recorded', 'production.scan_correction_requested'],
  }),
  INVOICE_TO_ISSUE: rule({
    kind: 'INVOICE_TO_ISSUE',
    category: 'ALERT',
    label: 'Shipped goods to invoice',
    view: INVOICES_VIEW,
    act: [INVOICES_MANAGE],
    decide: 'OPEN',
    live: ['ddt.issued', 'ddt.cancelled', 'shipment.status_changed', 'invoice.draft_saved', 'invoice.draft_deleted', 'invoice.issued', 'payment.allocated'],
  }),
  REGISTER_DUTY: rule({
    kind: 'REGISTER_DUTY',
    category: 'ALERT',
    label: 'PPE register entries with duties open',
    view: REGISTER_VIEW,
    act: [REGISTER_MANAGE],
    decide: 'OPEN',
    live: ['compliance.register_entry_opened', 'compliance.register_entry_changed', 'compliance.register_entry_closed', 'shipment.status_changed'],
  }),
  PRIVACY_DUTY: rule({
    kind: 'PRIVACY_DUTY',
    category: 'ALERT',
    label: 'Companies with privacy duties open',
    view: PRIVACY_VIEW,
    act: [PRIVACY_MANAGE],
    decide: 'OPEN',
    live: ['privacy.notice_published', 'privacy.dpia_stored'],
  }),
  STYLE_COMPLIANCE: rule({
    kind: 'STYLE_COMPLIANCE',
    category: 'ALERT',
    label: 'Released styles with open orders that compliance holds',
    view: CERTIFICATES_VIEW,
    act: [DECLARATIONS_MANAGE, CERTIFICATES_MANAGE, LABELS_MANAGE, PRODUCT_BOM_RELEASE],
    decide: 'OPEN',
    live: [
      'style.compliance_document_issued',
      'style.compliance_document_replaced',
      'style.compliance_document_taken_back',
      'style.revision_released',
      'compliance.certificate_expired',
      'compliance.label_assigned',
      'compliance.label_template_activated',
      'sales_order.created',
      'sales_order.status_changed',
    ],
  }),
  // Mail no record took, held or unreadable (platform/email-in "Mail to sort", SCR-019). The mail has no assignee in W1:
  // it is the person's when they sort the mail of its company (email.triage; a mail of no company: every company).
  MAIL_TO_SORT: rule({
    kind: 'MAIL_TO_SORT',
    category: 'APPROVAL',
    label: 'Mail to sort',
    view: EMAIL_TRIAGE,
    act: [EMAIL_TRIAGE],
    decide: 'REVIEW',
    live: ['email.inbound_sorted'],
  }),
  // B-W2a-20: my open tasks due today or overdue, not snoozed (platform/tasks). Mine when assigned to me and I may still
  // change it (tasks.manage); done or snoozed from Today.
  TASK_DUE: rule({
    kind: 'TASK_DUE',
    category: 'TASK',
    label: 'Your tasks due today or overdue',
    view: HOME_VIEW,
    act: [TASKS_MANAGE],
    decide: 'OPEN',
    live: ['task.created', 'task.assigned', 'task.completed', 'task.changed'],
  }),
  // B-W2a-20: notes that mentioned me, whose notification I have not finished or snoozed (platform/notifications).
  MENTION: rule({
    kind: 'MENTION',
    category: 'MENTION',
    label: 'Notes that mention you',
    view: HOME_VIEW,
    act: [HOME_VIEW],
    decide: 'OPEN',
    live: ['notification.created'],
  }),
  // B-W2a-33: my open alerts of the exception rules (platform/alerts). Mine when assigned to me, or unassigned and the rule
  // tells me; handled in the alert itself (acknowledge, assign, snooze, resolve with a note), never with Today's verbs.
  // B-W2b-17: NCR decisions waiting for an approval (modules/insights/sources/ncr-decisions.ts). Approved on the NCR's
  // Disposition tab (the record opens): never by the person who decided it.
  NCR_DECISION: rule({
    kind: 'NCR_DECISION',
    category: 'APPROVAL',
    label: 'NCR decisions waiting for your approval',
    view: QUALITY_NCR_VIEW,
    act: [QUALITY_NCR_APPROVE],
    decide: 'OPEN',
    live: ['ncr.decision_changed', 'ncr.stage_changed'],
  }),
  // B-W2b-190: portal order requests waiting for a decision (modules/insights/sources/portal-order-requests.ts); decided on
  // the request's record (make the order or a quote, or refuse in words).
  PORTAL_ORDER_REQUEST: rule({
    kind: 'PORTAL_ORDER_REQUEST',
    category: 'APPROVAL',
    label: 'Order requests from the customer portal to decide',
    view: ORDERS_VIEW,
    act: [ORDERS_MANAGE],
    decide: 'OPEN',
    live: ['portal_order_request.sent', 'portal_order_request.accepted', 'portal_order_request.refused', 'portal_order_request.open_again', 'portal_order_request.withdrawn'],
  }),
  // A yes that made no order (modules/insights/sources/quote-orders-waiting.ts): the order is made on the quote.
  QUOTE_ORDER_WAITS: rule({
    kind: 'QUOTE_ORDER_WAITS',
    category: 'APPROVAL',
    label: 'Orders that wait after the customer’s yes',
    view: QUOTES_VIEW,
    act: [ORDERS_MANAGE],
    decide: 'OPEN',
    live: ['quote.accepted', 'quote.cancelled', 'sales_order.created'],
  }),
  // A customer's return that waits for our yes or no (modules/insights/sources/return-requests.ts); answered on the return.
  RETURN_REQUEST: rule({
    kind: 'RETURN_REQUEST',
    category: 'APPROVAL',
    label: 'Returns customers asked for, to answer',
    view: SALES_RETURNS_VIEW,
    act: [SALES_RETURNS_MANAGE],
    decide: 'OPEN',
    live: ['return_request.sent', 'return.authorised', 'return.status_changed'],
  }),
  // B-W2b-183: a customer's change or cancel request from the portal (modules/insights/sources/portal-change-requests.ts),
  // answered on the order (accept: the amendment or the cancel; refuse with words) by whoever manages the customer's orders.
  // B-PR-26: every kind a customer asks, each row acted on by the kind's own permission (the source names it per row:
  // CHANGE, CANCEL, SPLIT_SHIPMENT orders.manage; RUSH, HOLD, RESUME production.brand.manage; SAMPLE_ROUND
  // sales.samples.manage); a batch is one row; a countered request comes back once the customer said yes or the counter lapsed.
  ORDER_CHANGE_REQUEST: rule({
    kind: 'ORDER_CHANGE_REQUEST',
    category: 'APPROVAL',
    label: "Customers' requests waiting for your answer",
    view: ORDERS_VIEW,
    act: [ORDERS_MANAGE, PRODUCTION_BRAND_MANAGE, SALES_SAMPLES_MANAGE],
    decide: 'OPEN',
    live: ['order_change_request.asked', 'order_change_request.withdrawn', 'order_change_request.answered', 'order_change_request.countered', 'order_change_request.counter_answered', 'approval_request.expired', 'approval_request.withdrawn'],
  }),
  // B-W2b-189: a supplier's change of its addresses and contacts sent in the portal (modules/insights/sources/
  // supplier-changes.ts); decided on the supplier's record (it applies only on this yes).
  SUPPLIER_CHANGE: rule({
    kind: 'SUPPLIER_CHANGE',
    category: 'APPROVAL',
    label: "Suppliers' changes of addresses and contacts to check",
    view: PARTIES_VIEW,
    act: [SUPPLIER_CHANGES_DECIDE],
    decide: 'OPEN',
    live: ['supplier_profile.change_requested', 'supplier_profile.change_withdrawn', 'supplier_profile.change_decided'],
  }),
  // B-W2b-189: a document a supplier sent in the portal, unshared until accepted; accepted or refused on the supplier's record.
  SUPPLIER_DOCUMENT: rule({
    kind: 'SUPPLIER_DOCUMENT',
    category: 'APPROVAL',
    label: 'Documents suppliers sent to check',
    view: PARTIES_VIEW,
    act: [SUPPLIER_DOCUMENTS_REVIEW],
    decide: 'OPEN',
    live: ['supplier_document.uploaded', 'supplier_document.accepted', 'supplier_document.refused', 'file.available'],
  }),
  // B-W2b-F13b: a delivery address a customer added (modules/insights/sources/delivery-addresses.ts); approved or refused by
  // whoever takes the customer's orders (modules/sales/portal-ordering/address-check.ts), or approved with a request that names it.
  DELIVERY_ADDRESS: rule({
    kind: 'DELIVERY_ADDRESS',
    category: 'APPROVAL',
    label: 'Delivery addresses customers added, to check',
    view: ORDERS_VIEW,
    act: [ORDERS_MANAGE],
    decide: 'OPEN',
    live: ['party.addresses_changed'],
  }),
  // B-W2b-307: a change order whose approval is asked of me (ChangeApproval undecided, the order SUBMITTED; never its author).
  CHANGE_ORDER: rule({
    kind: 'CHANGE_ORDER',
    category: 'APPROVAL',
    label: 'Change orders waiting for your approval',
    view: PRODUCT_CHANGES_VIEW,
    act: [PRODUCT_CHANGES_APPROVE],
    decide: 'OPEN',
    live: ['change_order.changed'],
  }),
  // B-SA-044 (R1, P5; review C-11): a PROPOSED work-order change (modules/insights/sources/work-order-changes.ts), for the people who
  // may apply it (workorders.manage over its work order: site and customer; a new DRAFT's, the order's company and customer). A
  // proposal is not an approval (rule 42): its proposer may apply it himself; it opens the work order (its band notice).
  WORK_ORDER_CHANGE: rule({
    kind: 'WORK_ORDER_CHANGE',
    category: 'APPROVAL',
    label: 'Work order changes to apply',
    view: WORKORDERS_VIEW,
    act: [WORKORDERS_MANAGE],
    decide: 'OPEN',
    live: ['work_order_change.proposed', 'work_order_change.applied', 'work_order_change.declined', 'work_order_change.stale'],
  }),
  // What a factory designer handed over for a customer (modules/insights/sources/designer-waits.ts), answered on the card in the order's chat.
  DESIGNER_WAITS: rule({
    kind: 'DESIGNER_WAITS',
    category: 'APPROVAL',
    label: 'Words and designs of designers to look at and send',
    view: ORDERS_VIEW,
    act: [THREADS_GROUPS_MANAGE_OWN, THREADS_GROUPS_MANAGE],
    decide: 'OPEN',
    live: ['thread.designer_waits', 'thread.designer_answered', 'thread.designer_contact'],
  }),
  // A worker's question to the designer (modules/insights/sources/floor-asks.ts says whose it is, the same people as its bell): the office's while
  // no designer is on the order; the row of a designer on it asks for their own right (production.calls.answer). Answered, or given to a designer,
  // on the row itself.
  FLOOR_ASK: rule({
    kind: 'FLOOR_ASK',
    category: 'APPROVAL',
    label: 'Questions of the floor to answer',
    view: HOME_VIEW,
    act: [ORDERS_MANAGE],
    decide: 'OPEN',
    live: ['help_call.raised', 'help_call.answered', 'thread.followers_changed', 'notification.created'],
  }),
  // A broken machine nobody goes to yet (modules/insights/sources/machines.ts), answered on Machines & safety › Repairs.
  MACHINE_BROKEN: rule({
    kind: 'MACHINE_BROKEN',
    category: 'ALERT',
    label: 'Machines that wait for somebody',
    view: PLANT_VIEW,
    act: [PLANT_JOBS_WORK, PLANT_REQUESTS_TRIAGE],
    decide: 'OPEN',
    live: ['maintenance_request.reported', 'maintenance_request.triaged', 'maintenance_request.progressed', 'maintenance_job.moved', 'help_call.changed'],
  }),
  // The factory's own mailbox stopped, or its day is full (modules/insights/sources/mail-stopped.ts); repaired on Connections.
  MAIL_STOPPED: rule({
    kind: 'MAIL_STOPPED',
    category: 'ALERT',
    label: 'No mail leaves the factory',
    view: INTEGRATIONS_VIEW,
    act: [INTEGRATIONS_MANAGE],
    decide: 'OPEN',
    live: ['email.mailbox_changed'],
  }),
  // Accidents nobody read, or without a word on how serious (modules/insights/sources/accidents.ts); opened on the accident. No word of health.
  ACCIDENT_REPORTED: rule({
    kind: 'ACCIDENT_REPORTED',
    category: 'ALERT',
    label: 'Accidents to read',
    view: SAFETY_INCIDENTS_VIEW,
    act: [SAFETY_INCIDENTS_MANAGE],
    decide: 'OPEN',
    live: ['incident.reported', 'incident.seen', 'incident.changed'],
  }),
  // Reports to INAIL that are due (the same file); who sends them has the right to the people of the accident.
  INAIL_DEADLINE: rule({
    kind: 'INAIL_DEADLINE',
    category: 'ALERT',
    label: 'Reports to INAIL that are due',
    view: SAFETY_INCIDENTS_VIEW,
    act: [SAFETY_INCIDENTS_PEOPLE],
    decide: 'OPEN',
    live: ['inail_filing.changed', 'incident.changed'],
  }),
  // Garments at the quality step or past it whose order has its final inspection still to come (modules/insights/sources/final-inspections.ts).
  FINAL_INSPECTION: rule({
    kind: 'FINAL_INSPECTION',
    category: 'ALERT',
    label: 'Finished garments that wait for their final inspection',
    view: QUALITY_INSPECTIONS_VIEW,
    act: [QUALITY_INSPECTIONS_RECORD],
    decide: 'OPEN',
    live: ['production.scan_recorded', 'quality.inspection_opened', 'quality.inspection_decided', 'quality.inspection_cancelled', 'quality.garments_released', 'quality.release_reversed'],
  }),
  // A repaired protective garment that waits for its safety check (modules/insights/sources/repair-checks.ts), signed on the repair.
  REPAIR_TO_CHECK: rule({
    kind: 'REPAIR_TO_CHECK',
    category: 'ALERT',
    label: 'Repaired garments that wait for their safety check',
    view: SALES_REPAIRS_VIEW,
    act: [SALES_REPAIRS_CHECK],
    decide: 'OPEN',
    live: ['repair.stage_changed', 'repair.safety_checked'],
  }),
  // Returned pieces that arrived and have no grade (modules/insights/sources/returns-to-inspect.ts): opened on the return where they are graded.
  RETURN_TO_INSPECT: rule({
    kind: 'RETURN_TO_INSPECT',
    category: 'ALERT',
    label: 'Returned goods that wait to be looked at',
    view: SALES_RETURNS_VIEW,
    act: [SALES_RETURNS_INSPECT],
    decide: 'OPEN',
    live: ['return.received', 'return.received_back', 'return.graded', 'return.status_changed'],
  }),
  // A finished garment on a hold place (modules/insights/sources/garments-on-hold.ts): opened where the stock is moved.
  GARMENT_ON_HOLD: rule({
    kind: 'GARMENT_ON_HOLD',
    category: 'ALERT',
    label: 'Finished garments in quarantine',
    view: INVENTORY_STOCK_VIEW,
    act: [QUALITY_LOTS_RELEASE],
    decide: 'OPEN',
    live: ['return.decided', 'inventory.moved', 'inventory.count_applied', 'inventory.written_off'],
  }),
  // A packed shipment that leaves with a delivery note and has none (modules/insights/sources/notes-missing.ts): written on its page.
  NOTE_MISSING: rule({
    kind: 'NOTE_MISSING',
    // One person's own act, not news for everybody: a row of theirs on Today.
    category: 'APPROVAL',
    label: 'Packed goods without their delivery note',
    view: SHIPPING_VIEW,
    act: [SHIPPING_DDT_ISSUE],
    decide: 'OPEN',
    live: ['shipment.status_changed', 'shipment.packing_changed', 'ddt.issued', 'ddt.cancelled'],
  }),
  // The next act of ours on a return whose goods are here (modules/insights/sources/return-turns.ts): decide what was looked at, order the
  // replacement, make the repair, write the note of what goes back as it came. Each to whoever may do it.
  RETURN_TURN: rule({
    kind: 'RETURN_TURN',
    // One person's own act, not news for everybody: a row of theirs on Today.
    category: 'APPROVAL',
    label: 'Returns that wait for you',
    view: SALES_RETURNS_VIEW,
    act: [SALES_RETURNS_DECIDE, SHIPPING_DDT_ISSUE],
    decide: 'OPEN',
    live: ['return.received', 'return.received_back', 'return.graded', 'return.decided', 'return.replacement_ordered', 'return.status_changed', 'repair.created', 'repair.stage_changed', 'ddt.source_issued', 'ddt.source_cancelled'],
  }),
  // The next act of ours on a repair (factory-domain sales/repairs/turn; its safety check is REPAIR_TO_CHECK).
  REPAIR_TURN: rule({
    kind: 'REPAIR_TURN',
    // One person's own act, not news for everybody: a row of theirs on Today.
    category: 'APPROVAL',
    label: 'Repairs that wait for you',
    view: SALES_REPAIRS_VIEW,
    act: [SALES_REPAIRS_MANAGE, WORKORDERS_MANAGE, WORKORDERS_RELEASE, SALES_REPAIRS_RECEIVE, SALES_REPAIRS_SHIP],
    decide: 'OPEN',
    live: ['repair.created', 'repair.changed', 'repair.stage_changed', 'repair.safety_checked', 'repair_estimate.sent', 'repair_estimate.answered', 'repair_estimate.withdrawn', 'workorder.created', 'workorder.released', 'workorder.status_changed', 'production.scan_recorded'],
  }),
  // A goods receipt with every yes that could not be posted (inventory/receipts/released): for whoever receives goods there.
  RECEIPT_STOPPED: rule({
    kind: 'RECEIPT_STOPPED',
    // One person's own act, not news for everybody: a row of theirs on Today.
    category: 'APPROVAL',
    label: 'Goods that could not be posted',
    view: INVENTORY_STOCK_VIEW,
    act: [INVENTORY_RECEIVE],
    decide: 'OPEN',
    live: ['inventory.receipt_released', 'inventory.receipt_posted'],
  }),
  // An invoice of a supplier that waits for one more person's yes; a customer late with their money whom nobody reminds.
  SUPPLIER_INVOICE_YES: rule({
    kind: 'SUPPLIER_INVOICE_YES',
    category: 'APPROVAL',
    label: "Suppliers' invoices waiting for your yes",
    view: PAYABLES_VIEW,
    act: [PAYABLES_APPROVE],
    decide: 'OPEN',
    live: ['supplier_invoice.received', 'supplier_invoice.changed', 'supplier_invoice.matched', 'supplier_invoice.difference_accepted', 'supplier_invoice.first_approved', 'supplier_invoice.approved', 'supplier_invoice.approval_withdrawn', 'supplier_invoice.disputed', 'supplier_invoice.reopened', 'supplier_invoice.voided'],
  }),
  CUSTOMER_LATE: rule({
    kind: 'CUSTOMER_LATE',
    category: 'ALERT',
    label: 'Customers late with a payment, and nobody reminds them',
    view: RECEIVABLES_VIEW,
    act: [RECEIVABLES_REMINDERS_MANAGE],
    decide: 'OPEN',
    live: ['invoice.issued', 'payment.recorded', 'payment.allocated', 'payment.allocation_reversed', 'payment.voided', 'payment_reminder.prepared', 'payment_reminder.sent', 'payment_reminder.skipped', 'payment_reminder.cancelled', 'reminder_stop.changed'],
  }),
  // Work with an answer, not an alert for everybody: it stands in "Needs you" of whoever may give it (modules/insights/sources/data-asked.ts).
  DATA_ASKED: rule({
    kind: 'DATA_ASKED',
    category: 'APPROVAL',
    label: 'People who asked about their own data and wait for your answer',
    view: PRIVACY_REQUESTS_VIEW,
    act: [PRIVACY_REQUESTS_MANAGE],
    decide: 'OPEN',
    live: ['privacy.request_changed'],
  }),
  // The reader's own requests for a yes whose record changed since (modules/insights/sources/approval-tasks.ts): only who asked can ask again,
  // so it is theirs alone (APPROVAL), never an alert for everybody. A purchase order left alone is also for who may send it.
  YES_AGAIN: rule({
    kind: 'YES_AGAIN',
    category: 'APPROVAL',
    label: 'Your requests that must be asked again',
    view: APPROVALS_VIEW,
    act: [APPROVALS_REQUEST, PURCHASING_SEND],
    decide: 'OPEN',
    live: ['approval.requested', 'approval.decided', 'approval.withdrawn', 'approval.stale'],
  }),
  // Calls for a hurt person without a report (modules/insights/sources/hurt-reports.ts), answered on Machines & safety › Incidents.
  HURT_REPORT: rule({
    kind: 'HURT_REPORT',
    category: 'ALERT',
    label: 'Calls for a hurt person without a report',
    view: SAFETY_INCIDENTS_VIEW,
    act: [SAFETY_INCIDENTS_MANAGE],
    decide: 'OPEN',
    live: ['help_call.answered', 'incident.reported', 'incident.changed'],
  }),
  // Office sign-ins of people who left (modules/insights/sources/left-sign-ins.ts), closed on People › Everybody.
  LEFT_SIGN_IN_OPEN: rule({
    kind: 'LEFT_SIGN_IN_OPEN',
    category: 'ALERT',
    label: 'People who left and can still sign in',
    view: 'users.view',
    act: ['users.deactivate'],
    decide: 'OPEN',
    live: ['leaver.started', 'leaver.step_done', 'leaver.ended'],
  }),
  // Yeses one person said to their own asks while nobody else could (modules/insights/sources/said-alone.ts): a second person looks at them once.
  SAID_ALONE: rule({
    kind: 'SAID_ALONE',
    category: 'ALERT',
    label: 'Yeses one person said alone',
    view: 'audit.read',
    act: ['approvals.decide'],
    decide: 'OPEN',
    live: [],
  }),
  // An Owner no mail reaches (modules/insights/sources/owners-unreached.ts), opened on their page.
  OWNER_UNREACHED: rule({
    kind: 'OWNER_UNREACHED',
    category: 'ALERT',
    label: 'Owners no mail reaches',
    view: 'users.view',
    act: ['users.deactivate'],
    decide: 'OPEN',
    live: ['email.address_unblocked', 'email.status_changed', 'email.bounce_noted', 'company.bank_details_changed'],
  }),
  // A paper that checked pieces wait for (modules/insights/sources/missing-papers.ts), added in one window.
  PAPER_MISSING: rule({
    kind: 'PAPER_MISSING',
    category: 'ALERT',
    label: 'Papers that pieces or boxes wait for',
    view: CERTIFICATES_VIEW,
    act: [DECLARATIONS_MANAGE, CERTIFICATES_MANAGE],
    decide: 'OPEN',
    live: ['quality.release_waits', 'quality.garments_released', 'compliance.type_change_found', 'compliance.type_change_decided', 'style.compliance_document_issued', 'style.compliance_document_replaced', 'style.compliance_document_taken_back', 'compliance.certificate_changed'],
  }),
  // Products nobody spoke about yet (modules/insights/sources/product-protection.ts): answered in the list, many in one press.
  PRODUCT_PROTECTION: rule({
    kind: 'PRODUCT_PROTECTION',
    // The own act of who edits the products, not news for everybody: a row of theirs on Today.
    category: 'APPROVAL',
    label: 'Products: do they protect the rider?',
    view: PRODUCT_STYLES_VIEW,
    act: [PRODUCT_STYLES_MANAGE],
    decide: 'OPEN',
    live: ['style.created', 'style.duplicated', 'style.updated', 'style.status_changed'],
  }),
  // Supplier invoices to look at (modules/insights/sources/supplier-invoices.ts), opened on Finance › We must pay.
  SUPPLIER_INVOICES: rule({
    kind: 'SUPPLIER_INVOICES',
    category: 'ALERT',
    label: 'Supplier invoices to look at',
    view: PAYABLES_VIEW,
    act: [PAYABLES_APPROVE],
    decide: 'OPEN',
    live: ['supplier_invoice.received', 'supplier_invoice.changed', 'supplier_invoice.matched', 'supplier_invoice.difference_accepted', 'supplier_invoice.first_approved', 'supplier_invoice.approved', 'supplier_invoice.approval_withdrawn', 'supplier_invoice.disputed', 'supplier_invoice.reopened', 'supplier_invoice.voided'],
  }),
  // Bills from abroad that need our own Italian document (modules/insights/sources/self-invoices-due.ts), opened on the bill.
  SELF_INVOICE_DUE: rule({
    kind: 'SELF_INVOICE_DUE',
    category: 'ALERT',
    label: 'Bills from abroad: their Italian document',
    view: PAYABLES_VIEW,
    act: [INVOICES_MANAGE],
    decide: 'OPEN',
    live: ['supplier_invoice.received', 'supplier_invoice.changed', 'self_invoice.changed', 'e_invoicing.settings_changed', 'invoice.issued', 'invoice.sdi_status_changed'],
  }),
  // B-W2b-307: an SMV change proposed by someone else, waiting for a second person (never its proposer).
  SMV_CHANGE: rule({
    kind: 'SMV_CHANGE',
    category: 'APPROVAL',
    label: 'SMV changes waiting for your approval',
    view: PRODUCT_ROUTING_VIEW,
    act: [PRODUCT_SMV_APPROVE],
    decide: 'OPEN',
    live: ['smv_version.changed'],
  }),
  // B-W2b-307: an inspection plan version submitted for approval (never by its author or anyone who saved it).
  PLAN_VERSION: rule({
    kind: 'PLAN_VERSION',
    category: 'APPROVAL',
    label: 'Inspection plan versions waiting for your approval',
    view: QUALITY_PLANS_VIEW,
    act: [QUALITY_PLANS_APPROVE],
    decide: 'OPEN',
    live: ['inspection_plan.changed', 'inspection_plan.version_approved'],
  }),
  // B-W2b-307: a request of the approval engine addressed to me (by name, or to a role I hold there), never my own; decided
  // in Home › Approvals' review (the change, the re-check, the signature its rule asks).
  APPROVAL_TASK: rule({
    kind: 'APPROVAL_TASK',
    category: 'APPROVAL',
    label: 'Requests waiting for your yes',
    view: APPROVALS_VIEW,
    act: [APPROVALS_DECIDE],
    decide: 'REVIEW',
    live: ['approval.requested', 'approval.decided', 'approval.withdrawn', 'approval.stale'],
  }),
  // B-W2b-385: an inquiry waiting for us over a working day (modules/insights/sources/inquiries.ts): the assignee's, or while
  // nobody has it, everyone's who answers the company's inquiries.
  INQUIRY_WAITING: rule({
    kind: 'INQUIRY_WAITING',
    category: 'ALERT',
    label: 'Inquiries waiting for an answer over a working day',
    view: SALES_INQUIRIES_VIEW,
    act: [SALES_INQUIRIES_MANAGE],
    decide: 'OPEN',
    live: ['inquiry.received', 'inquiry.changed', 'inquiry.closed'],
  }),
  // A question from outside with no page of its own (modules/insights/sources/outside-asks.ts): gone with our answer, or when it is marked done.
  OUTSIDE_ASKS: rule({
    kind: 'OUTSIDE_ASKS',
    category: 'ALERT',
    label: 'Questions of the accountant, suppliers and workshops',
    view: THREADS_READ,
    act: [ACCOUNTING_EXPORT, PURCHASING_SEND],
    decide: 'OPEN',
    live: ['thread.message_posted'],
  }),
  // B-W2b-386: shipments that will miss their promise or may (modules/insights/sources/shipments-at-risk.ts), for the dispatch
  // desk of their site.
  SHIPMENT_AT_RISK: rule({
    kind: 'SHIPMENT_AT_RISK',
    category: 'ALERT',
    label: 'Shipments at risk of missing their promise date',
    view: SHIPPING_VIEW,
    act: [SHIPPING_MANAGE],
    decide: 'OPEN',
    live: ['shipment.created', 'shipment.status_changed', 'shipment.packing_changed', 'shipment.hold_placed', 'shipment.hold_released', 'shipment.split', /* B-OS-011 */ 'shipment.garments_moved', 'sales_order.promise_changed'],
  }),
  // B-W2b-388: my reminders that came back (platform/tasks/reminders): Done or Put off from Today, opened on their record.
  REMINDER: rule({
    kind: 'REMINDER',
    category: 'TASK',
    label: 'Your reminders that came back',
    view: HOME_VIEW,
    act: [HOME_VIEW],
    decide: 'OPEN',
    live: ['reminder.set', 'reminder.came_back', 'reminder.changed'],
  }),
  RULE_ALERT: rule({
    kind: 'RULE_ALERT',
    category: 'ALERT',
    label: 'Alerts of the exception rules for you',
    view: ALERTS_VIEW,
    act: [ALERTS_HANDLE],
    decide: 'OPEN',
    live: ['alert.raised', 'alert.acknowledged', 'alert.assigned', 'alert.snoozed', 'alert.resolved'],
  }),
})

/** The person and the moment the list is computed for. */
export interface Viewer {
  readonly actor: Actor
  /** The office user's id (the session's actor). */
  readonly personId: string
  readonly today: BusinessDate
  readonly now: Date
}

export interface AttentionScope {
  readonly companyId: string | null
  readonly siteId: string | null
  readonly partyId: string | null
}

export interface AttentionRecord {
  /** The record's model name (SalesOrder, WorkOrder, Lot, Invoice, Quote, PurchaseOrder, …). */
  readonly type: string
  readonly id: string
  /** Its number or code, as the row's chip shows it. */
  readonly label: string
}

/** The amounts a row may carry; each field has a grain (AMOUNT_GRAINS). */
export const AMOUNT_FIELDS = ['netAmount', 'purchaseAmount', 'marginPct', 'marginAmount'] as const
export type AmountField = (typeof AMOUNT_FIELDS)[number]
export const AMOUNT_GRAINS: Readonly<Record<AmountField, Grain>> = Object.freeze({ netAmount: 'price', purchaseAmount: 'cost', marginPct: 'margin', marginAmount: 'cost' })

export interface CandidateAmounts {
  readonly currency: string
  /** The document's selling value, net, in minor units (price grain). */
  readonly netAmount?: number | null
  /** A purchase order's value at its prices, in minor units (cost grain). */
  readonly purchaseAmount?: number | null
  /** A quote's margin, % as a decimal string (margin grain). */
  readonly marginPct?: string | null
  /** A quote's margin in minor units (cost grain, as the quotes module shows it). */
  readonly marginAmount?: number | null
  /** The one the sentence quotes, for a reader with its grain. */
  readonly inSentence?: AmountField
}

/** A row a source found: what needs a person, before it is matched to the viewer. */
export interface AttentionCandidate {
  readonly kind: AttentionKind
  /** The kind's state of this row (LATE | AT_RISK, QUARANTINE | BLOCKED, REJECTED | ERROR | …). */
  readonly state: string
  readonly severity: Severity
  readonly record: AttentionRecord
  readonly scope: AttentionScope
  readonly sentence: Phrase
  readonly blocks: Phrase | null
  readonly due: BusinessDate | null
  /** Where the law counts hours: the moment itself, so that of two rows of one day the earlier hour stands first. Never sent. */
  readonly dueAt?: Date
  /** Since when it waits (its age). */
  readonly since: Date
  /** The permissions that act on THIS row, when only some of the kind's do (a style's blockers). */
  readonly act?: readonly Permission[]
  /** The people who may not act on it (four eyes: who asked, who received, who scanned). */
  readonly notBy?: readonly string[]
  /** The grain the decision rests on (a margin-floor approval needs the margin grain). */
  readonly needsGrain?: Grain
  /** Why it is mine when the record says so (the person follows the entry up). */
  readonly why?: (personId: string) => Phrase | null
  readonly amounts?: CandidateAmounts | null
  /** Tells apart rows of one record (a customer's DDTs per company and month). */
  readonly subKey?: string
  /**
   * The codes that make the row's condition beside its state, due date and since (a work order's blocked checks, an
   * entry's open duties): a resolved row comes back when they change (conditionOf).
   */
  readonly condition?: readonly string[]
  /** Where the row opens on its record, as a notification says it (`message:<id>`): the web's link goes there. */
  readonly anchor?: string | null
}

/** The row's key: `<kind>:<record id>[:<sub key>]`, stable while the row needs a person. */
export const rowKeyOf = (candidate: Pick<AttentionCandidate, 'kind' | 'record' | 'subKey'>): string =>
  `${candidate.kind}:${candidate.record.id}${candidate.subKey ? `:${candidate.subKey}` : ''}`

/** What decides whether a row is the viewer's (a source may ask it before an expensive read). */
export type ActingQuestion = Pick<AttentionCandidate, 'kind' | 'scope' | 'act' | 'notBy' | 'needsGrain'>

/**
 * The permission the viewer acts on the row with, or null when the row is not theirs: the viewer sees the record (the
 * kind's view permission over its company, site and party), holds one of the permissions that act on it there, is not
 * someone four eyes exclude, and holds the grain the decision rests on.
 */
export function actingPermission(viewer: Viewer, question: ActingQuestion): Permission | null {
  const kindRule = KIND_RULES[question.kind]
  const record: ScopedRecord = question.scope
  if (!can(viewer.actor, kindRule.view, record)) return null
  const act = (question.act ?? kindRule.act).find((permission) => can(viewer.actor, permission, record))
  if (act === undefined) return null
  if (question.notBy?.includes(viewer.personId)) return null
  if (question.needsGrain !== undefined && !heldGrains(viewer.actor).has(question.needsGrain)) return null
  return act
}

/** Why the row is the viewer's, as a phrase (`why.<KIND>.<permission>`), or null when it is not (actingPermission). */
export function whyMine(viewer: Viewer, candidate: AttentionCandidate): Phrase | null {
  const act = actingPermission(viewer, candidate)
  if (act === null) return null
  return candidate.why?.(viewer.personId) ?? phrase(whyKey(candidate.kind, act))
}

/** The kinds whose records the actor can see somewhere: the sources worth reading for them. */
export function sourcesFor(actor: Actor): AttentionKind[] {
  return ATTENTION_KINDS.filter((kind) => holds(actor, KIND_RULES[kind].view))
}

/** The kinds the actor may act on somewhere: the tiles of Today (0 is an answer). */
export function tileKindsFor(actor: Actor): AttentionKind[] {
  return ATTENTION_KINDS.filter((kind) => holds(actor, KIND_RULES[kind].view) && KIND_RULES[kind].act.some((permission) => holds(actor, permission)))
}

// ---- the row as the viewer gets it ---------------------------------------------------------------------------------------

export interface ItemAmounts {
  readonly currency: string
  readonly netAmount?: number
  readonly purchaseAmount?: number
  readonly marginPct?: string
  readonly marginAmount?: number
}

/** A phrase as the web gets it: its key and params (no English). */
export interface PhraseRef {
  readonly key: string
  readonly params: WordParams
}

export interface AttentionItem {
  /** `<kind>:<record id>[:<sub key>]`: stable while the row needs attention. */
  readonly key: string
  /** Its condition's fingerprint (conditionOf): what an action on the row holds for. */
  readonly condition: string
  readonly kind: AttentionKind
  readonly state: string
  readonly category: Category
  readonly severity: Severity
  readonly severityWord: string
  readonly group: Group
  readonly record: AttentionRecord
  /** Where it opens on its record (`message:<id>`); absent: the record itself. */
  readonly anchor?: string
  readonly companyId: string | null
  readonly siteId: string | null
  readonly partyId: string | null
  /** In English, with its amount when the reader holds its grain (for callers without a catalogue). */
  readonly sentence: string
  readonly why: string
  readonly blocks: string | null
  /** The same as phrases, for the reader's language. */
  readonly words: { readonly sentence: PhraseRef; readonly why: PhraseRef; readonly blocks: PhraseRef | null }
  /** The figure the sentence quotes, when the reader holds its grain (the web shows it beside the sentence). */
  readonly sentenceFigure: AmountField | null
  readonly due: { readonly date: BusinessDate; readonly days: number; readonly word: 'OVERDUE' | 'TODAY' | 'SOON' | null } | null
  /** The moment of a due date that has one (AttentionCandidate.dueAt): it ranks, and is never sent. */
  readonly dueAt?: Date | undefined
  readonly since: Date
  readonly ageDays: number
  readonly decide: DecideMode
  readonly amounts: ItemAmounts | null
}

export const DAY_MS = 86_400_000
const dayNumber = (date: BusinessDate): number => Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) / DAY_MS
/** Whole days from `from` to `to`. */
export const daysFrom = (from: BusinessDate, to: BusinessDate): number => Math.round(dayNumber(to) - dayNumber(from))

export function dueWord(days: number): 'OVERDUE' | 'TODAY' | 'SOON' | null {
  if (days < 0) return 'OVERDUE'
  if (days === 0) return 'TODAY'
  return days <= SOON_DAYS ? 'SOON' : null
}

/** Now: overdue or urgent; Today: due today, or needs action; This week: due within 7 days, or when you can. */
export function groupOf(severity: Severity, dueDays: number | null): Group {
  if (severity === 'HIGH' || (dueDays !== null && dueDays < 0)) return 'NOW'
  if (dueDays === null) return severity === 'MEDIUM' ? 'TODAY' : 'THIS_WEEK'
  if (dueDays === 0) return 'TODAY'
  return dueDays <= SOON_DAYS ? 'THIS_WEEK' : 'LATER'
}

/** The amounts the reader's grains reach (none: null). The one rule for the row and its sentence. */
export function visibleAmounts(amounts: CandidateAmounts | null | undefined, grains: ReadonlySet<Grain>): ItemAmounts | null {
  if (!amounts) return null
  const shown: { -readonly [Field in keyof ItemAmounts]: ItemAmounts[Field] } = { currency: amounts.currency }
  let any = false
  for (const field of AMOUNT_FIELDS) {
    const value = amounts[field]
    if (value === null || value === undefined || !grains.has(AMOUNT_GRAINS[field])) continue
    ;(shown as Record<string, unknown>)[field] = value
    any = true
  }
  return any ? shown : null
}

/** An amount in words: `EUR 1200.00`, or `margin 18.2 %`. */
export function amountWords(field: AmountField, amounts: ItemAmounts): string | null {
  const value = amounts[field]
  if (value === undefined) return null
  if (field === 'marginPct') return `margin ${new Dec(String(value)).toFixed(1)} %`
  const minor = value as number
  return `${field === 'marginAmount' ? 'margin ' : ''}${amounts.currency} ${fromMinorUnits(minor, amounts.currency).toFixed(minorPlaces(amounts.currency))}`
}

/** The page's company and site filters (the top bar's switcher). */
export interface ScopeFilter {
  readonly companyId?: string | undefined
  /** A site and its company: rows of the site, and the company's rows that belong to no site (an order, an invoice). */
  readonly site?: { readonly id: string; readonly companyId: string } | null | undefined
}

/** Whether a row falls inside the filter. A tenant-wide row (no company: a shared style) belongs to every company. */
export function matchesScope(row: Pick<AttentionScope, 'companyId' | 'siteId'>, filter: ScopeFilter): boolean {
  if (filter.companyId && row.companyId !== null && row.companyId !== filter.companyId) return false
  if (filter.site) {
    if (row.siteId !== null) return row.siteId === filter.site.id
    return row.companyId === null || row.companyId === filter.site.companyId
  }
  return true
}

// ---- rank and pages ---------------------------------------------------------------------------------------------------

const SEVERITY_RANK: Readonly<Record<Severity, number>> = Object.freeze({ HIGH: 0, MEDIUM: 1, LOW: 2 })
const NO_DUE = '9999-12-31'

/** A row's place in the rank: severity (a person was hurt: before all of them), due date, with its hour where the law counts hours (none last), age (oldest first), key. */
export type RankKey = readonly [number, string, string, string]

export const rankKeyOf = (item: Pick<AttentionItem, 'kind' | 'severity' | 'due' | 'dueAt' | 'since' | 'key'>): RankKey => [FIRST_KINDS.has(item.kind) ? -1 : SEVERITY_RANK[item.severity], item.dueAt?.toISOString() ?? item.due?.date ?? NO_DUE, item.since.toISOString(), item.key]

export function compareRankKeys(a: RankKey, b: RankKey): number {
  if (a[0] !== b[0]) return a[0] - b[0]
  for (const index of [1, 2, 3] as const) {
    if (a[index] !== b[index]) return a[index] < b[index] ? -1 : 1
  }
  return 0
}

export const compareItems = (a: AttentionItem, b: AttentionItem): number => compareRankKeys(rankKeyOf(a), rankKeyOf(b))

/** The cursor after a row: its rank key, base64url JSON (opaque to the web). */
export const cursorAfter = (item: AttentionItem): string => Buffer.from(JSON.stringify(rankKeyOf(item))).toString('base64url')

/** The rank key a cursor names, or null for a cursor that is not one. */
export function parseCursor(cursor: string): RankKey | null {
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (!Array.isArray(value) || value.length !== 4 || typeof value[0] !== 'number' || !value.slice(1).every((part) => typeof part === 'string')) return null
    return value as unknown as RankKey
  } catch {
    return null
  }
}

/**
 * One page of ranked rows after the cursor (rows ranked after the last one shown, so a row decided meanwhile never shifts
 * the next page), with the cursor of the next page.
 */
export function pageOf<Item extends AttentionItem>(items: readonly Item[], cursor: RankKey | null, limit: number): { readonly items: Item[]; readonly nextCursor: string | null } {
  const after = cursor === null ? items : items.filter((item) => compareRankKeys(rankKeyOf(item), cursor) > 0)
  const page = after.slice(0, limit)
  return { items: page, nextCursor: after.length > limit ? cursorAfter(page[page.length - 1]!) : null }
}

// ---- the tiles ----------------------------------------------------------------------------------------------------------

export interface AttentionCounts {
  readonly total: number
  /** Overdue or urgent. */
  readonly now: number
  readonly byCategory: Readonly<Record<Category, number>>
  readonly byKind: readonly { readonly kind: AttentionKind; readonly label: string; readonly count: number }[]
}

/** The tiles: one per kind the person acts on (0 is an answer), plus any kind a row has; each count = its rows. */
export function countsOf(items: readonly AttentionItem[], tileKinds: readonly AttentionKind[]): AttentionCounts {
  const byCategory = { APPROVAL: 0, ALERT: 0, TASK: 0, MENTION: 0 } as Record<Category, number>
  const byKind = new Map<AttentionKind, number>(tileKinds.map((kind) => [kind, 0]))
  for (const item of items) {
    byCategory[item.category] += 1
    byKind.set(item.kind, (byKind.get(item.kind) ?? 0) + 1)
  }
  return {
    total: items.length,
    now: items.filter((item) => item.group === 'NOW').length,
    byCategory,
    byKind: ATTENTION_KINDS.filter((kind) => byKind.has(kind)).map((kind) => ({ kind, label: KIND_RULES[kind].label, count: byKind.get(kind)! })),
  }
}

/** What people do about an alert (insights/actions): Today is read again after one, for everyone who sees the row. */
export const ACTION_EVENTS: readonly EventType[] = Object.freeze(['attention.assigned', 'attention.resolved', 'attention.acknowledged', 'attention.snoozed'])

/** Every event any of these kinds refreshes on, sorted (the web's GET /live filter for Today); with alerts, the actions'. */
export function liveEventsOf(kinds: readonly AttentionKind[]): EventType[] {
  const actions = kinds.some((kind) => KIND_RULES[kind].category === 'ALERT') ? ACTION_EVENTS : []
  return [...new Set([...kinds.flatMap((kind) => KIND_RULES[kind].live), ...actions])].sort()
}
