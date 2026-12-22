import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { refuseWhatStands } from '@nexus/factory-domain/core/take-back'
import { basketPlace, effectiveMoves } from '@nexus/factory-domain/production/baskets/place'
import { basketRoute } from '@nexus/factory-domain/production/baskets/route'
import { standingScans } from '@nexus/factory-domain/production/scans/rules'
import { QUALITY_GARMENTS_RELEASE } from '@nexus/factory-domain/quality/final/permissions'
import { passStepOf } from '@nexus/factory-domain/quality/final/tiles'
import { QUIET_UNDO_WORDS, quietUndoRefusal, quietUndoStops } from '@nexus/factory-domain/quality/release/basket'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { finalWorkOrder, inspectorOf, type FinalHeader, type Inspector } from '../../quality/final/access'
import { readInspection, readRelease, readReversals, releasedPerCell, shippedOfCell, type ReleaseRow } from '../../quality/final/store'
import { lockBundleForScan } from '../bundles/store'
import { readCompletionFacts } from '../completion/store'
import { noteOfRelease, takeBackInCommand } from '../serials/owed'
import { lockLabelCells } from '../serials/store'
import { refuse, systemView } from '../scans/access'
import { prefetchTrack, trackActs, type TrackPrefetch } from '../history/track'
import { floorSender, officeSender, undoneInCommand } from '../scans/scans'
import { lockBundleScans, readBundleScans, readHeader, readOperations, scanWorkOrderLock, type Reader } from '../scans/store'
import { readWorkOrder } from '../work-orders/store'
import type { UndoReleaseAnswer, UndoReleaseBody } from './check-once-contract'
import { moverOf } from './moves'
import { NOT_A_BASKET_WORDS, readEdits, readMoves, type MoveRow } from './store'

/**
 * The quick undo of "Passed and release" (POST /production/baskets/:bundleId/release/undo): the person who released a basket takes that
 * release back, whole, before the next step reported it. No reason is asked, and nothing goes in the safety register: no garment left the
 * quality step in between. Its rules are factory-domain quality/release/basket (quietUndoRefusal, quietUndoStops); the database holds the same (its
 * factory_quality_release_quiet_undo is the one way a floor session takes a release back).
 *
 *   the release    a quiet reversal, with who and when; its serials are "made" again. The signed check stays on record, used up: the
 *                  garments are released again only from a new check
 *   the basket     is at the quality step again: the report of the same press is taken back (or its move on, for a basket that had come
 *                  back before). A release made after somebody else's check: the basket is put back by a move, "by mistake" — what
 *                  was ticked on it still counts
 *
 * Another person's release, or one of a basket that went on, is taken back by the office with a reason (quality/final reversals.ts).
 */

const NO_RELEASE = 'No release of this basket to undo.'

