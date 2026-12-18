import type { FactoryClient } from '@nexus/factory-db'
import { isUuid } from '@nexus/factory-domain/core/ids'
import type { CommandTx } from '../../core/command'
import { hop, MAX_RECORD_HOPS, RECORD_PARENTS, recordRef, ref, type RecordHop } from '../files/record-parents'
import { fileRecordScope, type FileRecordScope } from '../files/record-scope'
import { wallPartyOf } from '../threads/records'

// ── PR-1 (next round 2026-12-18, the audit wall; P2 hard review claims 1 a–d, R3 § 7) ───────────────────────────────────────
/**
 * The scope ONE record's audit history is read in (platform/audit/read.ts readsWholeHistory: GET /audit/:recordType/:recordId, GET
 * /audit naming the record, and the values of a record timeline's changes). Office and system audit rows carry no customer
 * (core/command.ts auditRow takes the writer's party), so for a person limited to some customers the record itself is the only wall:
 * that person reads every row of the history only when it reaches the record's customer. Every record type the code audits is one of
 *
 *   finds its customer    the office's file scope (platform/files/record-scope.ts: the thread resolver, a child's parent, a work
 *                         order's customer, the table's party column) — and here, when that scope names no party but the history is
 *                         a customer's all the same, the record it is about (HISTORY_THROUGH: a change order → its style, a portal
 *                         person → its customer, a thread or a stored file → its record …)
 *   names no customer     NO_CUSTOMER_RECORDS, by design (a person, a setting, a machine, a size scale …): the company decides
 *   every customer        EVERY_CUSTOMER_RECORDS: a history written over several customers' goods (a price list, what a certificate
 *                         covers, a material's compliance profile, a cut order, an invoice run …) — and a certificate no brand holds
 *                         (its model text and its coverage name customers' products): only a person who reaches every customer
 *                         reads it whole; anyone else reads it as the log (rows stamped with a customer it reaches)
 *
 * A type none of this knows fails closed (every customer only); platform/audit/history-scope.vitest.test.ts lists every audited type
 * and its answer. A person who reaches every customer (the production unit) reads every history, as before.
 */

type Reader = FactoryClient | CommandTx
type AuditedRecord = { readonly recordType: string; readonly recordId: string }

const UNKNOWN: FileRecordScope = Object.freeze({ kind: 'unknown' })
const NONE: FileRecordScope = Object.freeze({ kind: 'none' })

