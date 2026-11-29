import { basketOwnFacts, type BasketOwnFact } from '@nexus/factory-domain/production/baskets/own-facts'
import { ownColumnsOf } from '../../sales/own-columns/read'
import type { Reader } from '../scans/store'

/**
 * owb-fl-lm13 (S5 LM round 4; LF look/S5.md row 4; design plan.md § 5zi C; P/oplus.js custSays): the customer's own columns of the
 * basket's order line, as the worker's basket shows them (factory-domain baskets/own-facts basketOwnFacts). Read ONLY through S1's
 * reader `ownColumnsOf` (shared-asks 09:12: a column switched off keeps its use row; the reader leaves it out). The floor role reads
 * none of these tables: the basket read calls this through the tenant's system view after its own checks (the brand wall of the scan
 * card), the office with its own client — as `orderFactsOf`. No line, or no order: none.
 */
export async function lineOwnFactsOf(db: Reader, line: { readonly salesOrderId: string | null; readonly salesOrderLineId: string | null }): Promise<BasketOwnFact[]> {
  if (!line.salesOrderId || !line.salesOrderLineId) return []
  const record = (await ownColumnsOf(db, { orderIds: [line.salesOrderId] })).get(line.salesOrderId)
  return record ? basketOwnFacts(record.used, record.values[line.salesOrderLineId]) : []
}
