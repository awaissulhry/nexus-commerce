import { z } from 'zod'
import { CERTIFICATES_VIEW } from '../compliance/certificates/permissions'
// B-W2b-314: a material below its planning minimum is the stock's (inventory.stock.view).
import { INVENTORY_STOCK_VIEW } from '../inventory/permissions'
import type { Permission } from '../core/permissions'
import { INVOICES_VIEW } from '../invoicing/permissions'
// B-W2b-42: a working-time limit alert names a site and a limit, never a person: the roster's own reading permission.
import { PEOPLE_SHIFTS_VIEW } from '../people/shifts/permissions'
import { PLANNING_VIEW } from '../planning/permissions'
// B-W2b-350: a supplier's status change is seen on its record, the party (parties.view).
import { PARTIES_VIEW } from '../parties/permissions'
import { PURCHASING_VIEW } from '../purchasing/permissions'
import { QUALITY_HOLDS_VIEW } from '../quality/holds/permissions'
import { ORDERS_VIEW } from '../sales/orders/permissions'
// B-W2b-385 (NT1:04): a return that arrived after its deadline is seen on the return (sales.returns.view).
import { SALES_RETURNS_VIEW } from '../sales/returns/permissions'
import { APPROVALS_VIEW } from '../approvals/permissions'
// B-TH-012: a company's request numbering is seen under numbering (numbering.view: the admin reads the series).
import { NUMBERING_VIEW } from '../numbering/permissions'
// B-W2b-409: a missing proof of exit is seen on its shipment (shipping.view).
import { SHIPPING_VIEW } from '../shipping/permissions'
import type { TimerKind } from '../timers/rules'

/**
 * B-W2b-416: an order below its margin floor is seen with the margin grain (`money.margin`, auth/grains: a grain travels in
 * the grants as this permission, over the role's companies and customers): the flag is the margin grain wherever it shows.
 */
const MARGIN_GRAIN = 'money.margin' satisfies Permission

/** B-W2b-24: seeing a connection (auth/permissions/catalogue INTEGRATIONS_VIEW; named here so the catalogue is not imported). */
const INTEGRATIONS_VIEW = 'integrations.view' satisfies Permission

/** The jobs and their runs are read under Security & health (named here so the catalogue is not imported). */
const SECURITY_VIEW = 'security.view' satisfies Permission

/** B-TH-071: reading a project is reading its thread (named here so the catalogue is not imported). */
const THREADS_READ = 'threads.read' satisfies Permission

/**
 * The kinds of exception rule (B-W2a-33; ANA-036 exception rules, PLT-100 time-based triggers; design home.alerts
 * "Rules": "order at risk of being late · hold longer than 24 h · material short for a released order · certificate
 * expiring · approval overdue", admin.automation "Reminders & timers": "30 days before a certificate expires → tell
 * Compliance"), pure. A rule (AlertRule) is one of these kinds with its numbers, its place, whom it tells, how and how
 * often; the kind says what it watches, which numbers it takes, which record an alert names, and who may see that alert
 * (the record's own view permission over the record's company, site and party).
 *
 *   CONDITION   evaluated by the scheduler every few minutes (and again for one record after the events that change it):
 *               a record that meets the condition raises an alert; an alert whose record no longer meets it is
 *               resolved by the system (CLEARED).
 *   DATE        fires relative to a record's date through ONE date timer per record (timers/rules): the scheduler keeps
 *               the timers in step with the dates; when a timer's time comes, it raises the alert; the alert clears when
 *               the record no longer has the date in its window (renewed, invoiced).
 *
 * The kinds ship as BUILT-IN rules for every tenant (switched on, the design's "the factory's exceptions ship ready"),
 * each telling the holders of one system role. B-W2b-24 adds the design's last built-in, "integration failing" (the
 * connections' health: the gateway's lastOkAt / lastErrorAt of each account). Kinds are upper case text in the database,
 * so a new one needs no migration.
 */

