import type { OrderCheck } from '@nexus/factory-domain/quality/release/final-waits'
import { waitForInspection } from '../../quality/final/waits-inspection'
import type { Reader } from '../scans/store'

/** The baskets of these work orders that wait for the final inspection of their order (quality/final/waits-inspection), each with that check. */
export async function finalChecksOf(db: Reader, workOrderIds: Iterable<string>): Promise<Map<string, OrderCheck>> {
  const waits = await waitForInspection(db, [...new Set(workOrderIds)])
  return new Map([...waits.values()].flatMap(({ bundleIds, check }) => bundleIds.map((bundleId) => [bundleId, check] as const)))
}
