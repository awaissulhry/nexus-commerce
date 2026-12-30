import type { FactoryClient, Prisma, Uom } from '@nexus/factory-db'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { expectedBaseOf } from '@nexus/factory-domain/inventory/receipts/rules'
import { Dec, ZERO, type Decimal } from '@nexus/factory-domain/tax/decimal'
import type { CommandTx } from '../../../core/command'

/**
 * The goods receipts' reads (factory-db inventory.prisma GoodsReceipt, GoodsReceiptLine, Lot, Hide; supply.prisma
 * PurchaseOrder, PurchaseOrderLine): the columns every read names, and the order lines a receipt counts against with
 * what POSTED receipts brought them (hide tags come from the tenant's HIDE counter: platform/numbering/scan-ids). Inside
 * a command's transaction the reads select no
 * relation and run one after another on its one connection; row-level security decides what they find.
 */

export type Reader = FactoryClient | CommandTx

export const dec = (value: { toString(): string } | null | undefined): Decimal => (value === null || value === undefined ? ZERO : new Dec(value.toString()))
export const byId = <Row extends { id: string }>(rows: readonly Row[]): Map<string, Row> => new Map(rows.map((row) => [row.id, row]))
export const ids = (values: Iterable<string | null | undefined>): string[] => [...new Set([...values].filter((value): value is string => typeof value === 'string' && isUuid(value)))]

export const RECEIPT_COLUMNS = {
  id: true,
  companyId: true,
  siteId: true,
  number: true,
  supplierId: true,
  purchaseOrderId: true,
  // owr-s5-gh-unplanned-read (glitch hunt, BASE sweep P3): the receipt says what it is, so the record reads goods without a PO only for those.
  kind: true,
  supplierDdtNumber: true,
  supplierDdtDate: true,
  // B-W2b-14: the latest correction of the supplier DDT number/date on a posted receipt.
  supplierDdtCorrectedAt: true,
  supplierDdtCorrectedById: true,
  supplierDdtCorrectionReason: true,
  receivedAt: true,
  status: true,
  note: true,
  postedAt: true,
  postedById: true,
  reversedAt: true,
  reversedById: true,
  reversalReason: true,
  cancelledAt: true,
  version: true,
  createdAt: true,
  createdById: true,
} as const satisfies Prisma.GoodsReceiptSelect
export type ReceiptRow = Prisma.GoodsReceiptGetPayload<{ select: typeof RECEIPT_COLUMNS }>

export const RECEIPT_LINE_COLUMNS = {
  id: true,
  receiptId: true,
  seq: true,
  purchaseOrderLineId: true,
  itemId: true,
  itemColourId: true,
  quantity: true,
  uom: true,
  baseQuantity: true,
  hideCount: true,
  note: true,
  // B-W2a-31: received in the supplier's unit.
  receivedQuantity: true,
  receivedUom: true,
  receivedFactor: true,
  // B-W2b-377: held for a yes beyond its delivery tolerance.
  heldForApprovalAt: true,
} as const satisfies Prisma.GoodsReceiptLineSelect
export type ReceiptLineRow = Prisma.GoodsReceiptLineGetPayload<{ select: typeof RECEIPT_LINE_COLUMNS }>

export const LOT_COLUMNS = {
  id: true,
  siteId: true,
  itemId: true,
  itemColourId: true,
  code: true,
  supplierLotRef: true,
  dyeBatch: true,
  shade: true,
  receiptLineId: true,
  receivedAt: true,
  qualityStatus: true,
  qualityNote: true,
  qualityDecidedAt: true,
  requiresCrViTest: true,
  crViLimitMgKg: true,
  crViStatus: true,
  version: true,
} as const satisfies Prisma.LotSelect
export type LotRow = Prisma.LotGetPayload<{ select: typeof LOT_COLUMNS }>

