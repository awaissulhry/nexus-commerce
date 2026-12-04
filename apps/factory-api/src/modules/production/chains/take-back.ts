import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { enteredByOf } from '@nexus/factory-domain/production/onbehalf/rules'
import { PRODUCTION_SCAN_BEHALF } from '@nexus/factory-domain/production/onbehalf/permissions'
import {
  clientIdReusedRefusal,
  isMendable,
  nextStep,
  operationLabel,
  standingKey,
  standingScans,
  UNDO_WINDOW_MS,
  unknownScanRefusal,
  voidedIds,
  type ScanFact,
  type ScanOperation,
  type ScanRefusal,
} from '@nexus/factory-domain/production/scans/rules'
import type { WorkOrderStatus } from '@nexus/factory-domain/production/work-orders/machine'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { lockBundleForScan } from '../bundles/store'
import { officeOf, refuse as refuseScan, systemView } from '../scans/access'
import { scanEvent } from '../scans/scans'
import { lockBundleScans, readBundleScans, readHeader, readOperations, readScan, readScanByClient, scanWorkOrderLock } from '../scans/store'
import { reachesWorkOrder } from '../work-orders/scope'

/**
 * Office Chains "−12" (owr- lane, S5 the floor, owr-s5-2 step 4; research R6 D1; look S5 row 30; P/lines.js chainSelBar `−b` with the
 * undo icon): the office takes back its OWN count on a chain's cell (owb-fl-lm16's "+12 (a bundle)" / "All done", ./chains.ts
 * reportOnChainFor), right after it:
 *
 *   POST /production/chains/take-back-on-behalf   { lineId, scanId, clientEventId }   an UNDO row voids the count (the report stays,
 *                                                  voided: today's undo, MES-095), naming the count's own worker and station (the
 *                                                  database's rule), the office person as who entered it, the office's own words
 *
 * Only: a REPORT the office entered on a chain (no device, no subcontract line: factory-domain onbehalf/rules enteredByOf 'OFFICE'),
 * by THIS office person (its on-behalf audit row's actor), inside UNDO_WINDOW_MS (the floor's one Undo time, from the count), not
 * voided yet, the work order open, and while no later operation took the bundle (today's undo facts, scans/rules undoRefusal). KEEP
 * (plan.md § 2 "Chains ±1"): −1 / +1 and taking back a WORKER's count (or a team leader's entry): piece pay comes from these reports;
 * those stay the floor's own Undo or a correction. Who: production.scan.behalf at the chain's site; a work order of a customer the
 * grant does not reach is not found (the brand wall). A resend (the same send id) answers what it did the first time.
 */

/** The UNDO row's words (the office's, as the floor's undo has its own). */
export const OFFICE_TAKE_BACK_NOTE = 'Taken back in the office right after the count.'

const refused = (code: ScanRefusal['code'], message: string, fix: string): ScanRefusal => ({ code, message, fix, final: true })

export interface OfficeTakeBackFacts {
  readonly workOrder: { readonly number: string; readonly status: WorkOrderStatus }
  /** The count to take back (with what says who sent it); null: none on record. */
  readonly target: (ScanFact & { readonly reason: string | null; readonly subcontractReceiptLineId: string | null }) | null
  readonly operations: readonly ScanOperation[]
  /** Every scan of the target's bundle. */
  readonly scans: readonly ScanFact[]
  /** Who entered the target in the office (its on-behalf audit row's actor); null: not an office entry. */
  readonly enteredById: string | null
  /** The office person asking. */
  readonly actorId: string
  readonly now: Date
}

/** Why the office may not take this count back, or null (see the file's head). Pure; words never name the person. */
export function officeTakeBackRefusal(facts: OfficeTakeBackFacts): ScanRefusal | null {
  const target = facts.target
  if (!target) return unknownScanRefusal()
  if (target.kind !== 'REPORT') return refused('NOT_A_REPORT', 'Only a count is taken back here; this is an undo or a correction.', 'Read the chain again.')
  // KEEP: a worker's own count, a team leader's entry, another office person's count — never this person's to take back here.
  if (enteredByOf(target) !== 'OFFICE' || facts.enteredById === null || facts.enteredById !== facts.actorId) {
    return refused('NOT_YOURS', 'This count was not entered by you in the office: only the person who counted it takes it back.', 'Ask the team leader for a correction.')
  }
  // owr-s5-ov-c1 (C15): the take-back is an UNDO — it passes a work order ON_HOLD (isMendable), as the floor's undo does.
  if (!isMendable(facts.workOrder.status)) return refused('WORK_ORDER_NOT_OPEN', `Work order ${facts.workOrder.number} is not open: its counts stay as they are.`, 'Ask a correction instead.')
  if (voidedIds(facts.scans).has(target.id)) return refused('VOIDED_ALREADY', 'This count was taken back or corrected already.', 'Read the chain again.')
  if (facts.now.getTime() - target.serverTime.getTime() > UNDO_WINDOW_MS) {
    return refused('UNDO_TOO_LATE', `More than ${UNDO_WINDOW_MS / 60_000} minutes passed since the count: it is taken back only right after it.`, 'Ask a correction instead.')
  }
  const standing = standingScans(facts.scans)
  const next = nextStep(facts.operations, target.workOrderOperationId).find((step) => standing.has(standingKey(target.bundleId, step.id)))
  if (next) return refused('NEXT_REPORTED', `${operationLabel(next)} took this bundle already.`, 'Ask a correction instead.')
  return null
}