/** Record types that name no customer, by design: their history is read like any record of its company. */
export const NO_CUSTOMER_RECORDS: ReadonlySet<string> = new Set([
  'AbsenceCode', 'AbsenceEntry', 'AccountMapping', 'AccountingSettings', 'ActualCostSettings', 'AlertRule', 'ApprovalRule', 'AqlProfile',
  'AttendanceAnomaly', 'AttendanceCorrection', 'AttendanceDay', 'AttendanceMonthClose', 'Badge', 'CaptureAddress', 'CarrierAccount', 'CarrierCutOff',
  'CauseCode', 'Chemical', 'ClockEvent', 'Colour', 'Company', 'CompanyBranding', 'CompanyEInvoiceSettings', 'ComplianceRequirement',
  'CostPerMinuteCalc', 'CostingSettings', 'CountSchedule', 'CrewMember', 'CrewSession', 'CronRun', 'Currency', 'DashboardLayout', 'DefaultLocation',
  'DefectCode', 'DeliveryTolerance', 'Department', 'DepositCancellationRule', 'Device', 'DigestSetting', 'DispositionCode', 'DocumentTemplate',
  'EarningsEntry', 'EmailIdentity', 'EmailTemplate', 'Employee', 'EmployeeSkill', 'ExchangeRate', 'FirstLoadStep', 'FitnessJudgement',
  'FloorSession', 'FloorSettings', 'GradeRule', 'GtinRange', 'HealthPlan', 'HealthVisit', 'HeldScan', 'HelpCallType', 'InailFiling',
  'IncentiveScheme', 'Incident', 'IncidentAction', 'IncidentPerson', 'InsightsSettings', 'InspectionPlan', 'InspectionPlanVersion',
  'InspectionTrigger', 'InstructionAcknowledgement', 'InstructionRecord', 'IntegrationAccount', 'InterestReferenceRate', 'InventorySettings',
  'KpiDefinition', 'LabourDay', 'LabourRate', 'LeatherGrade', 'Line', 'LineTarget', 'Machine', 'MachineAuthorisation', 'MachineCheckPlan',
  'MachineCheckResult', 'MachineCheckType', 'MachineClass', 'MachineSymptom', 'MaintenanceJob', 'MaintenanceRequest', 'MarketProfile',
  'MeasurementTemplate', 'MessageTemplate', 'NotificationPreference', 'NotifiedBody', 'NumberBlock', 'NumberSeries', 'OffStandardCode', 'Operation',
  'OperationTimeVersion', 'OptionEffect', 'OptionGroup', 'OptionValue', 'OrgArea', 'OverheadRule', 'OvertimeEntry', 'OvertimeRequest',
  'PackagingType', 'PayPeriod', 'PayablesSettings', 'PaymentTerms', 'PayrollCodeMapping', 'PayrollExport', 'PayrollExportLayout', 'PeopleLegalGate',
  'PeopleSettings', 'PeriodLock', 'Phrase', 'PhraseTranslation', 'Picklist', 'PicklistValue', 'PiecePaySwitch', 'PlanningSettings', 'PlantSettings',
  'PointOfMeasure', 'PpeIssue', 'PpeItem', 'PpeTextApproval', 'Printer', 'PrivacyDpia', 'PrivacyNotice', 'ProcessingActivity', 'ProductSettings',
  'ProductTypeProfile', 'ProductionSettings', 'PurchasingSettings', 'PushSubscription', 'QualityAlertRule', 'QualitySettings', 'QuoteTemplate',
  'ReceivablesSettings', 'RegulationOrStandard', 'RequestRoutingRule', 'RequiredDocumentRule', 'RestoreDrill', 'RestrictedSubstance',
  'RetentionRule', 'RetentionSweep', 'ReturnFeeRule', 'ReturnPolicy', 'RiskAssessment', 'RiskAssessmentSignature', 'RiskAssessmentVersion',
  'RiskMeasure', 'RlsNotice', 'Role', 'RoleSheet', 'RouteTemplate', 'SafetyAppointment', 'SafetyCourse', 'SafetyDataSheet', 'SafetyDeadline',
  'SalesSettings', 'Season', 'SecretValue', 'SecuritySettings', 'ShiftPattern', 'ShippingSettings', 'Site', 'Size', 'SizeCurve', 'SizeScale',
  'Skill', 'StaffNoticeAck', 'StampDutyQuarter', 'Station', 'StockCount', 'SupplierQuestionnaire', 'SvhcListVersion', 'TaxCode', 'Team',
  'TeamDayMissing', 'TeamInbox', 'Tenant', 'TimesheetApproval', 'TodayLayout', 'TrainingAttendance', 'TrainingRecord', 'TrainingSession',
  'ViewFollower', 'WorkCentre', 'Worker', 'WorkerNoticeAck', 'WorkerStatement', 'WorkingTimeRule',
])

/** Record types whose history is written over several customers' goods: read whole only by a person who reaches every customer. */
export const EVERY_CUSTOMER_RECORDS: ReadonlySet<string> = new Set([
  'AccountingExport', 'BankLine', 'BankStatement', 'CertificateCoverage', 'CutIssue', 'CutOrder', 'DataRequest', 'DispatchManifest', 'ExportJob',
  'FloorRefusedAction', 'FloorRoom', 'FloorSuggestion', 'FloorSyncEvent', 'HandoverNote', 'ImportJob', 'InboundEmail', 'InboundWebhook',
  'IntegrationErrorItem', 'InvoiceRun', 'LabourDispute', 'MaterialComplianceProfile', 'OrderStructure', 'PaymentProposal', 'PickupRequest',
  'PlanVersion', 'PlanningRun', 'PriceList', 'QualityHoldGroup', 'ReplyBatch', 'ReportRun', 'ReportSubscription', 'RibaBatch', 'RoleAssignment',
  'SavedView', 'StandardChange', 'StockAdjustment', 'Suppression', 'TeamRoom', 'TransferOrder', 'WhatIfScenario',
])