// B-W2b-24: INTEGRATION_FAILING (the design's last built-in), from the connections' health.
// B-W2b-42: WORKING_TIME_LIMIT (MES-232), a site's people close to or over a working-time limit.
// B-W2b-314: LOW_STOCK (SCM-281), a material below its planning minimum at a site.
// B-W2b-350: the supply alerts (SCM-174) beside PO_NOT_CONFIRMED (not confirmed in time): PO_CONFIRMED_LATE (confirmed later
// than needed) and SUPPLIER_STATUS_CHANGED (a supplier put on hold, blocked, limited or made inactive).
// B-W2b-385 (NT1:04, B-W2b-341's gap): RETURN_ARRIVED_LATE, a return whose goods reached the dock after their deadline.
// B-W2b-409 (LOG-089): EXIT_PROOF_MISSING, an export whose proof of exit is still missing after its declaration's days.
// B-W2b-416 (FIN-050): MARGIN_BELOW_FLOOR, an order whose margin (estimated now, or final) is below its margin floor.
// B-W2b-GB02 (G146, B-W2b-392's gap): STAMP_DUTY_DUE, a stamp duty quarter not paid N days before its F24 due day.
// B-TH-012 (threads plan L2-G03): REQUEST_NUMBERING_MISSING, a company that receives requests (a customer portal on, or
// inquiry addresses in force) with no active INQUIRY series: a request would wait silently.
// B-TH-071 (threads plan TH-5, PROJ-G14, PROJ.home-F04): PROJECT_STALE, an open project past its target date whose conversation
// has had no message for 14 days: its LEAD is told "close or update it" (platform/notifications/rules/alerts.ts: the lead only).
// JOB_FAILING: work that runs by itself (the night's and the hour's jobs) failed several times or did not run for twice its time: the Owner is told.
export const RULE_KINDS = ['ORDER_LATE_RISK', 'HOLD_TOO_LONG', 'MATERIAL_SHORT', 'APPROVAL_OVERDUE', 'PO_NOT_CONFIRMED', 'CERTIFICATE_EXPIRING', 'INVOICE_DEADLINE', 'INTEGRATION_FAILING', 'WORKING_TIME_LIMIT', 'LOW_STOCK', 'PO_CONFIRMED_LATE', 'SUPPLIER_STATUS_CHANGED', 'RETURN_ARRIVED_LATE', 'EXIT_PROOF_MISSING', 'MARGIN_BELOW_FLOOR', 'STAMP_DUTY_DUE', 'REQUEST_NUMBERING_MISSING', /* B-TH-071 */ 'PROJECT_STALE', 'JOB_FAILING'] as const
export type RuleKind = (typeof RULE_KINDS)[number]
export const isRuleKind = (value: unknown): value is RuleKind => typeof value === 'string' && (RULE_KINDS as readonly string[]).includes(value)

export const RULE_TRIGGERS = ['CONDITION', 'DATE'] as const
export type RuleTrigger = (typeof RULE_TRIGGERS)[number]

export const ALERT_SEVERITIES = ['INFO', 'WARNING', 'CRITICAL'] as const
export type AlertSeverity = (typeof ALERT_SEVERITIES)[number]

export const ALERT_CHANNELS = ['IN_APP', 'EMAIL'] as const
export type AlertChannel = (typeof ALERT_CHANNELS)[number]

/** Words in the two languages of the office. */
export interface Words {
  readonly en: string
  readonly it: string
}

/** An event after which a record's condition may have changed, and the payload key naming the record. */
export interface Recheck {
  readonly event: string
  readonly key: string
}

