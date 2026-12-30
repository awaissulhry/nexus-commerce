import { OTHER_RUNNING } from '@nexus/factory-domain/production/terminal/rules'
import type { CommandCaller } from '../../../core/command'
import { prefetchTrack } from '../history/track'
import { startOperationFor, type TimingInput } from '../terminal/timing'
import { handEntry, type HandEntryInput } from './entry'

/**
 * S5 N25 (owner round 2026-12-17; session-5 plan.md § 2 N25 "Start for = a NEW twin POST /production/on-behalf/start: the same reason
 * tiles, the same worker notice check, the leader as who entered it"; research-parts/1-leader-phone.md § 2 #5) — the team leader (or the
 * office) starts a basket for a person who could not scan, with no scan:
 *
 *   ./entry.ts   the station, the person, their notice, the reason and the own team, as a Done for
 *   the START    terminal/timing.ts startOperationFor: today's START with every rule of it, judged for that person (their other running
 *                work is paused first with a reason, their qualification, their off-standard block ends); the row names them, the
 *                leader is createdById, the reason starts with the mark. A basket someone else has open is not started for a third person:
 *                give it first (the give pauses it for them).
 *   the history  STARTED_FOR, in the START's own transaction
 *
 * Online and from the offline queue (production.scan.onBehalfStart), keyed `<device>.<clientScanId>` as a START. From the queue nobody
 * can be asked, so the entry's own reason also pauses their other running work first (as ./entry.ts does for the own-team warnings).
 */

export interface StartForInput extends HandEntryInput {
  readonly workOrderOperationId?: string | undefined
  readonly kindReason?: string | undefined
  readonly occurredAt?: string | undefined
}

export async function startFor(caller: CommandCaller, input: StartForInput, options: { readonly queued?: boolean | undefined; /** From the queue: when it was pressed, by the server's clock (../scans/worked-at). */ readonly workedAt?: Date | null | undefined } = {}) {
  const entry = await handEntry(caller, input, options)
  // What the history's row needs that the floor role cannot read, read before the command opens (none in the office).
  const track = entry.basket ? await prefetchTrack(caller, { workOrderIds: [entry.basket.workOrderId], bundleIds: [entry.basket.id] }) : undefined
  const override = options.queued ? { codes: [...new Set([...(entry.override?.codes ?? []), OTHER_RUNNING])], reason: entry.override?.reason ?? entry.onBehalf.reason } : entry.override
  const start: TimingInput = {
    clientScanId: input.clientScanId,
    ...(input.code !== undefined ? { code: input.code } : {}),
    ...(input.bundleId !== undefined ? { bundleId: input.bundleId } : {}),
    ...(input.workOrderOperationId !== undefined ? { workOrderOperationId: input.workOrderOperationId } : {}),
    ...(input.kindReason !== undefined ? { kindReason: input.kindReason } : {}),
    ...(input.occurredAt !== undefined ? { occurredAt: input.occurredAt } : {}),
    ...(override ? { override } : {}),
    workedAt: options.workedAt,
  }
  return startOperationFor(caller, start, { ...entry.onBehalf, checks: entry.checks, track }, entry.officeSiteId ? { officeSiteId: entry.officeSiteId } : {})
}