async function putBack(tools: CommandTools, context: Inspector, work: { readonly header: FinalHeader; readonly release: ReleaseRow; readonly bundle: { readonly id: string; readonly code: string }; readonly clientEventId: string; readonly track: TrackPrefetch | undefined }): Promise<string> {
  const { tx, now } = tools
  const { header, release, bundle } = work
  const at = release.releasedAt.getTime()
  const operations = await readOperations(tx, header.id)
  const route = basketRoute(operations, (await readEdits(tx, [bundle.id])).get(bundle.id) ?? [])
  const passStep = passStepOf(route)
  const scans = standingScans(await readBundleScans(tx, bundle.id))
  const report = [...scans.values()].find((scan) => scan.workOrderOperationId === passStep?.id && scan.serverTime.getTime() === at)
  if (report) {
    const target = (await readBundleScans(tx, bundle.id)).find((scan) => scan.id === report.id)!
    await undoneInCommand(tools, {
      sender: context.audience === 'floor' ? floorSender(context) : officeSender(context, header.siteId),
      target,
      workOrder: (await readHeader(tx, header.id))!,
      operations,
      bundleCode: bundle.code,
      clientScanId: work.clientEventId,
      deviceTime: null,
      note: QUIET_UNDO_WORDS,
    })
    return 'REPORT_UNDONE'
  }
  const moves = (await readMoves(tx, [bundle.id])).get(bundle.id) ?? []
  const place = basketPlace(route, scans, bundle.id, moves)
  if (!passStep || place.operationId === passStep.id) return 'THERE_ALREADY'
  // The press moved a basket on that had come back before (its step was reported already): that move is undone.
  const movedOn: MoveRow | undefined = effectiveMoves(moves).find((move) => move.kind === 'FORWARD' && move.fromOperationId === passStep.id && move.serverTime.getTime() === at)
  const id = newId()
  const groupId = newId()
  const mover = await moverOf(tools, context, header.siteId)
  await tx.basketMove.create({
    data: {
      id,
      siteId: header.siteId,
      workOrderId: header.id,
      bundleId: bundle.id,
      fromOperationId: place.operationId,
      toOperationId: passStep.id,
      ...(movedOn ? { kind: 'UNDO' as const, undoesId: movedOn.id } : { kind: 'BACK' as const, reason: 'MISTAKE' as const }),
      groupId,
      ...mover,
      clientEventId: context.audience === 'floor' ? work.clientEventId : null,
      serverTime: now,
    },
    select: { id: true },
  })
  // A hand act on the basket: its history says that it is back at the check, and why.
  await trackActs(
    tools,
    [{ act: movedOn ? 'MOVE_UNDONE' : 'SENT_BACK', siteId: header.siteId, workOrderId: header.id, bundleId: bundle.id, operationId: place.operationId, toOperationId: passStep.id, by: mover, ...(movedOn ? { endsSourceId: movedOn.id } : {}), source: { type: 'BasketMove', id }, reason: QUIET_UNDO_WORDS }],
    { groupId, prefetch: work.track },
  )
  tools.audit({ action: movedOn ? 'production.baskets.moveUndo' : 'production.baskets.move', recordType: 'BasketMove', recordId: id, companyId: header.companyId, siteId: header.siteId, after: { bundleId: bundle.id, code: bundle.code, kind: movedOn ? 'UNDO' : 'BACK', from: place.operationId, to: passStep.id, releaseId: release.id } })
  return movedOn ? 'MOVE_UNDONE' : 'PUT_BACK'
}

/** Garments of the release that are on a shipment, or in finished goods beyond what stays released (the floor reads neither table). */
async function garmentsGone(caller: CommandCaller, release: ReleaseRow): Promise<boolean> {
  return systemView(caller).withClient(async (db: Reader) => {
    const counts = (await releasedPerCell(db, [release.workOrderSizeId])).get(release.workOrderSizeId) ?? { released: 0, reversed: 0 }
    const stays = counts.released - counts.reversed - release.quantity
    const shipped = await shippedOfCell(db, release.workOrderSizeId)
    if (shipped.onDraft + shipped.packed + shipped.shipped > stays) return true
    const workOrder = (await readWorkOrder(db, release.workOrderId))!
    const cell = (await readCompletionFacts(db, workOrder)).figures.find((figure) => figure.cellId === release.workOrderSizeId)
    return (cell?.received ?? 0) > stays
  })
}

