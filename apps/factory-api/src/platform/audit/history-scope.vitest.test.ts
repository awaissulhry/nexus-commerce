import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { FactoryClient } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import { RECORD_PARENTS } from '../files/record-parents'
import { EVERY_CUSTOMER_AT_COMPANY, EVERY_PARTY_RECORDS, OWN_WALL_RECORDS, PARENT_RECORDS, partyColumnOf, PRODUCTION_CHILD_RECORDS, WORK_ORDER_RECORDS } from '../files/record-scope'
import { THREAD_RECORDS } from '../threads/records'
import { CLOSED_RECORDS, EVERY_CUSTOMER_RECORDS, EVERY_CUSTOMER_WITHOUT_PARTY, HISTORY_THROUGH, HISTORY_THROUGH_EACH, NO_CUSTOMER_RECORDS } from './history-scope'
import { historyRowsReached, PRICE_HELD_PARENTS } from './read'

/**
 * PR-1 (next round 2026-12-18, the audit wall): EVERY record type the API writes (each `recordType: '…'` and each `…RECORD… = '…'` in
 * apps/factory-api/src, tests aside) and how one record's history finds its customer (./history-scope.ts): a person limited to some
 * customers reads a record's whole history only through that answer. A new audited type fails here until it is put in one list —
 * and its answer is code (a resolver, a parent, a party column, or one of the two lists), never only this file.
 */

const SRC = fileURLToPath(new URL('../..', import.meta.url))
const RULES = fileURLToPath(new URL('../../../../../packages/factory-domain/src', import.meta.url))
const SCHEMA = fileURLToPath(new URL('../../../../../packages/factory-db/prisma/schema', import.meta.url))

