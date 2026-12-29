import { onlyWordsOf } from '@nexus/factory-domain/compliance/recall/register-words'
import { namedFor, type ReaderLocale } from '../../../platform/portal/product-name'
import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { fromMinorUnits } from '@nexus/factory-domain/core/money'
import { toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { asMoney } from '@nexus/factory-domain/money/marked'
import {
  closeWarningsOf,
  type ReturnRun,
  effectWithAmount,
  effectWords,
  expectsGoods,
  followUpOf,
  freightPayerNow,
  heldForSafety,
  restockHeldWords,
  returnActions,
  restockAsksWhy,
  RETURN_REASON_LIST,
  statusWords,
  STOCK_OUTCOMES,
  suggestionFor,
  trackingOf,
  treatedAsProtective,
  valueOf,
  wordsBeside,
  type GoodsOutcome,
  type GradedLine,
  type ReturnCause,
  type ReturnDisposition,
  type ReturnGrade,
  type ReturnPolicy,
  type ReturnStatus,
} from '@nexus/factory-domain/sales/returns/rules'
import { customerRefOf } from '@nexus/factory-domain/sales/customer-numbers'
import { creditedBefore } from './before'
import type { RecordedOutcomeWanted } from '@nexus/factory-domain/sales/portal-returns/rules'
import { protects } from '@nexus/factory-domain/product/styles/rules'
import { CREDIT_WITHOUT_RETURN_EFFECT } from '@nexus/factory-domain/sales/returns-depth/rules'
import type { CommandTx } from '../../../core/command'
import { LIVE_FILE_STATUS } from '../../../platform/files/live'
import { reasonWords } from '../../../platform/reasons/service'
import { sourceDdtsOf } from '../../shipping/ddt/sources-store'
import { policyOf } from './policy'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/**
 * The customer returns' reads (factory-db returns.prisma ReturnAuthorisation, ReturnLine, ReturnReceipt; B-W2a-43). Every
 * read names its columns and selects no relation (inside a command's transaction Prisma would send relation reads
 * together on its one connection); a reader takes the command's transaction or a scoped client, and row-level security
 * decides what it finds. The floor's reads never select a price, a discount or a credit value (the floor role cannot
 * read those columns) nor the internal note.
 */

export type Reader = FactoryClient | CommandTx

export const RETURN_RECORD = 'ReturnAuthorisation'
export const RECEIPT_RECORD = 'ReturnReceipt'
export const LINE_RECORD = 'ReturnLine'

export const dayOf = (value: Date): BusinessDate => value.toISOString().slice(0, 10)
export const dayOrNull = (value: Date | null): BusinessDate | null => (value ? dayOf(value) : null)
export const asDay = (value: BusinessDate): Date => new Date(`${value}T00:00:00.000Z`)
const iso = (value: Date | null): string | null => (value ? toUtcIso(value) : null)

export const RMA_COLUMNS = {
  id: true,
  companyId: true,
  siteId: true,
  partyId: true,
  number: true,
  customerSeq: true,
  contactId: true,
  customerRef: true,
  salesOrderId: true,
  status: true,
  requestedAt: true,
  authorisedAt: true,
  authorisedById: true,
  goodsDueBy: true,
  receivedAt: true,
  inspectedAt: true,
  replacementOrderId: true,
  ownerId: true,
  closedAt: true,
  statusReason: true,
  internalNote: true,
  // B-W2b-F13b (wave 23): how the request reached us, the customer's wish and words.
  channel: true,
  outcomeWanted: true,
  customerNote: true,
  // B-W2b-341 (wave 43/44, B-W2b-291): the policy it was checked against, a consumer's withdrawal, the finish reason, the
  // scan code its papers print.
  policyId: true,
  withdrawal: true,
  finishReason: true,
  scanCode: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  createdById: true,
} as const satisfies Prisma.ReturnAuthorisationSelect
export type RmaRow = Prisma.ReturnAuthorisationGetPayload<{ select: typeof RMA_COLUMNS }>

/** What the dock reads of an RMA (no internal note). */
export const FLOOR_RMA_COLUMNS = {
  id: true,
  companyId: true,
  siteId: true,
  partyId: true,
  number: true,
  // The customer's own number ("#4"): what stands on the parcel.
  customerSeq: true,
  customerRef: true,
  salesOrderId: true,
  status: true,
  goodsDueBy: true,
  receivedAt: true,
  inspectedAt: true,
  // B-W2b-341 (SAL-346): the code the dock scans.
  scanCode: true,
  version: true,
} as const satisfies Prisma.ReturnAuthorisationSelect
export type FloorRmaRow = Prisma.ReturnAuthorisationGetPayload<{ select: typeof FLOOR_RMA_COLUMNS }>

/** A line as the dock reads it: never a price, a discount or a credit value. */
export const FLOOR_LINE_COLUMNS = {
  id: true,
  siteId: true,
  partyId: true,
  returnId: true,
  seq: true,
  salesOrderLineId: true,
  size: true,
  invoiceLineId: true,
  description: true,
  serial: true,
  batchNumber: true,
  quantity: true,
  reasonCode: true,
  reasonNote: true,
  receivedQuantity: true,
  receivedAt: true,
  receiptId: true,
  grade: true,
  cause: true,
  conditionNote: true,
  inspectedAt: true,
  inspectedById: true,
  disposition: true,
  goodsOutcome: true,
  decidedAt: true,
  decidedById: true,
  replacementLineId: true,
  // B-W2b-341 (wave 43/44): the garment and lot of ours (SAL-336), the line it was split from (SAL-350), credited without
  // the goods (SAL-342: nothing more is expected of it), the size it is exchanged for (SAL-351).
  garmentSerial: true,
  garmentBatch: true,
  parentLineId: true,
  creditWithoutReturn: true,
  exchangeSize: true,
  // s4 (N28, N29): a SOLD line or a FREE row in the customer's words, the customer's wish for it (NOTICE_ONLY: no goods
  // expected), and when it was taken out (the floor reads when, never who or why: hidden columns).
  kind: true,
  outcomeWanted: true,
  removedAt: true,
  version: true,
  createdAt: true,
  updatedAt: true,
} as const satisfies Prisma.ReturnLineSelect
export type FloorLineRow = Prisma.ReturnLineGetPayload<{ select: typeof FLOOR_LINE_COLUMNS }>

// B-W2b-341 (SAL-343): the fee withheld from the credit and its rule (the dock never reads the fee).
// s4 (N28): who took a row out and why (the office's words: never to the floor or a customer).
export const LINE_COLUMNS = { ...FLOOR_LINE_COLUMNS, unitPrice: true, discountPct: true, creditAmount: true, feeRuleId: true, feeAmount: true, removedById: true, removeReason: true, protective: true, outcomeReason: true } as const satisfies Prisma.ReturnLineSelect
export type LineRow = Prisma.ReturnLineGetPayload<{ select: typeof LINE_COLUMNS }>

export const RECEIPT_COLUMNS = {
  id: true,
  siteId: true,
  returnId: true,
  receivedAt: true,
  parcels: true,
  parcelCondition: true,
  carrierName: true,
  trackingNumber: true,
  customerDdtNumber: true,
  customerDdtDate: true,
  note: true,
  createdAt: true,
  createdById: true,
} as const satisfies Prisma.ReturnReceiptSelect
export type ReceiptRow = Prisma.ReturnReceiptGetPayload<{ select: typeof RECEIPT_COLUMNS }>

// ---- what a line sold (its order line and invoice line) -------------------------------------------------------------

export interface SoldFacts {
  /** The order line, when the return line names one. */
  readonly orderLine: {
    readonly id: string
    readonly orderId: string
    readonly orderNumber: string
    readonly seq: number
    readonly kind: string
    readonly styleId: string
    readonly colourwayId: string
    readonly description: string | null
    readonly quantity: number
    readonly netAmount: number
    readonly currency: string
  } | null
  readonly invoiceLine: {
    readonly id: string
    readonly invoiceId: string
    readonly invoiceNumber: string | null
    readonly issueDate: BusinessDate | null
    readonly seq: number
    readonly description: string
    readonly quantity: string
    readonly netAmount: number
    readonly currency: string
  } | null
  readonly style: { readonly id: string; readonly code: string; readonly name: string; readonly ppe: boolean } | null
  readonly colourway: { readonly id: string; readonly code: string; readonly name: string } | null
}

/** The order lines and invoice lines the lines name, with their order, invoice, style and colourway (flat reads). */
export async function soldFactsOf(db: Reader, lines: readonly { readonly salesOrderLineId: string | null; readonly invoiceLineId: string | null }[], /** a customer reads it: the products in their language */ locale?: ReaderLocale): Promise<Map<string, SoldFacts>> {
  const orderLineIds = [...new Set(lines.flatMap((line) => (line.salesOrderLineId ? [line.salesOrderLineId] : [])))]
  const invoiceLineIds = [...new Set(lines.flatMap((line) => (line.invoiceLineId ? [line.invoiceLineId] : [])))]
  const invoiceLines = invoiceLineIds.length
    ? await db.invoiceLine.findMany({ where: { id: { in: invoiceLineIds } }, select: { id: true, invoiceId: true, seq: true, description: true, quantity: true, netAmount: true, salesOrderLineId: true } })
    : []
  for (const line of invoiceLines) if (line.salesOrderLineId && !orderLineIds.includes(line.salesOrderLineId)) orderLineIds.push(line.salesOrderLineId)
  const orderLines = orderLineIds.length
    ? await db.salesOrderLine.findMany({ where: { id: { in: orderLineIds } }, select: { id: true, orderId: true, seq: true, kind: true, styleId: true, colourwayId: true, description: true, quantity: true, netAmount: true } })
    : []
  const orders = orderLines.length ? await db.salesOrder.findMany({ where: { id: { in: [...new Set(orderLines.map((line) => line.orderId))] } }, select: { id: true, number: true, currency: true } }) : []
  const invoices = invoiceLines.length ? await db.invoice.findMany({ where: { id: { in: [...new Set(invoiceLines.map((line) => line.invoiceId))] } }, select: { id: true, number: true, issueDate: true, currency: true } }) : []
  const styleIds = [...new Set(orderLines.map((line) => line.styleId))]
  const kept = styleIds.length ? await db.style.findMany({ where: { id: { in: styleIds } }, select: { id: true, code: true, name: true, ppeCategory: true, protectionSaid: true } }) : []
  const styles = await namedFor(db, kept, locale)
  const colourways = orderLines.length ? await db.colourway.findMany({ where: { id: { in: [...new Set(orderLines.map((line) => line.colourwayId))] } }, select: { id: true, code: true, name: true } }) : []
  const orderOf = new Map(orders.map((row) => [row.id, row]))
  const invoiceOf = new Map(invoices.map((row) => [row.id, row]))
  const styleOf = new Map(styles.map((row) => [row.id, row]))
  const colourwayOf = new Map(colourways.map((row) => [row.id, row]))
  const orderLineOf = new Map(orderLines.map((row) => [row.id, row]))
  const invoiceLineOf = new Map(invoiceLines.map((row) => [row.id, row]))
  const facts = new Map<string, SoldFacts>()
  for (const line of lines) {
    const invoiceLine = line.invoiceLineId ? invoiceLineOf.get(line.invoiceLineId) : undefined
    const orderLine = (line.salesOrderLineId ?? invoiceLine?.salesOrderLineId) ? orderLineOf.get((line.salesOrderLineId ?? invoiceLine?.salesOrderLineId)!) : undefined
    const order = orderLine ? orderOf.get(orderLine.orderId) : undefined
    const invoice = invoiceLine ? invoiceOf.get(invoiceLine.invoiceId) : undefined
    const style = orderLine ? styleOf.get(orderLine.styleId) : undefined
    const colourway = orderLine ? colourwayOf.get(orderLine.colourwayId) : undefined
    facts.set(lineKeyOf(line), {
      orderLine: orderLine && order ? { ...orderLine, orderNumber: order.number, currency: order.currency } : null,
      invoiceLine: invoiceLine && invoice ? { id: invoiceLine.id, invoiceId: invoiceLine.invoiceId, invoiceNumber: invoice.number, issueDate: dayOrNull(invoice.issueDate), seq: invoiceLine.seq, description: invoiceLine.description, quantity: invoiceLine.quantity.toString(), netAmount: invoiceLine.netAmount, currency: invoice.currency } : null,
      style: style ? { id: style.id, code: style.code, name: style.name, ppe: protects(style) } : null,
      colourway: colourway ?? null,
    })
  }
  return facts
}

/** A garment by what was sold, in the words of its order line ("Jacket, red, size 52"). */
export const soldName = (sold: { readonly description: string | null; readonly style?: string | null | undefined; readonly colourway?: string | null | undefined }, size: string | null): string =>
  [sold.description ?? [sold.style, sold.colourway].filter(Boolean).join(', '), size ? `size ${sizeShown(size)}` : null].filter(Boolean).join(', ')

/** The garment for the PPE register: its style, colour and size, nothing that anybody typed. Null: no garment is named. */
export const garmentName = (sold: SoldFacts | undefined, size: string | null): string | null =>
  sold?.style ? soldName({ description: `${sold.style.code} ${sold.style.name}${sold.colourway ? `, ${sold.colourway.name}` : ''}` }, size) : null

/** What the customer typed on the row: a free row's own words, or those of a described order line. Null: the row says the garment as we name it. */
export function typedOnRow(line: { readonly description: string; readonly size: string | null }, sold: SoldFacts | undefined): string | null {
  const said = line.description.trim()
  if (onlyWordsOf(said, [sold?.style?.code, sold?.style?.name, sold?.colourway?.code, sold?.colourway?.name, 'size', line.size])) return null
  // The words of our invoice are ours, unless they repeat what the customer wrote on the order line.
  return said === sold?.invoiceLine?.description.trim() && !sold.orderLine?.description ? null : said
}

export const lineKeyOf = (line: { readonly salesOrderLineId: string | null; readonly invoiceLineId: string | null }): string => `${line.salesOrderLineId ?? '-'}|${line.invoiceLineId ?? '-'}`

/** The currency of what a line sold: the invoice's, else the order's. */
export const currencyOf = (sold: SoldFacts | undefined): string | null => sold?.invoiceLine?.currency ?? sold?.orderLine?.currency ?? null

/**
 * What `pieces` of the line are worth, net (minor units): the invoice line's amount, else the order line's. `before`: the pieces of it that
 * were credited already (./before.ts): then what is left up to these pieces, so all rows together are the line's amount to the cent.
 */
export function lineValue(sold: SoldFacts | undefined, pieces: number, before = 0): number | null {
  if (before > 0 && pieces > 0) {
    const [upTo, taken] = [lineValue(sold, before + pieces), lineValue(sold, before)]
    return upTo === null || taken === null ? null : upTo - taken
  }
  if (!sold) return null
  const currency = currencyOf(sold)
  if (!currency) return null
  if (sold.invoiceLine) return valueOf({ netAmount: sold.invoiceLine.netAmount, quantity: sold.invoiceLine.quantity }, pieces, currency)
  if (sold.orderLine) return valueOf({ netAmount: sold.orderLine.netAmount, quantity: sold.orderLine.quantity }, pieces, currency)
  return null
}

// ---- reads of one RMA -----------------------------------------------------------------------------------------------

export async function readRma(db: Reader, returnId: string): Promise<RmaRow | null> {
  return db.returnAuthorisation.findUnique({ where: { id: returnId }, select: RMA_COLUMNS })
}

/**
 * s4 (review #22): the case's wish as the reads say it. NOTICE_ONLY is a ROW's wish ("Only tell us"); the API never writes it on
 * the case (report-A 9: the table does not refuse it), so a case read keeps to the recorded wishes and says none for it.
 */
export const caseWishOf = (value: Prisma.ReturnAuthorisationGetPayload<{ select: { outcomeWanted: true } }>['outcomeWanted']): RecordedOutcomeWanted | null => (value === null || value === 'NOTICE_ONLY' ? null : value)

/** s4 (N28): a line's reads leave the taken-out rows out, unless `removed` (the grid's "taken out" fold, a seq to number). */
export interface LineReadOptions {
  readonly removed?: boolean | undefined
}

const liveWhere = (options: LineReadOptions | undefined): Prisma.ReturnLineWhereInput => (options?.removed ? {} : { removedAt: null })

export async function readLines(db: Reader, returnId: string, options?: LineReadOptions): Promise<LineRow[]> {
  return db.returnLine.findMany({ where: { returnId, ...liveWhere(options) }, select: LINE_COLUMNS, orderBy: { seq: 'asc' } })
}

export async function readFloorLines(db: Reader, returnId: string, options?: LineReadOptions): Promise<FloorLineRow[]> {
  return db.returnLine.findMany({ where: { returnId, ...liveWhere(options) }, select: FLOOR_LINE_COLUMNS, orderBy: { seq: 'asc' } })
}

/** Photo counts per record id of a record type (not deleted). */
export async function photoCounts(db: Reader, recordType: string, recordIds: readonly string[]): Promise<Map<string, number>> {
  if (recordIds.length === 0) return new Map()
  const rows = await db.storedFile.groupBy({ by: ['recordId'], where: { recordType, recordId: { in: [...recordIds] }, kind: 'PHOTO', status: LIVE_FILE_STATUS /* s4 (N30) */ }, _count: { _all: true } })
  return new Map(rows.map((row) => [row.recordId, row._count._all]))
}

/** The stock moves a line's decision posted (their own idempotency keys `return-line:<lineId>:<n>`), with their place. */
export async function lineMoves(db: Reader, lineIds: readonly string[]): Promise<Map<string, { id: string; locationId: string | null; locationCode: string | null; quantity: string }[]>> {
  const out = new Map<string, { id: string; locationId: string | null; locationCode: string | null; quantity: string }[]>()
  if (lineIds.length === 0) return out
  // B-W2b-16: a CUSTOMER_RETURN names its line; a move made before W2b (an ADJUSTMENT) is found by its key.
  const moves = await db.stockMove.findMany({
    where: { OR: [{ returnLineId: { in: [...lineIds] }, reversalOfId: null }, ...lineIds.map((id) => ({ idempotencyKey: { startsWith: `${moveKeyPrefix(id)}` } }))] },
    select: { id: true, idempotencyKey: true, returnLineId: true, toLocationId: true, quantity: true },
    orderBy: { createdAt: 'asc' },
  })
  const places = moves.length ? await db.location.findMany({ where: { id: { in: [...new Set(moves.flatMap((move) => (move.toLocationId ? [move.toLocationId] : [])))] } }, select: { id: true, code: true } }) : []
  const codeOf = new Map(places.map((place) => [place.id, place.code]))
  for (const move of moves) {
    const lineId = move.returnLineId ?? move.idempotencyKey.split(':')[1]!
    const list = out.get(lineId) ?? []
    list.push({ id: move.id, locationId: move.toLocationId, locationCode: move.toLocationId ? (codeOf.get(move.toLocationId) ?? null) : null, quantity: move.quantity.toString() })
    out.set(lineId, list)
  }
  return out
}

export const moveKeyPrefix = (lineId: string): string => `return-line:${lineId}:`

// ---- the record view ------------------------------------------------------------------------------------------------

export interface RecordFacts {
  readonly rma: RmaRow
  readonly lines: LineRow[]
  readonly receipts: ReceiptRow[]
  readonly sold: Map<string, SoldFacts>
  readonly party: { readonly id: string; readonly code: string; readonly legalName: string } | null
  readonly company: { readonly id: string; readonly code: string; readonly name: string } | null
  readonly site: { readonly id: string; readonly code: string; readonly name: string } | null
  readonly salesOrder: { readonly id: string; readonly number: string } | null
  readonly runs: readonly ReturnRun[]
  readonly replacementOrder: { readonly id: string; readonly number: string; readonly status: string } | null
  readonly reasons: Map<string, { readonly labelIt: string; readonly labelEn: string; readonly active: boolean }>
  readonly linePhotos: Map<string, number>
  readonly receiptPhotos: Map<string, number>
  readonly moves: Map<string, { id: string; locationId: string | null; locationCode: string | null; quantity: string }[]>
  readonly ddts: { readonly live: readonly { id: string; number: string; lineIds: readonly string[] }[]; readonly cancelled: readonly { id: string; number: string; lineIds: readonly string[] }[] }
  readonly policy: ReturnPolicy
  /** B-W2b-16: the repair orders made from each line that are not cancelled. */
  readonly repairs: Map<string, number>
  /** The pieces of the same sold line credited before each line (./before.ts). */
  readonly before: Map<string, number>
}

/** Everything the record shows (flat reads, in order). */
export async function readRecordFacts(db: Reader, rma: RmaRow): Promise<RecordFacts> {
  const lines = await readLines(db, rma.id)
  const receipts = await db.returnReceipt.findMany({ where: { returnId: rma.id, back: null /* not one said by mistake */ }, select: RECEIPT_COLUMNS, orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }] })
  const sold = await soldFactsOf(db, lines)
  const before = await creditedBefore(db, lines, true)
  const party = await db.party.findUnique({ where: { id: rma.partyId }, select: { id: true, code: true, legalName: true } })
  const companyRow = await db.company.findUnique({ where: { id: rma.companyId }, select: { id: true, code: true, legalName: true } })
  const company = companyRow ? { id: companyRow.id, code: companyRow.code, name: companyRow.legalName } : null
  const site = await db.site.findUnique({ where: { id: rma.siteId }, select: { id: true, code: true, name: true } })
  const salesOrder = rma.salesOrderId ? await db.salesOrder.findUnique({ where: { id: rma.salesOrderId }, select: { id: true, number: true } }) : null
  const replacementOrder = rma.replacementOrderId ? await db.salesOrder.findUnique({ where: { id: rma.replacementOrderId }, select: { id: true, number: true, status: true } }) : null
  const reasons = await reasonWords(db, RETURN_REASON_LIST)
  const linePhotos = await photoCounts(db, LINE_RECORD, lines.map((line) => line.id))
  const receiptPhotos = await photoCounts(db, RECEIPT_RECORD, receipts.map((receipt) => receipt.id))
  const moves = await lineMoves(db, lines.map((line) => line.id))
  const ddts = await sourceDdtsOf(db as CommandTx, { type: 'ReturnAuthorisation', id: rma.id })
  const policy = await policyOf(db, rma.companyId)
  const repairs = await liveRepairsByLine(db, lines.map((line) => line.id))
  const runs = await stillRunning(db, lines, replacementOrder)
  return { runs, rma, lines, receipts, sold, party, company, site, salesOrder, replacementOrder, reasons, linePhotos, receiptPhotos, moves, ddts, policy, repairs, before }
}

