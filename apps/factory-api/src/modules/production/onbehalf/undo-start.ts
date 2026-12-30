import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { parseInstant } from '@nexus/factory-domain/core/time'
import { PRODUCTION_SCAN_BEHALF } from '@nexus/factory-domain/production/onbehalf/permissions'
import { START_UNDONE_REASON, startForUndoRefusal } from '@nexus/factory-domain/production/onbehalf/rules'
import { command, type CommandCaller } from '../../../core/command'
import { prefetchTrack, trackActs } from '../history/track'
import { floorOrOffice, mayScan, refuse } from '../scans/access'
import { lockBundleScans, readHeader, scanWorkOrderLock, type Reader } from '../scans/store'
import { readOperationRows, readRow } from '../terminal/store'
import { timedEvent } from '../terminal/timed-event'

/**
 * S5 N25 (owner round 2026-12-17: "every act has Undo through the one Undo bar") — the one Undo of a Start for (./start.ts): the one
 * who entered it takes it back on the same device (the office: no device) inside the Undo time of a report, before anything else was
 * recorded on the basket at the step (factory-domain onbehalf/rules startForUndoRefusal). The timing rows are append-only: a HAND_BACK
 * naming the stretch's own worker closes it (no pieces, no pay), so the basket waits again; a give of the basket stays as it was.
 * The history: TAKEN_BACK, which ends this START's STARTED_FOR row and no other: a give of the basket to the same person (before the
 * start or after it) stays open, they still have it. Work the START paused elsewhere stays paused (its person goes on with it).
 */

export const UNDO_START_FOR_ACTION = 'production.undoStartFor'

export async function undoStartFor(caller: CommandCaller, scanId: string, input: { readonly clientScanId: string; readonly occurredAt?: string | undefined }): Promise<{ readonly undone: string; readonly bundleId: string; readonly replayed: boolean }> {
  const context = floorOrOffice(caller)
  const deviceId = context.audience === 'floor' ? context.deviceId : null
  const target = await caller.withClient((db: Reader) => readRow(db, scanId))
  const header = target ? await caller.withClient((db: Reader) => readHeader(db, target.workOrderId)) : null
  if (!target || !header || !mayScan(context, PRODUCTION_SCAN_BEHALF, header)) throw new NotFoundError('Start not found.', 'Inizio non trovato.')
  const deviceTime = input.occurredAt ? parseInstant(input.occurredAt) : null
  const track = await prefetchTrack(caller, { workOrderIds: [target.workOrderId], bundleIds: [target.bundleId] })
  const { result, replayed } = await command(
    caller,
    { name: UNDO_START_FOR_ACTION, idempotencyKey: `${deviceId ?? 'office'}.${input.clientScanId}`, input: { scanId, clientScanId: input.clientScanId }, ...(deviceTime ? { deviceTime } : {}) },
    async (tools) => {
      const { tx, now } = tools
      await scanWorkOrderLock(tx, context.tenantId, target.workOrderId)
      await lockBundleScans(tx, context.tenantId, target.siteId, target.bundleId)
      const rows = await readOperationRows(tx, target.bundleId, target.workOrderOperationId)
      const creator = await tx.operationScan.findUnique({ where: { id: target.id }, select: { createdById: true } })
      const refusal = startForUndoRefusal({ target: { ...target, createdById: creator?.createdById ?? null }, latestId: rows.at(-1)?.id ?? null, actorId: context.actorId, deviceId, deviceTime, now })
      if (refusal) refuse(refusal)
      const id = newId()
      await tx.operationScan.create({
        data: {
          id,
          siteId: target.siteId,
          workOrderId: target.workOrderId,
          workOrderOperationId: target.workOrderOperationId,
          bundleId: target.bundleId,
          kind: 'HAND_BACK',
          goodQuantity: 0,
          scrapQuantity: 0,
          reworkQuantity: 0,
          pauseReasonCode: null,
          reason: START_UNDONE_REASON,
          workerId: target.workerId,
          stationId: target.stationId,
          deviceId,
          clientScanId: input.clientScanId,
          deviceTime,
          serverTime: now,
          createdById: target.workerId ? context.actorId : null,
        },
        select: { id: true },
      })
      const row = (await readRow(tx, id))!
      const seq = (await tx.workOrderOperation.findUnique({ where: { id: target.workOrderOperationId }, select: { seq: true } }))?.seq ?? 0
      tools.audit({
        action: UNDO_START_FOR_ACTION,
        recordType: 'OperationScan',
        recordId: id,
        companyId: header.companyId,
        siteId: header.siteId,
        after: { workOrderId: target.workOrderId, bundleId: target.bundleId, operationId: target.workOrderOperationId, undoneId: target.id, workerId: target.workerId, stationId: target.stationId, clientScanId: input.clientScanId },
        reason: START_UNDONE_REASON,
      })
      await trackActs(
        tools,
        [{ act: 'TAKEN_BACK', siteId: target.siteId, workOrderId: target.workOrderId, bundleId: target.bundleId, operationId: target.workOrderOperationId, fromWorkerId: target.workerId, endsSourceId: target.id, source: { type: 'OperationScan', id }, reason: START_UNDONE_REASON, deviceTime }],
        { prefetch: track },
      )
      tools.emit(timedEvent(header, row, seq, 0, context.audience === 'floor' ? 'FLOOR' : 'OFFICE'))
      return { undone: id, bundleId: target.bundleId }
    },
  )
  return { ...result, replayed }
}