export async function undoRelease(caller: CommandCaller, bundleId: string, body: UndoReleaseBody): Promise<UndoReleaseAnswer> {
  const context = inspectorOf(caller)
  const release = await caller.withClient((db: Reader) => readRelease(db, body.releaseId))
  if (!release || release.bundleId !== bundleId || (context.audience === 'floor' && release.siteId !== context.siteId)) throw new NotFoundError(NO_RELEASE)
  const header = await finalWorkOrder(caller, release.workOrderId, QUALITY_GARMENTS_RELEASE, NO_RELEASE)
  const own = context.audience === 'floor' ? release.releasedByWorkerId === context.actorId : release.releasedById === context.actorId
  const gone = await garmentsGone(caller, release)
  // What the floor cannot read of the basket's history (its order): read before the command opens.
  const track = await prefetchTrack(caller, { workOrderIds: [], bundleIds: [bundleId] })
  const key = context.audience === 'floor' ? `${context.deviceId}.${body.clientEventId}` : `office.${body.clientEventId}`

  const { result, replayed } = await command(caller, { name: 'production.baskets.releaseUndo', idempotencyKey: key, input: { bundleId, ...body } }, async (tools) => {
    const { tx, now } = tools
    await scanWorkOrderLock(tx, context.tenantId, header.id)
    const locked = await lockBundleForScan(tx, bundleId)
    if (!locked) throw new NotFoundError(NOT_A_BASKET_WORDS)
    await lockBundleScans(tx, context.tenantId, locked.bundle.siteId, bundleId)
    const check = (await readInspection(tx, release.inspectionId))!
    const since = (check.decidedAt ?? release.releasedAt).getTime()
    const passStep = passStepOf(basketRoute(await readOperations(tx, header.id), (await readEdits(tx, [bundleId])).get(bundleId) ?? []))
    const later = [...standingScans(await readBundleScans(tx, bundleId)).values()].some((scan) => scan.workOrderOperationId !== passStep?.id && scan.serverTime.getTime() > since)
    const moved = effectiveMoves((await readMoves(tx, [bundleId])).get(bundleId) ?? []).some((move) => move.serverTime.getTime() > since)
    const refusal = quietUndoRefusal({ basket: locked.bundle.code, own, reversed: (await readReversals(tx, { releaseId: release.id })).length > 0 })
    if (refusal) refuse(refusal)
    refuseWhatStands(quietUndoStops({ basket: { id: bundleId, code: locked.bundle.code }, movedOn: later || moved, gone }))

    const reversalId = newId()
    const worker = context.audience === 'floor' ? context.actorId : null
    const user = context.audience === 'office' ? context.actorId : null
    const rows = await tx.$queryRaw<{ serials: string[] }[]>`SELECT "factory_quality_release_quiet_undo"(${reversalId}::uuid, ${release.id}::uuid, ${worker}::uuid, ${user}::uuid, ${QUIET_UNDO_WORDS}, ${now}::timestamptz) AS serials`
    const serialIds = rows[0]?.serials ?? []
    // The release that is undone may have said "the label is on the garment already": that is undone with it.
    const said = await tx.garmentLabelPrint.findUnique({ where: { id: noteOfRelease(release.id) }, select: { id: true, quantity: true } })
    if (said) {
      await lockLabelCells(tx, context.tenantId, header.siteId, [release.workOrderSizeId])
      await takeBackInCommand(tools, header, { id: said.id, cellId: release.workOrderSizeId, quantity: said.quantity })
    }
    const scope = { companyId: release.companyId, siteId: release.siteId }
    const basket = await putBack(tools, context, { header, release, bundle: locked.bundle, clientEventId: body.clientEventId, track })
    tools.audit({ recordType: 'QualityReleaseReversal', recordId: reversalId, ...scope, after: { releaseId: release.id, number: release.number, bundleId, quantity: release.quantity, serialIds, quiet: true, basket }, reason: QUIET_UNDO_WORDS })
    for (const serialId of serialIds) tools.audit({ recordType: 'GarmentSerial', recordId: serialId, ...scope, before: { status: 'RELEASED' }, after: { status: 'MADE', reversalId }, reason: QUIET_UNDO_WORDS })
    tools.emit({
      type: 'quality.release_reversed',
      subject: reversalId,
      ...scope,
      payload: {
        reversalId,
        releaseId: release.id,
        workOrderId: release.workOrderId,
        number: header.number,
        partyId: header.partyId,
        workOrderSizeId: release.workOrderSizeId,
        quantity: release.quantity,
        reasonCode: null,
        quiet: true,
        serialIds,
        serialsTo: serialIds.length > 0 ? 'MADE' : null,
        registerEntryId: null,
      },
    })
    return { bundleId, code: locked.bundle.code, releaseId: release.id, reversalId }
  })
  return { ...result, replayed }
}
