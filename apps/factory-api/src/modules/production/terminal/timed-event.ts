import type { TimingKind } from '@nexus/factory-domain/production/terminal/rules'
import type { ScanHeader } from '../scans/store'
import type { TimingScanRow } from './store'

// owr-s5-13: moved here from ./timing.ts unchanged, so the second Done's stretch close (./redo-close.ts, called from baskets/second-done)
// emits the same event without importing ./timing.ts (which imports the scans, which import the second Done).

/** production.operation_timed: ids, the kind, a pause's code, the pieces so far and the team's size; never a person, station or minutes. */
export function timedEvent(workOrder: Pick<ScanHeader, 'id' | 'number' | 'companyId' | 'siteId'>, row: Pick<TimingScanRow, 'id' | 'bundleId' | 'workOrderOperationId' | 'kind' | 'pauseReasonCode' | 'goodQuantity' | 'scrapQuantity' | 'reworkQuantity'>, operationSeq: number, team: number, postedBy: 'FLOOR' | 'OFFICE' | 'SYSTEM') {
  return {
    type: 'production.operation_timed',
    subject: workOrder.id,
    companyId: workOrder.companyId,
    siteId: workOrder.siteId,
    payload: {
      workOrderId: workOrder.id,
      number: workOrder.number,
      siteId: workOrder.siteId,
      bundleId: row.bundleId,
      scanId: row.id,
      operationId: row.workOrderOperationId,
      operationSeq,
      kind: row.kind as TimingKind,
      pauseReasonCode: row.pauseReasonCode,
      pieces: row.kind === 'PARTIAL' ? row.goodQuantity + row.scrapQuantity + row.reworkQuantity : 0,
      team,
      postedBy,
    },
  }
}