export const HIDE_COLUMNS = {
  id: true,
  lotId: true,
  code: true,
  supplierCode: true,
  area: true,
  areaUom: true,
  baseArea: true,
  grade: true,
  shade: true,
  thicknessMm: true,
  defects: true,
  state: true,
} as const satisfies Prisma.HideSelect
export type HideRow = Prisma.HideGetPayload<{ select: typeof HIDE_COLUMNS }>

/** What a receipt reads of a material (with the cost columns only where the caller is the office). */
export const ITEM_COLUMNS = {
  id: true,
  code: true,
  name: true,
  kind: true,
  tracking: true,
  baseUom: true,
  purchaseUom: true,
  purchaseFactor: true,
  consumptionUom: true,
  consumptionFactor: true,
  currency: true,
  isPpeComponent: true,
  requiresCrViTest: true,
  crViLimitMgKg: true,
} as const satisfies Prisma.ItemSelect
export type ItemRow = Prisma.ItemGetPayload<{ select: typeof ITEM_COLUMNS }>

/** An order line as a receipt counts against it (its price only for the office: the floor's column grants hide it). */
export const ORDER_LINE_COLUMNS = {
  id: true,
  purchaseOrderId: true,
  seq: true,
  itemId: true,
  itemColourId: true,
  quantity: true,
  uom: true,
  baseQuantity: true,
  needDate: true,
  grade: true,
  thicknessMinMm: true,
  thicknessMaxMm: true,
  oneDyeBatch: true,
  areaTolerancePct: true,
  estimatedHides: true,
  requiresCrViTest: true,
  confirmedQuantity: true,
  confirmedDate: true,
  // B-W2a-31: an ended line receives nothing more (said in words before the trigger refuses it).
  cancelledAt: true,
  closedShortAt: true,
} as const satisfies Prisma.PurchaseOrderLineSelect
export type OrderLineRow = Prisma.PurchaseOrderLineGetPayload<{ select: typeof ORDER_LINE_COLUMNS }>

export async function readItems(db: Reader, itemIds: Iterable<string>): Promise<Map<string, ItemRow>> {
  return byId(await db.item.findMany({ where: { id: { in: ids(itemIds) } }, select: ITEM_COLUMNS }))
}

export async function readColours(db: Reader, colourIds: Iterable<string | null>): Promise<Map<string, { id: string; itemId: string; code: string; name: string }>> {
  return byId(await db.itemColour.findMany({ where: { id: { in: ids(colourIds) } }, select: { id: true, itemId: true, code: true, name: true } }))
}

/** The order's lines with what POSTED receipts brought each of them, in the base unit (a receipt being posted counts once POSTED). */
/** An order line with the hides that came of it; null where it does not count hides, or a delivery says no number of them. */
export type OrderLineCame = OrderLineRow & { readonly cameHides: number | null }

/** Of the lines that count hides: how many came (posted receipts). A line is left out when one of its deliveries says no number. */
export async function cameHidesOf(db: Pick<Reader, 'goodsReceiptLine'>, lines: readonly { readonly id: string; readonly uom: Uom }[]): Promise<Map<string, number>> {
  const counting = lines.filter((line) => line.uom === 'HIDE').map((line) => line.id)
  if (counting.length === 0) return new Map()
  const rows = await db.goodsReceiptLine.findMany({ where: { purchaseOrderLineId: { in: counting }, receipt: { status: 'POSTED' } }, select: { purchaseOrderLineId: true, hideCount: true } })
  const unknown = new Set(rows.filter((row) => !row.hideCount).map((row) => row.purchaseOrderLineId))
  const out = new Map<string, number>()
  for (const row of rows) if (!unknown.has(row.purchaseOrderLineId)) out.set(row.purchaseOrderLineId!, (out.get(row.purchaseOrderLineId!) ?? 0) + row.hideCount!)
  return out
}