/** B-W2b-16: the repair orders made from each of these lines that are not cancelled (one per garment received). */
/** What was decided on these lines and still runs (factory-domain RETURN_RUNS): no amount, no number. */
async function stillRunning(db: Reader, lines: readonly LineRow[], replacement: { readonly status: string } | null): Promise<ReturnRun[]> {
  const ids = lines.map((line) => line.id)
  if (ids.length === 0) return []
  // Goods nobody invoiced yet have no invoice to credit: no credit note is waited for.
  const credited = lines.filter((line) => (line.creditAmount ?? 0) > 0 && line.invoiceLineId !== null).map((line) => line.id)
  const out = credited.length > 0 ? new Set((await db.invoiceLine.findMany({ where: { returnLineId: { in: credited }, invoice: { number: { not: null } } }, select: { returnLineId: true } })).map((row) => row.returnLineId)) : new Set()
  return [
    ...((await db.repairOrder.count({ where: { returnLineId: { in: ids }, stage: { notIn: ['SHIPPED', 'CANCELLED'] } } })) > 0 ? (['REPAIR'] as const) : []),
    ...(credited.some((id) => !out.has(id)) ? (['CREDIT_NOTE'] as const) : []),
    ...(replacement && !['SHIPPED', 'DELIVERED', 'CLOSED', 'CANCELLED'].includes(replacement.status) ? (['REPLACEMENT'] as const) : []),
  ]
}