/** Finds its customer: the record's own (thread resolver, party column), its parent's, or the record it is about. */
const FINDS_ITS_CUSTOMER = [
  'AgreedPrice', 'AgreedPriceAsk', 'AgreedPriceStep', 'Alert', 'Appointment', 'ApprovalRequest', 'ApprovalTask', 'AqlProfileAssignment',
  'AttentionAction', 'AuditLog', 'AuthorityNotice', 'BankMatch', 'BasketMove', 'BasketRouteEdit', 'BomLine', 'BomLineAlternate',
  'BrandBookAgreement', 'BrandOrderProduction', 'BrandingSet', 'Bundle', 'BundleCoupon', 'Capa', 'CapaAction', 'Certificate', 'CertificateRenewal',
  'ChangeApproval', 'ChangeOrder', 'ChangeOrderItem', 'ChangeRequest', 'ChatFloorBridge', 'ChatFloorMember', 'ChatGroup', 'ChatGroupMember', 'ChatWait',
  'ClickingDie', 'Colourway', 'Complaint', 'ComplianceDocument', 'ComplianceDocumentBatch', 'ComposerDraft', 'CostOfSalesEntry', 'CostSheet',
  'CreditCheck', 'CustomField', 'CustomFieldValue', 'CustomerFileAsk', 'CustomerRequirement', 'CustomerStatementFigures', 'CustomsDeclaration',
  'CutLog', 'CutOrderLine', 'CutTicket', 'Ddt', 'DeclarationOfIntent', 'DepositRequest', 'DispatchAssignment', 'DistributorNotice', 'DocumentLook', 'DueTimer',
  'EconomicOperatorRole', 'EmailOutbound', 'EvidencePack', 'FabricRoll', 'FileAsk', 'FileUploadSession', 'FirstPiece', 'FittingResult', 'FloorScanRefusal',
  'GarmentDowngrade', 'GarmentLabelPrint', 'GarmentLabelSpoil', 'GarmentProtectorLot', 'GarmentSerial', 'GoodsReceipt', 'GoodsReceiptLine',
  'HelpCall', 'Hide', 'InProcessCheck', 'IncomingInspection', 'Inquiry', 'Inspection', 'InspectionCheckResult', 'Invitation', 'Invoice', 'Item',
  'ItemColour', 'ItemGradeRule', 'ItemPlanning', 'ItemVariant', 'LabResult', 'LabelArtworkVersion', 'LabelTemplate', 'LandedCostAllocation', 'Lay',
  'LeatherCostBasis', 'LinkEvidence', 'Location', 'Lot', 'LotDocument', 'MaterialCostUplift', 'MaterialRequirement', 'MaterialSubstitution',
  'MeasurementPagePlacement', 'MeasurementProfile', 'MeasurementSpec', 'Message', 'MoneyPress', 'MoqRule', 'MrpActionMessage', 'NcrConcession',
  'NcrContainmentAction', 'NcrDispositionLine', 'Nonconformance', 'Notification', 'OffStandardEntry', 'OneOffLink', 'OperationChecklistResult',
  'OperationScan', 'OrderBrandPrice', 'OrderChangeRequest', 'OrderCostLine', 'OrderDeliverTo', 'OrderFreezeRule', 'OrderGate', 'OrderLineAsk',
  'OrderPortalPerson', 'OrderStructureRule', 'OutboxEvent', 'Package', 'PackageRule', 'PackagingDefault', 'Parcel', 'PartnerNoticeAck', 'PartnerTask', 'Party', 'PartyAddress',
  'PartyCompanyTerms', 'PartyContact', 'PartyHold', 'PartyLineColumn', 'PartyOfficePerson', 'PartyTaxIdentity', 'PasswordReset', 'PatternPiece',
  'Payment', 'PaymentAllocation', 'PaymentIntent', 'PaymentReminder', 'PaymentWriteOff', 'PieceRateTable', 'PieceRateVersion', 'PlannedWorkOrder',
  'PlanningException', 'PlyRun', 'PortalOrderRequest', 'PortalOrderRequestLine', 'PortalSettings', 'PortalSignInCode', 'Prepack',
  'PrintJob', 'ProductRiskAssessment', 'ProductRiskRow', 'ProductSafetyReport', 'ProductionControlTest', 'ProductionScrap', 'Project',
  'ProtectorPlacement', 'PurchaseOrder', 'PurchaseOrderLine', 'PurchasePriceVariance', 'PurchaseRequest', 'QualityHold', 'QualityRelease',
  'QualityReleaseReversal', 'Quote', 'QuoteLine', 'QuoteVersion', 'RateAcknowledgement', 'RatePublication', 'RecallProgress',
  'ReceiptDiscrepancy', 'RecordFollower', 'RecordShare', 'Refund', 'Reminder', 'ReminderStop', 'Remnant', 'RepairEstimate', 'RepairOrder',
  'ReplacementRequest', 'Reservation', 'ReturnAuthorisation', 'ReturnLine', 'ReturnPriceProposal', 'ReturnReceipt', 'ReworkOrder', 'RibaItem',
  'RoutingOperation', 'SalesOrder', 'SalesOrderAmendment', 'SalesOrderLine', 'SampleComment', 'SampleRound', 'SampleShipment', 'SampleSwatch',
  'ScanCodePlacement', 'ScanCorrectionRequest', 'ScanPatternFinding', 'ScheduleChange', 'ScheduleSlot', 'SdiArchiveCopy', 'SdiNotification',
  'SdiSubmission', 'SecondaryProcess', 'SelfInvoice', 'ServiceCase', 'Session', 'ShipNotice', 'Shipment', 'ShipmentLine', 'ShippingMarkTemplate',
  'StandardCost', 'StockCountLine', 'StockCountScan', 'StockMove', 'StockValuation', 'StoredFile', 'Style', 'StyleArtwork', 'StyleImage',
  'StyleOptionGroup', 'StyleOtherCost', 'StyleRevision', 'StyleRevisionFile', 'StyleRoute', 'StyleText', 'SubcontractAgreement',
  'SubcontractKitLine', 'SubcontractOperation', 'SubcontractOrder', 'SubcontractReceipt', 'SubcontractorCapacity', 'SubstanceRule',
  'SupplierBankAccount', 'SupplierClaim', 'SupplierClaimLine', 'SupplierDeclarationRequest', 'SupplierDocumentUpload', 'SupplierInvoice',
  'SupplierInvoiceFile', 'SupplierItem', 'SupplierQualification', 'SupplierQuestionnaireResponse', 'SustainabilityClaim', 'Task', 'TechnicalFile',
  'TechnicalFileItem', 'TestPlanRule', 'Thread', 'ThreadPin', 'ThreadRead', 'TrackingEvent', 'TransferLine', 'TypeChangeReview', 'User', 'Variant',
  'ViesCheck', 'WarehouseTask', 'WorkCalendar', 'WorkInstruction', 'WorkInstructionVersion', 'WorkOrder', 'WorkOrderChange', 'WorkOrderClose',
  'WorkOrderCostEntry', 'WorkOrderHold', 'WorkOrderOperation', 'WorkOrderSize', 'WorkOrderVariance',
]

