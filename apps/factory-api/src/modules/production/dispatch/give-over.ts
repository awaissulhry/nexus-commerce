import { inBoth, type CheckResult } from '@nexus/factory-domain/core/overrides'
import { newId } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { GIVE_OVER_REASON, giveOverClientId, HAND_REFUSALS } from '@nexus/factory-domain/production/dispatch/hand'
import { openStretchOf, stretchesOf, TAKE_OVER_RUNNING, type Stretch } from '@nexus/factory-domain/production/terminal/rules'
import type { CommandTools } from '../../../core/command'
import { lockBundleScans, readHeader, scanWorkOrderLock } from '../scans/store'
import { hasAcknowledgedNotice } from '../settings/subject'
import { readOperationRows, readRow } from '../terminal/store'
import { timedEvent } from '../terminal/timed-event'
import { refuse } from './access'

/**
 * S5 N25 — "Pause for ‹name› and give" (G3; session-5 plan.md § 2 N25 "Give to someone who is WORKING on it"; research-parts/
 * 1-leader-phone.md § 2 #14 and G3). Today a give of a basket someone else has OPEN at its step (running or paused) left their stretch
 * open, so the new person's Start was refused OPEN_BY_OTHER and the give window said nothing. Now the give closes that stretch first, IN
 * ITS OWN COMMAND, the take over's way (terminal/take-over.ts closeForTakeOver) without the leader's START:
 *   - a HAND_BACK naming the stretch's OWN worker (the timing trigger's "same worker": the time stays theirs, kept, never deleted), no
 *     pieces, the words GIVE_OVER_REASON, the one who gave it as who entered it (createdById), the floor's device (none in the office),
 *     its client id giveOverClientId(<its own id>); pay: a HAND_BACK is time, never pieces;
 *   - RUNNING work is the override kit's warning TAKE_OVER_RUNNING ("it runs: pause it for them and give it?"), passed with a reason
 *     with the give's other warnings in ONE go; PAUSED work closes with no reason (as the leader's own take over of paused work);
 *   - the worker must have acknowledged the notice in force (a new row names them): else refused in words (PAUSE_FOR_NOTICE);
 *   - ONE audit row per close (production.pauseForGive on the HAND_BACK, both people named) and production.operation_timed.
 * The scans' locks (the work order's shared lock, then each basket's) are taken before the rows are read, in the scans' order.
 */

/** The audit action of a close made by a give (one row per closed stretch). */
export const PAUSE_FOR_GIVE_ACTION = 'production.pauseForGive'

/** Someone else's open work on a basket of the give, at the give's step. */
export interface OpenOfOther {
  readonly bundleId: string
  readonly code: string
  readonly stretch: Stretch
  readonly stationId: string | null
}

/**
 * The give's baskets that someone other than `workerId` has open at the step (locked first). Their worker's notice is checked here.
 * A station's open work (a site of stations names no worker: no give reaches it) is left as it is.
 */
export async function openOfOthers(tools: Pick<CommandTools, 'tx' | 'context'>, input: { readonly tenantId: string; readonly siteId: string; readonly workOrderId: string; readonly operationId: string; readonly bundleIds: readonly string[]; readonly workerId: string }): Promise<OpenOfOther[]> {
  const { tx } = tools
  if (input.bundleIds.length === 0) return []
  await scanWorkOrderLock(tx, input.tenantId, input.workOrderId)
  const ids = [...new Set(input.bundleIds)].sort()
  for (const bundleId of ids) await lockBundleScans(tx, input.tenantId, input.siteId, bundleId)
  const codes = new Map((await tx.bundle.findMany({ where: { id: { in: ids } }, select: { id: true, code: true } })).map((row) => [row.id, row.code]))
  const out: OpenOfOther[] = []
  for (const bundleId of ids) {
    const rows = await readOperationRows(tx, bundleId, input.operationId)
    const open = openStretchOf(stretchesOf(rows))
    if (!open || open.workerId === null || open.workerId === input.workerId) continue
    if (!(await hasAcknowledgedNotice(tx, input.siteId, open.workerId))) refuse(HAND_REFUSALS.PAUSE_FOR_NOTICE)
    out.push({ bundleId, code: codes.get(bundleId) ?? '', stretch: open, stationId: rows.at(-1)?.stationId ?? open.stationId })
  }
  return out
}

/** The warnings of running work (one per basket, the kit's code TAKE_OVER_RUNNING); paused work needs none. */
export function giveOverChecks(open: readonly OpenOfOther[]): CheckResult[] {
  return open.filter((entry) => entry.stretch.open === 'RUNNING').map((entry) => ({ code: TAKE_OVER_RUNNING, ...inBoth(`Another person works on ${entry.code} now: it runs. Pause it for them and give it?`, `Adesso un’altra persona lavora su ${entry.code}: è in corso. Lo metti in pausa per lei e lo dai?`), overridable: true }))
}

/** Closes each open stretch (see the file's head), after the give's checks passed; answers the people whose work was closed, by basket. */
export async function closeForGive(
  tools: CommandTools,
  input: { readonly workOrderId: string; readonly operationId: string; readonly open: readonly OpenOfOther[]; readonly actorId: string; readonly deviceId: string | null; readonly givenTo: string },
): Promise<Map<string, string>> {
  const closed = new Map<string, string>()
  if (input.open.length === 0) return closed
  const { tx, now } = tools
  const workOrder = (await readHeader(tx, input.workOrderId))!
  const seq = (await tx.workOrderOperation.findUnique({ where: { id: input.operationId }, select: { seq: true } }))?.seq ?? 0
  const postedBy = tools.context.audience === 'floor' ? 'FLOOR' : 'OFFICE'
  for (const entry of input.open) {
    const id = newId()
    await tx.operationScan.create({
      data: {
        id,
        siteId: workOrder.siteId,
        workOrderId: workOrder.id,
        workOrderOperationId: input.operationId,
        bundleId: entry.bundleId,
        kind: 'HAND_BACK',
        goodQuantity: 0,
        scrapQuantity: 0,
        reworkQuantity: 0,
        pauseReasonCode: null,
        reason: GIVE_OVER_REASON,
        workerId: entry.stretch.workerId,
        stationId: entry.stationId,
        deviceId: input.deviceId,
        clientScanId: giveOverClientId(id),
        deviceTime: null,
        serverTime: now,
        createdById: input.actorId,
      },
      select: { id: true },
    })
    const row = (await readRow(tx, id))!
    const running = entry.stretch.open === 'RUNNING'
    const pause = running ? null : (entry.stretch.pauses.at(-1) ?? null)
    tools.audit({
      action: PAUSE_FOR_GIVE_ACTION,
      recordType: 'OperationScan',
      recordId: id,
      companyId: workOrder.companyId,
      siteId: workOrder.siteId,
      after: { workOrderId: workOrder.id, bundleId: entry.bundleId, operationId: input.operationId, closedWorkerId: entry.stretch.workerId, givenToWorkerId: input.givenTo, wasRunning: running, pausedAt: pause ? toUtcIso(pause.at) : null, closedAt: toUtcIso(now) },
      reason: GIVE_OVER_REASON,
    })
    tools.emit(timedEvent(workOrder, row, seq, 0, postedBy))
    closed.set(entry.bundleId, entry.stretch.workerId!)
  }
  return closed
}