export interface KindSpec {
  readonly kind: RuleKind
  readonly trigger: RuleTrigger
  /** The record an alert names (its type in Alert.recordType). */
  readonly recordType: string
  /** Seeing the record: an alert of this kind is shown only to who holds this over the record's company, site, party. */
  readonly view: Permission
  /** The rule's numbers: a strict object with its defaults (the threshold column). */
  readonly threshold: z.ZodType<Record<string, number | boolean>>
  /** The built-in rule every tenant gets. */
  readonly builtIn: {
    readonly name: Words
    readonly threshold: Readonly<Record<string, number | boolean>>
    readonly severity: AlertSeverity
    readonly cooldownMinutes: number
    /** The system role (template key) it tells. */
    readonly recipientRole: string
  }
  /** What it watches, in a few words (the rules list's kind column, Today's tile). */
  readonly label: Words
  /** DATE kinds: the timer kind it sets (one timer per record and rule). */
  readonly timer?: TimerKind
  /** The events after which one record is evaluated again at once (the next scheduled pass does it anyway). */
  readonly recheck: readonly Recheck[]
}

const whole = (min: number, max: number) => z.number().int().min(min).max(max)

const spec = (content: KindSpec): KindSpec => Object.freeze(content)

export const KINDS: Readonly<Record<RuleKind, KindSpec>> = Object.freeze({
  ORDER_LATE_RISK: spec({
    kind: 'ORDER_LATE_RISK',
    trigger: 'CONDITION',
    recordType: 'SalesOrder',
    view: ORDERS_VIEW,
    // Promised within this many days and still being made (confirmed, in production), or past its promise (any open order).
    threshold: z.strictObject({ daysBeforePromise: whole(0, 30).default(3) }),
    builtIn: { name: { en: 'Order at risk of being late', it: 'Ordine a rischio di ritardo' }, threshold: { daysBeforePromise: 3 }, severity: 'WARNING', cooldownMinutes: 1440, recipientRole: 'planner' },
    label: { en: 'Orders at risk of being late', it: 'Ordini a rischio di ritardo' },
    recheck: [
      { event: 'sales_order.status_changed', key: 'orderId' },
      { event: 'sales_order.promise_changed', key: 'orderId' },
    ],
  }),
  HOLD_TOO_LONG: spec({
    kind: 'HOLD_TOO_LONG',
    trigger: 'CONDITION',
    recordType: 'QualityHold',
    view: QUALITY_HOLDS_VIEW,
    // A quality hold still ACTIVE this many hours after it was placed.
    threshold: z.strictObject({ hours: whole(1, 720).default(24) }),
    builtIn: { name: { en: 'Hold longer than 24 hours', it: 'Blocco da più di 24 ore' }, threshold: { hours: 24 }, severity: 'WARNING', cooldownMinutes: 1440, recipientRole: 'quality_inspector' },
    label: { en: 'Holds that last too long', it: 'Blocchi che durano troppo' },
    recheck: [
      { event: 'quality.hold_released', key: 'holdId' },
      { event: 'quality.hold_changed', key: 'holdId' },
    ],
  }),
  MATERIAL_SHORT: spec({
    kind: 'MATERIAL_SHORT',
    trigger: 'CONDITION',
    recordType: 'WorkOrder',
    view: PLANNING_VIEW,
    // The planning run's open SHORT exceptions of a released (or started) work order; no numbers of its own.
    threshold: z.strictObject({}),
    builtIn: { name: { en: 'Material short for a released work order', it: 'Materiale mancante per un ordine di lavoro rilasciato' }, threshold: {}, severity: 'CRITICAL', cooldownMinutes: 1440, recipientRole: 'planner' },
    label: { en: 'Material short for released work orders', it: 'Materiale mancante per ordini di lavoro rilasciati' },
    recheck: [],
  }),
  APPROVAL_OVERDUE: spec({
    kind: 'APPROVAL_OVERDUE',
    trigger: 'CONDITION',
    recordType: 'Quote',
    // B-W2b-377: every approval request (the engine's ApprovalTask as well as a quote's), seen by whoever reads approvals.
    view: APPROVALS_VIEW,
    // A quote's approval request, or a request of the approval engine, still PENDING this many hours after it was asked.
    threshold: z.strictObject({ hours: whole(1, 720).default(24) }),
    builtIn: { name: { en: 'Approval waiting more than 24 hours', it: 'Approvazione in attesa da più di 24 ore' }, threshold: { hours: 24 }, severity: 'WARNING', cooldownMinutes: 1440, recipientRole: 'finance' },
    label: { en: 'Approvals overdue', it: 'Approvazioni in ritardo' },
    recheck: [
      { event: 'quote.approval_decided', key: 'quoteId' },
      { event: 'quote.reopened', key: 'quoteId' },
      { event: 'quote.cancelled', key: 'quoteId' },
      // B-W2b-377: a request of the approval engine decided, taken back or found changed.
      { event: 'approval.decided', key: 'taskId' },
      { event: 'approval.withdrawn', key: 'taskId' },
      { event: 'approval.stale', key: 'taskId' },
    ],
  }),
  PO_NOT_CONFIRMED: spec({
    kind: 'PO_NOT_CONFIRMED',
    trigger: 'CONDITION',
    recordType: 'PurchaseOrder',
    view: PURCHASING_VIEW,
    // A purchase order still SENT (no answer from the supplier) past its confirm-by time (B-W2a-52/69); one sent without a
    // confirm-by: this many days after it went out.
    threshold: z.strictObject({ days: whole(1, 30).default(2) }),
    builtIn: { name: { en: 'Purchase order not confirmed', it: 'Ordine di acquisto non confermato' }, threshold: { days: 2 }, severity: 'INFO', cooldownMinutes: 1440, recipientRole: 'buyer' },
    label: { en: 'Purchase orders not confirmed', it: 'Ordini di acquisto non confermati' },
    recheck: [
      { event: 'purchase_order.confirmed', key: 'purchaseOrderId' },
      { event: 'purchase_order.declined', key: 'purchaseOrderId' },
      { event: 'purchase_order.changes_proposed', key: 'purchaseOrderId' },
      { event: 'purchase_order.cancelled', key: 'purchaseOrderId' },
      // B-W2a-52: a change makes the order a draft again (no longer waiting for the supplier).
      { event: 'purchase_order.revision_started', key: 'purchaseOrderId' },
      // B-W2a-69: the alert follows the order's current confirm-by: a moved deadline is checked again at once.
      { event: 'purchase_order.confirm_by_moved', key: 'purchaseOrderId' },
    ],
  }),
  CERTIFICATE_EXPIRING: spec({
    kind: 'CERTIFICATE_EXPIRING',
    trigger: 'DATE',
    recordType: 'Certificate',
    view: CERTIFICATES_VIEW,
    // This many days (calendar, or working days of the certificate's company) before a VALID certificate's last valid day.
    threshold: z.strictObject({ daysBefore: whole(1, 365).default(30), workingDays: z.boolean().default(false) }),
    builtIn: { name: { en: 'Certificate expiring', it: 'Certificato in scadenza' }, threshold: { daysBefore: 30, workingDays: false }, severity: 'CRITICAL', cooldownMinutes: 1440, recipientRole: 'quality_inspector' },
    label: { en: 'Certificates expiring', it: 'Certificati in scadenza' },
    timer: 'CERTIFICATE_EXPIRY',
    recheck: [{ event: 'compliance.certificate_expired', key: 'certificateId' }],
  }),
  INVOICE_DEADLINE: spec({
    kind: 'INVOICE_DEADLINE',
    trigger: 'DATE',
    recordType: 'Ddt',
    view: INVOICES_VIEW,
    // This many days (working days of the DDT's company by default) before the last day to invoice a DDT's goods.
    threshold: z.strictObject({ daysBefore: whole(0, 15).default(3), workingDays: z.boolean().default(true) }),
    builtIn: { name: { en: 'Invoice deadline coming', it: 'Scadenza di fatturazione vicina' }, threshold: { daysBefore: 3, workingDays: true }, severity: 'WARNING', cooldownMinutes: 1440, recipientRole: 'finance' },
    label: { en: 'Shipped goods near their invoice deadline', it: 'Merce spedita vicina alla scadenza di fatturazione' },
    timer: 'INVOICE_DEADLINE',
    recheck: [],
  }),
  INTEGRATION_FAILING: spec({
    kind: 'INTEGRATION_FAILING',
    trigger: 'CONDITION',
    recordType: 'IntegrationAccount',
    view: INTEGRATIONS_VIEW,
    // B-W2b-24: an ACTIVE connection whose last call failed after its last success, and no call has worked for this many
    // hours (never one: since its first failure). A paused or disabled one is a person's choice, not a failure.
    threshold: z.strictObject({ hours: whole(1, 168).default(1) }),
    builtIn: { name: { en: 'Connection failing', it: 'Collegamento in errore' }, threshold: { hours: 1 }, severity: 'CRITICAL', cooldownMinutes: 1440, recipientRole: 'admin' },
    label: { en: 'Connections failing', it: 'Collegamenti in errore' },
    recheck: [],
  }),
  JOB_FAILING: spec({
    kind: 'JOB_FAILING',
    trigger: 'CONDITION',
    // One alert for each topic (integration-health/jobs JOB_TOPICS), of the business as a whole: it names no job's error, no person, no amount.
    recordType: 'Tenant',
    view: SECURITY_VIEW,
    // This many failures one after the other; a job that did not run for twice its time, or hangs, needs no number.
    threshold: z.strictObject({ fails: whole(2, 20).default(3) }),
    // An hour, not a day: work that stops again after it ran must be told again.
    builtIn: { name: { en: 'Work that runs by itself went wrong', it: 'Un lavoro automatico non è riuscito' }, threshold: { fails: 3 }, severity: 'CRITICAL', cooldownMinutes: 60, recipientRole: 'owner' },
    label: { en: 'Work that runs by itself went wrong', it: 'Lavori automatici non riusciti' },
    recheck: [],
  }),
  WORKING_TIME_LIMIT: spec({
    kind: 'WORKING_TIME_LIMIT',
    trigger: 'CONDITION',
    // One alert per site and limit, never per person: it names no one and carries no figure (Statuto dei Lavoratori art. 4).
    recordType: 'Site',
    view: PEOPLE_SHIFTS_VIEW,
    // B-W2b-42: someone close to a limit (people/limits/checks NEAR_PERCENT), or over it, at a site whose attendance is on.
    threshold: z.strictObject({}),
    builtIn: { name: { en: 'Working-time limit close', it: 'Limite di orario vicino' }, threshold: {}, severity: 'WARNING', cooldownMinutes: 1440, recipientRole: 'admin' },
    label: { en: 'Working-time limits close or passed', it: 'Limiti di orario vicini o superati' },
    recheck: [],
  }),
  LOW_STOCK: spec({
    kind: 'LOW_STOCK',
    trigger: 'CONDITION',
    // B-W2b-314 (SCM-281): one alert per material (and colour, where the site keeps its own minimum) and site: what the site
    // has and expects (on hand + on order − reserved) is below the minimum of its planning parameters, at a company whose
    // warehouse rules keep the low-stock alerts on (the default). No numbers of its own: the minimum is planning's.
    recordType: 'Item',
    view: INVENTORY_STOCK_VIEW,
    threshold: z.strictObject({}),
    builtIn: { name: { en: 'Stock below its minimum', it: 'Scorta sotto il minimo' }, threshold: {}, severity: 'WARNING', cooldownMinutes: 1440, recipientRole: 'buyer' },
    label: { en: 'Materials below their minimum', it: 'Materiali sotto il minimo' },
    // Evaluated with every pass (the low-stock alerts are daily running): a recheck on every stock move would be too often.
    recheck: [],
  }),
  // B-W2b-350 (SCM-174 supply alerts; design purchasing.reports "alerts replace the buyer's own lists").
  PO_CONFIRMED_LATE: spec({
    kind: 'PO_CONFIRMED_LATE',
    trigger: 'CONDITION',
    // One alert per purchase order: an open line of a sent order (its next delivery, B-W2b-296's schedule) the supplier
    // confirmed at least this many days later than the day it is needed (the expediting worklist's CONFIRMED_LATE,
    // purchasing/expediting/worklist confirmedLaterByOf); the facts say the worst line and the customer orders it puts at risk.
    recordType: 'PurchaseOrder',
    view: PURCHASING_VIEW,
    threshold: z.strictObject({ days: whole(1, 60).default(1) }),
    builtIn: { name: { en: 'Purchase order confirmed later than needed', it: 'Ordine di acquisto confermato più tardi del necessario' }, threshold: { days: 1 }, severity: 'WARNING', cooldownMinutes: 1440, recipientRole: 'buyer' },
    label: { en: 'Purchase orders confirmed later than needed', it: 'Ordini di acquisto confermati più tardi del necessario' },
    recheck: [
      { event: 'purchase_order.confirmed', key: 'purchaseOrderId' },
      { event: 'purchase_order.dates_confirmed', key: 'purchaseOrderId' },
      { event: 'purchase_order.date_changed', key: 'purchaseOrderId' },
      { event: 'purchase_order.lines_cancelled', key: 'purchaseOrderId' },
      { event: 'purchase_order.lines_closed_short', key: 'purchaseOrderId' },
      { event: 'purchase_order.revision_started', key: 'purchaseOrderId' },
      { event: 'purchase_order.cancelled', key: 'purchaseOrderId' },
    ],
  }),
  SUPPLIER_STATUS_CHANGED: spec({
    kind: 'SUPPLIER_STATUS_CHANGED',
    trigger: 'CONDITION',
    // One alert per supplier (the party): its supplier status (B-W2b-311, SCM-008) was set to approved with conditions, on
    // hold, blocked or inactive within this many days, and it still has it; it clears when the status goes back (approved,
    // prospect) or the days pass. A new supplier's first status (prospect or approved, by the system) is no such change.
    recordType: 'Party',
    view: PARTIES_VIEW,
    threshold: z.strictObject({ days: whole(1, 90).default(7) }),
    builtIn: { name: { en: 'Supplier put on hold, blocked or limited', it: 'Fornitore sospeso, bloccato o con condizioni' }, threshold: { days: 7 }, severity: 'WARNING', cooldownMinutes: 1440, recipientRole: 'buyer' },
    label: { en: 'Supplier status changes', it: 'Cambi di stato dei fornitori' },
    recheck: [{ event: 'supplier.status_changed', key: 'partyId' }],
  }),
  // B-W2b-385 (NT1:04 "a late return arrival raises its alert"; B-W2b-341's late arrival was a reading only).
  RETURN_ARRIVED_LATE: spec({
    kind: 'RETURN_ARRIVED_LATE',
    trigger: 'CONDITION',
    // One alert per return: its goods were received (RECEIVED or INSPECTED, not closed yet) on a Rome day after the day they
    // were due back by (returns-depth/rules arrivalOf LATE: the withdrawal's 14 days, or the deadline the office set). It
    // clears when the return is closed (refunded or not). No numbers: late is late.
    recordType: 'ReturnAuthorisation',
    view: SALES_RETURNS_VIEW,
    threshold: z.strictObject({}),
    builtIn: { name: { en: 'Return arrived after its deadline', it: 'Reso arrivato dopo la scadenza' }, threshold: {}, severity: 'WARNING', cooldownMinutes: 1440, recipientRole: 'sales' },
    label: { en: 'Returns that arrived after their deadline', it: 'Resi arrivati dopo la scadenza' },
    recheck: [{ event: 'return.status_changed', key: 'returnId' }],
  }),
  // B-W2b-409 (LOG-089 "an alert when the MRN and the exit confirmation are still missing after N days"; art. 8 DPR 633/1972).
  EXIT_PROOF_MISSING: spec({
    kind: 'EXIT_PROOF_MISSING',
    trigger: 'CONDITION',
    // One alert per shipment that left with an export declaration whose exit is not confirmed (PACK_SENT or FILED) more than
    // the declaration's own days (CustomsDeclaration.alertAfterDays, default 30) after the goods left. It clears when the exit
    // is confirmed with its proof, or the declaration is removed. No numbers of its own: the days are each declaration's.
    recordType: 'Shipment',
    view: SHIPPING_VIEW,
    threshold: z.strictObject({}),
    builtIn: { name: { en: 'Proof of exit missing for an export', it: "Prova dell'uscita mancante per un'esportazione" }, threshold: {}, severity: 'WARNING', cooldownMinutes: 1440, recipientRole: 'finance' },
    label: { en: 'Exports without their proof of exit', it: "Esportazioni senza la prova dell'uscita" },
    recheck: [{ event: 'customs.declaration_changed', key: 'shipmentId' }],
  }),
  // B-W2b-416 (FIN-050 low-margin alert; "the margin floor of W2b-5 is set but nothing watches it").
  MARGIN_BELOW_FLOOR: spec({
    kind: 'MARGIN_BELOW_FLOOR',
    trigger: 'CONDITION',
    // One alert per sales order (confirmed, being made or on its way): its margin as estimated now — the final margin once
    // every work order is done — is below the floor it is held to (costing/profitability/floor: the Sales settings' floor of
    // its seller's roles, else the company's). It clears when the order is above it again or leaves those states. No
    // numbers of its own (the floors are the Sales settings'); its facts carry no figure.
    recordType: 'SalesOrder',
    view: MARGIN_GRAIN,
    threshold: z.strictObject({}),
    builtIn: { name: { en: 'Order below its margin floor', it: 'Ordine sotto il margine minimo' }, threshold: {}, severity: 'WARNING', cooldownMinutes: 1440, recipientRole: 'finance' },
    label: { en: 'Orders below their margin floor', it: 'Ordini sotto il margine minimo' },
    // Evaluated with every pass: a cost is posted on a work order (several orders), never on the order itself.
    recheck: [],
  }),
  // ---- B-W2b-GB02 (G146; B-W2b-392's gap "no reminder before a quarter's due day"; DM 17.6.2014 art. 6: the virtual stamp
  // duty of a quarter is paid by F24 by its due day).
  STAMP_DUTY_DUE: spec({
    kind: 'STAMP_DUTY_DUE',
    trigger: 'CONDITION',
    // One alert per stamp duty quarter of a company whose stamp duty switch is on: the quarter ended, it carries stamp duty
    // and its payment is not recorded, and its due day (invoicing/stamp-duty paymentDueOf) is at most this many days away or
    // has passed. It clears when the payment is recorded. Its facts carry no amount (the quarters' list shows it).
    recordType: 'StampDutyQuarter',
    view: INVOICES_VIEW,
    threshold: z.strictObject({ daysBefore: whole(0, 60).default(10) }),
    builtIn: { name: { en: 'Stamp duty due soon', it: 'Imposta di bollo in scadenza' }, threshold: { daysBefore: 10 }, severity: 'WARNING', cooldownMinutes: 1440, recipientRole: 'finance' },
    label: { en: 'Stamp duty quarters near their due day', it: 'Trimestri del bollo vicini alla scadenza' },
    recheck: [{ event: 'stamp_duty_quarter.changed', key: 'quarterId' }],
  }),
  // ---- end B-W2b-GB02
  // ---- B-TH-012: no request waits silently
  REQUEST_NUMBERING_MISSING: spec({
    kind: 'REQUEST_NUMBERING_MISSING',
    trigger: 'CONDITION',
    // One alert per company that receives requests (a customer's portal is on, or inquiry addresses are in force) and has no
    // ACTIVE INQUIRY series: the portal's New order is held and a mail to an inquiry address waits in Mail to sort. It clears
    // once a series is active. The facts say which doors are open, never a customer.
    recordType: 'Company',
    view: NUMBERING_VIEW,
    threshold: z.strictObject({}),
    builtIn: { name: { en: 'Requests have no numbering', it: 'Le richieste non hanno numerazione' }, threshold: {}, severity: 'CRITICAL', cooldownMinutes: 1440, recipientRole: 'admin' },
    label: { en: 'Companies whose requests have no numbering', it: 'Aziende le cui richieste non hanno numerazione' },
    recheck: [],
  }),
  // ---- end B-TH-012
  // ---- B-TH-071: a project nobody moves
  PROJECT_STALE: spec({
    kind: 'PROJECT_STALE',
    trigger: 'CONDITION',
    // One alert per open project (ACTIVE or ON_HOLD) past its target date whose thread has had no message for 14 days (none since
    // it was made that long ago: factory-domain projects/rules isStale). It clears when the project is closed, its target date is
    // moved, or a message is written. Told to the project's LEAD only (never the rule's whole role): it suggests Close or Update
    // and never acts. Snoozing the alert (up to 30 days) is the "snooze 7 days". The facts name no person.
    recordType: 'Project',
    view: THREADS_READ,
    threshold: z.strictObject({}),
    builtIn: { name: { en: 'Project past its target date and quiet', it: 'Progetto oltre la data obiettivo e fermo' }, threshold: {}, severity: 'INFO', cooldownMinutes: 1440, recipientRole: 'admin' },
    label: { en: 'Projects past their target date and quiet for 14 days', it: 'Progetti oltre la data obiettivo e senza messaggi da 14 giorni' },
    recheck: [
      { event: 'project.status_changed', key: 'projectId' },
      { event: 'project.changed', key: 'projectId' },
    ],
  }),
  // ---- end B-TH-071
})

