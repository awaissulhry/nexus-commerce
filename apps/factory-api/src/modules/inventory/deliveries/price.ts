import type { Reader } from '../receipts/store'

/**
 * Goods that came without an order have no price: nobody said one, so their moves have no value (never 0) until somebody who keeps the
 * materials' costs says it. The list of deliveries marks them, for those people only.
 */

/** The receipts among these whose goods still wait for a price. */
export async function withoutPrice(db: Reader, receiptIds: readonly string[]): Promise<Set<string>> {
  if (receiptIds.length === 0) return new Set()
  const rows = await db.$queryRaw<{ readonly receiptId: string }[]>`
    SELECT DISTINCT l."receiptId" FROM "GoodsReceiptLine" l
      JOIN "GoodsReceipt" r ON r.id = l."receiptId" AND r.status = 'POSTED' AND r."purchaseOrderId" IS NULL AND r.kind <> 'CUSTOMER_SUPPLIED'
      JOIN "StockMove" m ON m."receiptLineId" = l.id AND m.reason = 'RECEIPT' AND m."reversalOfId" IS NULL
     WHERE l."receiptId" = ANY(${[...receiptIds]}::uuid[]) AND NOT EXISTS (SELECT 1 FROM "StockValuation" v WHERE v."moveId" = m.id)`
  return new Set(rows.map((row) => row.receiptId))
}