/** Names no customer, by design: read like any record of its company. */
const NAMES_NO_CUSTOMER = [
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
]

/** Written over several customers' goods: read whole only by a person who reaches every customer. */
const EVERY_CUSTOMER = [
  'AccountingExport', 'BankAccount', 'BankLine', 'BankStatement', 'CertificateCoverage', 'CompanyPart', 'CutIssue', 'CutOrder', 'DataRequest', 'DispatchManifest', 'DoorNote', 'ExportJob',
  'FloorRefusedAction', 'FloorRoom', 'FloorSuggestion', 'FloorSyncEvent', 'HandoverNote', 'ImportJob', 'InboundEmail', 'InboundWebhook',
  'IntegrationErrorItem', 'InvoiceRun', 'LabourDispute', 'Mailbox', 'MaterialComplianceProfile', 'OrderStructure', 'PaymentProposal', 'PickupRequest',
  'PlanVersion', 'PlanningRun', /* PR-1c: the PPE register (its page: every customer only) */ 'PpeRegisterEntry', 'PriceList', 'QualityHoldGroup', 'ReplyBatch',
  'ReportRun', 'ReportSubscription', 'RibaBatch', 'RoleAssignment', 'SavedView', 'SdiInboxItem', 'StandardChange', 'StockAdjustment', 'StockCount', 'StockWriteOff', 'Suppression', 'TeamRoom', 'TransferOrder', 'WhatIfScenario',
  /* FR-1l, FR-1m: the register's wall, every customer at its own company */ 'AuthorityRequest', 'RecallAction',
]

/** May be a customer's and does not say whose: closed on purpose, its files and its history. */
const CLOSED = ['AccidentLogEntry', 'OpeningStock', 'ProductSafetyInjury', 'ServiceCaseLink']

/** Its files stand behind the wall of their own module (its history is closed, as CLOSED). */
const OWN_WALL = ['PriceListVersion']

/**
 * The record types the API writes, a row of the history or a file, read from its source (tests and test harnesses aside): a type written there, and one
 * whose name stands in the rules' package and is used there.
 */
function auditedTypes(): Set<string> {
  const found = new Set<string>()
  const names = new Set<string>()
  const read = (dir: string, each: (text: string) => void): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name !== 'testing' && entry.name !== 'node_modules') read(path, each)
      } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) each(readFileSync(path, 'utf8'))
    }
  }
  read(SRC, (text) => {
    for (const match of text.matchAll(/recordType: '([A-Z][a-z][A-Za-z0-9]*)'/g)) found.add(match[1]!)
    for (const match of text.matchAll(/const [A-Z_]*RECORD[A-Z_]*(?: as const)?(?:: [A-Za-z]+)? = '([A-Z][a-z][A-Za-z0-9]*)'/g)) found.add(match[1]!)
    for (const match of text.matchAll(/\b[A-Z][A-Z0-9_]*RECORD[A-Z0-9_]*\b/g)) names.add(match[0])
  })
  read(RULES, (text) => {
    for (const match of text.matchAll(/export const ([A-Z][A-Z0-9_]*RECORD[A-Z0-9_]*)(?:: [^=\n]+)? = '([A-Z][a-z][A-Za-z0-9]*)'/g)) if (names.has(match[1]!)) found.add(match[2]!)
  })
  return found
}

/** Each Prisma model and its fields, from the schema files. */
function models(): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>()
  for (const file of readdirSync(SCHEMA).filter((name) => name.endsWith('.prisma'))) {
    for (const match of readFileSync(join(SCHEMA, file), 'utf8').matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)) {
      const fields = match[2]!.split('\n').map((line) => line.trim().split(/\s+/)[0]!).filter((name) => /^[a-z]/.test(name))
      out.set(match[1]!, new Set(fields))
    }
  }
  return out
}

