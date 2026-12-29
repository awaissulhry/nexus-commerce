import type { FactoryClient } from '@nexus/factory-db'
import { isUuid } from '@nexus/factory-domain/core/ids'
import type { CommandTx } from '../../core/command'
import { EVERY_PARTY_MARKER } from '../../modules/quality/wall' // PR-1c
import { hop, MAX_RECORD_HOPS, RECORD_PARENTS, recordRef, ref, type RecordHop } from '../files/record-parents'
import { authorityPackScope, fileRecordParty, fileRecordScope, mixedScope, type FileRecordScope } from '../files/record-scope' // FR-1n: authorityPackScope
import { wallPartyOf } from '../threads/records'

// ── PR-1 (next round 2026-12-18, the audit wall; P2 hard review claims 1 a–d, R3 § 7) ───────────────────────────────────────
/**
 * The scope ONE record's audit history is read in (platform/audit/read.ts historyRowsReached: GET /audit/:recordType/:recordId, GET
 * /audit naming the record, and the values of a record timeline's changes). Office and system audit rows carry no customer
 * (core/command.ts auditRow takes the writer's party), so for a person limited to some customers the record itself is the only wall:
 * that person reads every row of the history only when it reaches the record's customer. Every record type the code audits is one of
 *
 *   finds its customer    the office's file scope (platform/files/record-scope.ts: the thread resolver, a child's parent, a work
 *                         order's customer, the table's party column) — and here, when that scope names no party but the history is
 *                         a customer's all the same, the record it is about (HISTORY_THROUGH: a portal person → its customer, a
 *                         thread or a stored file → its record …; PR-1c HISTORY_THROUGH_EACH: a change order → its style and the
 *                         work orders it touches, a CAPA → the NCRs and complaints it answers)
 *   names no customer     NO_CUSTOMER_RECORDS, by design (a person, a setting, a machine, a size scale …): the company decides
 *   every customer        EVERY_CUSTOMER_RECORDS: a history written over several customers' goods (a price list, what a certificate
 *                         covers, a material's compliance profile, a cut order, an invoice run, PR-1c: the PPE register …) — and a
 *                         certificate no brand holds (its model text and its coverage name customers' products): only a person who reaches every customer
 *                         reads it whole; anyone else reads it as the log (rows stamped with a customer it reaches)
 *
 * A type none of this knows fails closed (every customer only); platform/audit/history-scope.vitest.test.ts lists every audited type
 * and its answer. A person who reaches every customer (the production unit) reads every history, as before.
 * PR-1c: a record's thread — its messages, its files (a certificate's PDF among them) and its timeline — is read by the same rule
 * (threadWallOf, below; ./thread-wall.vitest.test.ts lists every record type a thread hangs on and its answer).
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
  'Skill', 'StaffNoticeAck', 'StampDutyQuarter', 'Station', 'SupplierQuestionnaire', 'SvhcListVersion', 'TaxCode', 'Team',
  'TeamDayMissing', 'TeamInbox', 'Tenant', 'TimesheetApproval', 'TodayLayout', 'TrainingAttendance', 'TrainingRecord', 'TrainingSession',
  'ViewFollower', 'WorkCentre', 'Worker', 'WorkerNoticeAck', 'WorkerStatement', 'WorkingTimeRule',
])

/** Record types whose history is written over several customers' goods: read whole only by a person who reaches every customer. */
export const EVERY_CUSTOMER_RECORDS: ReadonlySet<string> = new Set([
  'AccountingExport', 'BankAccount', 'BankLine', 'BankStatement', 'CertificateCoverage', /* what every customer's orders use or are mailed from */ 'CompanyPart', 'CutIssue', 'CutOrder',
  'DataRequest', 'DispatchManifest', /* a note at the door says itself who brought the goods; a name only typed may be anybody's */ 'DoorNote', 'ExportJob',
  'FloorRefusedAction', 'FloorRoom', 'FloorSuggestion', 'FloorSyncEvent', 'HandoverNote', 'ImportJob', 'InboundEmail', 'InboundWebhook',
  'IntegrationErrorItem', 'InvoiceRun', 'LabourDispute', 'Mailbox', 'MaterialComplianceProfile', 'OrderStructure', 'PaymentProposal', 'PickupRequest',
  'PlanVersion', 'PlanningRun', /* PR-1c */ 'PpeRegisterEntry', 'PriceList', 'QualityHoldGroup', 'ReplyBatch', 'ReportRun', 'ReportSubscription', 'RibaBatch', 'RoleAssignment',
  'SavedView', 'StandardChange', 'StockAdjustment', /* the whole warehouse, customers' own goods among it */ 'StockCount', /* photos and history: whose goods it wrote off */ 'StockWriteOff', 'Suppression', 'TeamRoom', 'TransferOrder', 'WhatIfScenario',
])

