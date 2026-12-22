import { quantityText } from '@nexus/factory-domain/inventory/ledger/moves'
import type { Reader } from './store'

/**
 * What came on an order line and is not good, as the receipts say it (receiptDiscrepancy: written at the delivery by the office or by the
 * warehouse's phone), until it is settled: whoever looks at the supplier's bill reads it beside what arrived. It changes no match and no
 * amount: a person decides.
 */
export const NOT_GOOD = ['DAMAGED', 'WRONG_ITEM', 'WRONG_COLOUR', 'OTHER'] as const
export type NotGoodKind = (typeof NOT_GOOD)[number]

export async function notGoodOf(db: Reader, purchaseOrderLineId: string | null) {
  if (!purchaseOrderLineId) return []
  const lines = await db.goodsReceiptLine.findMany({ where: { purchaseOrderLineId, receipt: { status: 'POSTED' } }, select: { id: true, receipt: { select: { number: true } } } })
  if (lines.length === 0) return []
  const rows = await db.receiptDiscrepancy.findMany({ where: { receiptLineId: { in: lines.map((line) => line.id) }, kind: { in: [...NOT_GOOD] }, status: { not: 'CLOSED' } }, select: { receiptLineId: true, kind: true, quantity: true, uom: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  return rows.map((row) => ({ receiptNumber: lines.find((line) => line.id === row.receiptLineId)!.receipt.number, kind: row.kind as NotGoodKind, quantity: row.quantity === null ? null : quantityText(row.quantity.toString()), uom: row.uom as string | null }))
}