const has = (map: object, key: string) => Object.hasOwn(map, key)

/** Written once, by nobody any more (a company's document templates: a look took their place): their old rows are still read. */
const NO_LONGER_WRITTEN: readonly string[] = ['DocumentTemplate']

describe('every audited record type finds its customer, names none by design, or is read whole by every-customer readers only', () => {
  const schema = models()
  const audited = auditedTypes()
  const customerPath = (type: string): boolean =>
    (has(THREAD_RECORDS, type) && !NO_CUSTOMER_RECORDS.has(type)) ||
    has(PARENT_RECORDS, type) ||
    has(PRODUCTION_CHILD_RECORDS, type) ||
    has(RECORD_PARENTS, type) ||
    has(HISTORY_THROUGH, type) ||
    has(HISTORY_THROUGH_EACH, type) || // PR-1c
    WORK_ORDER_RECORDS.includes(type) ||
    PRICE_HELD_PARENTS.has(type) ||
    (schema.get(type)?.has(partyColumnOf(type)) ?? false)

  it('the lists name exactly the types the API writes, a file or a row of the history, each once', () => {
    const listed = [...FINDS_ITS_CUSTOMER, ...NAMES_NO_CUSTOMER, ...EVERY_CUSTOMER, ...CLOSED, ...OWN_WALL]
    expect(new Set(listed).size).toBe(listed.length)
    expect([...audited].filter((type) => !listed.includes(type)).sort(), 'written by the API, in no list here').toEqual([])
    expect(listed.filter((type) => !audited.has(type)).sort(), 'listed here, written nowhere').toEqual(NO_LONGER_WRITTEN)
  })

  it('a type that finds its customer has a way to it in the code', () => {
    expect(FINDS_ITS_CUSTOMER.filter((type) => !customerPath(type) || EVERY_CUSTOMER_RECORDS.has(type))).toEqual([])
  })

  it('a type that names no customer is listed so in the code, and has no way to a customer', () => {
    expect(NAMES_NO_CUSTOMER.filter((type) => !NO_CUSTOMER_RECORDS.has(type) || customerPath(type) || EVERY_CUSTOMER_RECORDS.has(type))).toEqual([])
    expect([...NO_CUSTOMER_RECORDS].filter((type) => !NAMES_NO_CUSTOMER.includes(type))).toEqual([])
  })

  it('a type of every customer is listed so in the code', () => {
    expect(EVERY_CUSTOMER.filter((type) => !EVERY_CUSTOMER_RECORDS.has(type) && !EVERY_PARTY_RECORDS.includes(type) && !has(EVERY_CUSTOMER_AT_COMPANY, type))).toEqual([])
    expect([...EVERY_CUSTOMER_RECORDS].filter((type) => !EVERY_CUSTOMER.includes(type))).toEqual([])
    expect([...EVERY_CUSTOMER_WITHOUT_PARTY].filter((type) => !FINDS_ITS_CUSTOMER.includes(type))).toEqual([])
  })

  it('a type closed on purpose, and one behind its own wall, is listed so in the code, in one list alone', () => {
    expect([...CLOSED_RECORDS].sort()).toEqual(CLOSED)
    expect([...OWN_WALL_RECORDS].sort()).toEqual(OWN_WALL)
    expect([...CLOSED, ...OWN_WALL].filter((type) => customerPath(type) || NO_CUSTOMER_RECORDS.has(type) || EVERY_CUSTOMER_RECORDS.has(type))).toEqual([])
  })

  it('each child and history map reads a real model', () => {
    const pseudo = new Set(['ProductionScrap']) // its record id is a stock move's
    expect([...Object.keys(RECORD_PARENTS), ...Object.keys(HISTORY_THROUGH), ...Object.keys(HISTORY_THROUGH_EACH)].filter((type) => !schema.has(type) && !pseudo.has(type))).toEqual([])
    // PR-1c: a record is read through ONE map: the one record it is about, or each of several.
    expect(Object.keys(HISTORY_THROUGH_EACH).filter((type) => has(HISTORY_THROUGH, type))).toEqual([])
  })
})