/**
 * Record types whose history is every customer's when the record itself names no customer: a certificate no brand holds (our own, or
 * a protector supplier's) carries its model text and the customers' styles it covers (modules/compliance/certificates keepsModelBack,
 * coverageWall: the page hides both from a person who does not reach every customer).
 */
export const EVERY_CUSTOMER_WITHOUT_PARTY: ReadonlySet<string> = new Set(['Certificate'])

/**
 * Records whose own scope may name no customer while their history is a customer's: read through the record named here, only when the
 * record's own scope names none (a change order is internal, yet about its style; a thread on a work order names no party).
 */
export const HISTORY_THROUGH: Readonly<Record<string, (client: Reader, id: string) => Promise<RecordHop>>> = Object.freeze({
  Alert: async (client, id) => hop(await client.alert.findUnique({ where: { id }, select: { recordType: true, recordId: true } }), (row) => recordRef(row.recordType, row.recordId)),
  ApprovalTask: async (client, id) => hop(await client.approvalTask.findUnique({ where: { id }, select: { recordType: true, recordId: true } }), (row) => recordRef(row.recordType, row.recordId)),
  AttentionAction: async (client, id) => hop(await client.attentionAction.findUnique({ where: { id }, select: { recordType: true, recordId: true } }), (row) => recordRef(row.recordType, row.recordId)),
  ChangeOrder: async (client, id) => hop(await client.changeOrder.findUnique({ where: { id }, select: { styleId: true } }), (row) => ref('Style', row.styleId)),
  ChangeRequest: async (client, id) => hop(await client.changeRequest.findUnique({ where: { id }, select: { workOrderId: true, styleId: true } }), (row) => ref('WorkOrder', row.workOrderId) ?? ref('Style', row.styleId)),
  ComposerDraft: async (client, id) => hop(await client.composerDraft.findUnique({ where: { id }, select: { recordType: true, recordId: true } }), (row) => recordRef(row.recordType, row.recordId)),
  DueTimer: async (client, id) => hop(await client.dueTimer.findUnique({ where: { id }, select: { recordType: true, recordId: true } }), (row) => recordRef(row.recordType, row.recordId)),
  EconomicOperatorRole: async (client, id) => hop(await client.economicOperatorRole.findUnique({ where: { id }, select: { brandPartyId: true, styleId: true } }), (row) => ref('Party', row.brandPartyId) ?? ref('Style', row.styleId)),
  Message: async (client, id) => hop(await client.message.findUnique({ where: { id }, select: { threadId: true } }), (row) => ref('Thread', row.threadId)),
  Notification: async (client, id) => hop(await client.notification.findUnique({ where: { id }, select: { recordType: true, recordId: true } }), (row) => recordRef(row.recordType, row.recordId)),
  PlannedWorkOrder: async (client, id) => hop(await client.plannedWorkOrder.findUnique({ where: { id }, select: { workOrderId: true, styleId: true } }), (row) => ref('WorkOrder', row.workOrderId) ?? ref('Style', row.styleId)),
  PpeRegisterEntry: async (client, id) => hop(await client.ppeRegisterEntry.findUnique({ where: { id }, select: { styleId: true } }), (row) => ref('Style', row.styleId)),
  ProductSafetyReport: async (client, id) => hop(await client.productSafetyReport.findUnique({ where: { id }, select: { styleId: true } }), (row) => ref('Style', row.styleId)),
  RecordFollower: async (client, id) => hop(await client.recordFollower.findUnique({ where: { id }, select: { recordType: true, recordId: true } }), (row) => recordRef(row.recordType, row.recordId)),
  Reservation: async (client, id) => hop(await client.reservation.findUnique({ where: { id }, select: { workOrderId: true, salesOrderLineId: true } }), (row) => ref('WorkOrder', row.workOrderId) ?? ref('SalesOrderLine', row.salesOrderLineId)),
  SampleRound: async (client, id) => hop(await client.sampleRound.findUnique({ where: { id }, select: { styleId: true } }), (row) => ref('Style', row.styleId)),
  ScheduleSlot: async (client, id) => hop(await client.scheduleSlot.findUnique({ where: { id }, select: { workOrderId: true } }), (row) => ref('WorkOrder', row.workOrderId)),
  ServiceCase: async (client, id) => hop(await client.serviceCase.findUnique({ where: { id }, select: { styleId: true } }), (row) => ref('Style', row.styleId)),
  StoredFile: async (client, id) => hop(await client.storedFile.findUnique({ where: { id }, select: { recordType: true, recordId: true } }), (row) => recordRef(row.recordType, row.recordId)),
  StyleRoute: async (client, id) => hop(await client.styleRoute.findUnique({ where: { id }, select: { styleId: true } }), (row) => ref('Style', row.styleId)),
  Task: async (client, id) => hop(await client.task.findUnique({ where: { id }, select: { recordType: true, recordId: true } }), (row) => recordRef(row.recordType, row.recordId)),
  Thread: async (client, id) => hop(await client.thread.findUnique({ where: { id }, select: { recordType: true, recordId: true } }), (row) => recordRef(row.recordType, row.recordId)),
  ThreadPin: async (client, id) => hop(await client.threadPin.findUnique({ where: { id }, select: { threadId: true } }), (row) => ref('Thread', row.threadId)),
  ThreadRead: async (client, id) => hop(await client.threadRead.findUnique({ where: { id }, select: { threadId: true } }), (row) => ref('Thread', row.threadId)),
  User: async (client, id) => hop(await client.user.findUnique({ where: { id }, select: { partyId: true } }), (row) => ref('Party', row.partyId)),
  WorkOrderSize: async (client, id) => hop(await client.workOrderSize.findUnique({ where: { id }, select: { workOrderId: true } }), (row) => ref('WorkOrder', row.workOrderId)),
})