/** The kinds of a trigger. */
export const kindsOf = (trigger: RuleTrigger): RuleKind[] => RULE_KINDS.filter((kind) => KINDS[kind].trigger === trigger)

/** The kinds a recheck event touches, with the payload key naming the record. */
export function recheckOf(eventType: string): { readonly kind: RuleKind; readonly key: string }[] {
  return RULE_KINDS.flatMap((kind) => KINDS[kind].recheck.filter((entry) => entry.event === eventType).map((entry) => ({ kind, key: entry.key })))
}

/** Every event type some kind rechecks on, sorted (the worker's handler listens to them). */
export const RECHECK_EVENTS: readonly string[] = Object.freeze([...new Set(RULE_KINDS.flatMap((kind) => KINDS[kind].recheck.map((entry) => entry.event)))].sort())

/** A rule's numbers as its kind reads them (defaults filled), or the problems. */
export function readThreshold(kind: RuleKind, value: unknown): { readonly ok: true; readonly threshold: Record<string, number | boolean> } | { readonly ok: false; readonly problems: string[] } {
  const parsed = KINDS[kind].threshold.safeParse(value ?? {})
  if (parsed.success) return { ok: true, threshold: parsed.data }
  return { ok: false, problems: parsed.error.issues.map((issue) => `${issue.path.join('.') || 'threshold'}: ${issue.message}`) }
}

/** The numbers of a rule as stored: its kind's defaults for anything missing or unreadable (a rule never stops working). */
export function thresholdOf(kind: RuleKind, value: unknown): Record<string, number | boolean> {
  const read = readThreshold(kind, value)
  return read.ok ? read.threshold : { ...KINDS[kind].builtIn.threshold }
}
