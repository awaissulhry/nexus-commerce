import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../core/command'

// ── PR-1 (next round 2026-12-18, the audit wall; P2 hard review claim 1 c) ──────────────────────────────────────────────────
/**
 * The record a child record's customer is read from, for the office's file reads (./record-scope.ts fileRecordScope) and a record's
 * audit history (platform/audit/history-scope.ts). Before, a record type the thread resolver and the maps of record-scope did not know,
 * and whose table names no party, fell back to "the file's company decides": an office person limited to customer B who had the id of
 * customer A's BOM line, variant, artwork, pattern piece, cut log … read its whole history (office audit rows carry no customer) and
 * opened its files. Each line here names the record it hangs on, read in the caller's scope:
 *
 *   a style's part        → the Style (its brand): BOM lines, variants, artwork, pattern pieces, routing steps, cost sheets …
 *   a work order's record → the WorkOrder (its customer; a mixed one or one of none: every customer only)
 *   a finished item       → its Variant → the Style; a material names no customer (variantId null)
 *   anything else         → its own parent (a CAPA's action → the CAPA, a receipt's line → the receipt …), or the record it is about
 *                           (`recordType` + `recordId`)
 *
 * `found` false: the child is gone, or (PR-1d EVERY_CUSTOMER_HOP) it bundles papers of every customer (only a person who reaches every
 * customer and site reads it, fail closed); `parent` null: this row
 * names no customer (a help call of no work order, a rule for every style). A parent may be another child here: it is read again
 * (at most MAX_RECORD_HOPS steps).
 */

type Reader = FactoryClient | CommandTx
type Ref = { readonly type: string; readonly id: string }
export type RecordHop = { readonly found: boolean; readonly parent: Ref | null }

/** How many child → parent steps a record is followed (BOM line alternate → BOM line → style is two). */
export const MAX_RECORD_HOPS = 4

const GONE: RecordHop = Object.freeze({ found: false, parent: null })
/** A parent of this type, when the row names one. */
export const ref = (type: string, id: string | null | undefined): Ref | null => (id ? { type, id } : null)
/** The record a row is about (its `recordType` and `recordId`), when it names one. */
export const recordRef = (type: string | null | undefined, id: string | null | undefined): Ref | null => (type && id ? { type, id } : null)
/** A child read: gone (null), or found with the first parent it names (null: none). */
export const hop = <Row>(row: Row | null, parentOf: (row: Row) => Ref | null): RecordHop => (row ? { found: true, parent: parentOf(row) } : GONE)

// ── PR-1d (next round 2026-12-18, cross-brand records: the technical file's certificate PDF) ───────────────────────────────
/**
 * Read as a record of EVERY customer: only a person who reaches every customer and site (the same answer as a gone record, fail
 * closed). A record that copies another customer's papers into its own files — an evidence pack bundling a certificate's PDF — is
 * read through every customer it names (PR-1's rule: one → that customer; several → every customer only).
 */
export const EVERY_CUSTOMER_HOP: RecordHop = GONE

/**
 * The ONE customer a certificate is: its holder when the holder is a BRAND (the legal maker); none — every customer's — when no brand
 * holds it (our own, a protector supplier's: its PDF prints the model, which may name other brands' products). The Certificate thread
 * resolver (platform/threads/records.ts) and its history (../audit/history-scope.ts EVERY_CUSTOMER_WITHOUT_PARTY) read the same.
 */
export const certificateBrandOf = (row: { readonly holderPartyId: string | null; readonly holderParty: { readonly roles: readonly string[] } | null }): string | null =>
  row.holderParty?.roles.includes('BRAND') ? row.holderPartyId : null

/** The certificates whose documents an evidence pack bundles: the files of a Certificate among its contents (build.ts). */
export function bundledCertificatesOf(contents: unknown): string[] {
  if (!Array.isArray(contents)) return []
  const out = new Set<string>()
  for (const entry of contents) {
    if (entry === null || typeof entry !== 'object') continue
    const { recordType, recordId, fileId } = entry as Record<string, unknown>
    if (recordType === 'Certificate' && typeof recordId === 'string' && typeof fileId === 'string') out.add(recordId)
  }
  return [...out]
}