/**
 * Record types that may be a customer's and do not say whose: closed (their files and their history are for who reaches every customer) on purpose,
 * as a type nobody has placed is closed by rule.
 *   OpeningStock                           a test report of the opening stock: of leather a customer may own (modules/inventory/opening: all of it is so)
 *   AccidentLogEntry, ProductSafetyInjury  a person who was hurt: its row in the history is no news of their customer's
 *   ServiceCaseLink                        it ties a case to a record that may be another customer's
 */
export const CLOSED_RECORDS: ReadonlySet<string> = new Set(['AccidentLogEntry', 'OpeningStock', 'ProductSafetyInjury', 'ServiceCaseLink'])

/**
 * Record types whose history is every customer's when the record itself names no customer: a certificate no brand holds (our own, or
 * a protector supplier's) carries its model text and the customers' styles it covers (modules/compliance/certificates keepsModelBack,
 * coverageWall: the page hides both from a person who does not reach every customer).
 */
export const EVERY_CUSTOMER_WITHOUT_PARTY: ReadonlySet<string> = new Set(['Certificate'])

/**
 * Records whose own scope may name no customer while their history is a customer's: read through the record named here, only when the
 * record's own scope names none (an approval task is about its subject; a sample round of our own about its style; a thread on a work
 * order names no party).
 */
