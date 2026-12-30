import type { AttentionKind } from '@nexus/factory-domain/insights/attention'
import type { Source } from './common'
import { missingPapers } from './missing-papers'
import { registerDuty, styleHold } from './compliance'
import { invoiceSdi, invoiceToIssue } from './invoicing'
import { mailToSort } from './mail'
import { dataAsked } from './data-asked'
import { privacyDuty } from './privacy'
import { scanCorrection, scanRefusal, workOrderHeld } from './production'
import { poNotConfirmed, poProposal } from './purchasing'
import { lotHold } from './quality'
import { receiptStopped } from './receipts'
import { orderPromise, quoteApproval } from './sales'
import { mentioned, taskDue } from './personal'
import { ruleAlerts } from './alerts'
import { ncrDecision } from './ncr-decisions'
// B-W2b-190: order requests customers sent from the portal.
import { portalOrderRequest } from './portal-order-requests'
import { quoteOrderWaits } from './quote-orders-waiting'
import { returnRequests } from './return-requests'
import { portalChangeRequests } from './portal-change-requests'
// B-W2b-189: what suppliers sent in the portal that waits for a check (profile changes, documents).
import { supplierChange, supplierDocument } from './supplier-changes'
// B-W2b-F13b: delivery addresses customers added in the portal, waiting for our check.
import { deliveryAddress } from './delivery-addresses'
// B-W2b-307: change orders, SMV changes and inspection plan versions waiting for my approval, and the approval engine's requests.
import { changeOrderApproval } from './change-orders'
import { smvChange } from './smv-changes'
import { planVersion } from './plan-versions'
import { approvalTask, yesAgain } from './approval-tasks'
// B-W2b-385 (NT1:02): inquiries waiting for us over a working day.
import { inquiryWaiting } from './inquiries'
// B-W2b-386: shipments at risk of missing their promise.
import { shipmentsAtRisk } from './shipments-at-risk'
// B-W2b-388: my reminders that came back.
import { reminders } from './reminders'
import { garmentsOnHold } from './garments-on-hold'
import { productProtection } from './product-protection'
import { repairChecks } from './repair-checks'
// B-SA-044: work-order changes waiting for who may apply them.
import { workOrderChanges } from './work-order-changes'
import { designerWaits } from './designer-waits'
import { outsideAsks } from './outside-asks'
import { floorAsks } from './floor-asks'
import { accidentsReported, inailDeadlines } from './accidents'
import { hurtReports } from './hurt-reports'
import { leftSignIns } from './left-sign-ins'
import { ownersUnreached } from './owners-unreached'
import { machinesBroken } from './machines'
import { mailStopped } from './mail-stopped'
import { returnsToInspect } from './returns-to-inspect'
import { notesMissing } from './notes-missing'
import { returnTurns } from './return-turns'
import { repairTurns } from './repair-turns'
import { finalInspections } from './final-inspections'
import { supplierInvoiceYes } from '../../payables/to-pay/yes-notices'
import { customersLate } from '../../receivables/late-on-today'
import { supplierInvoices } from './supplier-invoices'
import { saidAlone } from './said-alone'
import { selfInvoicesDue } from './self-invoices-due'