export async function liveRepairsByLine(db: Reader, lineIds: readonly string[]): Promise<Map<string, number>> {
  if (lineIds.length === 0) return new Map()
  const rows = await db.repairOrder.groupBy({ by: ['returnLineId'], where: { returnLineId: { in: [...lineIds] }, stage: { not: 'CANCELLED' } }, _count: { _all: true } })
  return new Map(rows.flatMap((row) => (row.returnLineId ? [[row.returnLineId, row._count._all] as const] : [])))
}

/** B-W2b-16: what a close would leave behind (factory-domain closeWarningsOf), for the record and for the close itself. */
export const closeWarningsFor = (lines: readonly Pick<LineRow, 'id' | 'seq' | 'receivedQuantity' | 'disposition' | 'goodsOutcome' | 'replacementLineId'>[], repairs: ReadonlyMap<string, number>, liveReturnDdt: boolean) =>
  closeWarningsOf(
    lines.map((line) => ({ id: line.id, seq: line.seq, received: line.receivedQuantity, disposition: w2aDispositionOf(line.disposition), goodsOutcome: line.goodsOutcome as GoodsOutcome | null, replaced: line.replacementLineId !== null, repairs: repairs.get(line.id) ?? 0 })),
    liveReturnDdt,
  )

const price = <T>(value: T) => asMoney('price', value)

