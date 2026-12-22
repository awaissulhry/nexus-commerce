import type { OrderCheck } from '@nexus/factory-domain/quality/release/final-waits'
import { waitForInspection } from '../../quality/final/waits-inspection'
import type { Reader } from '../scans/store'
import { orderChecksOf, unreleasedBasketsOf } from './order-check'

/**
 * The baskets of these work orders that no release names yet and that are checked with their whole order, each with that check: the ones that WAIT
 * at the quality step (quality/final/waits-inspection: the one question), the ones that went past it unchecked, and the ones whose check passed
 * and whose release is still to come.
 */
export async function finalChecksOf(db: Reader, workOrderIds: Iterable<string>): Promise<Map<string, OrderCheck>> {
  const ids = [...new Set(workOrderIds)]
  const waits = await waitForInspection(db, ids)
  const checks = await orderChecksOf(db, ids)
  const out = new Map<string, OrderCheck>()
  for (const order of waits) for (const basket of order.baskets) out.set(basket.bundleId, checks.get(order.workOrderId) ?? { why: 'PLAN', inspectionId: null })
  const wentPast = new Set(waits.filter((order) => order.past > 0).map((order) => order.workOrderId))
  const rest = ids.filter((id) => wentPast.has(id) || checks.get(id)?.why === 'PASSED_CHECK')
  for (const row of rest.length === 0 ? [] : await unreleasedBasketsOf(db, rest)) if (row.past || row.check.why === 'PASSED_CHECK') out.set(row.bundleId, row.check)
  return out
}