/** Of the lines that count hides: the hides that came with all their area (posted receipts); a line of which nothing came, or not every hide was counted, is left out. */
export async function broughtHidesOf(db: Pick<Reader, 'goodsReceiptLine'>, lines: readonly { readonly id: string; readonly uom: Uom }[]): Promise<Map<string, { hideCount: number; baseQuantity: Decimal }>> {
  const hides = await cameHidesOf(db, lines)
  if (hides.size === 0) return new Map()
  const sums = await db.goodsReceiptLine.groupBy({ by: ['purchaseOrderLineId'], where: { purchaseOrderLineId: { in: [...hides.keys()] }, receipt: { status: 'POSTED' } }, _sum: { baseQuantity: true } })
  return new Map(sums.map((row) => [row.purchaseOrderLineId!, { hideCount: hides.get(row.purchaseOrderLineId!)!, baseQuantity: dec(row._sum.baseQuantity) }]))
}

/** The line counts hides, and of all that came the number is known: its area alone is all there is to go by where it is not. */
export const countsHides = (line: { readonly uom: Uom; readonly cameHides: number | null }, came: Decimal): boolean => line.uom === 'HIDE' && (came.isZero() || line.cameHides !== null)

/** A tolerance of area is for the size of the hides. Where the order counts them their size decides nothing, and it must let none of them be missing or too many. */
export const withoutAreaTolerance = <Line extends { readonly uom: Uom; readonly cameHides: number | null; readonly areaTolerancePct: unknown }>(line: Line, came: Decimal): Line => (countsHides(line, came) ? { ...line, areaTolerancePct: null } : line)

/** How many hides an order line brings: where it counts them, what the supplier confirmed (else what was asked); where it asks an area, what is thought. */
export const hidesExpected = (line: Pick<OrderLineRow, 'uom' | 'quantity' | 'confirmedQuantity' | 'estimatedHides'>): number | null =>
  line.uom === 'HIDE' ? new Dec((line.confirmedQuantity ?? line.quantity).toString()).ceil().toNumber() : line.estimatedHides

/** What an order line expects in the base unit, with what came of it (`now`: what this delivery brings, not written yet). */
export function expectedOf(
  line: Pick<OrderLineRow, 'quantity' | 'baseQuantity' | 'confirmedQuantity' | 'uom'> & { readonly cameHides: number | null },
  came: Decimal,
  now: { readonly area: { toString(): string }; readonly hides: number } = { area: ZERO, hides: 0 },
): Decimal {
  const facts = { quantity: line.quantity.toString(), baseQuantity: line.baseQuantity.toString(), confirmedQuantity: line.confirmedQuantity?.toString() ?? null }
  const counted = countsHides(line, came) && (now.hides > 0 || Number(now.area.toString()) === 0)
  return expectedBaseOf(facts, counted ? { area: came.plus(now.area.toString()), hides: (line.cameHides ?? 0) + now.hides } : null)
}

export async function readOrderLines(db: Reader, orderId: string): Promise<{ lines: OrderLineCame[]; received: Map<string, Decimal> }> {
  const rows = await db.purchaseOrderLine.findMany({ where: { purchaseOrderId: orderId }, select: ORDER_LINE_COLUMNS, orderBy: { seq: 'asc' } })
  const hides = await cameHidesOf(db, rows)
  const sums = await db.goodsReceiptLine.groupBy({
    by: ['purchaseOrderLineId'],
    where: { purchaseOrderLineId: { in: rows.map((line) => line.id) }, receipt: { status: 'POSTED' } },
    _sum: { baseQuantity: true },
  })
  const received = new Map(sums.map((row) => [row.purchaseOrderLineId!, dec(row._sum.baseQuantity)]))
  return { lines: rows.map((line) => withoutAreaTolerance({ ...line, cameHides: hides.get(line.id) ?? null }, received.get(line.id) ?? ZERO)), received }
}

