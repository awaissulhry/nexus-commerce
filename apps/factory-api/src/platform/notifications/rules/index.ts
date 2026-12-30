import { SOFTER_RULE_NOTICES } from '../../admin/rules/softer'
import type { FanOutRule } from '../fan-out'
import { ALERT_RULES } from './alerts'
import { APPROVAL_RULES } from './approvals'
import { ASSIGNMENT_RULES } from './assignments'
import { OUTSIDE_ASK_RULES } from './outside-asks'
import { THREAD_RULES } from './threads'
// B-W2a-35: machine requests to maintenance, jobs to their technician.
import { PEOPLE_RULES } from './people'
import { PLANT_RULES } from './plant'
// B-W2a-65: a safety complaint's alert to the owner and quality.
import { COMPLAINT_RULES } from './complaints'
// The factory's own mailbox lets no mail out: at once to who manages the connections.
import { MAILBOX_RULES } from '../../email-out/mailbox/notices'
// B-W2b-24: the restore drill's reminder (a RESTORE_DRILL_DUE timer fired: SYSTEM to the people who see Security & health).
import { RESTORE_DRILL_RULES } from '../../timers/restore-drill'
// B-W2b-35: a help call to the type's responder team (ALERT to its office members, or to the site's team leaders).
import { CALL_RULES } from '../../../modules/production/calls/notices'
import { DESIGNER_ASK_RULES } from '../../../modules/production/calls/designer-asks'
// The customer's answer to the piece that was made first: to who prints the rest.
import { FIRST_PIECE_RULES } from '../../../modules/production/one-first/notices'
// B-W2b-42: a working-time limit alert to the roles the limit names.
import { LIMIT_RULES } from '../../../modules/people/limits/notices'
// B-W2b-96: a machine request routed to a team or technician, and escalated to a person.
import { ROUTING_RULES } from '../../../modules/plant/requests/notices'
// B-W2b-118: a quality alert rule fired (ALERT to its audience; a test to the person who asked).
import { QUALITY_ALERT_RULES } from '../../../modules/quality/rules/notices'
// B-W2b-125: a new incident report to the safety roles; an INAIL filing's reminders before and at its 48-hour deadline.
import { INCIDENT_RULES } from '../../../modules/safety/incidents/notices'
import { RELEASE_WAIT_RULES } from '../../../modules/quality/final/notices'
// A supplier answered a claim in its portal.
import { CLAIM_RULES } from '../../../modules/purchasing/claims/notices'
// A stock count waits for its second person, or for who may correct the stock.
import { COUNT_NOTICE_RULES } from '../../../modules/inventory/counts/notices'
// B-W2b-177: a document of a record stops being valid soon (SYSTEM to the record's owner and followers).
import { EXPIRY_RULES } from '../../files/expiry/notices'
// B-W2b-F17: the holder of a dead link with no renewer asked for a new one (SYSTEM to the person who made the link).
import { LINK_RULES } from '../../links/notices'
// The first visit by a link (to who made it); a login that is possible now (to who made the customer).
import { PARTNER_NOTICE_RULES } from '../../auth/partners/notices'
import { LOGIN_NOTICE_RULES } from '../../auth/office/notices'
// B-W2b-226: change requests and change orders (PRD-175: who triages, the style's owner, approvers, the author, supervisors).
import { CHANGE_RULES } from '../../../modules/product/changes/notices'
// B-W2b-307: the approval engine's requests to their deciders and the decision to who asked; an SMV change to its approvers.
import { APPROVAL_TASK_NOTICES } from '../../../modules/insights/sources/approval-tasks'
import { SMV_CHANGE_NOTICES } from '../../../modules/insights/sources/smv-changes'
// B-W2b-385: following in depth (a followed saved view changed, a followed record's status moved) and the follow-ups NT1:01-03.
import { FOLLOWING_RULES } from '../view-follow/rules'
import { FOLLOW_UP_RULES } from './follow-ups'
// B-W2b-394: a team-inbox mail given to a person; its follow-up that came with no answer.
import { TEAM_INBOX_RULES } from '../../email-in/team-inbox/notify'
// B-W2b-398: a tracking problem raised on a shipment on its way (ALERT to the dispatch desk of its site).
import { TRACKING_PROBLEM_RULES } from '../../../modules/shipping/exceptions/notices'
// A customer's package: asked, changed, agreed, taken back, to stop; a proposal of the packing bench.
import { PACKAGE_NOTICE_RULES } from '../../../modules/shipping/packages/notices'
// B-W2b-402: a payment received (to who follows the customer and whose orders it pays), a deposit paid (production may start).
import { PAYMENT_NOTICE_RULES } from '../../../modules/receivables/notices/rules'
// B-W2b-403: money notifications (an invoice rejected by SDI, invoices overdue, a reconciliation difference).
import { BANK_ACCOUNT_RULES } from './bank-account'
import { MONEY_RULES } from './money'
import { SUPPLIER_INVOICE_YES_NOTICES } from '../../../modules/payables/to-pay/yes-notices'
import { CLAIM_SETTLED_NOTICES } from '../../../modules/payables/to-pay/claim-notices'
import { SUPPLIER_ANSWER_NOTICES } from '../../../modules/purchasing/confirm/notices'
import { ORDER_HELD_NOTICES } from '../../../modules/purchasing/order-now/notices'
// B-W2b-GB29 (G217): a schedule published to the floor, to the leaders of the lines it covers.
import { SCHEDULE_PUBLISH_RULES } from '../../../modules/planning/schedule/notices'
// B-W2b-GB29 (G221): a pre-production gate marked done or started before, to its owner.
import { GATE_OWNER_RULES } from '../../../modules/planning/milestones/notices'
// B-TH-015: a new request to the people who answer requests.
import { REQUEST_RULES } from './requests'
// B-TH-068: a person added to a record by a colleague ("added you"), a colleague taken out of a project.
import { PROJECT_RULES } from './projects'
// B-PR-42b: the production supervisor told once per change and customer (ASSIGNMENT; the backup when newly named).
import { PRODUCTION_SUPERVISOR_RULES } from './production-supervisor'
// B-PR-32: the factory told of every customer action on its production (to the order's supervisor and the customer's backup).
import { BRAND_PRODUCTION_RULES } from './brand-production'
// owr-s3-asks: a customer's other answers, "I paid", a thing we asked by hand done, a file it asks us for (to who acts on its orders).
import { ARRIVAL_RULES } from './arrivals'
import { CUSTOMER_ANSWER_RULES } from './customer-answers'
// The designer's wall: what a factory designer hands over waits for the office; what the office answers them.
import { DESIGNER_RULES } from './designer'
// B-SA-041: a work-order change proposed (to who may apply it), applied or left as is (to its proposer).
import { WORK_ORDER_CHANGE_RULES } from '../../../modules/production/work-order-changes/notices'
// B-CP-021: the customer changed its own price in its portal (one alert to the order's maker and the Owner, price holders only).
import { BRAND_PRICE_NOTICE_RULES } from '../../../modules/sales/brand-prices/notices'