// ── The rule on made-up records (no database: a client that answers from rows in memory) ──────────────────────────────────────
const tenantId = newId()
const company = newId()
const brandA = newId()
const brandB = newId()
const supplier = newId()
const ids = { brandStyle: newId(), ownStyle: newId(), bomLine: newId(), variant: newId(), changeOrder: newId(), ownCertificate: newId(), brandCertificate: newId(), supplierCertificate: newId(), priceList: newId(), sizeScale: newId(), madeUp: newId() }
// PR-1d (cross-brand records): records of their own customer about another's, and the evidence packs of a technical file
const cross = {
  caseOfB: newId(), caseOfA: newId(), reportOfB: newId(), repairOfB: newId(), repairOfBOwnStyle: newId(), capaOfB: newId(), capaOfBBoth: newId(), capaOfBOwn: newId(),
  complaintOfA: newId(), complaintOfB: newId(), brandFile: newId(), ownFile: newId(),
  packOfA: newId(), packOfAOwnCertificate: newId(), packOfASupplier: newId(), ownPack: newId(), ownPackNoCertificate: newId(),
  /* FR-1n */ authorityPackOfA: newId(), authorityOwnPack: newId(),
}
const bundled = (certificateId: string) => [{ title: 'certificate.pdf', sha256: 'x', recordType: 'Certificate', recordId: certificateId, fileId: newId() }, { title: 'risk.json', sha256: 'y', recordType: 'TechnicalFile', recordId: newId() }]

const tables: Record<string, Record<string, object>> = {
  style: { [ids.brandStyle]: { companyId: company, brandPartyId: brandA }, [ids.ownStyle]: { companyId: company, brandPartyId: null } },
  bomLine: { [ids.bomLine]: { styleId: ids.brandStyle } },
  variant: { [ids.variant]: { styleId: ids.brandStyle } },
  changeOrder: { [ids.changeOrder]: { companyId: company, styleId: ids.brandStyle, items: [] } },
  certificate: {
    [ids.ownCertificate]: { companyId: company, holderPartyId: null, holderParty: null },
    [ids.brandCertificate]: { companyId: null, holderPartyId: brandA, holderParty: { roles: ['CUSTOMER', 'BRAND'] } },
    [ids.supplierCertificate]: { companyId: null, holderPartyId: supplier, holderParty: { roles: ['SUPPLIER'] } },
  },
  priceList: { [ids.priceList]: { companyId: company } },
  serviceCase: {
    [cross.caseOfB]: { companyId: company, partyId: brandB, styleId: ids.brandStyle },
    [cross.caseOfA]: { companyId: company, partyId: brandA, styleId: ids.brandStyle },
  },
  productSafetyReport: { [cross.reportOfB]: { companyId: company, partyId: brandB, styleId: ids.brandStyle } },
  repairOrder: {
    [cross.repairOfB]: { companyId: company, siteId: null, partyId: brandB, styleId: ids.brandStyle },
    [cross.repairOfBOwnStyle]: { companyId: company, siteId: null, partyId: brandB, styleId: ids.ownStyle },
  },
  complaint: { [cross.complaintOfA]: { companyId: company, partyId: brandA }, [cross.complaintOfB]: { companyId: company, partyId: brandB } },
  capa: {
    [cross.capaOfB]: { companyId: company, customerId: brandB, sources: [{ recordType: 'Complaint', recordId: cross.complaintOfA }] },
    [cross.capaOfBBoth]: { companyId: company, customerId: brandB, sources: [{ recordType: 'Complaint', recordId: cross.complaintOfB }, { recordType: 'Complaint', recordId: cross.complaintOfA }] },
    [cross.capaOfBOwn]: { companyId: company, customerId: brandB, sources: [{ recordType: 'Complaint', recordId: cross.complaintOfB }] },
  },
  technicalFile: { [cross.brandFile]: { companyId: company, style: { brandPartyId: brandA } }, [cross.ownFile]: { companyId: company, style: { brandPartyId: null } } },
  evidencePack: {
    [cross.packOfA]: { technicalFileId: cross.brandFile, shipmentId: null, recipientPartyId: null, contents: bundled(ids.brandCertificate) },
    [cross.packOfAOwnCertificate]: { technicalFileId: cross.brandFile, shipmentId: null, recipientPartyId: null, contents: bundled(ids.ownCertificate) },
    [cross.packOfASupplier]: { technicalFileId: cross.brandFile, shipmentId: null, recipientPartyId: null, contents: [...bundled(ids.brandCertificate), ...bundled(ids.supplierCertificate)] },
    [cross.ownPack]: { technicalFileId: cross.ownFile, shipmentId: null, recipientPartyId: null, contents: bundled(ids.ownCertificate) },
    [cross.ownPackNoCertificate]: { technicalFileId: cross.ownFile, shipmentId: null, recipientPartyId: null, contents: null },
    // FR-1n (review N-M2): built for an authority, no request names it (the fake finds none): brand A's own file and certificate
    // would open it to brand A, our own style's to anybody — its typed batches are any customer's, so neither does.
    [cross.authorityPackOfA]: { technicalFileId: cross.brandFile, shipmentId: null, recipientPartyId: null, contents: bundled(ids.brandCertificate), purpose: 'AUTHORITY', companyId: company },
    [cross.authorityOwnPack]: { technicalFileId: cross.ownFile, shipmentId: null, recipientPartyId: null, contents: null, purpose: 'AUTHORITY', companyId: company },
  },
}
/** Records nothing but their table's own "partyId" names the customer of. */
const pieces = { firstPiece: newId(), press: newId() }
const columns = new Map<string, string>([[pieces.firstPiece, brandA], [pieces.press, brandA]])