/**
 * An evidence pack (modules/compliance/techfiles) is read through its technical file (its style's brand; our own style: the company) —
 * but its ZIP bundles each covering certificate's PDF and type-test reports, which keep their own wall (PR-1c): a pack bundling the papers
 * of a certificate that is not its style's own brand's (none holds it, or another brand) is every customer's. The Owner and the
 * production unit read it whole, as the law asks of the file; a person limited to some customers neither opens nor sends it.
 */
async function evidencePackHop(client: Reader, id: string): Promise<RecordHop> {
  const pack = await client.evidencePack.findUnique({ where: { id }, select: { technicalFileId: true, shipmentId: true, recipientPartyId: true, contents: true, purpose: true } })
  if (!pack) return GONE
  // FR-1m (review N-L2): a pack built for an authority request carries the request's batches: it is read as that request is (every
  // customer at its company, ./record-scope.ts EVERY_CUSTOMER_AT_COMPANY), not through its style or its certificates.
  if (pack.purpose === 'AUTHORITY') {
    const request = await client.authorityRequest.findFirst({ where: { evidenceType: 'EvidencePack', evidenceId: id }, select: { id: true } })
    if (request) return { found: true, parent: ref('AuthorityRequest', request.id) }
  }
  const parent = ref('TechnicalFile', pack.technicalFileId) ?? ref('Shipment', pack.shipmentId) ?? ref('Party', pack.recipientPartyId)
  const bundled = bundledCertificatesOf(pack.contents)
  if (bundled.length === 0) return { found: true, parent }
  const file = pack.technicalFileId ? await client.technicalFile.findUnique({ where: { id: pack.technicalFileId }, select: { style: { select: { brandPartyId: true } } } }) : null
  const brand = file?.style.brandPartyId ?? null
  const certificates = await client.certificate.findMany({ where: { id: { in: bundled } }, select: { holderPartyId: true, holderParty: { select: { roles: true } } } })
  const itsBrandsOwn = brand !== null && certificates.length === bundled.length && certificates.every((row) => certificateBrandOf(row) === brand)
  return itsBrandsOwn ? { found: true, parent } : EVERY_CUSTOMER_HOP
}
// ── end PR-1d ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

// ── FR-1g (fix round 2026-12-21; the brand wall, Owner rule 2026-11-16) ───────────────────────────────────────────────────────
/**
 * A record of one lot — a hide, a roll, an incoming inspection, a lab result, a lot document — of a customer's own material
 * (Lot.ownerPartyId) is that customer's, as the record itself is read (inventory/trace/wall.ts lotWalled): its files and its audit
 * history are read through that customer (the Party), so a person limited to another customer opens none of them (404, nothing
 * in a list). Of our own lot: as before (its item; an inspection of goods back from a workshop: its work order).
 */
const OWNER = { select: { ownerPartyId: true } } as const
const ownerOf = (lot: { readonly ownerPartyId: string | null } | null | undefined): Ref | null => ref('Party', lot?.ownerPartyId)
// ── end FR-1g ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