/** The hides a lot of the order line had in earlier receipts (for the estimate) and their dye batches. */
export async function readEarlierLots(db: Reader, orderLineIds: readonly string[]): Promise<Map<string, { dyeBatches: (string | null)[]; hides: number }>> {
  const result = new Map<string, { dyeBatches: (string | null)[]; hides: number }>()
  if (orderLineIds.length === 0) return result
  const lines = await db.goodsReceiptLine.findMany({ where: { purchaseOrderLineId: { in: [...orderLineIds] }, receipt: { status: 'POSTED' } }, select: { id: true, purchaseOrderLineId: true, hideCount: true } })
  const lots = await db.lot.findMany({ where: { receiptLineId: { in: lines.map((line) => line.id) } }, select: { receiptLineId: true, dyeBatch: true } })
  for (const line of lines) {
    const entry = result.get(line.purchaseOrderLineId!) ?? { dyeBatches: [], hides: 0 }
    entry.hides += line.hideCount ?? 0
    entry.dyeBatches.push(...lots.filter((lot) => lot.receiptLineId === line.id).map((lot) => lot.dyeBatch))
    result.set(line.purchaseOrderLineId!, entry)
  }
  return result
}

/** The RECEIPT moves a receipt posted (not their reversals), in posting order. */
export async function readReceiptMoves(db: Reader, receiptId: string) {
  return db.stockMove.findMany({
    where: { reason: 'RECEIPT', reversalOfId: null, receiptLine: { receiptId } },
    select: {
      id: true,
      companyId: true,
      siteId: true,
      reason: true,
      itemId: true,
      itemColourId: true,
      lotId: true,
      hideId: true,
      fromLocationId: true,
      toLocationId: true,
      quantity: true,
      uom: true,
      baseQuantity: true,
      receiptLineId: true,
      workOrderId: true,
      reference: true,
      reversalOfId: true,
    },
    orderBy: { id: 'asc' },
  })
}
export type ReceiptMoveRow = Awaited<ReturnType<typeof readReceiptMoves>>[number]

/**
 * B-W2a-31 (SCM-115): the photos of the supplier's delivery note — the receipt's PHOTO files of category DDT_PHOTO
 * (B-W2b-14: the category tells them from any other photo of the receipt; modules/inventory/receipts/photos.ts sets it).
 */
export const DDT_PHOTO_WHERE = (receiptId: string) => ({ recordType: 'GoodsReceipt', recordId: receiptId, kind: 'PHOTO', category: 'DDT_PHOTO', status: { not: 'DELETED' } }) as const satisfies Prisma.StoredFileWhereInput

/** `withNote`: also those of the note at the door the goods were taken in from (the office's own reads: the floor's role reads no note). */
export async function ddtPhotosOf(db: Reader, receiptId: string, withNote = false) {
  const notes = withNote ? await db.doorNote.findMany({ where: { receiptId }, select: { id: true } }) : []
  const rows = await db.storedFile.findMany({
    where: notes.length === 0 ? DDT_PHOTO_WHERE(receiptId) : { OR: [DDT_PHOTO_WHERE(receiptId), { ...DDT_PHOTO_WHERE(receiptId), recordType: 'DoorNote', recordId: { in: notes.map((note) => note.id) } }] },
    select: { id: true, originalName: true, contentType: true, sizeBytes: true, status: true, createdAt: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  return rows.map((row) => ({ id: row.id, originalName: row.originalName, contentType: row.contentType, sizeBytes: row.sizeBytes, status: row.status, createdAt: toUtcIso(row.createdAt) }))
}

/** B-W2a-31 (SCM-118): a receipt's discrepancies by state (open = not closed; unsent = OPEN). */
export async function discrepancyCounts(db: Reader, receiptIds: readonly string[]): Promise<Map<string, { count: number; open: number; unsent: number }>> {
  const counts = new Map<string, { count: number; open: number; unsent: number }>()
  if (receiptIds.length === 0) return counts
  const rows = await db.receiptDiscrepancy.groupBy({ by: ['receiptId', 'status'], where: { receiptId: { in: [...receiptIds] } }, _count: { _all: true } })
  for (const row of rows) {
    const entry = counts.get(row.receiptId) ?? { count: 0, open: 0, unsent: 0 }
    entry.count += row._count._all
    if (row.status !== 'CLOSED') entry.open += row._count._all
    if (row.status === 'OPEN') entry.unsent += row._count._all
    counts.set(row.receiptId, entry)
  }
  return counts
}