export const HISTORY_THROUGH: Readonly<Record<string, (client: Reader, id: string) => Promise<RecordHop>>> = Object.freeze({
  Alert: async (client, id) => hop(await client.alert.findUnique({ where: { id }, select: { recordType: true, recordId: true } }), (row) => recordRef(row.recordType, row.recordId)),
  ApprovalTask: async (client, id) => hop(await client.approvalTask.findUnique({ where: { id }, select: { recordType: true, recordId: true } }), (row) => recordRef(row.recordType, row.recordId)),
  AttentionAction: async (client, id) => hop(await client.attentionAction.findUnique({ where: { id }, select: { recordType: true, recordId: true } }), (row) => recordRef(row.recordType, row.recordId)),
  ComposerDraft: async (client, id) => hop(await client.composerDraft.findUnique({ where: { id }, select: { recordType: true, recordId: true } }), (row) => recordRef(row.recordType, row.recordId)),
  DueTimer: async (client, id) => hop(await client.dueTimer.findUnique({ where: { id }, select: { recordType: true, recordId: true } }), (row) => recordRef(row.recordType, row.recordId)),
  EconomicOperatorRole: async (client, id) => hop(await client.economicOperatorRole.findUnique({ where: { id }, select: { brandPartyId: true, styleId: true } }), (row) => ref('Party', row.brandPartyId) ?? ref('Style', row.styleId)),
  Message: async (client, id) => hop(await client.message.findUnique({ where: { id }, select: { threadId: true } }), (row) => ref('Thread', row.threadId)),
  Notification: async (client, id) => hop(await client.notification.findUnique({ where: { id }, select: { recordType: true, recordId: true } }), (row) => recordRef(row.recordType, row.recordId)),
  PlannedWorkOrder: async (client, id) => hop(await client.plannedWorkOrder.findUnique({ where: { id }, select: { workOrderId: true, styleId: true } }), (row) => ref('WorkOrder', row.workOrderId) ?? ref('Style', row.styleId)),
  ProductSafetyReport: async (client, id) => hop(await client.productSafetyReport.findUnique({ where: { id }, select: { styleId: true } }), (row) => ref('Style', row.styleId)),
  RecordFollower: async (client, id) => hop(await client.recordFollower.findUnique({ where: { id }, select: { recordType: true, recordId: true } }), (row) => recordRef(row.recordType, row.recordId)),
  RepairOrder: async (client, id) => hop(await client.repairOrder.findUnique({ where: { id }, select: { styleId: true } }), (row) => ref('Style', row.styleId)), // PR-1d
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

// ── PR-1c (next round 2026-12-18, the thread and PDF wall; P2 hard review claim 1) ─────────────────────────────────────────
type Ref = { readonly type: string; readonly id: string }
/** A record read for EVERY record it is about: gone (`found` false), or found with each of them (none: it is about no other record). */
export type RecordHops = { readonly found: boolean; readonly parents: readonly Ref[] }
const isRef = (value: Ref | null): value is Ref => value !== null
const about = <Row>(row: Row | null, parentsOf: (row: Row) => readonly (Ref | null)[]): RecordHops => (row ? { found: true, parents: parentsOf(row).filter(isRef) } : { found: false, parents: [] })

/**
 * Records whose own scope may name no customer while their history is about SEVERAL records, each of which may be a customer's: read
 * through all of them, only when the record's own scope names none, as their own pages wall them. One customer among them: that
 * customer; none: the record's company; several, or one that cannot be placed (a work order of several customers or none, a record
 * gone): every customer only.
 *   a change order    its style and the work orders its items touch (modules/product/changes/store.ts orderWall)
 *   a change request  its work order and its style (requestWall)
 *   a CAPA            the NCRs and complaints it answers (modules/quality/capa/store.ts capasOfHiddenSources; an audit has no table)
 */
export const HISTORY_THROUGH_EACH: Readonly<Record<string, (client: Reader, id: string) => Promise<RecordHops>>> = Object.freeze({
  Capa: async (client, id) =>
    about(await client.capa.findUnique({ where: { id }, select: { sources: { select: { recordType: true, recordId: true } } } }), (row) =>
      row.sources.filter((source) => source.recordType === 'Nonconformance' || source.recordType === 'Complaint').map((source) => ref(source.recordType, source.recordId)),
    ),
  ChangeOrder: async (client, id) =>
    about(await client.changeOrder.findUnique({ where: { id }, select: { styleId: true, items: { where: { workOrderId: { not: null } }, select: { workOrderId: true } } } }), (row) => [
      ref('Style', row.styleId),
      ...row.items.map((item) => ref('WorkOrder', item.workOrderId)),
    ]),
  ChangeRequest: async (client, id) => about(await client.changeRequest.findUnique({ where: { id }, select: { workOrderId: true, styleId: true } }), (row) => [ref('WorkOrder', row.workOrderId), ref('Style', row.styleId)]),
})

/** Whether a record whose own scope names no customer is read through another record (HISTORY_THROUGH, HISTORY_THROUGH_EACH). */
export const readsThrough = (recordType: string): boolean => Object.hasOwn(HISTORY_THROUGH, recordType) || Object.hasOwn(HISTORY_THROUGH_EACH, recordType)

// ── PR-1d (next round 2026-12-18, cross-brand records; PR-1c's open points) ─────────────────────────────────────────────────
/**
 * Records that name their OWN customer and are also about another customer's record: a service case, a safety report or a repair of
 * customer C about a garment of brand A's private-label style (HISTORY_THROUGH: its style), a CAPA written for C answering brand A's
 * NCR or complaint (HISTORY_THROUGH_EACH: its sources). Read through EVERY customer they name — PR-1's rule, not a second one: what they
 * are about names none, or their own customer → their own customer, as before; another customer (or several, or one not placed) →
 * every customer only. Their pages wall the same records (sales/service, safety-reports, repairs access.ts: the style's brand too;
 * quality/capa capasOfHiddenSources: every record it answers).
 */
export const READ_WITH_OWN_CUSTOMER: ReadonlySet<string> = new Set(['Capa', 'ProductSafetyReport', 'RepairOrder', 'ServiceCase'])

/** Whether what a record is about (`about`, throughScopeOf: null when it is about no record) names no customer or only `own`. */
function namesOnly(own: string | null, about: FileRecordScope | null): boolean {
  if (about === null) return true
  const named = about.kind === 'unknown' ? EVERY_PARTY_MARKER : fileRecordParty(about)
  return named === null || named === own
}
// ── end PR-1d ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The scope a record whose own names no customer is read through; null: no map knows its type, or it is about no customer's record. */
async function throughScopeOf(client: Reader, tenantId: string, recordType: string, recordId: string, hops: number): Promise<FileRecordScope | null> {
  if (Object.hasOwn(HISTORY_THROUGH, recordType)) {
    const step = await HISTORY_THROUGH[recordType]!(client, recordId)
    if (!step.found) return UNKNOWN
    return step.parent ? historyRecordScope(client, tenantId, { recordType: step.parent.type, recordId: step.parent.id }, hops + 1) : null
  }
  if (!Object.hasOwn(HISTORY_THROUGH_EACH, recordType)) return null
  const step = await HISTORY_THROUGH_EACH[recordType]!(client, recordId)
  if (!step.found) return UNKNOWN
  const seen = new Set<string>()
  let party: string | null = null
  let through: FileRecordScope | null = null
  for (const parent of step.parents) {
    const key = `${parent.type}:${parent.id}`
    if (seen.has(key)) continue
    seen.add(key)
    const found = await historyRecordScope(client, tenantId, { recordType: parent.type, recordId: parent.id }, hops + 1)
    const named = found.kind === 'unknown' ? EVERY_PARTY_MARKER : fileRecordParty(found)
    if (named === null) continue
    if (named === EVERY_PARTY_MARKER || (party !== null && named !== party)) return UNKNOWN
    party = named
    through = found
  }
  return through
}
// ── end PR-1c ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The scope one record's history is read in (the module comment); `hops` counts the records followed. */
export async function historyRecordScope(client: Reader, tenantId: string, record: AuditedRecord, hops = 0): Promise<FileRecordScope> {
  const type = record.recordType
  if (hops > MAX_RECORD_HOPS || !isUuid(record.recordId)) return UNKNOWN
  if (EVERY_CUSTOMER_RECORDS.has(type)) {
    // One that says itself it is one customer's alone (a mail, a collection for the bank) is read as its files are.
    const own = await mixedScope(client, record)
    return fileRecordParty(own) === EVERY_PARTY_MARKER ? UNKNOWN : own
  }
  const authorityPack = await authorityPackScope(client, record) // FR-1n (review N-M2): every customer at its company, before its parents
  if (authorityPack) return authorityPack
  const follow = async (step: RecordHop): Promise<FileRecordScope> =>
    !step.found ? UNKNOWN : step.parent ? historyRecordScope(client, tenantId, { recordType: step.parent.type, recordId: step.parent.id }, hops + 1) : NONE
  if (Object.hasOwn(RECORD_PARENTS, type)) return follow(await RECORD_PARENTS[type]!(client, record.recordId))
  // PR-1c: the record's OWN scope (`through` false): the customer its thread is read through is worked out from this function.
  const found = await fileRecordScope(client, tenantId, record, 0, false)
  const namesNoParty = found.kind === 'none' || (found.kind === 'record' && wallPartyOf(found.scope) === null)
  if (namesNoParty && EVERY_CUSTOMER_WITHOUT_PARTY.has(type)) return UNKNOWN
  // PR-1c: through the one record (HISTORY_THROUGH) or each record (HISTORY_THROUGH_EACH) it is about.
  const through = namesNoParty ? await throughScopeOf(client, tenantId, type, record.recordId, hops) : null
  if (through) return through
  // PR-1d: a record of its own customer about another customer's record (READ_WITH_OWN_CUSTOMER): every customer only.
  if (!namesNoParty && READ_WITH_OWN_CUSTOMER.has(type) && !namesOnly(fileRecordParty(found), await throughScopeOf(client, tenantId, type, record.recordId, hops))) return UNKNOWN
  if (found.kind === 'none' && found.untyped && !NO_CUSTOMER_RECORDS.has(type)) return UNKNOWN
  return found
}
// ── end PR-1 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

// ── PR-1c (next round 2026-12-18, the thread and PDF wall; P2 hard review claim 1) ─────────────────────────────────────────
/** The transaction's tenant when it is the office's or the system's (no portal party, no floor site in its settings); else null. */
export async function officeTenantOf(client: Reader): Promise<string | null> {
  const [row] = await client.$queryRaw<{ tenant: string | null; outside: boolean | null }[]>`
    SELECT NULLIF(current_setting('factory.tenant_id', true), '') AS tenant,
           (COALESCE(current_setting('factory.party_id', true), '') <> '' OR COALESCE(current_setting('factory.site_id', true), '') <> '') AS outside`
  return row?.outside === false && isUuid(row.tenant) ? row.tenant : null
}

/**
 * The customer the thread, the files and the timeline of a SHAREABLE record are read through in the office (platform/threads/records.ts
 * `throughPartyId`, read by mayOnThread), by the rule above — the record's history, never a second rule:
 *   every customer's type (EVERY_CUSTOMER_RECORDS: a price list, the PPE register)  the marker (every customer only), whatever it names
 *   its own scope names a customer                                                 undefined: that customer decides, as before —
 *     PR-1d: but a service case, safety report, repair or CAPA (READ_WITH_OWN_CUSTOMER) about another customer's record: the marker
 *   a certificate no brand holds (EVERY_CUSTOMER_WITHOUT_PARTY)                    the marker
 *   read through (a change order, our own sample round, an approval task, a        the customer of the record(s) it is about; gone,
 *   service case or safety report of no customer, a portal person …)              several or one not placed: the marker; none: undefined
 *   anything else (a company, a machine, our own style, a prospect's inquiry …)    undefined: its company decides, by design
 * Read only in the office's or the system's transaction (`tenant`): a portal, link or floor one keeps its own walls (row-level security,
 * its party's threads, its site) and reads nothing more here.
 */
export async function threadWallOf(client: Reader, record: AuditedRecord, own: { readonly partyId: string | null }, tenant: () => Promise<string | null> = () => officeTenantOf(client)): Promise<string | undefined> {
  const type = record.recordType
  if (EVERY_CUSTOMER_RECORDS.has(type)) return EVERY_PARTY_MARKER
  const named = own.partyId !== null // PR-1d
  if (named && !READ_WITH_OWN_CUSTOMER.has(type)) return undefined
  if (!named && EVERY_CUSTOMER_WITHOUT_PARTY.has(type)) return EVERY_PARTY_MARKER
  if (!readsThrough(type) || !isUuid(record.recordId)) return undefined
  const tenantId = await tenant()
  if (tenantId === null) return undefined
  const through = await throughScopeOf(client, tenantId, type, record.recordId, 0)
  // PR-1d: a record of its own customer (READ_WITH_OWN_CUSTOMER): that customer decides, unless it is about another customer's record.
  if (named) return namesOnly(own.partyId, through) ? undefined : EVERY_PARTY_MARKER
  if (through === null) return undefined
  return through.kind === 'unknown' ? EVERY_PARTY_MARKER : (fileRecordParty(through) ?? undefined)
}
// ── end PR-1c ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
