import { givenRowsOf } from '@nexus/factory-domain/production/dispatch/hand'
import type { BasketFact } from '../baskets/board-store'
import { giveDaysOf, givesToday } from '../dispatch/gives'
import type { AssignmentRow } from '../dispatch/store'
import type { Reader } from '../scans/store'
import { scanSubjectFor } from '../settings/subject'

/**
 * Who has which basket today, for the office's pages that say "nobody has it" (Production › Now, the Baskets board): the give of today each
 * basket is out on, and the sites whose floor records name workers — only there can a person have a basket at all. Facts only: whether a
 * name may be shown is the caller's to ask (people/privacy/worker-gate).
 */
export interface HandsNow {
  /** The sites where a basket is given to a person (their floor records name workers). */
  readonly naming: ReadonlySet<string>
  /** Today's gives of each naming site. */
  readonly gives: readonly AssignmentRow[]
  /** The give each basket is out on today (bundle id → its row). */
  readonly givenOf: ReadonlyMap<string, AssignmentRow>
}

type Placed = Pick<BasketFact, 'bundleId' | 'workOrderId' | 'operationId' | 'ready' | 'siteId'>

export async function handsNow(db: Reader, siteIds: readonly string[], facts: readonly Placed[], now: Date): Promise<HandsNow> {
  const naming = new Set<string>()
  const gives: AssignmentRow[] = []
  const givenOf = new Map<string, AssignmentRow>()
  for (const siteId of new Set(siteIds)) {
    if ((await scanSubjectFor(db, siteId)) !== 'WORKER') continue
    naming.add(siteId)
    const rows = await givesToday(db, siteId, await giveDaysOf(db, siteId, now))
    gives.push(...rows)
    const placed = facts.filter((fact) => fact.siteId === siteId).map((fact) => ({ bundleId: fact.bundleId, workOrderId: fact.workOrderId, operationId: fact.ready ? null : fact.operationId }))
    for (const [bundleId, row] of givenRowsOf(rows, placed)) givenOf.set(bundleId, row)
  }
  return { naming, gives, givenOf }
}
