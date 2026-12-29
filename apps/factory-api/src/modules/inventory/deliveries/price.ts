import type { Reader } from '../receipts/store'

/**
 * Goods that came without an order have no price: nobody said one, so it is asked until their order is written afterwards with it. Never 0; and
 * the usual cost of a material that has one is no answer: these goods may have cost something else. The list of deliveries marks them, for those people only.
 */

/** The receipts among these whose goods still wait for a price. */
export async function withoutPrice(db: Reader, receiptIds: readonly string[]): Promise<Set<string>> {
  if (receiptIds.length === 0) return new Set()
  const rows = await db.goodsReceipt.findMany({ where: { id: { in: [...receiptIds] }, status: 'POSTED', purchaseOrderId: null, kind: { not: 'CUSTOMER_SUPPLIED' } }, select: { id: true } })
  return new Set(rows.map((row) => row.id))
}