export const RECORD_PARENTS: Readonly<Record<string, (client: Reader, id: string) => Promise<RecordHop>>> = Object.freeze({
  AqlProfileAssignment: async (client, id) => hop(await client.aqlProfileAssignment.findUnique({ where: { id }, select: { customerId: true, styleId: true } }), (row) => ref('Party', row.customerId) ?? ref('Style', row.styleId)),
  AuthorityNotice: async (client, id) => hop(await client.authorityNotice.findUnique({ where: { id }, select: { registerEntryId: true } }), (row) => ref('PpeRegisterEntry', row.registerEntryId)),
  BasketMove: async (client, id) => hop(await client.basketMove.findUnique({ where: { id }, select: { workOrderId: true } }), (row) => ref('WorkOrder', row.workOrderId)),
  BasketRouteEdit: async (client, id) => hop(await client.basketRouteEdit.findUnique({ where: { id }, select: { workOrderId: true } }), (row) => ref('WorkOrder', row.workOrderId)),
  BomLine: async (client, id) => hop(await client.bomLine.findUnique({ where: { id }, select: { styleId: true } }), (row) => ref('Style', row.styleId)),
  BomLineAlternate: async (client, id) => hop(await client.bomLineAlternate.findUnique({ where: { id }, select: { bomLineId: true } }), (row) => ref('BomLine', row.bomLineId)),
  BundleCoupon: async (client, id) => hop(await client.bundleCoupon.findUnique({ where: { id }, select: { workOrderId: true } }), (row) => ref('WorkOrder', row.workOrderId)),
  CapaAction: async (client, id) => hop(await client.capaAction.findUnique({ where: { id }, select: { capaId: true } }), (row) => ref('Capa', row.capaId)),
  CertificateRenewal: async (client, id) => hop(await client.certificateRenewal.findUnique({ where: { id }, select: { certificateId: true } }), (row) => ref('Certificate', row.certificateId)),
  ChangeApproval: async (client, id) => hop(await client.changeApproval.findUnique({ where: { id }, select: { changeOrderId: true } }), (row) => ref('ChangeOrder', row.changeOrderId)),
  ChangeOrderItem: async (client, id) => hop(await client.changeOrderItem.findUnique({ where: { id }, select: { changeOrderId: true } }), (row) => ref('ChangeOrder', row.changeOrderId)),
  ClickingDie: async (client, id) => hop(await client.clickingDie.findUnique({ where: { id }, select: { styleId: true } }), (row) => ref('Style', row.styleId)),
  ComplianceDocument: async (client, id) => hop(await client.complianceDocument.findUnique({ where: { id }, select: { styleId: true } }), (row) => ref('Style', row.styleId)),
  ComplianceDocumentBatch: async (client, id) => hop(await client.complianceDocumentBatch.findUnique({ where: { id }, select: { styleId: true } }), (row) => ref('Style', row.styleId)),
  CostSheet: async (client, id) => hop(await client.costSheet.findUnique({ where: { id }, select: { styleId: true } }), (row) => ref('Style', row.styleId)),
  CustomFieldValue: async (client, id) => hop(await client.customFieldValue.findUnique({ where: { id }, select: { recordType: true, recordId: true } }), (row) => recordRef(row.recordType, row.recordId)),
  CutLog: async (client, id) => hop(await client.cutLog.findUnique({ where: { id }, select: { workOrderId: true } }), (row) => ref('WorkOrder', row.workOrderId)),
  CutOrderLine: async (client, id) => hop(await client.cutOrderLine.findUnique({ where: { id }, select: { workOrderId: true } }), (row) => ref('WorkOrder', row.workOrderId)),
  CutTicket: async (client, id) => hop(await client.cutTicket.findUnique({ where: { id }, select: { workOrderId: true, cutOrderId: true } }), (row) => ref('WorkOrder', row.workOrderId) ?? ref('CutOrder', row.cutOrderId)),
  DispatchAssignment: async (client, id) => hop(await client.dispatchAssignment.findUnique({ where: { id }, select: { workOrderId: true } }), (row) => ref('WorkOrder', row.workOrderId)),
  EmailOutbound: async (client, id) => hop(await client.emailOutbound.findUnique({ where: { id }, select: { recordType: true, recordId: true, threadId: true } }), (row) => recordRef(row.recordType, row.recordId) ?? ref('Thread', row.threadId)),
  EvidencePack: evidencePackHop, // PR-1d: and the certificates whose papers it bundles
  FabricRoll: async (client, id) => hop(await client.fabricRoll.findUnique({ where: { id }, select: { itemId: true, lot: OWNER } }), (row) => ownerOf(row.lot) ?? ref('Item', row.itemId)), // FR-1g
  FileUploadSession: async (client, id) => hop(await client.fileUploadSession.findUnique({ where: { id }, select: { fileId: true } }), (row) => ref('StoredFile', row.fileId)),
  FloorScanRefusal: async (client, id) => hop(await client.floorScanRefusal.findUnique({ where: { id }, select: { workOrderId: true } }), (row) => ref('WorkOrder', row.workOrderId)),
  GarmentDowngrade: async (client, id) => hop(await client.garmentDowngrade.findUnique({ where: { id }, select: { workOrderId: true } }), (row) => ref('WorkOrder', row.workOrderId)),
  GarmentLabelPrint: async (client, id) => hop(await client.garmentLabelPrint.findUnique({ where: { id }, select: { workOrderId: true } }), (row) => ref('WorkOrder', row.workOrderId)),
  GarmentLabelSpoil: async (client, id) => hop(await client.garmentLabelSpoil.findUnique({ where: { id }, select: { workOrderId: true } }), (row) => ref('WorkOrder', row.workOrderId)),
  GarmentProtectorLot: async (client, id) => hop(await client.garmentProtectorLot.findUnique({ where: { id }, select: { workOrderId: true } }), (row) => ref('WorkOrder', row.workOrderId)),
  GoodsReceiptLine: async (client, id) => hop(await client.goodsReceiptLine.findUnique({ where: { id }, select: { receiptId: true } }), (row) => ref('GoodsReceipt', row.receiptId)),
  HelpCall: async (client, id) => hop(await client.helpCall.findUnique({ where: { id }, select: { workOrderId: true } }), (row) => ref('WorkOrder', row.workOrderId)),
  Hide: async (client, id) => hop(await client.hide.findUnique({ where: { id }, select: { itemId: true, lot: OWNER } }), (row) => ownerOf(row.lot) ?? ref('Item', row.itemId)), // FR-1g
  IncomingInspection: async (client, id) => hop(await client.incomingInspection.findUnique({ where: { id }, select: { workOrderId: true, lot: OWNER } }), (row) => ownerOf(row.lot) ?? ref('WorkOrder', row.workOrderId)), // FR-1g
  Item: async (client, id) => hop(await client.item.findUnique({ where: { id }, select: { variantId: true } }), (row) => ref('Variant', row.variantId)),
  ItemColour: async (client, id) => hop(await client.itemColour.findUnique({ where: { id }, select: { itemId: true } }), (row) => ref('Item', row.itemId)),
  ItemGradeRule: async (client, id) => hop(await client.itemGradeRule.findUnique({ where: { id }, select: { itemId: true } }), (row) => ref('Item', row.itemId)),
  ItemPlanning: async (client, id) => hop(await client.itemPlanning.findUnique({ where: { id }, select: { itemId: true } }), (row) => ref('Item', row.itemId)),
  ItemVariant: async (client, id) => hop(await client.itemVariant.findUnique({ where: { id }, select: { itemId: true } }), (row) => ref('Item', row.itemId)),
  LabResult: async (client, id) => hop(await client.labResult.findUnique({ where: { id }, select: { itemId: true, lot: OWNER } }), (row) => ownerOf(row.lot) ?? ref('Item', row.itemId)), // FR-1g
  LabelArtworkVersion: async (client, id) => hop(await client.labelArtworkVersion.findUnique({ where: { id }, select: { templateId: true } }), (row) => ref('LabelTemplate', row.templateId)),
  LabelTemplate: async (client, id) => hop(await client.labelTemplate.findUnique({ where: { id }, select: { styleId: true, makerPartyId: true } }), (row) => ref('Style', row.styleId) ?? ref('Party', row.makerPartyId)),
  Lay: async (client, id) => hop(await client.lay.findUnique({ where: { id }, select: { cutOrderId: true } }), (row) => ref('CutOrder', row.cutOrderId)),
  LeatherCostBasis: async (client, id) => hop(await client.leatherCostBasis.findUnique({ where: { id }, select: { styleId: true, itemId: true } }), (row) => ref('Style', row.styleId) ?? ref('Item', row.itemId)),
  LotDocument: async (client, id) => hop(await client.lotDocument.findUnique({ where: { id }, select: { itemId: true, lot: OWNER } }), (row) => ownerOf(row.lot) ?? ref('Item', row.itemId)), // FR-1g
  MaterialRequirement: async (client, id) => hop(await client.materialRequirement.findUnique({ where: { id }, select: { reservedForPartyId: true, itemId: true } }), (row) => ref('Party', row.reservedForPartyId) ?? ref('Item', row.itemId)),
  MaterialSubstitution: async (client, id) => hop(await client.materialSubstitution.findUnique({ where: { id }, select: { workOrderId: true } }), (row) => ref('WorkOrder', row.workOrderId)),
  MeasurementSpec: async (client, id) => hop(await client.measurementSpec.findUnique({ where: { id }, select: { styleId: true } }), (row) => ref('Style', row.styleId)),
  MoqRule: async (client, id) => hop(await client.moqRule.findUnique({ where: { id }, select: { styleId: true, itemId: true, priceListId: true } }), (row) => ref('Style', row.styleId) ?? ref('Item', row.itemId) ?? ref('PriceList', row.priceListId)),
  MrpActionMessage: async (client, id) => hop(await client.mrpActionMessage.findUnique({ where: { id }, select: { recordType: true, recordId: true } }), (row) => recordRef(row.recordType, row.recordId)),
  NcrContainmentAction: async (client, id) => hop(await client.ncrContainmentAction.findUnique({ where: { id }, select: { ncrId: true } }), (row) => ref('Nonconformance', row.ncrId)),
  OffStandardEntry: async (client, id) => hop(await client.offStandardEntry.findUnique({ where: { id }, select: { workOrderId: true } }), (row) => ref('WorkOrder', row.workOrderId)),
  OperationChecklistResult: async (client, id) => hop(await client.operationChecklistResult.findUnique({ where: { id }, select: { workOrderId: true } }), (row) => ref('WorkOrder', row.workOrderId)),
  PackagingDefault: async (client, id) => hop(await client.packagingDefault.findUnique({ where: { id }, select: { styleId: true } }), (row) => ref('Style', row.styleId)),
  PasswordReset: async (client, id) => hop(await client.passwordReset.findUnique({ where: { id }, select: { userId: true } }), (row) => ref('User', row.userId)),
  PatternPiece: async (client, id) => hop(await client.patternPiece.findUnique({ where: { id }, select: { styleId: true } }), (row) => ref('Style', row.styleId)),
  PieceRateTable: async (client, id) => hop(await client.pieceRateTable.findUnique({ where: { id }, select: { styleId: true } }), (row) => ref('Style', row.styleId)),
  PieceRateVersion: async (client, id) => hop(await client.pieceRateVersion.findUnique({ where: { id }, select: { tableId: true } }), (row) => ref('PieceRateTable', row.tableId)),
  PlanningException: async (client, id) => hop(await client.planningException.findUnique({ where: { id }, select: { recordType: true, recordId: true, itemId: true } }), (row) => recordRef(row.recordType, row.recordId) ?? ref('Item', row.itemId)),
  PlyRun: async (client, id) => hop(await client.plyRun.findUnique({ where: { id }, select: { layId: true } }), (row) => ref('Lay', row.layId)),
  PortalSignInCode: async (client, id) => hop(await client.portalSignInCode.findUnique({ where: { id }, select: { userId: true } }), (row) => ref('User', row.userId)),
  Prepack: async (client, id) => hop(await client.prepack.findUnique({ where: { id }, select: { styleId: true } }), (row) => ref('Style', row.styleId)),
  PrintJob: async (client, id) => hop(await client.printJob.findUnique({ where: { id }, select: { recordType: true, recordId: true } }), (row) => recordRef(row.recordType, row.recordId)),
  ProductRiskAssessment: async (client, id) => hop(await client.productRiskAssessment.findUnique({ where: { id }, select: { technicalFileId: true } }), (row) => ref('TechnicalFile', row.technicalFileId)),
  ProductRiskRow: async (client, id) => hop(await client.productRiskRow.findUnique({ where: { id }, select: { assessmentId: true } }), (row) => ref('ProductRiskAssessment', row.assessmentId)),
  ProductionControlTest: async (client, id) => hop(await client.productionControlTest.findUnique({ where: { id }, select: { workOrderId: true, styleId: true } }), (row) => ref('WorkOrder', row.workOrderId) ?? ref('Style', row.styleId)),
  ProductionScrap: async (_client, id) => ({ found: true, parent: ref('StockMove', id) }), // its record id is its first stock move's
  ProtectorPlacement: async (client, id) => hop(await client.protectorPlacement.findUnique({ where: { id }, select: { styleId: true } }), (row) => ref('Style', row.styleId)),
  PurchaseRequest: async (client, id) => hop(await client.purchaseRequest.findUnique({ where: { id }, select: { workOrderId: true, itemId: true } }), (row) => ref('WorkOrder', row.workOrderId) ?? ref('Item', row.itemId)),
  QualityRelease: async (client, id) => hop(await client.qualityRelease.findUnique({ where: { id }, select: { workOrderId: true } }), (row) => ref('WorkOrder', row.workOrderId)),
  QualityReleaseReversal: async (client, id) => hop(await client.qualityReleaseReversal.findUnique({ where: { id }, select: { workOrderId: true } }), (row) => ref('WorkOrder', row.workOrderId)),
  RateAcknowledgement: async (client, id) => hop(await client.rateAcknowledgement.findUnique({ where: { id }, select: { publicationId: true } }), (row) => ref('RatePublication', row.publicationId)),
  RatePublication: async (client, id) => hop(await client.ratePublication.findUnique({ where: { id }, select: { versionId: true } }), (row) => ref('PieceRateVersion', row.versionId)),
  ReceiptDiscrepancy: async (client, id) => hop(await client.receiptDiscrepancy.findUnique({ where: { id }, select: { receiptId: true } }), (row) => ref('GoodsReceipt', row.receiptId)),
  Reminder: async (client, id) => hop(await client.reminder.findUnique({ where: { id }, select: { recordType: true, recordId: true } }), (row) => recordRef(row.recordType, row.recordId)),
  Remnant: async (client, id) => hop(await client.remnant.findUnique({ where: { id }, select: { hideId: true } }), (row) => ref('Hide', row.hideId)),
  ReplacementRequest: async (client, id) => hop(await client.replacementRequest.findUnique({ where: { id }, select: { workOrderId: true } }), (row) => ref('WorkOrder', row.workOrderId)),
  ReturnReceipt: async (client, id) => hop(await client.returnReceipt.findUnique({ where: { id }, select: { returnId: true } }), (row) => ref('ReturnAuthorisation', row.returnId)),
  RoutingOperation: async (client, id) => hop(await client.routingOperation.findUnique({ where: { id }, select: { styleId: true } }), (row) => ref('Style', row.styleId)),
  SampleComment: async (client, id) => hop(await client.sampleComment.findUnique({ where: { id }, select: { roundId: true } }), (row) => ref('SampleRound', row.roundId)),
  ScanCorrectionRequest: async (client, id) => hop(await client.scanCorrectionRequest.findUnique({ where: { id }, select: { workOrderId: true } }), (row) => ref('WorkOrder', row.workOrderId)),
  ScanPatternFinding: async (client, id) => hop(await client.scanPatternFinding.findUnique({ where: { id }, select: { workOrderId: true } }), (row) => ref('WorkOrder', row.workOrderId)),
  ScheduleChange: async (client, id) => hop(await client.scheduleChange.findUnique({ where: { id }, select: { workOrderId: true } }), (row) => ref('WorkOrder', row.workOrderId)),
  SecondaryProcess: async (client, id) => hop(await client.secondaryProcess.findUnique({ where: { id }, select: { workOrderId: true } }), (row) => ref('WorkOrder', row.workOrderId)),
  StandardCost: async (client, id) => hop(await client.standardCost.findUnique({ where: { id }, select: { itemId: true } }), (row) => ref('Item', row.itemId)),
  StockCountLine: async (client, id) => hop(await client.stockCountLine.findUnique({ where: { id }, select: { itemId: true } }), (row) => ref('Item', row.itemId)),
  StockCountScan: async (client, id) => hop(await client.stockCountScan.findUnique({ where: { id }, select: { lineId: true } }), (row) => ref('StockCountLine', row.lineId)),
  StockMove: async (client, id) => hop(await client.stockMove.findUnique({ where: { id }, select: { workOrderId: true, returnPartyId: true, itemId: true } }), (row) => ref('WorkOrder', row.workOrderId) ?? ref('Party', row.returnPartyId) ?? ref('Item', row.itemId)),
  StockValuation: async (client, id) => hop(await client.stockValuation.findUnique({ where: { id }, select: { itemId: true } }), (row) => ref('Item', row.itemId)),
  StyleArtwork: async (client, id) => hop(await client.styleArtwork.findUnique({ where: { id }, select: { styleId: true } }), (row) => ref('Style', row.styleId)),
  StyleOptionGroup: async (client, id) => hop(await client.styleOptionGroup.findUnique({ where: { id }, select: { styleId: true } }), (row) => ref('Style', row.styleId)),
  StyleOtherCost: async (client, id) => hop(await client.styleOtherCost.findUnique({ where: { id }, select: { styleId: true } }), (row) => ref('Style', row.styleId)),
  StyleRevisionFile: async (client, id) => hop(await client.styleRevisionFile.findUnique({ where: { id }, select: { styleId: true } }), (row) => ref('Style', row.styleId)),
  StyleText: async (client, id) => hop(await client.styleText.findUnique({ where: { id }, select: { styleId: true } }), (row) => ref('Style', row.styleId)),
  SubcontractOperation: async (client, id) => hop(await client.subcontractOperation.findUnique({ where: { id }, select: { workOrderId: true } }), (row) => ref('WorkOrder', row.workOrderId)),
  SubcontractReceipt: async (client, id) => hop(await client.subcontractReceipt.findUnique({ where: { id }, select: { workOrderId: true } }), (row) => ref('WorkOrder', row.workOrderId)),
  SubstanceRule: async (client, id) => hop(await client.substanceRule.findUnique({ where: { id }, select: { customerPartyId: true } }), (row) => ref('Party', row.customerPartyId)),
  SustainabilityClaim: async (client, id) => hop(await client.sustainabilityClaim.findUnique({ where: { id }, select: { styleId: true, itemId: true } }), (row) => ref('Style', row.styleId) ?? ref('Item', row.itemId)),
  TechnicalFileItem: async (client, id) => hop(await client.technicalFileItem.findUnique({ where: { id }, select: { technicalFileId: true } }), (row) => ref('TechnicalFile', row.technicalFileId)),
  TestPlanRule: async (client, id) => hop(await client.testPlanRule.findUnique({ where: { id }, select: { substanceRuleId: true, itemId: true } }), (row) => ref('SubstanceRule', row.substanceRuleId) ?? ref('Item', row.itemId)),
  TransferLine: async (client, id) => hop(await client.transferLine.findUnique({ where: { id }, select: { itemId: true } }), (row) => ref('Item', row.itemId)),
  TypeChangeReview: async (client, id) => hop(await client.typeChangeReview.findUnique({ where: { id }, select: { styleId: true } }), (row) => ref('Style', row.styleId)),
  Variant: async (client, id) => hop(await client.variant.findUnique({ where: { id }, select: { styleId: true } }), (row) => ref('Style', row.styleId)),
  WarehouseTask: async (client, id) => hop(await client.warehouseTask.findUnique({ where: { id }, select: { itemId: true } }), (row) => ref('Item', row.itemId)),
  WorkInstructionVersion: async (client, id) => hop(await client.workInstructionVersion.findUnique({ where: { id }, select: { instructionId: true } }), (row) => ref('WorkInstruction', row.instructionId)),
  WorkOrderClose: async (client, id) => hop(await client.workOrderClose.findUnique({ where: { id }, select: { workOrderId: true } }), (row) => ref('WorkOrder', row.workOrderId)),
  WorkOrderCostEntry: async (client, id) => hop(await client.workOrderCostEntry.findUnique({ where: { id }, select: { workOrderId: true } }), (row) => ref('WorkOrder', row.workOrderId)),
  WorkOrderOperation: async (client, id) => hop(await client.workOrderOperation.findUnique({ where: { id }, select: { workOrderId: true } }), (row) => ref('WorkOrder', row.workOrderId)),
  WorkOrderVariance: async (client, id) => hop(await client.workOrderVariance.findUnique({ where: { id }, select: { workOrderId: true } }), (row) => ref('WorkOrder', row.workOrderId)),
})
// ── end PR-1 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
