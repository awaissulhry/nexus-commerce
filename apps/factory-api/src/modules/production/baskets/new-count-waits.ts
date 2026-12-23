import { CAME_BACK_REASON, standingScans, type ScanFact } from '@nexus/factory-domain/production/scans/rules'
import { readCorrectionRequests, type CorrectionRequest } from '../scans/corrections-store'
import type { Reader } from '../scans/store'

/**
 * The new count of a basket that came back, while it waits for the team leader (scans/scans.ts writes the ask in the place of the second Done): the ONE
 * answer of its page, of every Done and of every move by hand. It waits until it is answered, whatever happened to the basket since; an ask for a count
 * that no longer stands (corrected meanwhile) waits for nothing.
 */
export async function newCountWaits(db: Reader, scans: readonly ScanFact[] | ReadonlyMap<string, ScanFact>): Promise<CorrectionRequest | null> {
  const standing = scans instanceof Map ? (scans as ReadonlyMap<string, ScanFact>) : standingScans(scans as readonly ScanFact[])
  const ids = [...standing.values()].map((scan) => scan.id)
  if (ids.length === 0) return null
  return (await readCorrectionRequests(db, { scanIds: ids, status: 'PENDING' })).filter((request) => request.reason === CAME_BACK_REASON).at(-1) ?? null
}