export interface ChainTakeBackBody {
  readonly lineId: string
  /** The count's scan (the count's answer: reports[n].scan.id). */
  readonly scanId: string
  /** This send's own id (a resend takes back nothing again). */
  readonly clientEventId: string
}

/** The on-behalf audit row today's report writes (scans/hooks/onbehalf onBehalfRecordedInCommand). */
const ENTERED_ON_BEHALF = 'production.scanEnteredOnBehalf'

/** POST /production/chains/take-back-on-behalf: "−12" (see the file's head). */
export async function takeBackOnChainFor(caller: CommandCaller, body: ChainTakeBackBody) {
  const context = officeOf(caller)
  const actor = actorOf(context)
  const found = await systemView(caller).withClient(async (db) => {
    // A resent tap: the UNDO this send wrote, nothing taken back again.
    const before = await readScanByClient(db, null, body.clientEventId)
    if (before) {
      if (before.kind !== 'UNDO' || before.correctsId !== body.scanId) refuseScan(clientIdReusedRefusal(body.clientEventId))
      return { replay: before, target: null }
    }
    const target = isUuid(body.scanId) ? await readScan(db, body.scanId) : null
    const workOrder = target ? await db.workOrder.findUnique({ where: { id: target.workOrderId }, select: { id: true, siteId: true, companyId: true, partyId: true, lineId: true } }) : null
    // A count of another line, or of a work order the grant does not reach (another customer's: the brand wall), is not found.
    if (!target || !workOrder || workOrder.lineId !== body.lineId || !reachesWorkOrder(actor, PRODUCTION_SCAN_BEHALF, workOrder)) throw new NotFoundError('Count not found on this line.')
    return { replay: null, target }
  })
  if (found.replay) return { scan: { id: found.replay.id }, undoes: body.scanId, replayed: true }
  const target = found.target!
  const { result, replayed } = await command(caller, { name: 'production.takeBackChainCount', idempotencyKey: `office.${body.clientEventId}`, input: body }, async (tools) => {
    const { tx } = tools
    await scanWorkOrderLock(tx, context.tenantId, target.workOrderId)
    const locked = await lockBundleForScan(tx, target.bundleId)
    if (!locked) throw new NotFoundError('Count not found on this line.')
    await lockBundleScans(tx, context.tenantId, target.siteId, target.bundleId)
    // owr-s5-ov-c1 (BLOCKS.md C15): an UNDO passes a hold (quality or the work order's ON_HOLD) — refuseIfHeld no longer runs here.
    const current = (await readHeader(tx, target.workOrderId))!
    const operations = await readOperations(tx, current.id)
    const scans = await readBundleScans(tx, target.bundleId)
    const entered = await tx.auditLog.findFirst({ where: { recordType: 'OperationScan', recordId: target.id, action: ENTERED_ON_BEHALF, audience: 'OFFICE' }, orderBy: [{ at: 'asc' }, { id: 'asc' }], select: { actorId: true } })
    const refusal = officeTakeBackRefusal({
      workOrder: current,
      target: scans.find((scan) => scan.id === target.id) ?? null,
      operations,
      scans,
      enteredById: entered?.actorId ?? null,
      actorId: context.actorId,
      now: tools.now,
    })
    if (refusal) refuseScan(refusal)
    const id = newId()
    await tx.operationScan.create({
      data: {
        id,
        siteId: current.siteId,
        workOrderId: current.id,
        workOrderOperationId: target.workOrderOperationId,
        bundleId: target.bundleId,
        kind: 'UNDO',
        correctsId: target.id,
        reason: OFFICE_TAKE_BACK_NOTE,
        // The undo names the count's own worker and station (the database's rule); no device: the office.
        workerId: target.workerId,
        stationId: target.stationId,
        deviceId: null,
        clientScanId: body.clientEventId,
        deviceTime: null,
        serverTime: tools.now,
        createdById: target.workerId ? context.actorId : null,
      },
      select: { id: true },
    })
    const row = (await readScan(tx, id))!
    const operation = operations.find((entry) => entry.id === target.workOrderOperationId)!
    tools.audit({ action: 'production.takeBackChainCount', recordType: 'OperationScan', recordId: id, companyId: current.companyId, siteId: current.siteId, after: { correctsId: target.id, bundleId: target.bundleId, operationId: operation.id, clientScanId: body.clientEventId }, reason: OFFICE_TAKE_BACK_NOTE })
    tools.audit({ action: 'production.takeBackChainCount', recordType: 'WorkOrder', recordId: current.id, companyId: current.companyId, siteId: current.siteId, after: { scanId: id, undoneId: target.id, bundleId: target.bundleId, operationId: operation.id }, reason: OFFICE_TAKE_BACK_NOTE })
    tools.emit(scanEvent(current, row, operation.seq, 'OFFICE'))
    return { scan: { id }, undoes: target.id }
  })
  return { ...result, replayed }
}