const client = new Proxy({} as Record<string, unknown>, {
  get: (_target, model: string) =>
    model === '$queryRaw'
      ? async (_sql: unknown, ...values: unknown[]) => [columns.has(String(values.at(-1))) ? { known: true, party: columns.get(String(values.at(-1))), carries: true } : { known: false, party: null, carries: false }] // the table's own party column (factory_file_record_party), or none
      : {
          findUnique: async ({ where }: { where: { id: string } }) => tables[model]?.[where.id] ?? null,
          findFirst: async () => null,
          findMany: async ({ where }: { where?: { id?: { in: string[] } } }) =>
            // FR-1m: a record's history has no rows here (read.ts historyReach: its company is then every company of the tenant, one)
            model === 'auditLog' ? [] : model === 'company' ? [{ id: company }] : (where?.id?.in ?? []).flatMap((id) => (tables[model]?.[id] ? [tables[model]![id]!] : [])), // PR-1d
        },
}) as unknown as FactoryClient

const reader = (parties: 'all' | string[]): Actor => ({ audience: 'office', tenantId, grants: [{ permissions: ['audit.read'], companies: 'all', sites: 'all', parties }] })
const everyCustomer = reader('all')
const onlyA = reader([brandA])
const onlyB = reader([brandB])
// FR-1m: a row of no company (these records have no rows here: read.ts historyReach reads them as of every company of the tenant)
const whole = async (actor: Actor, recordType: string, recordId: string) => (await historyRowsReached(client, actor, recordType, recordId))(null)