/**
 * The fan-out's rules, one file per source (B-W2a-20: mentions and followed records, assignments, approvals). A step that
 * adds a source of notifications adds its file here, one line (a merge point): B-W2a-33 the alerts its rules raise
 * (category ALERT, the rule's recipients), B-W2a-23 a finished export (SYSTEM, its asker).
 */
export const FAN_OUT_RULES: readonly FanOutRule[] = Object.freeze([...THREAD_RULES,
  ...OUTSIDE_ASK_RULES, ...ASSIGNMENT_RULES, ...APPROVAL_RULES, ...PLANT_RULES, ...PEOPLE_RULES,
  // B-W2a-33: the exception rules' alerts (ALERT to the rule's recipients; ASSIGNMENT to an alert's assignee).
  ...ALERT_RULES,
  // B-W2a-65: a safety complaint (ALERT to who acknowledges it and who follows complaints up).
  ...COMPLAINT_RULES,
  // The factory's own mailbox stopped or its day is full (ALERT to the holders of integrations.manage); done when mail goes again.
  ...MAILBOX_RULES,
  // Five wrong codes ended the mailed link of an office person (ALERT to who sent it).
  ...LOGIN_NOTICE_RULES,
  // B-W2b-24: the restore drill is due within 14 days (SYSTEM to the holders of security.view).
  ...RESTORE_DRILL_RULES,
  // B-W2b-35: a station called for help (ALERT to the responder team's office members).
  ...CALL_RULES,
  // A worker's question to the designer (ALERT to the designers on the order; nobody on it: to who may put one on it).
  ...DESIGNER_ASK_RULES,
  ...FIRST_PIECE_RULES,
  // B-W2b-42: a working-time limit alert (ALERT to the roles the limit names).
  ...LIMIT_RULES,
  // B-W2b-96: a machine request routed (ASSIGNMENT to the team's or technician's office accounts), escalated (ALERT).
  ...ROUTING_RULES,
  // B-W2b-118: a quality alert rule fired (ALERT to the rule's audience, or the person who tested it).
  ...QUALITY_ALERT_RULES,
  // B-W2b-125: a new incident report (ALERT to safety.incidents.manage); an INAIL filing's reminders (ALERT to safety.incidents.people).
  ...INCIDENT_RULES,
  // quality.release_waits (ASSIGNMENT to who keeps the missing paper, or may release a checked basket as the second person).
  ...RELEASE_WAIT_RULES,
  // inventory.count_changed, submitted (APPROVAL to who may say the second yes, or apply it); settled when it is answered.
  ...COUNT_NOTICE_RULES,
  ...CLAIM_RULES,
  // B-W2b-177: a document expires within 30, then 7 days (SYSTEM to who added it and the record's followers).
  ...EXPIRY_RULES,
  // B-W2b-F17: a dead link with no renewer asked for again (SYSTEM to who made the link, with the reader's note).
  ...LINK_RULES,
  // partner_user.signed_in, the first visit (SYSTEM to who made the link); privacy.notice_published, the first portal terms (SYSTEM to who
  // made a customer that has no login yet).
  ...PARTNER_NOTICE_RULES,
  // B-W2b-226: a change request raised or decided; a change order's approval asked or decided, its release (SYSTEM / APPROVAL).
  ...CHANGE_RULES,
  // B-W2b-307: approval.requested (APPROVAL to its deciders), approval.decided (APPROVAL to who asked), an SMV change proposed (APPROVAL to its approvers).
  ...APPROVAL_TASK_NOTICES,
  ...SMV_CHANGE_NOTICES,
  // purchase_order.confirmed, .changes_proposed, .declined: what the supplier answered, to who sent the order; the order's next step settles it.
  ...SUPPLIER_ANSWER_NOTICES,
  // purchase_order.sent, .cancelled, .link_sent: an order that could not go has gone, or goes no more: what told somebody of it is done.
  ...ORDER_HELD_NOTICES,
  // A request to buy answered (to who asked), an inquiry given to a person, a product-safety report (ALERT to who assesses them).
  ...FOLLOW_UP_RULES,
  // B-W2b-394: a team-inbox mail given to a member (ASSIGNMENT, notifications.mail.assigned), its follow-up due (to its assignee or the members).
  ...TEAM_INBOX_RULES,
  // B-W2b-398: shipment.tracking_problem_raised (ALERT to who manages shipments at its site).
  ...TRACKING_PROBLEM_RULES,
  // package.moved of the customer (ASSIGNMENT, a stop ALERT) or a bench's proposal, to who may answer packages.
  ...PACKAGE_NOTICE_RULES,
  // B-W2b-402: payment.recorded (SYSTEM to the customer's followers and the makers of the orders it pays), payment.deposit_paid (SYSTEM to the order's maker and who releases work orders).
  ...PAYMENT_NOTICE_RULES,
  // B-W2b-403: invoice.sdi_status_changed REJECTED (ALERT to its issuer and followers), payment_reminder.prepared by the ladder
  // (SYSTEM to the customer's followers and reminder approvers), integrity_checks.ran with a payments check failed (ALERT to the bank matchers).
  ...MONEY_RULES,
  // The factory's own bank account changed: every Owner, always at once.
  ...BANK_ACCOUNT_RULES,
  // A supplier's invoice waits for a yes (APPROVAL to who may say it, once); yes or no said (APPROVAL to who prepared it).
  ...SUPPLIER_INVOICE_YES_NOTICES,
  ...CLAIM_SETTLED_NOTICES,
  // B-W2b-GB29 (G217): planning.schedule_published with "Notify line leaders" on (SYSTEM to the leads of the lines it covers).
  ...SCHEDULE_PUBLISH_RULES,
  // B-W2b-GB29 (G221): order_gate.changed PASSED (SYSTEM) or STARTED_BEFORE (ALERT) to the gate's owner.
  ...GATE_OWNER_RULES,
  // B-TH-015: inquiry.received (ASSIGNMENT to who keeps inquiries over its company and customer, not its maker).
  ...REQUEST_RULES,
  // B-TH-068: thread.follower_added (ASSIGNMENT to the office person added), project.person_removed (SYSTEM to the colleague taken out).
  ...PROJECT_RULES,
  // B-PR-42b: brand_production.supervisor_changed (ASSIGNMENT to the supervisor now, once per change and customer; the new backup).
  ...PRODUCTION_SUPERVISOR_RULES,
  // B-PR-32: a customer's urgency marks, asks (one per batch), withdrawals, answered counter-offers and production approvals
  // (FOLLOWING / APPROVAL to the order's supervisor and the customer's backup, else production.brand.manage over the order).
  ...BRAND_PRODUCTION_RULES,
  // owr-s3-asks (N14): approval_request.answered where production's notices say nothing (a design, a changed order, a sample, a colour,
  // a leather), payment_notice.sent, partner_task.closed (what an office person asked by hand), customer_file_ask.asked — to the
  // holders of orders.manage over the customer (and who asked); "I paid" to who records payments and sees prices. Next round PR-11b:
  // customer_file_ask.withdrawn settles that ask's notice (no line).
  ...CUSTOMER_ANSWER_RULES,
  // portal_order_request.sent (a customer's new order, or one without a price to who sets it), return_request.sent: one bell each.
  ...ARRIVAL_RULES,
  ...DESIGNER_RULES,
  // B-SA-041: work_order_change.proposed (ASSIGNMENT to the work order's supervisor and followers with workorders.manage),
  // work_order_change.applied / declined (SYSTEM to the proposer).
  ...WORK_ORDER_CHANGE_RULES,
  // B-CP-021: sales_order.brand_price_changed_by_customer (ALERT to the order's maker and the Owner, each only with the price grain
  // over the order at fan-out; no amount in the words, never a thread line).
  ...BRAND_PRICE_NOTICE_RULES,
  // A rule of law, of safety or of money got softer, on whichever page (ALERT to the Owner, never to who did it).
  ...SOFTER_RULE_NOTICES,
  // B-W2b-385: notification.view_changed and the records' status moves (FOLLOWING to their followers). ALWAYS THE LAST: it only says that a record
  // changed. A person is told once for an event, by the first rule that names them, so one that says what happened goes before it.
  ...FOLLOWING_RULES])