/** One source per kind of Today (factory-domain insights/attention ATTENTION_KINDS). */
export const SOURCES: Readonly<Record<AttentionKind, Source>> = Object.freeze({
  ORDER_PROMISE: orderPromise,
  WORK_ORDER_HELD: workOrderHeld,
  LOT_HOLD: lotHold,
  INVOICE_SDI: invoiceSdi,
  QUOTE_APPROVAL: quoteApproval,
  PO_PROPOSAL: poProposal,
  PO_NOT_CONFIRMED: poNotConfirmed,
  SCAN_CORRECTION: scanCorrection,
  SCAN_REFUSAL: scanRefusal,
  INVOICE_TO_ISSUE: invoiceToIssue,
  REGISTER_DUTY: registerDuty,
  PRIVACY_DUTY: privacyDuty,
  STYLE_COMPLIANCE: styleHold,
  MAIL_TO_SORT: mailToSort,
  // B-W2a-20: the person's own rows (Today asks for them with `include`).
  TASK_DUE: taskDue,
  MENTION: mentioned,
  // B-W2a-33: my open alerts of the exception rules (Today asks for them with include=ALERTS).
  RULE_ALERT: ruleAlerts,
  // B-W2b-17: NCR decisions waiting for an approval (the Approvals tile).
  NCR_DECISION: ncrDecision,
  // B-W2b-190: order requests from the customer portal waiting for a decision (the Approvals tile).
  PORTAL_ORDER_REQUEST: portalOrderRequest,
  // The customer said yes and no order was made: who may make it.
  QUOTE_ORDER_WAITS: quoteOrderWaits,
  // A return a customer asked for, until our yes or no (the Approvals tile).
  RETURN_REQUEST: returnRequests,
  // B-W2b-183: customers' change and cancel requests from the portal waiting for an answer (the Approvals tile).
  ORDER_CHANGE_REQUEST: portalChangeRequests,
  // B-W2b-189: suppliers' changes of addresses and contacts, and their documents, waiting for a check (the Approvals tile).
  SUPPLIER_CHANGE: supplierChange,
  SUPPLIER_DOCUMENT: supplierDocument,
  // B-W2b-F13b: delivery addresses customers added in the portal, waiting for our check (the Approvals tile).
  DELIVERY_ADDRESS: deliveryAddress,
  // B-W2b-307 (PLT-085; AW2:01-03): every request that needs my yes, in the Approvals tile and Home › Approvals.
  CHANGE_ORDER: changeOrderApproval,
  SMV_CHANGE: smvChange,
  PLAN_VERSION: planVersion,
  APPROVAL_TASK: approvalTask,
  // B-W2b-385 (NT1:02): an inquiry waiting for us over a working day, the assignee's or (nobody has it) the answerers'.
  INQUIRY_WAITING: inquiryWaiting,
  // B-W2b-386 (LOG-110): shipments at risk of missing their promise, for the dispatch desk of their site.
  SHIPMENT_AT_RISK: shipmentsAtRisk,
  // B-W2b-388 (COL-041): my reminders that came back (Today asks for them with include=TASKS).
  REMINDER: reminders,
  // B-SA-044 (R1, P5): PROPOSED work-order changes for who may apply them (workorders.manage over the work order), in the Approvals tile.
  WORK_ORDER_CHANGE: workOrderChanges,
  // The designer's wall: what waits for one press of the office (the Approvals tile; opened in the order's chat).
  DESIGNER_WAITS: designerWaits,
  OUTSIDE_ASKS: outsideAsks,
  // A worker's question to the designer (the Approvals tile; answered or given to a designer on the row).
  FLOOR_ASK: floorAsks,
  // The floor calls: broken machines nobody goes to yet.
  MACHINE_BROKEN: machinesBroken,
  // The factory's own mailbox lets no mail out (integrations.manage; repaired on Connections).
  MAIL_STOPPED: mailStopped,
  // Accidents to read or to judge, and the hours the law gives for the report to INAIL.
  ACCIDENT_REPORTED: accidentsReported,
  INAIL_DEADLINE: inailDeadlines,
  FINAL_INSPECTION: finalInspections,
  // Repaired protective garments that wait for their safety check.
  REPAIR_TO_CHECK: repairChecks,
  RETURN_TO_INSPECT: returnsToInspect,
  // Finished garments in quarantine, until Quality said what comes next.
  GARMENT_ON_HOLD: garmentsOnHold,
  // The next act of ours on a return whose goods are here, and on a repair.
  RETURN_TURN: returnTurns,
  // Packed goods without their delivery note.
  NOTE_MISSING: notesMissing,
  REPAIR_TURN: repairTurns,
  // Goods that have their yes and could not be posted.
  RECEIPT_STOPPED: receiptStopped,
  YES_AGAIN: yesAgain,
  // A supplier's invoice that waits for a yes this reader may say.
  SUPPLIER_INVOICE_YES: supplierInvoiceYes,
  // A customer late with their money whom nobody reminds.
  CUSTOMER_LATE: customersLate,
  DATA_ASKED: dataAsked,
  // Closed calls for a hurt person without a report.
  HURT_REPORT: hurtReports,
  // People who left and can still sign in to the office.
  LEFT_SIGN_IN_OPEN: leftSignIns,
  SAID_ALONE: saidAlone,
  OWNER_UNREACHED: ownersUnreached,
  // A paper that checked pieces wait for.
  PAPER_MISSING: missingPapers,
  // Supplier invoices that need work before anybody can say yes, one row for each company.
  // Products nobody said yet if they protect their rider: one row with the number.
  PRODUCT_PROTECTION: productProtection,
  SUPPLIER_INVOICES: supplierInvoices,
  SELF_INVOICE_DUE: selfInvoicesDue,
})