describe("one record's whole history (historyRowsReached, a row of no company)", () => {
  it("a brand's BOM line, variant and change order: its brand and every-customer readers, never another brand", async () => {
    for (const [type, id] of [['BomLine', ids.bomLine], ['Variant', ids.variant], ['ChangeOrder', ids.changeOrder], ['Style', ids.brandStyle]] as const) {
      expect(await whole(onlyB, type, id), type).toBe(false)
      expect(await whole(onlyA, type, id), type).toBe(true)
      expect(await whole(everyCustomer, type, id), type).toBe(true)
    }
  })

  it('a certificate no brand holds (our own, a supplier’s) is read whole by every-customer readers only; a brand’s own by that brand', async () => {
    for (const id of [ids.ownCertificate, ids.supplierCertificate]) {
      expect(await whole(onlyA, 'Certificate', id)).toBe(false)
      expect(await whole(onlyB, 'Certificate', id)).toBe(false)
      expect(await whole(everyCustomer, 'Certificate', id)).toBe(true)
    }
    expect(await whole(onlyA, 'Certificate', ids.brandCertificate)).toBe(true)
    expect(await whole(onlyB, 'Certificate', ids.brandCertificate)).toBe(false)
    for (const type of ['CertificateCoverage', 'MaterialComplianceProfile', 'PriceList']) {
      expect(await whole(onlyA, type, type === 'PriceList' ? ids.priceList : newId()), type).toBe(false)
      expect(await whole(everyCustomer, type, newId()), type).toBe(true)
    }
  })

  // PR-1d (cross-brand records): read through every customer it names — its own and the one of what it is about.
  it("customer B's case, safety report and repair about a garment of brand A's style, B's CAPA answering brand A's complaint: every-customer readers only", async () => {
    for (const [type, id] of [['ServiceCase', cross.caseOfB], ['ProductSafetyReport', cross.reportOfB], ['RepairOrder', cross.repairOfB], ['Capa', cross.capaOfB], ['Capa', cross.capaOfBBoth]] as const) {
      expect(await whole(onlyB, type, id), `${type} B`).toBe(false)
      expect(await whole(onlyA, type, id), `${type} A`).toBe(false)
      expect(await whole(everyCustomer, type, id), `${type} every`).toBe(true)
    }
  })

  it('a record of its own customer about its own (or our own) record: that customer, as before', async () => {
    expect(await whole(onlyA, 'ServiceCase', cross.caseOfA)).toBe(true)
    expect(await whole(onlyB, 'ServiceCase', cross.caseOfA)).toBe(false)
    expect(await whole(onlyB, 'RepairOrder', cross.repairOfBOwnStyle)).toBe(true)
    expect(await whole(onlyA, 'RepairOrder', cross.repairOfBOwnStyle)).toBe(false)
    expect(await whole(onlyB, 'Capa', cross.capaOfBOwn)).toBe(true)
  })

  it("an evidence pack bundling a certificate its style's brand does not hold (our own, a supplier's) is every customer's; its brand's own: that brand", async () => {
    expect(await whole(onlyA, 'EvidencePack', cross.packOfA)).toBe(true)
    expect(await whole(onlyB, 'EvidencePack', cross.packOfA)).toBe(false)
    for (const id of [cross.packOfAOwnCertificate, cross.packOfASupplier, cross.ownPack]) {
      expect(await whole(onlyA, 'EvidencePack', id)).toBe(false)
      expect(await whole(onlyB, 'EvidencePack', id)).toBe(false)
      expect(await whole(everyCustomer, 'EvidencePack', id)).toBe(true)
    }
    expect(await whole(onlyB, 'EvidencePack', cross.ownPackNoCertificate), 'no certificate bundled: our own style').toBe(true)
  })

  it('FR-1n (review N-M2): a pack built for an authority, named by no request, is every customer’s at its company — not its style’s brand’s', async () => {
    for (const id of [cross.authorityPackOfA, cross.authorityOwnPack]) {
      expect(await whole(onlyA, 'EvidencePack', id)).toBe(false)
      expect(await whole(onlyB, 'EvidencePack', id)).toBe(false)
      expect(await whole(everyCustomer, 'EvidencePack', id)).toBe(true)
    }
  })

  it("the one piece made first and a press of an invoice: their own customer; the parts of a company and its mailbox: every-customer readers only", async () => {
    for (const [type, id] of [['FirstPiece', pieces.firstPiece], ['MoneyPress', pieces.press]] as const) {
      expect(await whole(onlyA, type, id), `${type} A`).toBe(true)
      expect(await whole(onlyB, type, id), `${type} B`).toBe(false)
      expect(await whole(everyCustomer, type, id), `${type} every`).toBe(true)
    }
    for (const type of ['CompanyPart', 'Mailbox']) {
      const id = newId()
      expect(await whole(onlyA, type, id), type).toBe(false)
      expect(await whole(everyCustomer, type, id), type).toBe(true)
    }
  })

  it('a type listed as naming no customer is read like its company; a type nothing knows fails closed; our own style stays open', async () => {
    expect(await whole(onlyB, 'SizeScale', ids.sizeScale)).toBe(true)
    expect(await whole(onlyB, 'MadeUpRecord', ids.madeUp)).toBe(false)
    expect(await whole(everyCustomer, 'MadeUpRecord', ids.madeUp)).toBe(true)
    expect(await whole(onlyB, 'Style', ids.ownStyle)).toBe(true)
    expect(await whole(onlyB, 'BomLine', newId()), 'a child that is gone').toBe(false)
  })
})
