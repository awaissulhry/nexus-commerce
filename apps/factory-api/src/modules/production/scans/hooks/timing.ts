import { newId } from '@nexus/factory-domain/core/ids'
import { stretchesOf, type TimingSubject } from '@nexus/factory-domain/production/terminal/rules'
import type { CommandTools } from '../../../../core/command'
import { stationBlock } from '../../../plant/checks'
import { runningBlockOf, runningStretchOf } from '../../offstandard/store'
import { hasAcknowledgedNotice } from '../../settings/subject'
import { timedEvent } from '../../terminal/timed-event'
import { employeesOf, readMembers, readOperationRows, readRow } from '../../terminal/store'
import { deviceStationOf, type ScanHeader } from '../store'

/**
 * B-W2b-40 hook of the scans' report (modules/production/terminal; MES-094 team operation, Owner answer F3): what
 * scans.ts calls, in one named line after the REPORT row, inside the report's command.
 *
 * Finishing stays ONE tap: the REPORT needs no START and the database ends a running stretch with it. When the REPORT
 * closed a stretch of its own subject that ran as a team (its last START or RESUME named members), the REPORT names the
 * same team (OperationScanMember, each with their employee) — those of them who still have the worker notice in force
 * acknowledged; nobody else is named, and nothing here ever refuses the report.
 */
export async function timingAfterReportInCommand(tools: CommandTools, report: { readonly scanId: string; readonly siteId: string; readonly bundleId: string; readonly workOrderOperationId: string; readonly subject: TimingSubject; readonly createdById: string | null }): Promise<void> {
  if (report.subject.workerId === null) return
  const rows = await readOperationRows(tools.tx, report.bundleId, report.workOrderOperationId)
  if (!rows.some((row) => row.kind === 'START')) return
  const members = await readMembers(tools.tx, rows.filter((row) => row.kind === 'START' || row.kind === 'RESUME').map((row) => row.id))
  const closed = stretchesOf(rows, members).find((stretch) => stretch.closedBy?.scanId === report.scanId)
  if (!closed || closed.workerId !== report.subject.workerId) return
  const team = members.get(closed.runs.at(-1)?.openedBy ?? '') ?? []
  if (team.length < 2) return
  const named: string[] = []
  for (const workerId of team) if (await hasAcknowledgedNotice(tools.tx, report.siteId, workerId)) named.push(workerId)
  if (named.length < 2) return
  const employees = await employeesOf(tools.tx, named)
  await tools.tx.operationScanMember.createMany({ data: named.map((workerId) => ({ id: newId(), siteId: report.siteId, scanId: report.scanId, workerId, employeeId: employees.get(workerId) ?? null, createdById: report.createdById })) })
}

/** The rows that leave a stretch open behind them (the database's rule: the latest row of a bundle at an operation decides). */
const OPEN_KINDS: readonly string[] = ['START', 'RESUME', 'PAUSE']

/** The audit's reason on the work given back by an undo. */
export const UNDO_WORK_BACK = 'Undo of a Done: the work is back as it was.'

/** What the undo of a REPORT gives back: the work as it was (running or paused), or nothing (the report closed no work, or it may not). */
export type WorkBack = 'RUNNING' | 'PAUSED' | null

/**
 * owr-s5-16 (look W-14; design core.js remember/undoLast, walk 14 "On the home screen press Undo: it is back") — after the UNDO row of
 * a REPORT, inside the undo's command: the work the report closed comes back as it was. The database's rule stays the last word (the
 * …_floor_work_w2b_guards timing trigger reads the latest row of the bundle at the operation; nothing here changes it): the open state
 * the REPORT met is the row just before it — a START or RESUME (running) or a PAUSE (paused, with its code and note). Then ONE new START
 * of the same subject (the worker where the site names workers, else the station; its team when the last run was a team's, those who
 * still have the notice acknowledged), and for a paused one a PAUSE right after it, both on this device and at the undo's moment: the
 * stretch the REPORT closed keeps its minutes (efficiency's timedReportOf adds every closed stretch of the bundle at the operation), the
 * new one counts from the undo. A one-tap REPORT (F3, nothing open before it) gives nothing back: the basket waits as it did.
 * Nothing here ever refuses the undo: what a START could not do leaves the basket waiting — the subject's off-standard block running
 * (the trigger, MES-156), another bundle of theirs running (one job at a time), the station's machines not to be used.
 */
