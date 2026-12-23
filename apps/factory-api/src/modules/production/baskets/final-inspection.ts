import type { OrderCheck } from '@nexus/factory-domain/quality/release/final-waits'
import { waitForInspection } from '../../quality/final/waits-inspection'
import type { Reader } from '../scans/store'

/**
 * The baskets of these work orders that are checked with a final inspection on its own page and are not through it, each with that check: the ones that
 * WAIT for it (at the quality step, past it unchecked, or carried past it by hand), and the ones whose inspection passed and whose release is still to
 * come. The one question is quality/final/waits-inspection; this only says it by basket, for a card, a list and a row on Today.
 */
export async function finalChecksOf(db: Reader, workOrderIds: Iterable<string>): Promise<Map<string, OrderCheck>> {
  const out = new Map<string, OrderCheck>()
  for (const order of await waitForInspection(db, [...new Set(workOrderIds)])) {
    // Another basket of the order passed: this one waits for an inspection that nobody opened yet.
    const waits: OrderCheck = order.check.why === 'PASSED_CHECK' ? { why: 'PLAN', inspectionId: null } : order.check
    for (const basket of [...order.baskets, ...order.gone, ...order.carried]) out.set(basket.bundleId, waits)
    for (const basket of order.toRelease) out.set(basket.bundleId, { why: 'PASSED_CHECK', inspectionId: basket.inspectionId })
  }
  return out
}
