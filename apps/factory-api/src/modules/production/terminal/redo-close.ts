import { newId } from '@nexus/factory-domain/core/ids'
import { openStretchOf, stretchesOf } from '@nexus/factory-domain/production/terminal/rules'
import type { CommandTools } from '../../../core/command'
import type { ScanHeader } from '../scans/store'
import { hasAcknowledgedNotice, scanSubjectFor } from '../settings/subject'
import { timedEvent } from './timed-event'
import { readOperationRows, readRow } from './store'

/** The words a closing HAND_BACK keeps (the office reads them in the timing history). */
export const REDO_CLOSE_REASON = 'Done after Work again: the basket moved on.'

/** The closing row's client scan id: from the second Done's move group (a fresh id, so it is unique on its device). */
export const redoCloseClientId = (groupId: string): string => `redo-close:${groupId}`

/**
 * owr-s5-13 (look row W-93; the Owner's yes of 2026-11-30: "The worker taps Start, then Done … The redo round adds no pay and no cost")
 * — the open stretch of a step closed by its second Done (baskets/second-done.ts). After "Work again" the step may start again (the
 * terminal's START, …_production_redo_start_guards), but its Done writes no second REPORT (the one-report rule stays): it is the second
 * Done, a FORWARD move. A REPORT would have closed the running stretch; here a HAND_BACK closes it, so the person is not left "running"
 * (the next Start elsewhere would be refused, OTHER_RUNNING).
 *
 * The HAND_BACK names the stretch's own subject, as the database asks (the same worker, or the same station: its last row's) — the
 * work stays theirs — with the device and the person who pressed Done as who entered it (where the site names workers). It carries no
 * pieces. No pay: people/earnings pays a REPORT, a CORRECTION or a PARTIAL only (jobs.ts; factory_earnings_entry_check refuses the
 * rest). No cost: costing/actual books LABOUR from a REPORT's or a CORRECTION's good garments only. Labour records (production/labour,
 * people/efficiency) start from a REPORT. Announced as every timing row (production.operation_timed: ids and the kind, never a person).
 *
 * Nothing open: nothing written (null). A worker who has not acknowledged a notice published since they started is not named on a new
 * row by the database (Statuto art. 4 c.3): their stretch is left open, as the clock-out leaves it (./clock-out.ts); the Done still
 * moves the basket on.
 */
export async function closeRedoStretch(
  tools: CommandTools,
  input: {
    readonly workOrder: ScanHeader
    readonly bundleId: string
    readonly operation: { readonly id: string; readonly seq: number }
    readonly groupId: string
    readonly by: { readonly workerId: string | null; readonly deviceId: string | null }
    readonly deviceTime: Date | null
  },
): Promise<string | null> {
  const { tx } = tools
  const rows = await readOperationRows(tx, input.bundleId, input.operation.id)
  const open = openStretchOf(stretchesOf(rows))
  const last = rows.at(-1)
  if (!open || !last) return null
  const stationSite = (await scanSubjectFor(tx, input.workOrder.siteId)) === 'STATION'
  const workerId = stationSite ? null : open.workerId
  if (!stationSite && (workerId === null || !(await hasAcknowledgedNotice(tx, input.workOrder.siteId, workerId)))) return null
  const id = newId()
  await tx.operationScan.create({
    data: {
      id,
      siteId: input.workOrder.siteId,
      workOrderId: input.workOrder.id,
      workOrderOperationId: input.operation.id,
      bundleId: input.bundleId,
      kind: 'HAND_BACK',
      goodQuantity: 0,
      scrapQuantity: 0,
      reworkQuantity: 0,
      reason: REDO_CLOSE_REASON,
      workerId,
      stationId: last.stationId,
      deviceId: input.by.deviceId,
      clientScanId: redoCloseClientId(input.groupId),
      deviceTime: input.deviceTime,
      serverTime: tools.now,
      createdById: stationSite ? null : input.by.workerId,
    },
    select: { id: true },
  })
  const row = (await readRow(tx, id))!
  tools.audit({
    action: 'production.handBackOperation',
    recordType: 'OperationScan',
    recordId: id,
    companyId: input.workOrder.companyId,
    siteId: input.workOrder.siteId,
    after: { workOrderId: input.workOrder.id, bundleId: input.bundleId, operationId: input.operation.id, operationSeq: input.operation.seq, kind: 'HAND_BACK', redoClose: true, moveGroupId: input.groupId, workerId: row.workerId, stationId: row.stationId, clientScanId: row.clientScanId },
    reason: REDO_CLOSE_REASON,
  })
  tools.emit(timedEvent(input.workOrder, row, input.operation.seq, 0, input.by.deviceId ? 'FLOOR' : 'SYSTEM'))
  return id
}
