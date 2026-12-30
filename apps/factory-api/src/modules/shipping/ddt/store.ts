import { productNamesIn } from '../../../platform/portal/product-name'
import { usualAppearance } from '@nexus/factory-domain/shipping/ddt'
import type { Prisma } from '@nexus/factory-db'
import { askedAddressOf } from '../packages/store'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { BUSINESS_TIME_ZONE, toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { paperLanguageOf, type CompanyLegal, type DocumentLanguage, type DocumentReference } from '@nexus/factory-domain/documents/model'
import { formatNumber } from '@nexus/factory-domain/numbering/format'
import { scopeKeyFor, yearOfScope } from '@nexus/factory-domain/numbering/kinds'
import type { DdtCarrier, DdtDestination, DdtFacts, DdtGoods, DdtLine, DdtPartySnapshot, IssuedDdt, PpeMarking } from '@nexus/factory-domain/shipping/ddt'
import type { CommandTx } from '../../../core/command'
import { buyerOnPaper } from '../buyer-on-paper'
import type { ShipmentHeader } from '../store'
// B-W2b-386 (LQ1:02): the customer's requirements as the DDT's remarks.
import { ddtRequirementRemarks } from '../queue/ddt-remarks'
// B-OP-042 (order page N6, lines-derived): the orders a shipment carries.
import { ordersOfShipment } from '../shipments/orders-of'

/**
 * The DDT part's reads (every read names its columns). A reader takes the command's transaction (the issue reads its
 * facts under the shipment's lock) or a scoped client (`request.withClient`): row-level security decides what it finds.
 * Reads run one after another: one transaction client never runs two queries at once.
 */

// ---- the facts of a DDT ---------------------------------------------------------------------------------------------

const GOODS_SELECT = {
  workOrderSizeId: true,
  salesOrderLineId: true,
  size: true,
  quantity: true,
  workOrderSize: {
    select: {
      colourway: { select: { name: true } },
      workOrder: { select: { batchNumber: true, style: { select: { id: true, code: true, name: true, ppeCategory: true, protectionSaid: true, ppeStandard: true, ppeClass: true } } } },
    },
  },
  serials: { select: { serial: true } },
  // B-OP-042: the order of the line (the DDT groups its lines by order).
  salesOrderLine: { select: { orderId: true } },
} as const satisfies Prisma.ShipmentLineSelect

/** The garments of the shipment, one entry per work order cell (its lines over every parcel added up). */
async function goodsOf(db: CommandTx, shipmentId: string, language: DocumentLanguage, /* B-OP-042 */ orderIds: readonly string[] = []): Promise<DdtGoods[]> {
  const rows = await db.shipmentLine.findMany({ where: { shipmentId }, select: GOODS_SELECT, orderBy: { id: 'asc' } })
  // The product by the name its reader knows it by, as the order confirmation and the portal say it.
  const names = await productNamesIn(db, [...new Set(rows.map((row) => row.workOrderSize.workOrder.style.id))], language)
  const byCell = new Map<string, { goods: DdtGoods; quantity: number; serials: string[] }>()
  for (const row of rows) {
    const entry = byCell.get(row.workOrderSizeId)
    if (entry) {
      entry.quantity += row.quantity
      entry.serials.push(...row.serials.map((serial) => serial.serial))
      continue
    }
    const style = row.workOrderSize.workOrder.style
    const ppe: PpeMarking | null = !style.protectionSaid ? null : { category: style.ppeCategory, standard: style.ppeStandard, class: style.ppeClass }
    byCell.set(row.workOrderSizeId, {
      goods: {
        workOrderSizeId: row.workOrderSizeId,
        salesOrderLineId: row.salesOrderLineId,
        styleCode: style.code,
        styleName: names.get(style.id) ?? style.name,
        colourway: row.workOrderSize.colourway.name,
        size: row.size,
        quantity: 0,
        batchNumber: row.workOrderSize.workOrder.batchNumber,
        serials: [],
        ppe,
        // B-OP-042: its order's place among the shipment's orders (0: the first).
        orderSeq: Math.max(0, orderIds.indexOf(row.salesOrderLine.orderId)),
      },
      quantity: row.quantity,
      serials: row.serials.map((serial) => serial.serial),
    })
  }
  return [...byCell.values()].map(({ goods, quantity, serials }) => ({ ...goods, quantity, serials }))
}

/** The language of the shipment's documents: its sales order's (it or en), else Italian. */
export async function languageOf(db: CommandTx, salesOrderId: string): Promise<DocumentLanguage> {
  const order = await db.salesOrder.findUnique({ where: { id: salesOrderId }, select: { language: true } })
  return paperLanguageOf(order?.language)
}

/**
 * The live DDT of a shipment (no cancellation names it), or null. owb- (order workflow, S3 ss1 step 1.3): the NEWEST live one, with
 * its reason — a shipment through our warehouse may hold two live DDTs once sent on (the transfer, then the sale DDT of Send on).
 */
export const liveDdtOf = (db: CommandTx, shipmentId: string) =>
  db.ddt.findFirst({ where: { shipmentId, cancellations: { none: {} } }, select: { id: true, number: true, reason: true }, orderBy: [{ issuedAt: 'desc' }, { id: 'desc' }] })

const day = (value: Date): BusinessDate => value.toISOString().slice(0, 10)

/** Everything a DDT of the shipment says, read now (inside the issuing command: under the shipment's lock). */
export async function readDdtFacts(db: CommandTx, shipment: ShipmentHeader, company: CompanyLegal): Promise<DdtFacts> {
  const order = await db.salesOrder.findUnique({ where: { id: shipment.salesOrderId }, select: { number: true, orderDate: true, customerRef: true, customerSeq: true, companyId: true, partyId: true, billTo: true, language: true } })
  const language: DocumentLanguage = paperLanguageOf(order?.language)
  // B-OP-042 (N6): every order it carries, the first first (one CUSTOMER_ORDER ref each, as the customer names it; the recipient
  // stays the first order's buyer, whose VAT number every other order shares).
  const orderIds = await ordersOfShipment(db, shipment)
  const orderRows = await db.salesOrder.findMany({ where: { id: { in: orderIds } }, select: { id: true, number: true, orderDate: true, customerRef: true, customerSeq: true, companyId: true, partyId: true, billTo: true } })
  // An order taken before its customer had an address: its papers name them as they are today (../buyer-on-paper).
  for (const row of orderRows) row.billTo = (await buyerOnPaper(db, row)) as typeof row.billTo
  const orders = orderIds.flatMap((id) => orderRows.filter((row) => row.id === id).map((row) => ({ number: row.number, orderDate: day(row.orderDate), customerRef: row.customerRef, customerSeq: row.customerSeq, billTo: row.billTo })))
  const settings = await db.shippingSettings.findUnique({ where: { id: shipment.siteId }, select: { defaultGoodsAppearance: true } })
  const parcels = await db.parcel.findMany({ where: { shipmentId: shipment.id }, select: { seq: true, grossWeightKg: true }, orderBy: { seq: 'asc' } })
  const goods = await goodsOf(db, shipment.id, language, orderIds)
  const live = await liveDdtOf(db, shipment.id)
  // B-W2b-386 (LQ1:02): the customer's requirements on the shipping checklist, printed as the DDT's remarks by default.
  const requirementRemarks = await ddtRequirementRemarks(db, shipment)
  // owb- (S3 ss1 step 1.3): through our warehouse first — whether it arrived and was sent on, and the customer's delivery address
  // (the first order's ship-to) where the sale DDT of Send on takes the goods.
  const leg = await db.shipmentWarehouseLeg.findFirst({ where: { shipmentId: shipment.id }, select: { arrivedAt: true, forwardedAt: true } })
  // A package the customer asked for says where these goods go: that address, not the order's.
  const customerShipTo = leg ? ((await askedAddressOf(db, shipment.id)) ?? (await db.salesOrder.findUnique({ where: { id: shipment.salesOrderId }, select: { shipTo: true } }))?.shipTo ?? null) : null
  return {
    requirementRemarks,
    warehouseLeg: leg ? { arrived: leg.arrivedAt !== null, forwardedAt: leg.forwardedAt, customerShipTo } : null,
    liveDdtReason: live?.reason ?? null,
    shipment: { status: shipment.status, transportBy: shipment.transportBy, carrierName: shipment.carrierName, shipTo: shipment.shipTo, shippedAt: shipment.shippedAt },
    liveDdtNumber: live?.number ?? null,
    company,
    billTo: order ? await buyerOnPaper(db, order) : null,
    order: { number: order?.number ?? '', orderDate: order ? day(order.orderDate) : '', customerRef: order?.customerRef ?? null, customerSeq: order?.customerSeq ?? null },
    orders, // B-OP-042
    defaultAppearance: usualAppearance(settings, language),
    parcels: parcels.map((parcel) => ({ seq: parcel.seq, grossWeightKg: parcel.grossWeightKg === null ? null : parcel.grossWeightKg.toFixed(4) })),
    goods,
    language,
    timeZone: await zoneOf(db, shipment.siteId),
  }
}

/** The zone of a site: the day and the hour its papers say. */
export const zoneOf = async (db: CommandTx, siteId: string): Promise<string> => (await db.site.findUnique({ where: { id: siteId }, select: { timezone: true } }))?.timezone || BUSINESS_TIME_ZONE

/**
 * The day a note takes in the company's one series. A site further east is in the next day before the others: once it numbered a note there, a
 * number after it takes that day too, for the series never goes back.
 */
export async function dayInSeries(db: CommandTx, companyId: string, own: BusinessDate): Promise<BusinessDate> {
  const last = (await db.numberSeries.findFirst({ where: { companyId, kind: 'DDT', status: 'ACTIVE' }, orderBy: { scopeKey: 'desc' }, select: { lastIssuedDate: true } }))?.lastIssuedDate
  const next = day(new Date(Date.parse(`${own}T00:00:00.000Z`) + 86_400_000))
  return last && day(last) === next ? next : own
}

/**
 * The number the company's DDT series would give a DDT dated `date` now, for the preview and the confirm ("number
 * 145/2026 is taken"): not reserved (another DDT may take it first). Null when the company has no single active DDT
 * series (allocateNumber refuses then too).
 */
export async function expectedDdtNumber(db: CommandTx, companyId: string, date: BusinessDate): Promise<string | null> {
  const rows = await db.numberSeries.findMany({ where: { companyId, kind: 'DDT' }, select: { code: true, scopeKey: true, reset: true, pattern: true, nextValue: true, status: true }, orderBy: [{ code: 'asc' }, { scopeKey: 'desc' }] })
  const active = new Set(rows.filter((row) => row.status === 'ACTIVE').map((row) => row.code))
  if (active.size !== 1) return null
  const [code] = [...active]
  const newest = rows.find((row) => row.code === code)!
  const scopeKey = scopeKeyFor(newest.reset, date)
  const value = scopeKey === newest.scopeKey ? newest.nextValue : scopeKey > newest.scopeKey ? 1 : null
  if (value === null || (scopeKey === newest.scopeKey && newest.status !== 'ACTIVE')) return null
  return formatNumber(newest.pattern, { value, year: yearOfScope(scopeKey) })
}

// ---- an issued DDT --------------------------------------------------------------------------------------------------

export const DDT_SELECT = {
  id: true,
  companyId: true,
  siteId: true,
  partyId: true,
  shipmentId: true,
  sourceType: true,
  sourceId: true,
  numberSeriesId: true,
  number: true,
  documentDate: true,
  reason: true,
  reasonText: true,
  transportBy: true,
  carrier: true,
  startAt: true,
  appearance: true,
  packages: true,
  grossWeightKg: true,
  netWeightKg: true,
  freight: true,
  sender: true,
  recipient: true,
  destination: true,
  lines: true,
  documentRefs: true,
  remarks: true,
  internalNote: true,
  issuedAt: true,
  createdById: true,
  language: true,
  transportMode: true,
  shipment: { select: { number: true, status: true, salesOrderId: true, shippedAt: true } },
  cancellations: { select: { id: true, reason: true, cancelledAt: true, createdById: true }, orderBy: [{ cancelledAt: 'asc' }, { id: 'asc' }], take: 1 },
} as const satisfies Prisma.DdtSelect

/**
 * Any DDT: a shipment's (W1) or one for another reason (B-W2a-17: no shipment, a source record's goods; its own reads
 * and view are sources-store.ts and sources.ts).
 */
export type AnyDdtRow = Prisma.DdtGetPayload<{ select: typeof DDT_SELECT }>
/** A shipment's DDT (W1): the shipment routes issue it; the record, PDF and cancel routes take any DDT. */
export type DdtRow = AnyDdtRow & { readonly shipmentId: string; readonly shipment: NonNullable<AnyDdtRow['shipment']> }

export const isShipmentDdt = (row: AnyDdtRow): row is DdtRow => row.shipmentId !== null && row.shipment !== null

/** Any DDT, or null (missing, or out of the caller's scope). */
export async function readAnyDdt(db: CommandTx, ddtId: string): Promise<AnyDdtRow | null> {
  if (!isUuid(ddtId)) return null
  return db.ddt.findUnique({ where: { id: ddtId }, select: DDT_SELECT })
}

/** The shipment's DDT, or null (missing, out of the caller's scope, or a DDT for another reason). */
export async function readDdt(db: CommandTx, ddtId: string): Promise<DdtRow | null> {
  const row = await readAnyDdt(db, ddtId)
  return row && isShipmentDdt(row) ? row : null
}

/**
 * The DDTs' stored PDFs: per DDT its FIRST available FISCAL_ARCHIVE file (the oldest: createdAt, then id). The first
 * stored print is the document; a later print of the same DDT never replaces it. The record, the download and the list
 * all choose with this one ordering. Only the DDT step writes these files (platform/files/owned.ts: Ddt, FISCAL_ARCHIVE).
 */
export async function pdfFileIdsOf(db: CommandTx, ddtIds: readonly string[]): Promise<Map<string, string>> {
  if (ddtIds.length === 0) return new Map()
  const files = await db.storedFile.findMany({
    where: { recordType: 'Ddt', recordId: { in: [...ddtIds] }, kind: 'FISCAL_ARCHIVE', status: 'AVAILABLE' },
    select: { id: true, recordId: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  const first = new Map<string, string>()
  for (const file of files) if (!first.has(file.recordId)) first.set(file.recordId, file.id)
  return first
}

/** The DDT's stored PDF (its first FISCAL_ARCHIVE file, pdfFileIdsOf), or null while it has none. */
export async function pdfFileIdOf(db: CommandTx, ddtId: string): Promise<string | null> {
  return (await pdfFileIdsOf(db, [ddtId])).get(ddtId) ?? null
}

const record = (value: unknown): Record<string, unknown> => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
const text = (value: unknown): string | null => (typeof value === 'string' ? value : null)

function addressOf(value: unknown) {
  if (value === null || value === undefined) return null
  const address = record(value)
  return {
    line1: text(address.line1) ?? '',
    line2: text(address.line2),
    postalCode: text(address.postalCode) ?? '',
    city: text(address.city) ?? '',
    province: text(address.province),
    country: text(address.country) ?? '',
  }
}

const partyOf = (value: unknown): DdtPartySnapshot => {
  const party = record(value)
  return { name: text(party.name) ?? '', address: addressOf(party.address), vatNumber: text(party.vatNumber), fiscalCode: text(party.fiscalCode) }
}

const carrierOf = (value: unknown): DdtCarrier | null => {
  if (value === null || value === undefined) return null
  const carrier = record(value)
  return { name: text(carrier.name) ?? '', address: addressOf(carrier.address), vatNumber: text(carrier.vatNumber) }
}

const destinationOf = (value: unknown): DdtDestination | null => {
  if (value === null || value === undefined) return null
  return { name: text(record(value).name), ...addressOf(value)! }
}

const linesOf = (value: unknown): DdtLine[] =>
  (Array.isArray(value) ? value : []).map((entry, index) => {
    const line = record(entry)
    return {
      seq: typeof line.seq === 'number' ? line.seq : index + 1,
      code: text(line.code),
      description: text(line.description) ?? '',
      quantity: text(line.quantity) ?? String(line.quantity ?? ''),
      uom: text(line.uom) ?? 'PCS',
      workOrderSizeId: text(line.workOrderSizeId) ?? '',
      salesOrderLineId: text(line.salesOrderLineId) ?? '',
      size: text(line.size) ?? '',
      batchNumber: text(line.batchNumber),
      serials: Array.isArray(line.serials) ? line.serials.filter((serial): serial is string => typeof serial === 'string') : [],
    }
  })

const referencesOf = (value: unknown): DocumentReference[] =>
  (Array.isArray(value) ? value : []).map((entry) => {
    const reference = record(entry)
    return { kind: text(reference.kind) as DocumentReference['kind'], number: text(reference.number) ?? '', date: text(reference.date) }
  })

/** What any frozen DDT prints but its lines (a shipment's and a source's lines differ). */
export function printedOf(row: AnyDdtRow) {
  return {
    number: row.number,
    documentDate: day(row.documentDate),
    reason: row.reason,
    reasonText: row.reasonText,
    transportBy: row.transportBy,
    carrier: carrierOf(row.carrier),
    startAt: toUtcIso(row.startAt),
    appearance: row.appearance,
    packages: row.packages,
    grossWeightKg: row.grossWeightKg.toFixed(4),
    netWeightKg: row.netWeightKg === null ? null : row.netWeightKg.toFixed(4),
    freight: row.freight,
    sender: partyOf(row.sender),
    recipient: partyOf(row.recipient),
    destination: destinationOf(row.destination),
    documentRefs: referencesOf(row.documentRefs),
    remarks: row.remarks,
  }
}

/** The frozen DDT as the documents builder takes it. */
export function issuedOf(row: DdtRow): IssuedDdt {
  return { ...printedOf(row), lines: linesOf(row.lines) }
}

/**
 * When the transport of a shipment's note starts, for its paper. A note made at the packing says no hour: the goods still stand here, and
 * whoever takes them writes it (null). Once they left, the moment they left; a time somebody said, or a replacement's, as it is.
 */
export function startForPaper(row: DdtRow): string | null {
  if (row.startAt.getTime() !== row.issuedAt.getTime()) return toUtcIso(row.startAt)
  if (row.shipment.status === 'DRAFT' || row.shipment.status === 'PACKED') return null
  const left = row.shipment.shippedAt
  return toUtcIso(left !== null && left.getTime() > row.startAt.getTime() ? left : row.startAt)
}

/** The office's view of a DDT: what it says, whether it is live, its cancellation and its PDF. */
export function ddtView(row: DdtRow, fileId: string | null) {
  const cancellation = row.cancellations[0] ?? null
  const issued = issuedOf(row)
  return {
    id: row.id,
    ...issued,
    lines: issued.lines.map((line) => ({ ...line, serials: [...line.serials] })),
    documentRefs: issued.documentRefs.map((reference) => ({ ...reference, date: reference.date ?? null })),
    status: cancellation ? ('CANCELLED' as const) : ('LIVE' as const),
    companyId: row.companyId,
    siteId: row.siteId,
    partyId: row.partyId,
    shipmentId: row.shipmentId,
    shipmentNumber: row.shipment.number,
    // B-W2a-17: a shipment's DDT has no source record.
    source: null,
    numberSeriesId: row.numberSeriesId,
    internalNote: row.internalNote,
    issuedAt: toUtcIso(row.issuedAt),
    createdById: row.createdById,
    cancellation: cancellation ? { id: cancellation.id, reason: cancellation.reason, cancelledAt: toUtcIso(cancellation.cancelledAt), createdById: cancellation.createdById } : null,
    fileId,
    // B-W2b-19: the language it was issued in (null: issued before W2b) and its mode of transport (Intrastat).
    language: row.language,
    transportMode: row.transportMode,
  }
}

export type DdtView = ReturnType<typeof ddtView>
