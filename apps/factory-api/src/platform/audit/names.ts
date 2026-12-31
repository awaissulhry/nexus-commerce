import type { FactoryClient } from '@nexus/factory-db'

/**
 * What a record of the history is called, where its line does not carry it: a number, a code, a supplier. For the view "said yes to alone", which a
 * second person opens to look at what one person did (platform/approvals/alone). Never the name of a person of the floor or of a rider, no money.
 * `<type>:<id>` → its name; a record that is gone, or of a type that has no name here, is left out.
 */
export async function recordNames(client: FactoryClient, rows: readonly { readonly recordType: string; readonly recordId: string | null }[]): Promise<ReadonlyMap<string, string>> {
  const of = (type: string): string[] => [...new Set(rows.flatMap((row) => (row.recordType === type && row.recordId !== null ? [row.recordId] : [])))]
  const found = await client.$queryRaw<{ key: string; name: string | null }[]>`
      SELECT 'ApprovalRequest:' || r."id" AS "key", (SELECT p."legalName" FROM "Party" p WHERE p."tenantId" = r."tenantId" AND p."id" = r."partyId") AS "name" FROM "ApprovalRequest" r WHERE r."id" = ANY(${of('ApprovalRequest')}::uuid[])
      UNION ALL SELECT 'ApprovalTask:' || r."id" AS "key", r."summary" AS "name" FROM "ApprovalTask" r WHERE r."id" = ANY(${of('ApprovalTask')}::uuid[])
      UNION ALL SELECT 'CostSheet:' || r."id" AS "key", (SELECT s."code" FROM "Style" s WHERE s."tenantId" = r."tenantId" AND s."id" = r."styleId") || ' · ' || r."sheetVersion" AS "name" FROM "CostSheet" r WHERE r."id" = ANY(${of('CostSheet')}::uuid[])
      UNION ALL SELECT 'CutLog:' || r."id" AS "key", (SELECT o."number" FROM "WorkOrder" o WHERE o."tenantId" = r."tenantId" AND o."id" = r."workOrderId") AS "name" FROM "CutLog" r WHERE r."id" = ANY(${of('CutLog')}::uuid[])
      UNION ALL SELECT 'InProcessCheck:' || r."id" AS "key", (SELECT o."number" FROM "WorkOrder" o WHERE o."tenantId" = r."tenantId" AND o."id" = r."workOrderId") AS "name" FROM "InProcessCheck" r WHERE r."id" = ANY(${of('InProcessCheck')}::uuid[])
      UNION ALL SELECT 'Inspection:' || r."id" AS "key", coalesce(r."number", (SELECT o."number" FROM "WorkOrder" o WHERE o."tenantId" = r."tenantId" AND o."id" = r."workOrderId")) AS "name" FROM "Inspection" r WHERE r."id" = ANY(${of('Inspection')}::uuid[])
      UNION ALL SELECT 'InspectionPlanVersion:' || r."id" AS "key", (SELECT p."code" FROM "InspectionPlan" p WHERE p."tenantId" = r."tenantId" AND p."id" = r."planId") || ' · ' || r."number" AS "name" FROM "InspectionPlanVersion" r WHERE r."id" = ANY(${of('InspectionPlanVersion')}::uuid[])
      UNION ALL SELECT 'Lot:' || r."id" AS "key", r."code" AS "name" FROM "Lot" r WHERE r."id" = ANY(${of('Lot')}::uuid[])
      UNION ALL SELECT 'MeasurementProfile:' || r."id" AS "key", (SELECT p."legalName" FROM "Party" p WHERE p."tenantId" = r."tenantId" AND p."id" = r."partyId") AS "name" FROM "MeasurementProfile" r WHERE r."id" = ANY(${of('MeasurementProfile')}::uuid[])
      UNION ALL SELECT 'NcrDispositionLine:' || r."id" AS "key", (SELECT n."number" FROM "Nonconformance" n WHERE n."tenantId" = r."tenantId" AND n."id" = r."ncrId") AS "name" FROM "NcrDispositionLine" r WHERE r."id" = ANY(${of('NcrDispositionLine')}::uuid[])
      UNION ALL SELECT 'Nonconformance:' || r."id" AS "key", r."number" AS "name" FROM "Nonconformance" r WHERE r."id" = ANY(${of('Nonconformance')}::uuid[])
      UNION ALL SELECT 'OffStandardEntry:' || r."id" AS "key", (SELECT o."number" FROM "WorkOrder" o WHERE o."tenantId" = r."tenantId" AND o."id" = r."workOrderId") AS "name" FROM "OffStandardEntry" r WHERE r."id" = ANY(${of('OffStandardEntry')}::uuid[])
      UNION ALL SELECT 'OperationScan:' || r."id" AS "key", (SELECT o."number" FROM "WorkOrder" o WHERE o."tenantId" = r."tenantId" AND o."id" = r."workOrderId") AS "name" FROM "OperationScan" r WHERE r."id" = ANY(${of('OperationScan')}::uuid[])
      UNION ALL SELECT 'OperationTimeVersion:' || r."id" AS "key", (SELECT o."code" FROM "Operation" o WHERE o."tenantId" = r."tenantId" AND o."id" = r."operationId") || ' · ' || r."number" AS "name" FROM "OperationTimeVersion" r WHERE r."id" = ANY(${of('OperationTimeVersion')}::uuid[])
      UNION ALL SELECT 'PaymentProposal:' || r."id" AS "key", r."weekStart"::text AS "name" FROM "PaymentProposal" r WHERE r."id" = ANY(${of('PaymentProposal')}::uuid[])
      UNION ALL SELECT 'QualityHold:' || r."id" AS "key", r."number" AS "name" FROM "QualityHold" r WHERE r."id" = ANY(${of('QualityHold')}::uuid[])
      UNION ALL SELECT 'QualityRelease:' || r."id" AS "key", coalesce(r."number", (SELECT o."number" FROM "WorkOrder" o WHERE o."tenantId" = r."tenantId" AND o."id" = r."workOrderId")) AS "name" FROM "QualityRelease" r WHERE r."id" = ANY(${of('QualityRelease')}::uuid[])
      UNION ALL SELECT 'Quote:' || r."id" AS "key", r."number" AS "name" FROM "Quote" r WHERE r."id" = ANY(${of('Quote')}::uuid[])
      UNION ALL SELECT 'ReplacementRequest:' || r."id" AS "key", (SELECT o."number" FROM "WorkOrder" o WHERE o."tenantId" = r."tenantId" AND o."id" = r."workOrderId") AS "name" FROM "ReplacementRequest" r WHERE r."id" = ANY(${of('ReplacementRequest')}::uuid[])
      UNION ALL SELECT 'SalesOrder:' || r."id" AS "key", r."number" AS "name" FROM "SalesOrder" r WHERE r."id" = ANY(${of('SalesOrder')}::uuid[])
      UNION ALL SELECT 'StockCount:' || r."id" AS "key", r."number" AS "name" FROM "StockCount" r WHERE r."id" = ANY(${of('StockCount')}::uuid[])
      UNION ALL SELECT 'StockCountScan:' || r."id" AS "key", (SELECT c."number" FROM "StockCount" c WHERE c."tenantId" = r."tenantId" AND c."id" = r."countId") AS "name" FROM "StockCountScan" r WHERE r."id" = ANY(${of('StockCountScan')}::uuid[])
      UNION ALL SELECT 'Style:' || r."id" AS "key", r."code" AS "name" FROM "Style" r WHERE r."id" = ANY(${of('Style')}::uuid[])
      UNION ALL SELECT 'SupplierBankAccount:' || r."id" AS "key", (SELECT p."legalName" FROM "Party" p WHERE p."tenantId" = r."tenantId" AND p."id" = r."partyId") AS "name" FROM "SupplierBankAccount" r WHERE r."id" = ANY(${of('SupplierBankAccount')}::uuid[])
      UNION ALL SELECT 'SupplierInvoice:' || r."id" AS "key", r."number" AS "name" FROM "SupplierInvoice" r WHERE r."id" = ANY(${of('SupplierInvoice')}::uuid[])
      UNION ALL SELECT 'WorkInstructionVersion:' || r."id" AS "key", (SELECT i."number" FROM "WorkInstruction" i WHERE i."tenantId" = r."tenantId" AND i."id" = r."instructionId") || ' · ' || r."number" AS "name" FROM "WorkInstructionVersion" r WHERE r."id" = ANY(${of('WorkInstructionVersion')}::uuid[])
      UNION ALL SELECT 'WorkOrder:' || r."id" AS "key", r."number" AS "name" FROM "WorkOrder" r WHERE r."id" = ANY(${of('WorkOrder')}::uuid[])`
  return new Map(found.flatMap((row) => (row.name ? [[row.key, row.name] as const] : [])))
}
