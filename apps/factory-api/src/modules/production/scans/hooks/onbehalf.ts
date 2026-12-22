import { DONE_UNDONE_REASON, type OnBehalfReasonCode } from '@nexus/factory-domain/production/onbehalf/rules'
import type { CommandTools } from '../../../../core/command'
import { trackActs, type TrackPrefetch } from '../../history/track'

/**
 * B-W2b-47 hook of the scans' report (modules/production/onbehalf; MES-099): what scans.ts calls, each in a named line.
 * A report that carries `onBehalf` names that person (or, where the site records stations, that station) instead of the
 * signed-in team leader, who stays who entered it (createdById; the audit row's actor); its `reason` carries the mark. All
 * the report's rules run as for any report; only the running off-standard block is left alone (the entry says what was
 * done, not what the person does now).
 *
 * S5 N25 + N26 (owner round 2026-12-17): the same entry is a hand act of the history — one BasketTrack row DONE_FOR (to the person, by
 * the team leader on their device, or by the office user), in the report's own transaction. A second Done on behalf writes no scan (the
 * basket moves on, baskets/second-done.ts): its DONE_FOR names that move as its source. Taken back right after it, the history gets ONE
 * more row (trackDoneUndone).
 */

export interface OnBehalf {
  /** The person the report names; null where the site records the station. */
  readonly workerId: string | null
  /** Where it was done: the station picked on the floor; owb-fl-lm16: the office's count names one only where the site records the station. */
  readonly stationId: string | null
  readonly reasonCode: OnBehalfReasonCode
  /** The scan's `reason`: the mark, the tile's words, the note (onBehalfReasonText). */
  readonly reason: string
}

/** The scan's `reason`: the entry's words, and why a station reports another kind of work when it does. */
export const reportReason = (onBehalf: OnBehalf | undefined, kindReason: string | null): string | null => (onBehalf ? [onBehalf.reason, kindReason].filter((part) => part !== null).join(' · ') : kindReason)

/** What a DONE_FOR row needs beyond the entry: the basket, its step, its record, and the history's prefetch (read before the command). */
export interface DoneForFacts {
  readonly siteId: string
  readonly workOrderId: string
  readonly bundleId: string
  readonly operationId: string
  readonly source: { readonly type: 'OperationScan' | 'BasketMove'; readonly id: string }
  readonly track: TrackPrefetch | undefined
  readonly deviceTime: Date | null
}

/** S5 N26: the history's DONE_FOR row of an entry on behalf (see the file's head). */
export async function trackDoneFor(tools: CommandTools, onBehalf: OnBehalf, facts: DoneForFacts): Promise<void> {
  await trackActs(
    tools,
    [{ act: 'DONE_FOR', siteId: facts.siteId, workOrderId: facts.workOrderId, bundleId: facts.bundleId, operationId: facts.operationId, toWorkerId: onBehalf.workerId, source: facts.source, reason: onBehalf.reason, deviceTime: facts.deviceTime }],
    { prefetch: facts.track },
  )
}

/**
 * S5 N25 + N26: the one history row of a Done for taken back right after it (the scans' undo, the floor's and the office's): TAKEN_BACK
 * from its person, in these words. It names the report, which holds nothing, so it ends no row: a give of the basket stays open.
 */
export async function trackDoneUndone(tools: CommandTools, facts: Omit<DoneForFacts, 'source'> & { readonly workerId: string | null; readonly reportId: string; readonly undoId: string }): Promise<void> {
  await trackActs(
    tools,
    [{ act: 'TAKEN_BACK', siteId: facts.siteId, workOrderId: facts.workOrderId, bundleId: facts.bundleId, operationId: facts.operationId, fromWorkerId: facts.workerId, endsSourceId: facts.reportId, source: { type: 'OperationScan', id: facts.undoId }, reason: DONE_UNDONE_REASON, deviceTime: facts.deviceTime }],
    { prefetch: facts.track },
  )
}

export async function onBehalfRecordedInCommand(tools: CommandTools, onBehalf: OnBehalf | undefined, report: { readonly scanId: string; readonly workOrder: { readonly id: string; readonly number: string; readonly companyId: string; readonly siteId: string }; readonly bundleId: string; readonly operationId: string; readonly track: TrackPrefetch | undefined; readonly deviceTime: Date | null }): Promise<void> {
  if (!onBehalf) return
  const { workOrder } = report
  tools.audit({ action: 'production.scanEnteredOnBehalf', recordType: 'OperationScan', recordId: report.scanId, companyId: workOrder.companyId, siteId: workOrder.siteId, after: { workOrderId: workOrder.id, bundleId: report.bundleId, operationId: report.operationId, workerId: onBehalf.workerId, stationId: onBehalf.stationId, reasonCode: onBehalf.reasonCode }, reason: onBehalf.reason })
  tools.emit({
    type: 'production.scan_entered_on_behalf',
    subject: workOrder.id,
    companyId: workOrder.companyId,
    siteId: workOrder.siteId,
    payload: { workOrderId: workOrder.id, number: workOrder.number, siteId: workOrder.siteId, bundleId: report.bundleId, scanId: report.scanId, operationId: report.operationId, reasonCode: onBehalf.reasonCode },
  })
  await trackDoneFor(tools, onBehalf, { siteId: workOrder.siteId, workOrderId: workOrder.id, bundleId: report.bundleId, operationId: report.operationId, source: { type: 'OperationScan', id: report.scanId }, track: report.track, deviceTime: report.deviceTime })
}