/**
 * W2b-5 (B-W2b-291): the database's ReturnDisposition grew SIZE_EXCHANGE (SAL-351: the same garment in another size, on the
 * replacement order's line). B-W2b-346 added it to factory-domain's RETURN_DISPOSITIONS, so every disposition reads as it
 * is (this stays the one place the routes read a line's disposition through).
 */
export const w2aDispositionOf = (disposition: string | null): ReturnDisposition | null => (disposition === null ? null : (disposition as ReturnDisposition))

/** One line of the record (prices and credit values marked with the price grain). */
export function lineView(line: LineRow, facts: Pick<RecordFacts, 'sold' | 'reasons' | 'linePhotos' | 'moves' | 'before'>) {
  const sold = facts.sold.get(lineKeyOf(line))
  const ppe = treatedAsProtective(line, sold?.style)
  const reason = facts.reasons.get(line.reasonCode)
  const currency = currencyOf(sold)
  const value = lineValue(sold, line.receivedQuantity, facts.before.get(line.id))
  const moves = facts.moves.get(line.id) ?? []
  const place = moves[0]?.locationCode ?? null
  const decided = line.disposition !== null
  const decision = decided ? { disposition: w2aDispositionOf(line.disposition)!, goodsOutcome: line.goodsOutcome as GoodsOutcome | null, creditAmount: line.creditAmount } : null
  const graded = gradedOf(line, ppe, sold)
  const amountText = decision && decision.creditAmount !== null && currency ? `${fromMinorUnits(decision.creditAmount, currency).toFixed(2)} ${currency}` : null
  return {
    id: line.id,
    seq: line.seq,
    salesOrderLineId: line.salesOrderLineId,
    size: line.size,
    invoiceLineId: line.invoiceLineId,
    order: sold?.orderLine ? { id: sold.orderLine.orderId, number: sold.orderLine.orderNumber, lineSeq: sold.orderLine.seq } : null,
    invoice: sold?.invoiceLine ? { id: sold.invoiceLine.invoiceId, number: sold.invoiceLine.invoiceNumber, issueDate: sold.invoiceLine.issueDate, lineSeq: sold.invoiceLine.seq } : null,
    style: sold?.style ? { id: sold.style.id, code: sold.style.code, name: sold.style.name } : null,
    colourway: sold?.colourway ?? null,
    ppe,
    safety: heldForSafety(judgedOf(line, ppe, sold)),
    description: line.description,
    serial: line.serial,
    batchNumber: line.batchNumber,
    quantity: line.quantity,
    reasonCode: line.reasonCode,
    reason: reason ? { code: line.reasonCode, labelIt: reason.labelIt, labelEn: reason.labelEn, active: reason.active } : null,
    reasonNote: line.reasonNote,
    wanted: line.outcomeWanted,
    currency,
    unitPrice: price(line.unitPrice === null ? null : line.unitPrice.toString()),
    discountPct: price(line.discountPct === null ? null : line.discountPct.toString()),
    receivedQuantity: line.receivedQuantity,
    receivedAt: iso(line.receivedAt),
    receiptId: line.receiptId,
    receivedValue: price(value),
    grade: line.grade,
    cause: line.cause,
    conditionNote: line.conditionNote,
    inspectedAt: iso(line.inspectedAt),
    inspectedById: line.inspectedById,
    photos: facts.linePhotos.get(line.id) ?? 0,
    suggestedOutcome: graded ? suggestionFor(line.kind, graded) : null,
    restockHeld: graded ? restockHeldWords(graded) : null,
    disposition: w2aDispositionOf(line.disposition),
    goodsOutcome: line.goodsOutcome,
    decidedAt: iso(line.decidedAt),
    decidedById: line.decidedById,
    creditAmount: price(line.creditAmount),
    followUp: decision ? followUpOf(decision.disposition, decision.creditAmount ?? 0) : null,
    // B-W2b-341 (SAL-342): a line credited without the goods says so (the goods stay with the customer).
    effect: decision ? (line.creditWithoutReturn ? CREDIT_WITHOUT_RETURN_EFFECT : effectWords(decision, place)) : null,
    effectWithAmount: price(decision ? (line.creditWithoutReturn ? (amountText ? CREDIT_WITHOUT_RETURN_EFFECT.replace(/^A credit/, `Credit ${amountText}`) : CREDIT_WITHOUT_RETURN_EFFECT) : effectWithAmount(decision, place, amountText)) : null),
    stock: moves.map((move) => ({ moveId: move.id, locationId: move.locationId, locationCode: move.locationCode, quantity: move.quantity })),
    replacementLineId: line.replacementLineId,
    version: line.version,
    // Which garment it is, where no product says it: what the office said of it, and whether it is still to be asked.
    kind: line.kind,
    protective: sold?.style ? null : line.protective,
    asksWhich: !sold?.style && line.protective === null && line.disposition === null && line.removedAt === null && (line.receivedQuantity > 0 || expectsGoods(line)),
    // A fault was named: back into stock only with a reason; the reason it was decided with.
    restockAsksWhy: graded ? restockAsksWhy(graded) : false,
    outcomeReason: line.outcomeReason,
  }
}