/** The scope one record's history is read in (the module comment); `hops` counts the records followed. */
export async function historyRecordScope(client: Reader, tenantId: string, record: AuditedRecord, hops = 0): Promise<FileRecordScope> {
  const type = record.recordType
  if (EVERY_CUSTOMER_RECORDS.has(type) || hops > MAX_RECORD_HOPS || !isUuid(record.recordId)) return UNKNOWN
  const follow = async (step: RecordHop): Promise<FileRecordScope> =>
    !step.found ? UNKNOWN : step.parent ? historyRecordScope(client, tenantId, { recordType: step.parent.type, recordId: step.parent.id }, hops + 1) : NONE
  if (Object.hasOwn(RECORD_PARENTS, type)) return follow(await RECORD_PARENTS[type]!(client, record.recordId))
  const found = await fileRecordScope(client, tenantId, record)
  const namesNoParty = found.kind === 'none' || (found.kind === 'record' && wallPartyOf(found.scope) === null)
  if (namesNoParty && EVERY_CUSTOMER_WITHOUT_PARTY.has(type)) return UNKNOWN
  if (namesNoParty && Object.hasOwn(HISTORY_THROUGH, type)) {
    const step = await HISTORY_THROUGH[type]!(client, record.recordId)
    if (!step.found || step.parent) return follow(step)
  }
  if (found.kind === 'none' && found.untyped && !NO_CUSTOMER_RECORDS.has(type)) return UNKNOWN
  return found
}
// ── end PR-1 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
