import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { NO_TAKE_OVER, TAKE_OVER_REASON, takeOverClientId, type Stretch, type TakeOverFacts } from '@nexus/factory-domain/production/terminal/rules'
import type { CommandCaller, CommandTools } from '../../../core/command'
import { actorOf, type FloorContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { basketTeamOf, basketTeamsOf, orderFactsOf } from '../baskets/store'
import { basketPlacesOf } from '../baskets/board-store'
import { leaderTeam } from '../baskets/team'
import type { BundleRow } from '../bundles/store'
import { giveDaysOf, givenToday } from '../dispatch/gives'
import { systemView } from '../scans/access'
import type { Reader, ScanHeader } from '../scans/store'
import { readRow, type TimingScanRow } from './store'

/**
 * owr-s5-41 (full list plan row 5, the Owner's yes of 2026-12-02; design walk 6, look W-6 `otherpaused`; P/fplus.js:137 floorDock,
 * P/core.js:573 start()) — a team leader takes over a basket another worker PAUSED. The command is the START's own (./timing.ts
 * timeOperation, `production.startOperation`, keyed `<device>.<clientScanId>`): its leader branch (factory-domain production/terminal/
 * rules takeOverOf) adds, inside the START's ONE transaction and before the START row:
 *   close    the paused worker's open stretch closes at the take over's moment: a HAND_BACK naming its OWN worker (the timing trigger's
 *            "same worker": the time stays theirs), no pieces, the words TAKE_OVER_REASON, the leader as the one who entered it
 *            (createdById) on the leader's device, its client id takeOverClientId(<the START's id>). OperationScan is append-only:
 *            nothing is deleted or changed; the paused worker's pieces so far stay theirs (none move). Pay: a HAND_BACK is time, never
 *            pieces (people/earnings pays REPORT, CORRECTION, PARTIAL); the labour minutes keep every closed stretch
 *            (factory-domain people/efficiency timedReportOf): the paused worker's minutes end at the pause, their stretch at the take over
 *   open     the leader's START (the START's own row, as before)
 *   audit    ONE row, TAKE_OVER_ACTION on the START, naming both (the paused worker and the leader), the basket, the step and the row
 *            it closed (in the place of the START's own audit row)
 *   events   production.operation_timed for the HAND_BACK, then for the START (every timing row is announced, as redo-close.ts does;
 *            ids and the kind only, never a person)
 * The facts the rule needs (the leader's team, the basket's team) are read here first, through the tenant's system view (the floor role
 * reads no team, no order), as the basket read and help-take read them; the rows, the state and every other START check are read again
 * and judged inside the command, under the scans' locks.
 * owr-s5-ov-c3 (BLOCKS.md C20): ANY team leader of the site, on PAUSED or RUNNING work — another team's basket (TAKE_OVER_OTHER_TEAM) and
 * running work (TAKE_OVER_RUNNING: the same one HAND_BACK closes it, "pause for them + take over") are the override kit's warnings,
 * passed with a reason in the START (./timing.ts); another team's RESTRICTED basket stays refused (`restrictedToThem`).
 */

/** The audit action of a take over (one row, on the leader's START). */
export const TAKE_OVER_ACTION = 'production.takeOverOperation'

const FLOOR_LEAD = 'floor.lead'

/**
 * What the rule asks (factory-domain TakeOverFacts): the caller's team leader right at the work order's site; then the team they lead
 * today at the device's site (./baskets/team.ts leaderTeam) and the basket's team (its order's open team rows: baskets/store
 * basketTeamOf, the basket read's rule). Not a team leader: no read at all.
 * owr-s5-ov-c3 (C20 KEEP, main 12-04): `restrictedToThem` — the order is restricted on the floor (need to know) and the leader is outside
 * it: they lead none of the basket's teams (basketTeamsOf) and were not given it (a dispatch assignment naming it, the basket read's
 * `given`). Such a basket is never taken over by another team's leader, not even with a reason.
 */
export async function takeOverFactsOf(caller: CommandCaller, context: FloorContext, input: { readonly bundle: Pick<BundleRow, 'id' | 'workOrderSizeId'>; readonly workOrder: Pick<ScanHeader, 'id' | 'companyId' | 'siteId'> }): Promise<TakeOverFacts> {
  if (!can(actorOf(context), FLOOR_LEAD, { companyId: input.workOrder.companyId, siteId: input.workOrder.siteId })) return NO_TAKE_OVER
  return systemView(caller).withClient(async (db: Reader) => {
    const team = await leaderTeam(db, context, serverClock.now())
    const order = await orderFactsOf(db, { workOrderId: input.workOrder.id, workOrderSizeId: input.bundle.workOrderSizeId })
    const inNeed = async () =>
      (team !== null && basketTeamsOf(order.teams, input.bundle.id).includes(team.id)) ||
      // S5 N25: given to them today (dispatch/gives.ts), never a give of another day.
      (await givenToday(db, { siteId: input.workOrder.siteId, workerId: context.actorId, bundleId: input.bundle.id, workOrderId: input.workOrder.id, operationId: (await basketPlacesOf(db, [input.bundle.id])).get(input.bundle.id)?.operationId ?? null, days: await giveDaysOf(db, input.workOrder.siteId, serverClock.now()) }))
    return { lead: true, leaderTeamId: team?.id ?? null, basketTeamId: basketTeamOf(order.teams, input.bundle.id), restrictedToThem: order.floorRestricted && !(await inNeed()) }
  })
}

/** The paused stretch's closing HAND_BACK (see the file's head), inside the START's command; answers the row written. */
export async function closeForTakeOver(
  tools: CommandTools,
  input: {
    readonly workOrder: Pick<ScanHeader, 'id' | 'siteId'>
    readonly bundleId: string
    readonly operationId: string
    /** The stretch taken over (another worker's, PAUSED) and the station its last row names. */
    readonly taken: Stretch
    readonly stationId: string | null
    /** The closing row's id (made BEFORE the START's, so it sorts first at the same server time) and the START's id. */
    readonly closeId: string
    readonly startId: string
    /** The leader and the device the START comes from; the tablet's time of the START (offline), or null. */
    readonly leadId: string
    readonly deviceId: string
    readonly deviceTime: Date | null
  },
): Promise<TimingScanRow> {
  await tools.tx.operationScan.create({
    data: {
      id: input.closeId,
      siteId: input.workOrder.siteId,
      workOrderId: input.workOrder.id,
      workOrderOperationId: input.operationId,
      bundleId: input.bundleId,
      kind: 'HAND_BACK',
      goodQuantity: 0,
      scrapQuantity: 0,
      reworkQuantity: 0,
      pauseReasonCode: null,
      reason: TAKE_OVER_REASON,
      workerId: input.taken.workerId,
      stationId: input.stationId,
      deviceId: input.deviceId,
      clientScanId: takeOverClientId(input.startId),
      deviceTime: input.deviceTime,
      serverTime: tools.now,
      createdById: input.leadId,
    },
    select: { id: true },
  })
  return (await readRow(tools.tx, input.closeId))!
}

/**
 * The take over's ONE audit row's facts: both people, the basket, the step, the row it closed and when the paused work stopped.
 * owr-s5-ov-c3 (C20): `wasRunning` — the work ran when it was taken over ("pause for them + take over"; no pause: pausedAt null).
 */
export function takeOverAudit(input: { readonly taken: Stretch; readonly closed: TimingScanRow; readonly leadId: string }) {
  const running = input.taken.open === 'RUNNING'
  const pause = running ? null : (input.taken.pauses.at(-1) ?? null)
  return {
    pausedWorkerId: input.taken.workerId,
    leadWorkerId: input.leadId,
    closedScanId: input.closed.id,
    pausedAt: pause ? toUtcIso(pause.at) : null,
    pauseReasonCode: pause?.code ?? null,
    closedAt: toUtcIso(input.closed.serverTime),
    wasRunning: running,
  }
}
