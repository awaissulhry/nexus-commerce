import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { PRODUCTION_SCAN_BEHALF } from '@nexus/factory-domain/production/onbehalf/permissions'
import { isOfficeDoneFor } from '@nexus/factory-domain/production/onbehalf/rules'
import type { CommandCaller } from '../../../core/command'
import { undoMoves } from '../baskets/moves'
import { mayScan, officeOf } from '../scans/access'
import { undoFromOffice } from '../scans/scans'
import { readHeader, readScan, type Reader } from '../scans/store'

/**
 * S5 N25 (owner round 2026-12-17: "every act has Undo through the one Undo bar") — the office's one Undo of a Done for (./report.ts), right
 * after it. `doneId` is what the Done for answered: its report (`scan.id`), or, when the step was reported before and the basket only moved
 * on (a second Done), that move (`movedGroupId`). One press takes either back:
 *
 *   a report   the floor's own undo with the office as its sender (scans.ts undoFromOffice): an UNDO row voids it, the work it closed comes
 *              back as it was
 *   a move     the phone's own undo of a move (baskets/moves.ts undoMoves)
 *
 * Who: production.scan.behalf at the basket's site, the customers the grant reaches (else: not found). Only a Done for entered by hand in
 * the office, by the person asking, inside the Undo time, before anything was recorded after it at the step (factory-domain scans/rules
 * officeUndoRefusal). The history's own row of the entry says who entered it (DONE_FOR: an office user is always named there, also where
 * the site records stations); a worker's own scan has none, a team leader's and a chain's count are not the office's Done for.
 * The history: one more row (TAKEN_BACK, or MOVE_UNDONE for a move); a give of the basket stays open as it was.
 */
export async function undoDoneFor(caller: CommandCaller, doneId: string, input: { readonly clientScanId: string; readonly occurredAt?: string | undefined }): Promise<{ readonly undone: string; readonly bundleId: string; readonly replayed: boolean }> {
  const context = officeOf(caller)
  const found = await caller.withClient(async (db: Reader) => {
    const scan = await readScan(db, doneId)
    const done = scan ?? (await db.basketMove.findFirst({ where: { groupId: doneId, kind: 'FORWARD' }, select: { id: true, workOrderId: true, bundleId: true } }))
    if (!done) return null
    const entry = await db.basketTrack.findFirst({ where: { act: 'DONE_FOR', sourceType: scan ? 'OperationScan' : 'BasketMove', sourceId: done.id }, select: { byUserId: true, reason: true } })
    return { moved: scan === null, bundleId: done.bundleId, header: await readHeader(db, done.workOrderId), entry }
  })
  if (!found?.header || !mayScan(context, PRODUCTION_SCAN_BEHALF, found.header)) throw new NotFoundError('Done not found.', 'Fatto non trovato.')
  const enteredById = found.entry && isOfficeDoneFor(found.entry.reason) ? found.entry.byUserId : null
  if (found.moved) {
    const { groupId, replayed } = await undoMoves(caller, doneId, { clientEventId: input.clientScanId, occurredAt: input.occurredAt }, undefined, { enteredById })
    return { undone: groupId, bundleId: found.bundleId, replayed }
  }
  const { scan, replayed } = await undoFromOffice(caller, found.header.siteId, { ...input, scanId: doneId }, enteredById)
  return { undone: scan.id, bundleId: found.bundleId, replayed }
}
