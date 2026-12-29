import { describe, expect, it } from 'vitest'
import { FISCAL_KINDS, FLOOR_DOCUMENT_KINDS } from '@nexus/factory-domain/numbering/kinds'
import { checkOwnership, OUTSIDE_PERSON_MODELS, OUTSIDE_PERSONAL_PURPOSES, OwnershipError, PARTY_CONTROLLED_MODELS, PARTY_PERSONAL_PURPOSES, partnerWalledColumns, PERSONAL_PURPOSES, personalDataOf, policyInputs, type OwnershipFile } from './ownership'
import { TENANT_ID_DEFAULT } from './roles'
import { parseSchema } from './schema-models'
import { loadOwnership, loadSchema } from './tools'

/** The real classification, deep-copied so a test can plant a mistake in it. */
const copy = (): { file: string; data: { models: Record<string, Record<string, any>> } }[] =>
  structuredClone(loadOwnership()) as never
const problems = (files: readonly OwnershipFile[], models = loadSchema()) => checkOwnership(models, files)
const core = (files: ReturnType<typeof copy>) => files.find((file) => file.file === '_core.json')!.data.models

describe('model ownership', () => {
  it('classifies every model of the schema, consistently', () => {
    expect(problems(loadOwnership())).toEqual([])
    const inputs = policyInputs(loadSchema(), loadOwnership())
    expect(inputs.model.tables.map((table) => table.table).sort()).toEqual([
      'AbsenceCode',
      'AbsenceEntry',
      'AccidentLogEntry',
      'AccountMapping',
      'AccountingExport',
      'AccountingExportFile',
      'AccountingSettings',
      'ActualCostSettings',
      // owr-b-1 (lane owr-, BASE wave 1): agreed prices per customer and year, their steps and asks (agreed-prices.json).
      'AgreedPrice',
      'AgreedPriceAsk',
      'AgreedPriceStep',
      'Alert',
      'AlertEvent',
      'AlertRoute',
      'AlertRule',
      'Appointment',
      'ApprovalAnswerHold', // a portal person's answer, some seconds before it becomes the request's (links-depth.json)
      'ApprovalEvent',
      'ApprovalRequest',
      'ApprovalRule',
      'ApprovalTask',
      'AqlProfile',
      'AqlProfileAssignment',
      'AttendanceAnomaly',
      'AttendanceCorrection',
      'AttendanceDay',
      'AttendanceMonthClose',
      'AttentionAction',
      'AttentionActionLog',
      'AuditLog',
      'AuthorityNotice',
      'AuthorityRequest',
      'Badge',
      'BankAccount',
      'BankLine',
      'BankLineAside', // a line of the bank put aside: a cost of the bank, no invoice (its reason, who and when)
      'BankMatch',
      'BankStatement',
      'BasketFlag', // owb-fl0 (schema wave "floor baskets 2"): a basket's "Do this first" mark (baskets.json)
      'BasketMove', // owb-b1 (order workflow schema wave): a basket moved by hand (baskets.json)
      'BasketRouteEdit', // owb-b1: a step of one basket's route changed (baskets.json)
      'BasketTrack', // S5 N26 (owner round 2026-12-17): who had which basket, append-only (baskets.json)
      'BomLine',
      'BomLineAlternate',
      'BomLineColour',
      'BomLineSize',
      // owr-b-1 (D10): the brand's art. 28 acceptance (office reads) and its own customer book (partner only) (brand-book.json).
      'BrandBookAgreement',
      'BrandCustomer',
      'BrandCustomerAddress',
      'BrandCustomerChange',
      'BrandCustomerContact',
      'BrandCustomerLink',
      'BrandCustomerOrder',
      'BrandCustomerPayment',
      // B-PR-15 (production lane, #1579): a customer's production state of its orders (brand-production.json).
      'BrandOrderProduction',
      'BrandingSet',
      'Bundle',
      'BundleCoupon',
      'BundleReprint',
      'CalendarDay',
      'CallAlarm',
      'CallRing',
      'Capa',
      'CapaAction',
      'CapaSource',
      'CaptureAddress',
      'CarrierAccount',
      'CarrierCutOff',
      'CauseCode',
      'Certificate',
      'CertificateCoverage',
      'CertificateRenewal',
      'ChangeApproval',
      'ChangeOrder',
      'ChangeOrderItem',
      'ChangeRequest',
      'ChatFloorBridge', // S5 N23 (owner round 2026-12-17): a chat with the brand the office opened with the floor (chat.json)
      'ChatFloorMember', // S5 N23: a floor person in it, under the name the brand reads (chat.json)
      'ChatGroup', // owr-b-1 DB-A: a chat group of a customer (chat.json)
      'ChatGroupMember', // owr-b-1 DB-A (chat.json)
      'ChatMention', // owr-b-1 DB-A (chat.json)
      'ChatWait', // chat-wait.json
      'Chemical',
      'ClaimUse',
      'ClickingDie',
      'ClockEvent',
      'Colour',
      'Colourway',
      'Company',
      'CompanyBranding',
      'CompanyEInvoiceSettings',
      'CompanyPart', // which parts of the app a company shows (company-parts.json)
      'Complaint',
      'ComplianceDocument',
      'ComplianceDocumentBatch',
      'ComplianceRequirement',
      'ComposerDraft',
      'CostOfSalesEntry',
      'CostPerMinuteCalc',
      'CostSheet',
      'CostSheetLine',
      'CostingSettings',
      'CountSchedule',
      'CreditCheck',
      'CrewMember',
      'CrewSession',
      'CronRun',
      'Currency',
      'CustomField',
      'CustomFieldValue',
      'CustomerFileAsk', // owr-b-1 DB-A: a file the customer is asked for (customer-file-asks.json)
      'CustomerMaterial',
      'CustomerRequirement',
      'CustomerStatementFigures',
      'CustomsDeclaration',
      'CutConsumption',
      'CutIssue',
      'CutIssueLine',
      'CutLog',
      'CutLogPiece',
      'CutOrder',
      'CutOrderLine',
      'CutReconciliation',
      'CutTicket',
      'DashboardLayout',
      'DataRequest',
      'Ddt',
      'DdtCancellation',
      'DeclarationOfIntent',
      'DefaultLocation',
      'DefectCode',
      'DeliveryTolerance',
      'Department', // owb-b1: a department of the factory (product.json)
      'DepositCancellationRule',
      'DepositRequest',
      'DesignerContact', // a factory designer's contact with a customer (designer-contact.json)
      'DesignerPass', // what goes between them through the office
      'DesignerShare', // N22: what the brand shares with the designers (brand-privacy.json)
      'Device',
      'DeviceEnrolment',
      'DigestSetting',
      'DispatchAssignment',
      'DispatchManifest',
      'DispositionCode',
      'DistributorNotice',
      'DocumentLook', // how a company's papers look (config.json)
      'DocumentTemplate',
      // Words of the warehouse about goods whose supplier or material nobody there may add (door-notes.json).
      'DoorNote',
      'DueTimer',
      'EarningsEntry',
      'EconomicOperatorRole',
      'EmailIdentity',
      'EmailOutbound',
      'EmailTemplate',
      'Employee',
      'EmployeeDepartment', // owr-s3-fin3: the departments a person can work in
      'EmployeePastStay',
      'EmployeeSkill',
      'ErasureRecord',
      'EvidencePack',
      'ExchangeRate',
      'ExportJob',
      'ExportedDocument',
      'FabricRoll',
      'FactDaily',
      'FactHourly',
      'FileAsk', // B-OF-030 (order files schema wave): an ask for a file on a sales order (file-asks.json)
      'FileMarkup',
      'FileUploadSession',
      'FirstLoadStep',
      'FirstPiece', // one piece of an order made first, and the customer's answer (one-first.json)
      'FitnessJudgement',
      'FittingResult',
      'FloorLateWarning', // owb-b1: "Will be late" from the floor (baskets.json)
      'FloorRefusedAction',
      'FloorRoom', // owr-b-1 DB-A: "Floor · everybody" of a site (chat.json)
      'FloorScanRefusal',
      'FloorSession',
      'FloorSettings',
      'FloorSuggestion', // owb-fl0: a worker's word to the office, with or without the name (baskets.json)
      'FloorSyncEvent',
      'GarmentDowngrade',
      'GarmentLabelPrint',
      'GarmentLabelSpoil',
      'GarmentProtectorLot',
      'GarmentSerial',
      'GateEvent',
      'GeneratedDocument',
      'GoodsReceipt',
      'GoodsReceiptLine',
      'GradeRule',
      'GradeRuleStep',
      'GtinRange',
      'HandoverNote',
      'HealthPlan',
      'HealthVisit',
      'HeldScan',
      'HelpCall',
      'HelpCallComer',
      'HelpCallType',
      'Hide',
      'HideMark',
      'HideMeasure',
      'HoldPass', // owr-s5-c15 (#2671): a basket let work on under one standing hold, with a reason (baskets.json)
      'IdempotencyReceipt',
      'ImportJob',
      'ImportRow',
      'InProcessCheck',
      'InailFiling',
      'InboundEmail',
      'InboundWebhook',
      'IncentiveScheme',
      'Incident',
      'IncidentAction',
      'IncidentPerson',
      'IncomingComponentResult',
      'IncomingHideResult',
      'IncomingInspection',
      'IncomingRollResult',
      'Inquiry',
      'InquiryLine',
      'InsightsSettings',
      'Inspection',
      'InspectionAmendment',
      'InspectionCheckResult',
      'InspectionDefect',
      'InspectionMeasurement',
      'InspectionPlan',
      'InspectionPlanCheck',
      'InspectionPlanVersion',
      'InspectionTrigger',
      'InstructionAcknowledgement',
      'InstructionRecord',
      'IntegrationAccount',
      'IntegrationCall',
      'IntegrationErrorItem',
      'IntegrityCheckRun',
      'InterestReferenceRate',
      'InventorySettings',
      'Invitation',
      'Invoice',
      'InvoiceLine',
      'InvoiceRun',
      'Item',
      'ItemColour',
      'ItemGradeRule',
      'ItemPlanning',
      'ItemVariant',
      'KpiDefinition',
      'KpiUse',
      'LabResult',
      'LabelArtworkVersion',
      'LabelTemplate',
      'LabourDay',
      'LabourDispute',
      'LabourEdit',
      'LabourRate',
      'LandedCostAllocation',
      'LandedCostShare',
      'Lay',
      'LayRoll',
      'LeatherCostBasis',
      'LeatherGrade',
      'LeaverCase',
      'LeaverStep',
      'Line',
      'LineCapacity',
      'LineLoan',
      'LineTarget',
      'LinkDraft',
      'LinkEvidence',
      'LinkFile',
      'Location',
      'Lot',
      'LotDocument',
      'Machine',
      'MachineAuthorisation',
      'MachineCheckPlan',
      'MachineCheckResult',
      'MachineCheckType',
      'MachineClass',
      'MachineStatusEvent',
      'MachineSymptom',
      'MaintenanceJob',
      'MaintenanceRequest',
      'MarketProfile',
      'MaterialComplianceProfile',
      'MaterialCostUplift',
      'MaterialRequirement',
      'MaterialSubstitution',
      // owr-s3-6 (#2287): the scan code's place on a measurement page (production.json); the pin was not moved there (owr-s2-fx4).
      'MeasurementPagePlacement',
      'MeasurementPoint',
      'MeasurementProfile',
      'MeasurementRule',
      'MeasurementSpec',
      'MeasurementSpecValue',
      'MeasurementTemplate',
      'Message',
      'MessageErasure', // owr-b-1 DB-A: a message deleted for everyone (chat.json)
      'MessageHide', // owr-b-1 DB-A: a message deleted for me (chat.json)
      'MessageMention',
      'MessageOk', // chat-wait.json
      'MessageTemplate',
      'MoneyPress', // a press about money that waits some seconds (money-presses.json)
      'MoqRule',
      'MrpActionMessage',
      'NcrConcession',
      'NcrContainmentAction',
      'NcrCostLine',
      'NcrDispositionLine',
      'NcrLink',
      'Nonconformance',
      'Notification',
      'NotificationDelivery',
      'NotificationPreference',
      'NotifiedBody',
      'NumberAllocation',
      'NumberBlock',
      'NumberBlockUse',
      'NumberSeries',
      'OffStandardCode',
      'OffStandardEntry',
      'OneOffLink',
      'Operation',
      'OperationChecklistResult',
      'OperationMachineSetting',
      'OperationScan',
      'OperationScanDefect',
      'OperationScanMember',
      'OperationTimeVersion',
      'OptionEffect',
      'OptionGroup',
      'OptionRule',
      'OptionValue',
      'OrderBrandPrice', // B-CP-005
      'OrderChangeRequest',
      'OrderChangeRequestLine',
      'OrderCostLine', // B-OM-019 (order money schema wave): a hand cost line of an order's margin (costing.json)
      'OrderDeliverTo', // owr-b-1: "Deliver directly", one order's delivery copy (brand-book.json)
      'OrderFreezeRule',
      'OrderGate',
      'OrderLineAsk', // s2-lines-tabs: a new line the customer asks for after Confirm (portal-sales.json)
      'OrderLineColumnUse', // owb-b1: a customer's own column used on a record (order-columns.json)
      'OrderLineOwnValue', // owb-b1: a customer's own column value on a line (order-columns.json)
      'OrderLineStructureKept', // owb-ssw: what an order line kept at its first print (structures.json)
      'OrderPortalPerson', // owr-b-1 DB-A: the portal people of an order (chat.json)
      'OrderPriceAcceptance', // B-OM-019: a price difference accepted by hand (sales-brand-prices.json)
      'OrderPrint', // owb-b1: a print of an order's work papers (production.json)
      'OrderSeen', // N15 (s3-page): when a person last opened an order or a request (sales.json)
      'OrderStructure', // owb-ssw: an order structure (structures.json)
      'OrderStructureOverride', // owb-ssw: one order's structure by hand (structures.json)
      'OrderStructureRule', // owb-ssw: a rule that gives an order line its structure (structures.json)
      'OrderStructureStep', // owr-b-1 DB-A: a step of a structure's own route (structures.json)
      'OrderTeam', // owb-b1: a team that owns an order's work (brand-production.json)
      'OrgArea',
      'OutboxEvent',
      'OverheadRule',
      'OvertimeAgreement',
      'OvertimeEntry',
      'OvertimeRequest',
      'Package',
      'PackageLine',
      'PackageLineOffer',
      'PackageRule',
      'PackageStep',
      'PackagingDefault',
      'PackagingType',
      'Parcel',
      'ParcelBasket', // which basket lies in which carton (packing.json)
      'ParcelLine',
      'PartnerEmailPreference',
      'PartnerNoticeAck',
      'PartnerTask',
      'Party',
      'PartyAddress',
      'PartyChangeRequest',
      'PartyCompanyTerms',
      'PartyContact',
      'PartyHold',
      'PartyLineColumn', // owb-b1: a customer's own column for order lines (order-columns.json)
      'PartyOfficePerson', // owb-b1: an office person given to a customer (parties.json)
      'PartyPriceListAssignment',
      'PartyTaxIdentity',
      'PasswordReset',
      'PatternPiece',
      'PayPeriod',
      'PayablesSettings',
      'Payment',
      'PaymentAllocation',
      'PaymentIntent',
      'PaymentNotice', // owb-b1: the customer's "I paid" (portal-sales.json)
      'PaymentProposal',
      'PaymentProposalLine',
      'PaymentReminder',
      'PaymentTerms',
      'PaymentWriteOff',
      'PayrollCodeMapping',
      'PayrollExport',
      'PayrollExportFile',
      'PayrollExportLayout',
      'PeopleLegalGate',
      'PeopleSettings',
      'PeriodLock',
      'PhoneAlarm',
      'Phrase',
      'PhraseTranslation',
      'Picklist',
      'PicklistValue',
      'PickupRequest',
      'PiecePaySwitch',
      'PieceRateEntry',
      'PieceRateTable',
      'PieceRateVersion',
      'PlanVersion',
      'PlannedWorkOrder',
      'PlanningException',
      'PlanningRun',
      'PlanningSettings',
      'PlantSettings',
      'PlyRun',
      'PoDateChange',
      'PointOfMeasure',
      'PortalOrderRequest',
      'PortalOrderRequestLine',
      'PortalOrderRequestPerson', // B-CP-005
      'PortalOrderRequestSize',
      'PortalSettings',
      'PortalSignInCode',
      'PpeIssue',
      'PpeItem',
      'PpeKitLine',
      'PpeRegisterEntry',
      'PpeTextApproval',
      'Prepack',
      'PrepackLine',
      'PriceBreak',
      'PriceList',
      'PriceListEntry',
      'PriceListVersion',
      'PrintJob',
      'Printer',
      'PrivacyDpia',
      'PrivacyNotice',
      'PrivacyNoticeText',
      'ProcessingActivity',
      'ProductRiskAssessment',
      'ProductRiskRow',
      'ProductSafetyInjury',
      'ProductSafetyReport',
      'ProductSettings',
      'ProductTypeProfile',
      'ProductionControlTest',
      // B-PR-15 (production lane, #1579): an issue that needs an answer, office only (brand-production.json).
      'ProductionIssue',
      'ProductionSettings',
      'Project',
      'ProjectLink',
      'PromiseRecord',
      'ProtectedView',
      'ProtectorPlacement',
      'PurchaseOrder',
      'PurchaseOrderLine',
      'PurchaseOrderLineDelivery',
      'PurchaseOrderReminder',
      'PurchaseOrderRevision',
      'PurchasePriceVariance',
      'PurchaseRequest',
      'PurchasingSettings',
      'PushSubscription',
      'QualityAlertRule',
      'QualityHold',
      'QualityHoldGroup',
      'QualityRelease',
      'QualityReleaseReversal',
      'QualitySettings',
      'Quote',
      'QuoteAcceptance',
      'QuoteApproval',
      'QuoteLine',
      'QuoteLineDelivery',
      'QuoteLineOption',
      'QuoteLineSize',
      'QuoteTemplate',
      'QuoteTemplateLine',
      'QuoteTemplateLineOption',
      'QuoteVersion',
      'RateAcknowledgement',
      'RatePublication',
      'ReadLog',
      'ReasonCode',
      'RecallAction',
      'RecallProgress',
      'ReceiptDiscrepancy',
      'ReceivablesSettings',
      'RecordFollower',
      'RecordShare',
      'Refund',
      'RegulationOrStandard',
      'Reminder',
      'ReminderStop',
      'Remnant',
      'RepairEstimate',
      'RepairEstimateLine',
      'RepairOrder',
      'RepairStageEvent',
      'ReplacementRequest',
      'ReportRun',
      'ReportSubscription',
      'RequestRoutingRule',
      'RequiredDocumentRule',
      'RequirementPegging',
      'Reservation',
      'RestoreDrill',
      'RestrictedSubstance',
      'RetentionRule',
      'RetentionSweep',
      'ReturnAuthorisation',
      'ReturnFeeRule',
      'ReturnLabel',
      'ReturnLine',
      'ReturnPolicy',
      'ReturnPriceProposal', // s4 (returns grid schema wave): the two amounts of a return row (returns.json)
      'ReturnReceipt',
      'ReturnReceiptBack', // an arrival said by mistake, taken back by who said it
      'ReworkOrder',
      'RibaBatch',
      'RibaItem',
      'RiskAssessment',
      'RiskAssessmentSignature',
      'RiskAssessmentVersion',
      'RiskMeasure',
      'RlsNotice',
      'Role',
      'RoleAssignment',
      'RoleNotificationDefault',
      'RoleSheet',
      'RoleSheetItem',
      'RosterEntry',
      'RouteTemplate', // owb-pd2w: a ready-made route (product.json)
      'RouteTemplateStep', // owb-pd2w: a step of a ready-made route (product.json)
      'RoutingOperation',
      'RoutingOperationSizeTime',
      'SafetyAppointment',
      'SafetyCourse',
      'SafetyDataSheet',
      'SafetyDeadline',
      'SalesOrder',
      'SalesOrderAmendment',
      'SalesOrderLine',
      'SalesOrderLineDelivery',
      'SalesOrderLineOption',
      'SalesOrderLineRoute', // owb-pd2w: an order line's route choice (product.json)
      'SalesOrderLineSize',
      'SalesOrderMilestone',
      'SalesOrderStepSet', // N16 (s3-steps): the step the office set by hand, its history (sales.json)
      'SalesSettings',
      'SampleComment',
      'SampleMeasurement',
      'SampleRound',
      'SampleShipment',
      'SampleSwatch',
      'SavedView',
      'ScanCodePlacement', // owb-ssw: the scan code's place on a design page (production.json)
      'ScanCorrectionRequest',
      'ScanPatternFinding',
      'ScheduleChange',
      'ScheduleSlot',
      'ScrapApproval',
      'ScrapReason',
      'SdiArchiveCopy',
      'SdiInboxItem',
      'SdiNotification',
      'SdiSubmission',
      'SearchEntry',
      'Season',
      'SecondaryProcess',
      'SecretValue',
      'SecurityEvent',
      'SecuritySettings',
      'SelfInvoice',
      'ServiceCase',
      'ServiceCaseLink',
      'Session',
      'ShadeGroup',
      'ShiftPattern',
      'ShiftSegment',
      'ShipNotice',
      'ShipNoticeHide',
      'ShipNoticeLine',
      'Shipment',
      'ShipmentHold',
      'ShipmentLine',
      'ShipmentWarehouseLeg', // owb-b1: a shipment's leg through our warehouse (shipping.json)
      'ShipmentWarehousePart', // some pieces of a shipment that left our warehouse on their own (shipping-warehouse-parts.json)
      'ShipmentWarehousePartLine',
      'ShippingMarkTemplate',
      'ShippingSettings',
      'Site',
      'Size',
      'SizeCurve',
      'SizeScale',
      'SizeSurcharge',
      'SizeWeight',
      'Skill',
      'StaffNoticeAck',
      'StampDutyQuarter',
      'StandardChange',
      'StandardCost',
      'Station',
      'StepUpAttempt',
      'StockCount',
      'StockCountLine',
      'StockCountScan',
      'StockMove',
      'StockValuation',
      'StoredFile',
      'Style',
      'StyleArtwork', // owr-b-1 DB-A: a logo or artwork of a style (techpack.json)
      'StyleCuttingLoss',
      'StyleImage',
      'StyleOptionGroup',
      'StyleOtherCost', // owb-pd-lm7s: a style's other cost of one piece (cost-sheets.json)
      'StyleRevision',
      'StyleRevisionFile',
      'StyleRoute', // owb-pd2w: a model or customer route of a revision (product.json)
      'StyleRouteStep', // owb-pd2w: a step of a style route (product.json)
      'StyleText',
      'SubcontractAgreement',
      'SubcontractBundle',
      'SubcontractConsumption',
      'SubcontractCostEntry',
      'SubcontractKitLine',
      'SubcontractOperation',
      'SubcontractOrder',
      'SubcontractProgressReport',
      'SubcontractReceipt',
      'SubcontractReceiptLine',
      'SubcontractReturnNotice',
      'SubcontractorCapacity',
      'SubstanceRule',
      'SupplierBankAccount',
      'SupplierClaim',
      'SupplierClaimLine',
      'SupplierDeclarationLine',
      'SupplierDeclarationRequest',
      'SupplierDocumentUpload',
      'SupplierInvoice',
      'SupplierInvoiceFile',
      'SupplierInvoiceLine',
      'SupplierInvoiceMatch',
      'SupplierItem',
      'SupplierQualification',
      'SupplierQuestionnaire',
      'SupplierQuestionnaireResponse',
      'Suppression',
      'SustainabilityClaim',
      'SvhcListVersion',
      'Task',
      'TaxCode',
      'Team',
      'TeamDayMissing', // owb-fl-lm4 (S5 LM round): a team's "People missing today" (baskets.json)
      'TeamInbox',
      'TeamMember',
      'TeamRoom', // S5 N24: the room of one team (chat.json)
      'TechnicalFile',
      'TechnicalFileItem',
      'Tenant',
      'TestPlanRule',
      'Thread',
      'ThreadPin',
      'ThreadRead',
      'TimesheetApproval',
      'TodayLayout',
      'TrackingEvent',
      'TrackingException',
      'TrainingAttendance',
      'TrainingRecord',
      'TrainingRequirement',
      'TrainingSession',
      'TransferLine',
      'TransferOrder',
      'TypeChangeReview',
      'User',
      'Variant',
      'ViesCheck',
      'ViewFollower',
      'WarehouseTask',
      'WhatIfScenario',
      'WorkCalendar',
      'WorkCentre',
      'WorkCentreCapacity',
      'WorkInstruction',
      'WorkInstructionMedia',
      'WorkInstructionStep',
      'WorkInstructionVersion',
      'WorkOrder',
      // B-SA-005 (sales page schema wave, #1660): the office's change of a work order an accepted order change leaves (order-apply.json).
      'WorkOrderChange',
      'WorkOrderClose',
      'WorkOrderCostEntry',
      // B-PR-15 (production lane, #1579): a plain production or customer hold on a work order (production.json).
      'WorkOrderHold',
      'WorkOrderKit',
      'WorkOrderMaterial',
      'WorkOrderOperation',
      'WorkOrderSize',
      'WorkOrderVariance',
      'Worker',
      'WorkerNoticeAck',
      'WorkerRole',
      'WorkerStatement',
      'WorkingTimeRule',
    ])
    expect(inputs.platformTables).toEqual([{ table: 'Tenant', privileges: ['select', 'insert', 'update'], walled: true }])
  })

  it('fails on an unclassified model and names the file to classify it in', () => {
    const schema = [
      ...loadSchema(),
      ...parseSchema([{ file: 'example.prisma', text: 'model Example { id String @id @db.Uuid\n tenantId String @db.Uuid }' }]),
    ]
    expect(problems(loadOwnership(), schema)).toEqual([
      expect.stringMatching(/^prisma\/schema\/example\.prisma: model Example is not classified; add it to ownership\/example\.json/),
    ])
  })

  it('fails on a classification without a model, or in the wrong file', () => {
    const files = copy()
    core(files).Ghost = { kind: 'tenant', keyColumns: { tenant: 'tenantId' }, access: { factory_runtime: { privileges: ['select'] } } }
    files.push({ file: 'example.json', data: { models: { Company: core(files).Company! } } })
    expect(problems(files)).toEqual(
      expect.arrayContaining([
        'ownership/_core.json: Ghost is not a model of prisma/schema/*.prisma',
        'ownership/example.json: Company is classified twice (also in ownership/_core.json)',
      ]),
    )
  })

  type Plant = [label: string, plant: (models: Record<string, Record<string, any>>) => void, expected: RegExp]
  it.each<Plant>([
    ['an unknown kind', (m) => (m.Line!.kind = 'shared'), /Line: kind must be "tenant" or "platform"/],
    ['an unknown key in a model', (m) => (m.Line!.owner = 'x'), /Line: unknown key "owner"/],
    ['an unknown role', (m) => (m.Line!.access.factory_admin = { privileges: ['select'] }), /factory_admin is not a runtime role/],
    ['an unknown privilege', (m) => (m.Line!.access.factory_runtime.privileges = ['select', 'truncate']), /privileges must list some of/],
    ['a hidden column that does not exist', (m) => (m.Company!.access.factory_floor_runtime.hiddenColumns = ['noSuchColumn']), /hidden column noSuchColumn is not a column/],
    ['a write-only column that does not exist', (m) => (m.Company!.access.factory_floor_runtime.writeOnlyColumns = ['noSuchColumn']), /write-only column noSuchColumn is not a column/],
    ['a write-only column that is hidden', (m) => (m.Company!.access.factory_floor_runtime.writeOnlyColumns = ['vatNumber']), /vatNumber is hidden, so it cannot be write-only/],
    ['a key column that does not exist', (m) => (m.Line!.keyColumns.site = 'plantId'), /key column plantId is not a column/],
    ['a site column without the site key', (m) => delete m.Line!.keyColumns.site, /it has a siteId column, so keyColumns.site must be "siteId"/],
    ['the floor role unscoped on a site table', (m) => delete m.Station!.access.factory_floor_runtime.scopedBy, /the floor role must be scopedBy site/],
    ['the partner role without a party scope', (m) => (m.Company!.access.factory_partner_runtime = { privileges: ['select'] }), /the partner role must be scopedBy party/],
    ['a scope key the role does not set', (m) => (m.Line!.access.factory_runtime.scopedBy = ['site']), /scopedBy site, which factory_runtime's scope does not set/],
    ['the platform role on a tenant table', (m) => (m.Company!.access.factory_platform = { privileges: ['select'] }), /factory_platform reaches only platform models/],
    ['a tenant table keyed on another column', (m) => (m.Company!.keyColumns.tenant = 'id'), /a tenant model needs keyColumns.tenant = "tenantId"/],
    ['a platform table without the platform role', (m) => delete m.Tenant!.access.factory_platform, /a platform model is for factory_platform/],
    ['a runtime role on a platform table without the wall', (m) => delete m.Tenant!.keyColumns.tenant, /no column for the tenant wall/],
    ['a role with no privileges', (m) => (m.Site!.access.factory_runtime.privileges = []), /privileges must list some of/],
    ['a value filter on a column it lacks', (m) => (m.Line!.access.factory_floor_runtime.onlyValues = { kind: ['A'] }), /onlyValues names kind, which is not a column of Line/],
    ['a value filter with no value', (m) => (m.Line!.access.factory_floor_runtime.onlyValues = { code: [] }), /onlyValues.code must list at least one value/],
    ['a value filter on the platform role', (m) => (m.Tenant!.access.factory_platform.onlyValues = { slug: ['a'] }), /factory_platform takes no onlyValues/],
  ])('fails on %s', (_label, plant, expected) => {
    const files = copy()
    plant(core(files))
    expect(problems(files)).toEqual(expect.arrayContaining([expect.stringMatching(expected)]))
  })

  it('fails on a tenant model whose tenantId is not the standard walled column', () => {
    const schema = loadSchema().map((model) =>
      model.name !== 'Line'
        ? model
        : { ...model, fields: model.fields.map((field) => (field.name === 'tenantId' ? { ...field, defaultValue: undefined } : field)) },
    )
    expect(problems(loadOwnership(), schema)).toEqual([expect.stringMatching(/Line: tenantId must have @default\(dbgenerated\(/)])
  })

  it('fails on a platform model with a tenantId column', () => {
    const files = copy()
    core(files).Line!.kind = 'platform'
    core(files).Line!.access.factory_platform = { privileges: ['select'] }
    expect(problems(files)).toEqual(expect.arrayContaining([expect.stringMatching(/Line: a platform model has no tenantId column/)]))
  })

  it('passes on what db-kit refuses only after the generator ran, and reports it', () => {
    const files = copy()
    // Hiding the floor role's own policy column passes the factory rules, but the generator refuses it.
    core(files).Line!.access.factory_floor_runtime.hiddenColumns = ['siteId']
    expect(problems(files)).toEqual([expect.stringMatching(/^the policy generator refuses the classification: .*cannot hide siteId/)])
  })

  it("keeps the floor to the series and numbers of the floor's document kinds, none of them fiscal", () => {
    const numbering = loadOwnership().find((file) => file.file === 'numbering.json')!.data as { models: Record<string, { access: Record<string, { onlyValues?: Record<string, string[]> }> }> }
    for (const model of ['NumberSeries', 'NumberAllocation']) {
      const kinds = numbering.models[model]!.access.factory_floor_runtime!.onlyValues!.kind!
      expect([...kinds].sort(), model).toEqual([...FLOOR_DOCUMENT_KINDS].sort())
      expect(kinds.filter((kind) => (FISCAL_KINDS as readonly string[]).includes(kind)), model).toEqual([])
      expect(numbering.models[model]!.access.factory_runtime!.onlyValues, model).toBeUndefined()
    }
    const table = policyInputs(loadSchema(), loadOwnership()).model.tables.find((entry) => entry.table === 'NumberSeries')!
    expect(table.access.factory_floor_runtime).toEqual({ privileges: ['select', 'insert', 'update'], onlyValues: { kind: [...FLOOR_DOCUMENT_KINDS] } })
  })

  it('policyInputs throws every problem at once', () => {
    const files = copy()
    core(files).Line!.kind = 'shared'
    core(files).Site!.access.factory_admin = { privileges: ['select'] }
    expect(() => policyInputs(loadSchema(), files)).toThrow(OwnershipError)
    try {
      policyInputs(loadSchema(), files)
    } catch (error) {
      expect((error as OwnershipError).violations).toHaveLength(2)
    }
  })

  describe('the partner wall (A1 §2.2)', () => {
    const quotes = parseSchema([
      {
        file: 'example-quotes.prisma',
        text: [
          'model ExampleQuote {',
          '  id           String @id @db.Uuid',
          `  tenantId     String @default(dbgenerated(${JSON.stringify(TENANT_ID_DEFAULT)})) @db.Uuid`,
          '  partyId      String @db.Uuid',
          '  /// The total the customer pays.',
          '  /// @grain price',
          '  totalMinor   Int',
          '  /// @grain cost',
          '  costMinor    Int',
          '  /// @grain margin',
          '  marginMinor  Int',
          '  /// @grain wages',
          '  wageMinor    Int',
          '  /// @grain pay',
          '  payMinor     Int',
          '  /// For the office only.',
          '  /// @internal',
          '  internalNote String?',
          '}',
        ].join('\n'),
      },
    ])
    const classify = (hiddenColumns: string[]): OwnershipFile => ({
      file: 'example-quotes.json',
      data: {
        models: {
          ExampleQuote: {
            kind: 'tenant',
            keyColumns: { tenant: 'tenantId', party: 'partyId' },
            access: {
              factory_runtime: { privileges: ['select'] },
              factory_partner_runtime: { privileges: ['select'], scopedBy: ['party'], hiddenColumns },
            },
          },
        },
      },
    })

    it('finds the cost, margin, wages, pay and internal-note columns from the schema markers; prices stay readable', () => {
      expect(partnerWalledColumns(quotes[0]!)).toEqual([
        { column: 'costMinor', why: 'a cost (@grain cost)' },
        { column: 'marginMinor', why: 'a margin (@grain margin)' },
        { column: 'wageMinor', why: 'wages (@grain wages)' },
        { column: 'payMinor', why: 'pay (@grain pay)' },
        { column: 'internalNote', why: 'an internal note (@internal)' },
      ])
    })

    it('fails on a partner access that does not hide them, naming each column', () => {
      expect(problems([...loadOwnership(), classify([])], [...loadSchema(), ...quotes])).toEqual([
        'ownership/example-quotes.json: ExampleQuote: factory_partner_runtime: column costMinor is a cost (@grain cost), behind the partner wall; add it to hiddenColumns',
        'ownership/example-quotes.json: ExampleQuote: factory_partner_runtime: column marginMinor is a margin (@grain margin), behind the partner wall; add it to hiddenColumns',
        'ownership/example-quotes.json: ExampleQuote: factory_partner_runtime: column wageMinor is wages (@grain wages), behind the partner wall; add it to hiddenColumns',
        'ownership/example-quotes.json: ExampleQuote: factory_partner_runtime: column payMinor is pay (@grain pay), behind the partner wall; add it to hiddenColumns',
        'ownership/example-quotes.json: ExampleQuote: factory_partner_runtime: column internalNote is an internal note (@internal), behind the partner wall; add it to hiddenColumns',
      ])
      expect(problems([...loadOwnership(), classify(['costMinor', 'marginMinor', 'wageMinor', 'payMinor', 'internalNote'])], [...loadSchema(), ...quotes])).toEqual([])
    })

    it('holds on the real schema: the link note is hidden from the partner role', () => {
      const files = copy()
      const links = files.find((file) => file.file === 'links.json')!.data.models
      links.OneOffLink!.access.factory_partner_runtime.hiddenColumns = ['createdById', 'revokedById']
      expect(problems(files)).toEqual([expect.stringMatching(/OneOffLink: factory_partner_runtime: column note is an internal note \(@internal\)/)])
      const oneOffLink = loadSchema().find((model) => model.name === 'OneOffLink')!
      expect(partnerWalledColumns(oneOffLink)).toEqual([{ column: 'note', why: 'an internal note (@internal)' }])
    })

    // owr-s2-fx4 (the owr-s2-fx3 leak: the portal order record sent SalesOrderLine.note, the office's "For the floor — no prices"
    // note): the line's note and why it was closed short (words and code: pp-s s.3 PG-O2) are internal notes, hidden from the partner
    // role beside the line's cost and price waterfall.
    it('holds on the real schema: an order line’s floor note and close-short reason are hidden from the partner role, with its cost', () => {
      const line = loadSchema().find((model) => model.name === 'SalesOrderLine')!
      expect(partnerWalledColumns(line)).toEqual(
        expect.arrayContaining([
          { column: 'note', why: 'an internal note (@internal)' },
          { column: 'closeShortReason', why: 'an internal note (@internal)' },
          { column: 'closedShortReasonCode', why: 'an internal note (@internal)' },
          { column: 'unitCost', why: 'a cost (@grain cost)' },
          { column: 'costAmount', why: 'a cost (@grain cost)' },
        ]),
      )
      const files = copy()
      const sales = files.find((file) => file.file === 'sales.json')!.data.models
      expect(sales.SalesOrderLine!.access.factory_partner_runtime.hiddenColumns).toEqual(expect.arrayContaining(['note', 'closeShortReason', 'closedShortReasonCode', 'unitCost', 'costAmount', 'priceSteps']))
      // Without it, the check names the column.
      sales.SalesOrderLine!.access.factory_partner_runtime.hiddenColumns = sales.SalesOrderLine!.access.factory_partner_runtime.hiddenColumns.filter((column: string) => column !== 'note')
      expect(problems(files)).toEqual([expect.stringMatching(/SalesOrderLine: factory_partner_runtime: column note is an internal note \(@internal\)/)])
    })
  })

  describe('personal data and its purposes (PLT-207, PLT-209; W2b people schema)', () => {
    const people = (files: ReturnType<typeof copy>) => files.find((file) => file.file === 'people.json')!.data.models

    it('maps every model that holds personal data: who it is about and the purposes of each column', () => {
      const map = personalDataOf(loadSchema(), loadOwnership())
      expect(map.map((entry) => entry.model).sort()).toEqual(
        [
          ...['Employee', 'EmployeeSkill', 'LeaverCase', 'LeaverStep', 'LineLoan', 'MachineAuthorisation', 'TeamMember'],
          // owr-s3-fin3: the departments a person can work in (EMPLOYMENT, PRODUCTION)
          'EmployeeDepartment',
          // the times of work before a person came back
          'EmployeePastStay',
          // W2b time and attendance (wave 5/7): purpose ATTENDANCE.
          ...['AbsenceEntry', 'AttendanceAnomaly', 'AttendanceCorrection', 'AttendanceDay', 'ClockEvent', 'OvertimeAgreement', 'OvertimeEntry', 'RosterEntry', 'TimesheetApproval'],
          // W2b piece pay and the payroll export (wave 6/7): purpose PAY.
          ...['EarningsEntry', 'HeldScan', 'RateAcknowledgement', 'WorkerStatement'],
          // W2b floor work (wave 7/7): purpose PRODUCTION (what the floor reads), with PAY and PERFORMANCE where pay and
          // one person's figures (behind the legal gate) read them.
          ...['CrewMember', 'DispatchAssignment', 'HelpCall', 'LabourDispute', 'LabourEdit', 'OffStandardEntry', 'OperationChecklistResult', 'OperationScanMember'],
          // W2b inspection records (wave 10/16): the operator of an in-process check, behind the PERFORMANCE gate.
          'InProcessCheck',
          // W2b safety at work (wave 15/16): the registers D.Lgs. 81/2008 asks for, purpose SAFETY (EMPLOYMENT for the HR record);
          // a DVR signer is the person of the safety appointment the signature names.
          ...['InstructionRecord', 'PpeIssue', 'RiskAssessmentSignature', 'SafetyAppointment', 'TrainingAttendance', 'TrainingRecord'],
          // W2b protected safety data (wave 16/16): visits, judgements, the view log, the people of an incident and their INAIL
          // filings, purpose SAFETY only; a filing's person is the person involved it names.
          ...['FitnessJudgement', 'HealthVisit', 'InailFiling', 'IncidentPerson', 'ProtectedView'],
          // W2b-4 work instructions (wave 25/33): who saw which instruction version, a training record, purpose SAFETY.
          'InstructionAcknowledgement',
          // owb-b1 (order workflow schema wave): who moved a basket, changed its route or said it will be late, purpose
          // PRODUCTION (as HelpCall).
          ...['BasketMove', 'BasketRouteEdit', 'FloorLateWarning'],
          // owb-fl0 (schema wave "floor baskets 2"): who marked a basket "Do this first", who told the office something with
          // their name, purpose PRODUCTION.
          ...['BasketFlag', 'FloorSuggestion'],
          // owb-fl-lm4 (S5 LM round): the team leader who set a team's "People missing today", purpose PRODUCTION.
          'TeamDayMissing',
          // owr-s5-c15 (#2671): the floor person who let a basket work on under a hold (HoldPass), purpose PRODUCTION (as BasketFlag).
          'HoldPass',
          // S5 N26 (owner round 2026-12-17): who had which basket — to, from and by whom (BasketTrack), purpose PRODUCTION (as BasketMove).
          'BasketTrack',
          // The proof of an answer of a person outside the factory (a customer's, a supplier's): purpose ANSWER_PROOF, no worker purpose.
          ...OUTSIDE_PERSON_MODELS,
        ].sort(),
      )
      const employee = map.find((entry) => entry.model === 'Employee')!
      expect(employee.subject).toBe('id')
      expect(employee.columns.firstName).toEqual(['EMPLOYMENT'])
      expect(employee.columns.employeeCode).toEqual(['EMPLOYMENT', 'PAY'])
      expect(map.find((entry) => entry.model === 'LeaverStep')).toMatchObject({ subject: 'caseId', via: 'LeaverCase' })
      expect(map.find((entry) => entry.model === 'RiskAssessmentSignature')).toMatchObject({ subject: 'appointmentId', via: 'SafetyAppointment' })
      expect(map.find((entry) => entry.model === 'InailFiling')).toMatchObject({ subject: 'incidentPersonId', via: 'IncidentPerson' })
      // The protected safety data is for SAFETY only (GDPR art. 9; D.Lgs. 81/2008 art. 41): never EMPLOYMENT, PAY or PERFORMANCE.
      for (const model of ['FitnessJudgement', 'HealthVisit', 'InailFiling', 'IncidentPerson', 'ProtectedView']) {
        expect(new Set(Object.values(map.find((entry) => entry.model === model)!.columns).flat())).toEqual(new Set(['SAFETY']))
      }
      const outside = map.filter((entry) => OUTSIDE_PERSON_MODELS.includes(entry.model))
      expect(Object.fromEntries(outside.map((entry) => [entry.model, [entry.subject, Object.keys(entry.columns)]]))).toEqual({
        ApprovalAnswerHold: ['heldById', ['ipHash', 'userAgent']],
        ApprovalRequest: ['answeredByUserId', ['answerIpHash', 'answerUserAgent']],
        LinkEvidence: ['linkId', ['typedName', 'ipHash', 'userAgent']],
      })
      for (const entry of outside) expect(new Set(Object.values(entry.columns).flat())).toEqual(new Set(Object.keys(OUTSIDE_PERSONAL_PURPOSES)))
      const workers = map.filter((entry) => !outside.includes(entry))
      // Every other personal model names the person by employeeId.
      for (const entry of workers.filter((row) => !['Employee', 'LeaverStep', 'RiskAssessmentSignature', 'InailFiling'].includes(row.model))) expect(entry.subject).toBe('employeeId')
      // The purposes are the fixed list; one person's work figures (PERFORMANCE, Statuto art. 4 c.1) only from the floor
      // work records of wave 7/7 (off-standard time, labour edits, disputes), read through the legal gate.
      const used = new Set(workers.flatMap((entry) => Object.values(entry.columns).flat()))
      for (const purpose of used) expect(Object.keys(PERSONAL_PURPOSES)).toContain(purpose)
      expect(map.filter((entry) => Object.values(entry.columns).flat().includes('PERFORMANCE')).map((entry) => entry.model).sort()).toEqual(['InProcessCheck', 'LabourDispute', 'LabourEdit', 'OffStandardEntry'])
    })

    it('the proof of an answer: the partner never reads it back, and carries no worker purpose, nor a worker this one', () => {
      const links = (files: ReturnType<typeof copy>) => files.find((file) => file.file === 'links-depth.json')!.data.models
      const files = copy()
      links(files).ApprovalRequest!.access.factory_partner_runtime.writeOnlyColumns = ['answerIpHash']
      links(files).ApprovalAnswerHold!.personal.columns.ipHash = ['PRODUCTION']
      people(files).TeamMember!.personal.columns = { ...people(files).TeamMember!.personal.columns, [Object.keys(people(files).TeamMember!.personal.columns)[0]!]: ['ANSWER_PROOF'] }
      expect(problems(files)).toEqual([
        expect.stringMatching(/ApprovalRequest: personal: answerUserAgent is personal data; the partner role never reads it/),
        expect.stringMatching(/ApprovalAnswerHold: personal: ipHash must list one or more purposes of ANSWER_PROOF$/),
        expect.stringMatching(/TeamMember: personal: \w+ must list one or more purposes of EMPLOYMENT, ATTENDANCE, PERFORMANCE, PAY, SAFETY, PRODUCTION$/),
      ])
    })

    it('fails on an unknown purpose, a column that does not exist, a subject that is not a uuid column, an empty list', () => {
      const files = copy()
      people(files).Employee!.personal.columns.firstName = ['MARKETING']
      people(files).Employee!.personal.columns.nickname = ['EMPLOYMENT']
      people(files).TeamMember!.personal.subject = 'createdAt'
      people(files).LineLoan!.personal.columns = {}
      expect(problems(files)).toEqual([
        expect.stringMatching(/Employee: personal: firstName must list one or more purposes of EMPLOYMENT, ATTENDANCE, PERFORMANCE, PAY, SAFETY, PRODUCTION/),
        expect.stringMatching(/Employee: personal: nickname is not a column of Employee/),
        expect.stringMatching(/TeamMember: personal: subject createdAt is not a uuid column of TeamMember/),
        expect.stringMatching(/LineLoan: personal: columns must tag at least one column with its purposes/),
      ])
    })

    it('lets the floor read a personal column only for a purpose of its tools (production, attendance, safety)', () => {
      const files = copy()
      const floor = people(files).Employee!.access.factory_floor_runtime
      floor.hiddenColumns = floor.hiddenColumns.filter((column: string) => column !== 'firstName' && column !== 'jobRole')
      // jobRole is also for SAFETY (the floor may read it); firstName is only for EMPLOYMENT.
      expect(problems(files)).toEqual([expect.stringMatching(/Employee: personal: the floor reads firstName, whose purposes \(EMPLOYMENT\) are none of the floor's \(PRODUCTION, ATTENDANCE, SAFETY\); hide it from the floor or name the purpose/)])
    })

    it('never lets the partner role read a personal column, and a subject reached through a model needs that model\'s subject', () => {
      const workers = parseSchema([
        {
          file: 'example-people.prisma',
          text: [
            'model ExamplePerson {',
            '  id         String @id @db.Uuid',
            `  tenantId   String @default(dbgenerated(${JSON.stringify(TENANT_ID_DEFAULT)})) @db.Uuid`,
            '  partyId    String @db.Uuid',
            '  personId   String @db.Uuid',
            '  name       String',
            '}',
          ].join('\n'),
        },
      ])
      const classify = (hiddenColumns: string[], via?: string): OwnershipFile => ({
        file: 'example-people.json',
        data: {
          models: {
            ExamplePerson: {
              kind: 'tenant',
              keyColumns: { tenant: 'tenantId', party: 'partyId' },
              access: { factory_partner_runtime: { privileges: ['select'], scopedBy: ['party'], hiddenColumns } },
              personal: { subject: 'personId', ...(via ? { via } : {}), columns: { name: ['EMPLOYMENT'] } },
            },
          },
        },
      })
      expect(problems([...loadOwnership(), classify([])], [...loadSchema(), ...workers])).toEqual([
        'ownership/example-people.json: ExamplePerson: personal: name is personal data; the partner role never reads it (add it to its hiddenColumns)',
      ])
      expect(problems([...loadOwnership(), classify(['name'])], [...loadSchema(), ...workers])).toEqual([])
      expect(problems([...loadOwnership(), classify(['name'], 'Skill')], [...loadSchema(), ...workers])).toEqual([
        'ownership/example-people.json: ExamplePerson: personal.via names Skill, which lists no personal data of its own (its subject is the person)',
      ])
    })
  })

  // owr-b-1 (D10, the Owner's yes of 2026-11-29): the brand's own customer book. The brand is the controller (GDPR art.
  // 28), the factory the processor: only the partner role reaches these models, scoped by party; the factory reads nothing.
  describe('the party is the controller (D10, the brand\'s own customer book)', () => {
    // owr-b-f1: a BrandCustomer entry the checker refuses drops out of the valid entries, so its children's `personal.via
    // BrandCustomer` also says "lists no personal data of its own" — a follow-on line of the same refusal, never a rule of its own.
    const ownLines = (lines: readonly string[]): string[] => lines.filter((line) => !/: personal\.via names BrandCustomer, which lists no personal data of its own/.test(line))
    const book = (files: ReturnType<typeof copy>) => files.find((file) => file.file === 'brand-book.json')!.data.models
    const people = (files: ReturnType<typeof copy>) => files.find((file) => file.file === 'people.json')!.data.models

    it('holds on the real schema: the marked models are exactly PARTY_CONTROLLED_MODELS, partner only, party-scoped', () => {
      expect(problems(loadOwnership())).toEqual([])
      const marked = loadOwnership().flatMap(({ data }) => Object.entries((data as { models: Record<string, { controller?: string }> }).models).filter(([, entry]) => entry.controller === 'party').map(([name]) => name))
      expect(marked.sort()).toEqual([...PARTY_CONTROLLED_MODELS].sort())
      expect([...PARTY_CONTROLLED_MODELS].sort()).toEqual(['BrandCustomer', 'BrandCustomerAddress', 'BrandCustomerChange', 'BrandCustomerContact', 'BrandCustomerLink', 'BrandCustomerOrder', 'BrandCustomerPayment'])
      for (const name of PARTY_CONTROLLED_MODELS) {
        const entry = book(copy())[name]!
        expect(Object.keys(entry.access)).toEqual(['factory_partner_runtime'])
        expect(entry.access.factory_partner_runtime.scopedBy).toEqual(['party'])
        expect(entry.keyColumns.party).toBe('partyId')
      }
      // The processor-contract record and the delivery copy are not book models: the office reads them.
      const agreements = book(copy()).BrandBookAgreement!
      expect(agreements.controller).toBeUndefined()
      expect(Object.keys(agreements.access).sort()).toEqual(['factory_partner_runtime', 'factory_runtime'])
    })

    it('(a) refuses a book model that is not marked, and a marked model the constant does not name', () => {
      const files = copy()
      delete book(files).BrandCustomerOrder!.controller
      // BrandCustomerOrder tags no personal column, so the missing mark is the only problem (an unmarked model with the brand's
      // purpose would also fail the worker purposes).
      expect(problems(files)).toEqual([
        'ownership/brand-book.json: BrandCustomerOrder is in PARTY_CONTROLLED_MODELS, so it must be marked "controller": "party"',
      ])
      const tagged = copy()
      delete book(tagged).BrandCustomerLink!.controller
      expect(problems(tagged)).toEqual(
        expect.arrayContaining([
          'ownership/brand-book.json: BrandCustomerLink is in PARTY_CONTROLLED_MODELS, so it must be marked "controller": "party"',
          expect.stringMatching(/BrandCustomerLink: personal: label must list one or more purposes of EMPLOYMENT, ATTENDANCE, PERFORMANCE, PAY, SAFETY, PRODUCTION$/),
        ]),
      )
      const more = copy()
      book(more).OrderDeliverTo!.controller = 'party'
      expect(problems(more)).toEqual(
        expect.arrayContaining([
          'ownership/brand-book.json: OrderDeliverTo: "controller": "party" is only for the brand\'s own customer book (PARTY_CONTROLLED_MODELS in src/ownership.ts), and OrderDeliverTo is not one of its models',
          'ownership/brand-book.json: OrderDeliverTo: factory_runtime: the party is the controller, so only factory_partner_runtime may reach this model (the factory reads nothing of the brand\'s book)',
        ]),
      )
    })

    it('refuses the mark on a worker table, and any controller but "party"', () => {
      const files = copy()
      people(files).Employee!.controller = 'party'
      const found = problems(files)
      expect(found).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/people\.json: Employee: "controller": "party" is only for the brand's own customer book .*Employee is not one of its models/),
          'ownership/people.json: Employee: factory_runtime: the party is the controller, so only factory_partner_runtime may reach this model (the factory reads nothing of the brand\'s book)',
          'ownership/people.json: Employee: factory_floor_runtime: the party is the controller, so only factory_partner_runtime may reach this model (the factory reads nothing of the brand\'s book)',
        ]),
      )
      const other = copy()
      book(other).BrandCustomer!.controller = 'tenant'
      // Not "party": the book's personal columns fall back under the worker rule too, so more lines follow.
      expect(problems(other)).toEqual(expect.arrayContaining(['ownership/brand-book.json: BrandCustomer: controller must be "party" (D10: the brand\'s own customer book), not "tenant"']))
    })

    it('(b) refuses a book model without a party key', () => {
      const files = copy()
      delete book(files).BrandCustomerPayment!.keyColumns.party
      expect(problems(files)).toEqual(expect.arrayContaining(['ownership/brand-book.json: BrandCustomerPayment: the party is the controller, so the model needs a party key (keyColumns.party)']))
    })

    it('(c) refuses every role but the partner: the office (factory_runtime), the floor, the platform', () => {
      for (const [role, grant, extra] of [
        ['factory_runtime', { privileges: ['select'] }, []],
        // The floor's own rule also speaks: the book's columns carry no floor purpose (both refusals stand).
        ['factory_floor_runtime', { privileges: ['select'] }, [
          "ownership/brand-book.json: BrandCustomer: personal: the floor reads name, whose purposes (BRAND_CUSTOMERS) are none of the floor's (PRODUCTION, ATTENDANCE, SAFETY); hide it from the floor or name the purpose",
          "ownership/brand-book.json: BrandCustomer: personal: the floor reads note, whose purposes (BRAND_CUSTOMERS) are none of the floor's (PRODUCTION, ATTENDANCE, SAFETY); hide it from the floor or name the purpose",
        ]],
        ['factory_platform', { privileges: ['select'] }, ['ownership/brand-book.json: BrandCustomer: factory_platform: factory_platform reaches only platform models']],
      ] as const) {
        const files = copy()
        book(files).BrandCustomer!.access[role] = grant
        expect(ownLines(problems(files)).sort()).toEqual(
          [...extra, `ownership/brand-book.json: BrandCustomer: ${role}: the party is the controller, so only factory_partner_runtime may reach this model (the factory reads nothing of the brand's book)`].sort(),
        )
      }
      // Select alone is refused too: the office never reads the book.
      const files = copy()
      book(files).BrandCustomerChange!.access.factory_runtime = { privileges: ['select'] }
      expect(problems(files)).toHaveLength(1)
      const none = copy()
      delete book(none).BrandCustomer!.access.factory_partner_runtime
      book(none).BrandCustomer!.access.factory_runtime = { privileges: ['select'] }
      expect(problems(none)).toEqual(
        expect.arrayContaining(['ownership/brand-book.json: BrandCustomer: the party is the controller, so access must list factory_partner_runtime']),
      )
    })

    it('(d) refuses a partner access that is not scoped by party', () => {
      const files = copy()
      book(files).BrandCustomerAddress!.access.factory_partner_runtime.scopedBy = []
      expect(problems(files)).toEqual(['ownership/brand-book.json: BrandCustomerAddress: factory_partner_runtime: the partner role must be scopedBy party'])
    })

    it('lets the partner read the book\'s personal columns, with the brand\'s purpose only; personalDataOf leaves the book out', () => {
      const map = personalDataOf(loadSchema(), loadOwnership())
      expect(map.filter((entry) => PARTY_CONTROLLED_MODELS.includes(entry.model))).toEqual([])
      const tagged = loadOwnership().flatMap(({ data }) =>
        Object.entries((data as { models: Record<string, { controller?: string; personal?: { columns: Record<string, string[]> } }> }).models).filter(([, entry]) => entry.controller === 'party' && entry.personal),
      )
      expect(tagged.map(([name]) => name)).toEqual(expect.arrayContaining(['BrandCustomer', 'BrandCustomerContact', 'BrandCustomerAddress']))
      for (const [, entry] of tagged) expect(new Set(Object.values(entry.personal!.columns).flat())).toEqual(new Set(Object.keys(PARTY_PERSONAL_PURPOSES)))
      // A worker purpose on a book column is refused: the factory has no purpose of its own here.
      const files = copy()
      book(files).BrandCustomer!.personal.columns.name = ['EMPLOYMENT']
      expect(ownLines(problems(files))).toEqual(['ownership/brand-book.json: BrandCustomer: personal: name must list one or more purposes of BRAND_CUSTOMERS (the party is the controller)'])
    })

    it('keeps a worker table\'s personal rule unchanged: worker purposes only, never read by the partner', () => {
      const files = copy()
      people(files).Employee!.personal.columns.firstName = ['BRAND_CUSTOMERS']
      expect(problems(files)).toEqual([
        expect.stringMatching(/Employee: personal: firstName must list one or more purposes of EMPLOYMENT, ATTENDANCE, PERFORMANCE, PAY, SAFETY, PRODUCTION$/),
      ])
      // A worker table's partner access must still hide a personal column (the unmarked twin of the book's rule).
      const workers = parseSchema([
        {
          file: 'example-people.prisma',
          text: [
            'model ExamplePerson {',
            '  id         String @id @db.Uuid',
            `  tenantId   String @default(dbgenerated(${JSON.stringify(TENANT_ID_DEFAULT)})) @db.Uuid`,
            '  partyId    String @db.Uuid',
            '  personId   String @db.Uuid',
            '  name       String',
            '}',
          ].join('\n'),
        },
      ])
      const worker: OwnershipFile = {
        file: 'example-people.json',
        data: {
          models: {
            ExamplePerson: {
              kind: 'tenant',
              keyColumns: { tenant: 'tenantId', party: 'partyId' },
              access: { factory_partner_runtime: { privileges: ['select'], scopedBy: ['party'] } },
              personal: { subject: 'personId', columns: { name: ['EMPLOYMENT'] } },
            },
          },
        },
      }
      expect(problems([...loadOwnership(), worker], [...loadSchema(), ...workers])).toEqual([
        'ownership/example-people.json: ExamplePerson: personal: name is personal data; the partner role never reads it (add it to its hiddenColumns)',
      ])
    })
  })
})
