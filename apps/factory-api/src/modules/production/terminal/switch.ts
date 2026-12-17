import { newId } from '@nexus/factory-domain/core/ids'
import { NO_REASON_PAUSE } from '@nexus/factory-domain/production/events'
import { openStretchOf, sameSubject, stretchesOf, switchClientId, type TimingSubject } from '@nexus/factory-domain/production/terminal/rules'
import type { CommandTools } from '../../../core/command'
import { lockBundleScans, readHeader, readOperations, scanWorkOrderLock } from '../scans/store'
import { readOperationRows, readRow, type TimingScanRow } from './store'
import { timedEvent } from './timed-event'

/**
 * owr-s5-ov-c3 (BLOCKS.md C22; the Owner 12-04: a business stop is a warning a person passes with a reason; P/core.js:573 start() never
 * refuses) — "B-1 runs: pause it and start this?". One bundle at a time stays the rule; passing it with a reason (the override kit's
 * OTHER_RUNNING on a START or RESUME, BUNDLE_RUNNING on an off-standard tile) PAUSES the subject's running work first, inside the act's
 * own command and before its row:
 *   locks   the running bundle's work order scan lock (shared), then its scan lock — the scans' order (as clock-out.ts); the act's own
 *           bundle is locked already (the database detects a cycle, which needs the same subject on two tablets at once)
 *   row     the subject's OWN PAUSE (the timing trigger's "same worker or station": its worker, else its station; no other worker is
 *           named), code NO_REASON_PAUSE with the note what it paused for, on the act's device, its client id from the act
 *   record  its audit row production.pauseOperation (`switchedTo`; the kit adds `overridden` to every row of the act) and the event
 *           production.operation_timed (ids and the kind, never a person)
 * Re-read under the locks: work no longer running for the subject (paused, closed meanwhile) is left alone; answers the PAUSE written.
 */
export async function pauseForSwitch(
  tools: CommandTools,
  input: {
    readonly tenantId: string
    readonly subject: TimingSubject
    /** The running work (openWorkOf's entry, or the off-standard's running stretch). */
    readonly running: { readonly workOrderId: string; readonly bundleId: string; readonly workOrderOperationId: string }
    /** What it pauses for: the note on the PAUSE ("Paused to start B-2 at Op 30.") and the audit's `switchedTo`. */
    readonly note: string
    readonly switchedTo: Readonly<Record<string, string | null>>
    /** The act's own id (its row's or block's): the PAUSE's client id. */
    readonly actId: string
    readonly actorId: string
    /** null: the office's Start for a person (S5 N25). */
    readonly deviceId: string | null
    readonly deviceTime: Date | null
  },
): Promise<TimingScanRow | null> {
  const { tx } = tools
  await scanWorkOrderLock(tx, input.tenantId, input.running.workOrderId)
  const header = await readHeader(tx, input.running.workOrderId)
  if (!header) return null
  await lockBundleScans(tx, input.tenantId, header.siteId, input.running.bundleId)
  const rows = await readOperationRows(tx, input.running.bundleId, input.running.workOrderOperationId)
  const open = openStretchOf(stretchesOf(rows))
  const last = rows.at(-1)
  if (!open || open.open !== 'RUNNING' || !sameSubject(open, input.subject) || !last) return null
  const id = newId()
  await tx.operationScan.create({
    data: {
      id,
      siteId: header.siteId,
      workOrderId: header.id,
      workOrderOperationId: input.running.workOrderOperationId,
      bundleId: input.running.bundleId,
      kind: 'PAUSE',
      pauseReasonCode: NO_REASON_PAUSE,
      reason: input.note,
      workerId: open.workerId,
      stationId: last.stationId,
      deviceId: input.deviceId,
      clientScanId: switchClientId(input.actId),
      deviceTime: input.deviceTime,
      serverTime: tools.now,
      createdById: open.workerId ? input.actorId : null,
    },
    select: { id: true },
  })
  const row = (await readRow(tx, id))!
  const operation = (await readOperations(tx, header.id)).find((candidate) => candidate.id === input.running.workOrderOperationId)
  tools.audit({
    action: 'production.pauseOperation',
    recordType: 'OperationScan',
    recordId: id,
    companyId: header.companyId,
    siteId: header.siteId,
    after: { workOrderId: header.id, bundleId: input.running.bundleId, operationId: input.running.workOrderOperationId, operationSeq: operation?.seq ?? 0, kind: 'PAUSE', pauseReasonCode: NO_REASON_PAUSE, workerId: row.workerId, stationId: row.stationId, clientScanId: row.clientScanId, switchedTo: { ...input.switchedTo } },
    reason: input.note,
  })
  tools.emit(timedEvent(header, row, operation?.seq ?? 0, 0, input.deviceId ? 'FLOOR' : 'OFFICE'))
  return row
}
