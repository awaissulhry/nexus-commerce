import { serverClock } from '../../../core/time'
import { businessDate } from '@nexus/factory-domain/core/time'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { OverrideNeededError, type CheckResult } from '@nexus/factory-domain/core/overrides'
import { beforeRelease, blockingCodes } from '@nexus/factory-domain/production/work-orders/bulk'
import type { WorkOrderStatus } from '@nexus/factory-domain/production/work-orders/machine'
import { WORKORDERS_RELEASE, WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import type { ReleaseCheckCode } from '@nexus/factory-domain/production/work-orders/release'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { mayOn, officeContextOf } from './access'
import { checklistOf, readBasics, readReleaseFacts } from './facts'
import { orderQuestions, ReleaseBlockedError, releaseRightsOf, releaseWorkOrder } from './release'
import { releaseOverrides } from '@nexus/factory-domain/production/work-orders/release-overrides'
import { newPlanCache } from './release/blockers'
import { workOrderWhere } from './scope'
import { HEADER } from './store'
import { lookAtDesignsOf } from '../print-start/page-counts'

/**
 * The bulk release's rows (B-W2b-51; MES-017; design wo-grid selection row "'Release 4 work orders' (W2b,
 * ReviewChangesModal with per-row blockers)"): what the list frame's bulk target `production.work-orders.release`
 * (apps/factory-api platform/views/bulk/targets/work-order-release.ts) reads and writes.
 *
 *   read    the asked work orders the caller may see (workorders.view over their companies, sites and customers: B-PR-03; another
 *           customer's is not among them, so the frame answers it as not found), each one before
 *           its release that the caller may release checked with THE release check (./facts checklistOf, the record's
 *           and the release command's one answer; a site's plan read once for all its drafts), keeping the codes of the
 *           checks that block it.
 *   write   one row through the module's own release (./release releaseWorkOrder: its version check, the site's release
 *           lock, the check again under it, the frozen spec, the batch number, its audit row and workorder.released);
 *           a check that holds it then throws ReleaseBlockedError with the codes.
 */

export interface ReleaseRow {
  readonly id: string
  readonly number: string
  readonly status: WorkOrderStatus
  readonly heldFromStatus: WorkOrderStatus | null
  readonly version: number
  readonly companyId: string
  readonly siteId: string
  /** B-PR-03: its one customer (null: a sample of no customer, or mixed customers made before the rule). */
  readonly partyId: string | null
  /** The codes of the release checks that block it now (empty: releasable, or not before its release). */
  readonly blocking: readonly ReleaseCheckCode[]
  /**
   * What its orders ask before any work starts, in words (./release orderQuestions: a wish of the customer that nobody settled, their yes to the
   * first piece, a check of the certificate): each waits for this person's words, so the row is held and never "will be released".
   */
  readonly asks: readonly CheckResult[]
  /** owr-ov-b2 (BLOCKS B19): every stop that holds it is one this person passes with a reason (the record's "Release as is…"). */
  readonly passable?: boolean
}

/** The rows of a bulk release, as the caller may see them now. */
export async function releaseRowsFor(caller: CommandCaller, ids: readonly string[]): Promise<ReleaseRow[]> {
  const context = officeContextOf(caller)
  const wanted = ids.filter(isUuid)
  if (wanted.length === 0) return []
  await lookAtDesignsOf(caller, wanted)
  return caller.withClient(async (client) => {
    const rows = await client.workOrder.findMany({
      where: { AND: [workOrderWhere(actorOf(context), WORKORDERS_VIEW), { id: { in: wanted } }] },
      select: HEADER,
    })
    const plans = newPlanCache()
    const now = serverClock.now()
    const out: ReleaseRow[] = []
    for (const row of rows) {
      let blocking: ReleaseCheckCode[] = []
      let passable = false
      let asks: readonly CheckResult[] = []
      if (beforeRelease(row) && mayOn(context, WORKORDERS_RELEASE, row)) {
        const facts = await readReleaseFacts(client, await readBasics(client, row), now, plans)
        const checklist = checklistOf(facts, null)
        if (row.kind !== 'REPAIR') asks = (await orderQuestions(client, context, facts.cells.flatMap((cell) => (cell.salesOrderLineId ? [cell.salesOrderLineId] : [])), facts.cells.map((cell) => cell.id), businessDate(now, facts.site.timezone))).checks
        blocking = blockingCodes(checklist.checks)
        // owr-ov-b2 (BLOCKS B19): held only by stops this person passes with a reason (a short material has its own: not passable here).
        const sorted = releaseOverrides(checklist, releaseRightsOf(context, row.companyId))
        passable = blocking.length + asks.length > 0 && sorted.hard.length === 0 && (sorted.warnings.length > 0 || (blocking.length === 0 && asks.length > 0))
      }
      out.push({ id: row.id, number: row.number, status: row.status, heldFromStatus: row.heldFromStatus, version: row.version, companyId: row.companyId, siteId: row.siteId, partyId: row.partyId, blocking, asks, passable })
    }
    return out
  })
}

/** One row released through the module's own command (its ReleaseBlockedError says what holds it). */
export async function releaseRow(caller: CommandCaller, row: ReleaseRow, version: number, idempotencyKey: string | undefined): Promise<ReleaseRow> {
  try {
    const { workOrder } = await releaseWorkOrder(caller, row.id, { version }, idempotencyKey)
    return { ...row, status: workOrder.status, heldFromStatus: null, version: workOrder.version, blocking: [], asks: [] }
  } catch (error) {
    // owr-ov-b1: a row held only by stops a person passes with a reason (the override kit) stays held in bulk, as before: a bulk
    // release gives no reason — its screen offers the record's "Release as is…" per row (BLOCKS B19, `passable`).
    if (error instanceof OverrideNeededError) throw new ReleaseBlockedError(error.message, error.issues ?? [], [...row.blocking])
    throw error
  }
}