/** A line as the outcome rules read it: whether it counts as protective, and every word that may name a fault. */
export const judgedOf = (
  line: Pick<FloorLineRow, 'grade' | 'cause' | 'reasonCode' | 'reasonNote' | 'conditionNote' | 'description'>,
  ppe: boolean,
  product: { readonly style: { readonly name: string } | null; readonly colourway: { readonly name: string } | null; readonly orderLine?: SoldFacts['orderLine']; readonly invoiceLine?: SoldFacts['invoiceLine'] } | undefined,
): Omit<GradedLine, 'grade'> & { readonly grade: ReturnGrade | null } => ({
  grade: line.grade as ReturnGrade | null,
  cause: line.cause as ReturnCause | null,
  ppe,
  reasonCode: line.reasonCode,
  reasonNote: line.reasonNote,
  conditionNote: line.conditionNote,
  ownWords: wordsBeside(line.description, [product?.invoiceLine?.description, product?.orderLine?.description, product?.style?.name, product?.colourway?.name]),
})

/** The same once it is graded; null: not yet. */
export const gradedOf = (...[line, ppe, product]: Parameters<typeof judgedOf>): GradedLine | null => (line.grade ? { ...judgedOf(line, ppe, product), grade: line.grade as ReturnGrade } : null)

/** The record: header, lines, receipts, status steps, what it offers now, the policy in force (office). */
export function returnView(facts: RecordFacts, /** Today at the return's company. */ today: BusinessDate) {
  const { rma } = facts
  const received = facts.lines.filter((line) => line.receivedQuantity > 0)
  const decided = received.filter((line) => line.disposition !== null)
  const lines = facts.lines.map((line) => lineView(line, facts))
  const credit = facts.lines.reduce((sum, line) => sum + (line.creditAmount ?? 0), 0)
  const currency = lines.find((line) => line.currency)?.currency ?? null
  const ddtOf = (row: { id: string; number: string; lineIds: readonly string[] }) => ({ id: row.id, number: row.number, lineIds: [...row.lineIds] })
  return {
    id: rma.id,
    number: rma.number,
    customerNumber: customerRefOf('RETURN', rma.customerSeq),
    companyId: rma.companyId,
    company: facts.company,
    siteId: rma.siteId,
    site: facts.site,
    partyId: rma.partyId,
    party: facts.party,
    contactId: rma.contactId,
    customerRef: rma.customerRef,
    salesOrder: facts.salesOrder,
    status: rma.status,
    statusWords: statusWords({ status: rma.status as ReturnStatus, goodsDueBy: dayOrNull(rma.goodsDueBy), linesReceived: received.length, linesDecided: decided.length }, today),
    requestedAt: toUtcIso(rma.requestedAt),
    authorisedAt: iso(rma.authorisedAt),
    authorisedById: rma.authorisedById,
    goodsDueBy: dayOrNull(rma.goodsDueBy),
    // s4 (review #10): never late when no live row expects goods back (every row "Only tell us").
    late: rma.status === 'AUTHORISED' && rma.goodsDueBy !== null && dayOf(rma.goodsDueBy) < today && facts.lines.some((line) => expectsGoods(line)),
    receivedAt: iso(rma.receivedAt),
    inspectedAt: iso(rma.inspectedAt),
    closedAt: iso(rma.closedAt),
    statusReason: rma.statusReason,
    channel: rma.channel,
    outcomeWanted: caseWishOf(rma.outcomeWanted),
    customerNote: rma.customerNote,
    ownerId: rma.ownerId,
    internalNote: rma.internalNote,
    replacementOrder: facts.replacementOrder,
    currency,
    creditTotal: price(credit),
    lines,
    receipts: facts.receipts.map((receipt) => ({
      id: receipt.id,
      receivedAt: toUtcIso(receipt.receivedAt),
      parcels: receipt.parcels,
      parcelCondition: receipt.parcelCondition,
      carrierName: receipt.carrierName,
      trackingNumber: receipt.trackingNumber,
      customerDdtNumber: receipt.customerDdtNumber,
      customerDdtDate: dayOrNull(receipt.customerDdtDate),
      note: receipt.note,
      photos: facts.receiptPhotos.get(receipt.id) ?? 0,
      lineIds: facts.lines.filter((line) => line.receiptId === receipt.id).map((line) => line.id),
      createdById: receipt.createdById,
    })),
    ddts: { live: facts.ddts.live.map(ddtOf), cancelled: facts.ddts.cancelled.map(ddtOf) },
    tracking: trackingOf({
      status: rma.status as ReturnStatus,
      requestedAt: toUtcIso(rma.requestedAt),
      authorisedAt: iso(rma.authorisedAt),
      goodsDueBy: dayOrNull(rma.goodsDueBy),
      receivedAt: iso(rma.receivedAt),
      inspectedAt: iso(rma.inspectedAt),
      closedAt: iso(rma.closedAt),
      linesReceived: received.length,
      linesDecided: decided.length,
    }),
    actions: returnActions({
      status: rma.status as ReturnStatus,
      // B-W2b-341 (SAL-342): a line credited without the goods expects no more pieces; s4 (review #10): nor does a row that
      // expects no goods ("Only tell us"; the dock still takes them if they come).
      lines: facts.lines.map((line) => ({ quantity: line.creditWithoutReturn || !expectsGoods(line) ? line.receivedQuantity : line.quantity, received: line.receivedQuantity, graded: line.grade !== null, disposition: w2aDispositionOf(line.disposition), goodsOutcome: line.goodsOutcome as GoodsOutcome | null, replaced: line.replacementLineId !== null })),
      replacementOrder: rma.replacementOrderId !== null,
    }),
    // B-W2b-16: said in the close dialog before the click (the close answers the same warnings).
    closeWarnings: closeWarningsFor(facts.lines, facts.repairs, facts.ddts.live.length > 0),
    stillRuns: [...facts.runs],
    policy: { ...facts.policy, freightPaidByNow: freightPayerNow(facts.policy, received.map((line) => line.cause as ReturnCause | null)) },
    stockOutcomes: [...STOCK_OUTCOMES],
    version: rma.version,
    createdAt: toUtcIso(rma.createdAt),
    updatedAt: toUtcIso(rma.updatedAt),
  }
}

export type ReturnView = ReturnType<typeof returnView>