export async function timingAfterUndoInCommand(
  tools: CommandTools,
  undo: {
    readonly undoId: string
    readonly reportId: string
    readonly tenantId: string
    readonly workOrder: Pick<ScanHeader, 'id' | 'number' | 'companyId' | 'siteId'>
    readonly bundleId: string
    readonly workOrderOperationId: string
    readonly operationSeq: number
    /** null: the office took its Done for back (S5 N25). */
    readonly deviceId: string | null
    readonly actorId: string
    readonly postedBy: 'FLOOR' | 'OFFICE'
  },
): Promise<WorkBack> {
  const { tx } = tools
  const siteId = undo.workOrder.siteId
  const rows = await readOperationRows(tx, undo.bundleId, undo.workOrderOperationId)
  const at = rows.findIndex((row) => row.id === undo.reportId)
  const before = at > 0 ? rows[at - 1]! : null
  if (!before || !OPEN_KINDS.includes(before.kind) || rows.at(-1)?.id !== undo.undoId) return null
  const back: Exclude<WorkBack, null> = before.kind === 'PAUSE' ? 'PAUSED' : 'RUNNING'
  const subject: TimingSubject = { workerId: before.workerId, stationId: before.stationId }
  if (subject.workerId && !(await hasAcknowledgedNotice(tx, siteId, subject.workerId))) return null
  if (await runningBlockOf(tx, siteId, subject)) return null
  if (back === 'RUNNING' && ((await runningStretchOf(tx, undo.tenantId, siteId, subject)) || (await stationBlock(tx, subject.stationId, undo.deviceId === null ? null : await deviceStationOf(tx, undo.deviceId))))) return null
  const opened = rows.slice(0, at).filter((row) => row.kind === 'START' || row.kind === 'RESUME')
  const members = await readMembers(tx, opened.map((row) => row.id))
  const closed = stretchesOf(rows.slice(0, at + 1), members).find((stretch) => stretch.closedBy?.scanId === undo.reportId)
  if (!closed) return null
  const team: string[] = []
  for (const workerId of members.get(closed.runs.at(-1)?.openedBy ?? '') ?? []) if (await hasAcknowledgedNotice(tx, siteId, workerId)) team.push(workerId)
  const named = subject.workerId && team.length >= 2 ? team : []
  const createdById = subject.workerId ? undo.actorId : null
  const write = async (kind: 'START' | 'PAUSE') => {
    const id = newId()
    await tx.operationScan.create({
      data: {
        id,
        siteId,
        workOrderId: undo.workOrder.id,
        workOrderOperationId: undo.workOrderOperationId,
        bundleId: undo.bundleId,
        kind,
        goodQuantity: 0,
        pauseReasonCode: kind === 'PAUSE' ? before.pauseReasonCode : null,
        reason: kind === 'PAUSE' ? before.reason : null,
        workerId: subject.workerId,
        stationId: subject.stationId,
        deviceId: undo.deviceId,
        // One per undo and kind (the device's unique client scan id); the undo's own id names it.
        clientScanId: `undo-${kind.toLowerCase()}:${undo.undoId}`,
        deviceTime: null,
        serverTime: tools.now,
        createdById,
      },
      select: { id: true },
    })
    if (kind === 'START' && named.length > 0) {
      const employees = await employeesOf(tx, named)
      await tx.operationScanMember.createMany({ data: named.map((workerId) => ({ id: newId(), siteId, scanId: id, workerId, employeeId: employees.get(workerId) ?? null, createdById })) })
    }
    const row = (await readRow(tx, id))!
    tools.audit({
      action: kind === 'START' ? 'production.startOperation' : 'production.pauseOperation',
      recordType: 'OperationScan',
      recordId: id,
      companyId: undo.workOrder.companyId,
      siteId,
      after: { workOrderId: undo.workOrder.id, bundleId: undo.bundleId, operationId: undo.workOrderOperationId, operationSeq: undo.operationSeq, kind, pauseReasonCode: row.pauseReasonCode, pieces: 0, team: kind === 'START' ? named.length : 0, workerId: row.workerId, stationId: row.stationId, clientScanId: row.clientScanId, undoId: undo.undoId },
      reason: UNDO_WORK_BACK,
    })
    tools.emit(timedEvent(undo.workOrder, row, undo.operationSeq, kind === 'START' ? named.length : 0, undo.postedBy))
  }
  await write('START')
  if (back === 'PAUSED') await write('PAUSE')
  return back
}
