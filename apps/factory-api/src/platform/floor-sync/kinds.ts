import { z } from 'zod'
import { DomainError } from '@nexus/factory-domain/core/errors'
import { id } from '@nexus/factory-domain/core/contracts'
import { parseInstant } from '@nexus/factory-domain/core/time'
import type { FloorSyncKind } from '@nexus/factory-domain/floor-sync/kinds'
import { badEventRefusal, errorRefusal, moduleRefusal, type ModuleRefusal, type SyncRefusal } from '@nexus/factory-domain/floor-sync/rules'
import type { CommandCaller, CommandTx } from '../../core/command'
import { serverClock } from '../../core/time'
import { BundleRefusedError, makeBundles } from '../../modules/production/bundles/bundles'
import { makeBundlesContract } from '../../modules/production/bundles/contract'
import { CutRefusedError, logCut } from '../../modules/production/cutting/cut'
import { cutContract, remnantContract } from '../../modules/production/cutting/contract'
import { PlantRefusedError } from '../../modules/plant/access'
import { reportContract } from '../../modules/plant/contract'
import { report } from '../../modules/plant/requests/requests'
import { ScanRefusedError } from '../../modules/production/scans/access'
import { batchContract } from '../../modules/production/scans/contract'
import { sendBatch, type BatchItem } from '../../modules/production/scans/scans'
import { ScanIdsRefusedError } from '../numbering/scan-ids'
// B-W2b-29: off-standard and indirect time from the floor's queue.
import { OffStandardRefusedError } from '../../modules/production/offstandard/access'
import { floorEndContract, floorStartContract } from '../../modules/production/offstandard/contract'
import { floorEnd, floorStart } from '../../modules/production/offstandard/floor'
// B-W2b-35: help calls from the floor's queue.
import { holds } from '@nexus/factory-domain/core/permissions'
import { PRODUCTION_CALLS_ANSWER } from '@nexus/factory-domain/production/calls/permissions'
import { actorOf } from '../../core/context'
import { CallRefusedError } from '../../modules/production/calls/access'
import { answerCall } from '../../modules/production/calls/answer'
import { answersThisAsFirstAider } from '../../modules/production/calls/heard'
import { queuedAnswerBody, sendContract } from '../../modules/production/calls/contract'
import { closeAtStation, sendCall } from '../../modules/production/calls/station'
import { applyBasketSignal } from '../../modules/production/baskets/queued'
// owb-fl2 (S5 floor): a basket moved by hand, and a move undone (lead 88's yes: S5 owns these cases).
import { applyBasketMove } from '../../modules/production/baskets/moves'
// B-W2b-33: the signed-in worker's clock kept offline.
import { ClockRefusedError } from '../../modules/people/clock/access'
import { clockFromQueue } from '../../modules/people/clock/clock'
import { queuedClockBody } from '../../modules/people/clock/contract'
// B-W2b-40: operation timing from the floor's queue.
import { TimingRefusedError } from '../../modules/production/terminal/access'
import { handBackBody, partialBody, pauseBody, resumeBody, startBody } from '../../modules/production/terminal/contract'
import { timeOperation } from '../../modules/production/terminal/timing'
// B-W2b-47: a report on someone's behalf, a step ticked and a comment from the floor's queue.
import { tickBody } from '../../modules/production/checklists/contract'
import { tickStep } from '../../modules/production/checklists/tick'
import { noteBody } from '../../modules/production/floornotes/contract'
import { postFloorNote } from '../../modules/production/floornotes/notes'
import { onBehalfBody, startForBody } from '../../modules/production/onbehalf/contract'
import { reportOnBehalf } from '../../modules/production/onbehalf/report'
import { startFor } from '../../modules/production/onbehalf/start'
// B-W2b-49: a line's handover note written offline.
import { DispatchRefusedError } from '../../modules/production/dispatch/access'
import { writeHandoverBody } from '../../modules/production/dispatch/contract'
import { writeHandover } from '../../modules/production/dispatch/handover'
import { seeHandover } from '../../modules/production/baskets/handovers'
import { applyShareOut } from '../../modules/production/dispatch/give-queued'
// B-W2b-96: a machine request's progress from the floor's queue.
import { queuedProgressBody } from '../../modules/plant/requests/contract-depth'
import { stepRequest } from '../../modules/plant/requests/depth'
// B-W2b-99: a roving result or an end-of-line pass or defect recorded in one step from the floor's queue.
import { InProcessRefusedError } from '../../modules/quality/inprocess/access'
import { openCheck } from '../../modules/quality/inprocess/checks'
import { openContract } from '../../modules/quality/inprocess/contract'
// B-W2b-106: an open inspection recorded offline, through the queue module's one-client-id write.
import { recordFromQueue } from '../../modules/quality/queue/record'
// B-W2b-126: a bundle scanned in or out at a repair station from the floor's queue.
import { RepairRefusedError } from '../../modules/production/repair/access'
import { queuedScanBody } from '../../modules/production/repair/contract'
import { scanRepair } from '../../modules/production/repair/station'
// B-W2b-125: an incident reported with the worker's name, kept offline.
import { IncidentRefusedError } from '../../modules/safety/incidents/access'
import { floorReportBody } from '../../modules/safety/incidents/contract'
import { floorOf, refuse } from '../../modules/safety/incidents/access'
import { pressSoFar, standsStill } from '../../modules/safety/incidents/refused-reports'
import { reportFromFloor } from '../../modules/safety/incidents/report'
import { refusalOf } from '@nexus/factory-domain/safety/incidents/rules'
// B-W2b-116: a lay at the cutting table from the floor's queue.
import { LayRefusedError } from '../../modules/production/lays/access'
import { addRollContract, countLayContract, undoRollContract } from '../../modules/production/lays/contract'
import { addRoll, countLay, undoRoll } from '../../modules/production/lays/spread'
// B-W2b-117: a trolley to sewing kept offline (load, unload, send, the line's receipt), each by the trolley's label.
import { CutIssueRefusedError } from '../../modules/production/cutissue/access'
import { loadTrolleyBody, receiveTrolleyBody, sendTrolleyBody, unloadTrolleyBody } from '../../modules/production/cutissue/contract'
import { loadTrolley, receiveTrolley, sendTrolley, unloadTrolley } from '../../modules/production/cutissue/trolleys'
// B-W2b-214: Seen of a work instruction's version from the floor's queue.
import { acknowledge } from '../../modules/production/instructions/acks'
import { seenBody } from '../../modules/production/instructions/contract'
// B-W2b-226: a spec problem reported from the floor's queue.
import { floorRequestBody } from '@nexus/factory-domain/product/changes/contracts'
import { reportFromFloor as reportChangeFromFloor } from '../../modules/product/changes/floor'
// B-W2b-292: moves on the floor and the warehouse task inbox from the floor's queue.
import { moveBody } from '../../modules/inventory/bin-moves/contract'
import { moveBodyProblems, moveByScan } from '../../modules/inventory/bin-moves/move'
import { doneBody, stepBody } from '../../modules/inventory/tasks/contract'
import { doneTask, giveBackTask, takeTask } from '../../modules/inventory/tasks/floor'
import { TaskRefusedError } from '../../modules/inventory/tasks/lifecycle'
// B-W2b-299: counting by scanning every unit from the floor's queue (a unit scanned, a bin finished).
import { finishBody as countFinishBody, scanBody as countScanBody } from '../../modules/inventory/counts-depth/contract'
import { CountScanRefusedError, finishBin as finishCountBin, scanUnit as scanCountUnit } from '../../modules/inventory/counts-depth/scans'
// B-W2b-298: the pick list by bin from the floor's queue: an issue by the scan at a stop, an approved substitute's issue.
import { issueContract as pickIssueContract } from '../../modules/inventory/issue/contract'
import { issue as pickIssue } from '../../modules/inventory/issue/issue'
import { PickRefusedError } from '../../modules/inventory/issue/picking'
import { issueBody as substituteIssueBody } from '../../modules/inventory/substitutions/contract'
import { issueSubstitute } from '../../modules/inventory/substitutions/issue-substitute'
import { SubstitutionRefusedError } from '../../modules/inventory/substitutions/store'
// B-W2b-384: a garment scanned into a carton at the packing bench from the floor's queue.
import { scanContract } from '../../modules/shipping/cartons/contract'
import { refusalWithoutNames } from '../../modules/quality/final/named-answer'
import type { PackCallers } from '../../modules/shipping/cells'
import { scanIntoCarton } from '../../modules/shipping/packing/scan'
import { databasePackingRefusal } from '@nexus/factory-domain/shipping/cartons/refusals'

/**
 * How each queued kind is applied (B-W0-30): through its own module command, in-process, as the tablet's request (the
 * module checks the record and its rules again; floor-sync only checked the kind's permission at the site). Each answers
 * the record it made (accepted), the record it had made before under the same id (duplicate: nothing done again), or the
 * module's refusal in its words (with the module's own record of it when it keeps one: a scan's FloorScanRefusal).
 *
 *   production.scan.report / undo / ask   modules/production/scans sendBatch, one item (the scans' own offline batch:
 *                                         its dedupe by device and client scan id, its refused scans list)
 *   production.cut.log / remnant          modules/production/cutting logCut with the client event id
 *   production.bundles.make               modules/production/bundles makeBundles with the client event id (ONE bundle)
 *                                         and the ticket code the tablet numbered from its own block, when it did
 *   plant.report                          modules/plant/requests report (B-W2a-73: a machine problem from the station;
 *                                         the tablet's time as the report's time; an unsafe one locks the machine when
 *                                         it arrives, and the station's queued scans after it are refused, not final)
 *   production.offStandard.start / .end   modules/production/offstandard floorStart / floorEnd (B-W2b-29: a tile tapped
 *                                         or the running block ended, with the tablet's time when believable)
 *   andon.call.send / .answer             modules/production/calls sendCall (B-W2b-35: a call from the station, the
 *                                         tablet's time when believable; the station's open call of the type answers a
 *                                         second one) and a step of a call (a responder's answerCall, else the station's
 *                                         own closeAtStation)
 *   people.clock.record                   modules/people/clock clockFromQueue (B-W2b-33: the signed-in worker's clock-in,
 *                                         clock-out or break with the tablet's time, flagged when its clock looked wrong)
 *   production.scan.start / pause / resume / handBack / partial
 *                                         modules/production/terminal timeOperation (B-W2b-40: the timing of a bundle at an
 *                                         operation with the tablet's time; the client event id is its clientScanId)
 *   production.scan.onBehalf              modules/production/onbehalf reportOnBehalf (B-W2b-47: the team leader's entry for
 *                                         someone who could not scan; the client event id is its clientScanId)
 *   production.scan.onBehalfStart         modules/production/onbehalf startFor (S5 N25: the report's twin, a START for that
 *                                         person; the client event id is its clientScanId)
 *   production.checklist.tick             modules/production/checklists tickStep (B-W2b-47: a step ticked at an operation)
 *   production.floorNote.post             modules/production/floornotes postFloorNote (B-W2b-47: a comment on the work
 *                                         order's thread, with the files confirmed before it was sent)
 *   andon.handover.write                  modules/production/dispatch writeHandover (B-W2b-49: a line's note of a shift; the
 *                                         tablet's time picks the shift)
 *   plant.request.progress                modules/plant/requests stepRequest (B-W2b-96: a technician acknowledges a machine
 *                                         request or is on the way, the station confirms the machine works again; each
 *                                         step set once, applied as the request stands when it arrives)
 *   quality.inprocess.record              modules/quality/inprocess openCheck with its `decision` (B-W2b-99: a roving result or
 *                                         an end-of-line pass or defect, one step; a first piece is signed online, never queued)
 *   quality.final.record / quality.incoming.record / quality.inprocess.results
 *                                         modules/quality/queue recordFromQueue (B-W2b-106: a write of an open inspection, the
 *                                         same command and key as its online try; applied on the record as it stands; a
 *                                         signature, an opening or a cancellation is never queued)
 *   production.repair.scan                modules/production/repair scanRepair (B-W2b-126: a bundle scanned in or out at a
 *                                         repair station, the tablet's time when believable; each step set once)
 *   safety.incident.report                modules/safety/incidents reportFromFloor (B-W2b-125: a report with the worker's name,
 *                                         the tablet's time of the tap as when it happened; one without a name is refused
 *                                         here: the queue's ledger names the tablet, so the tablet sends that one online)
 *   production.lay.roll / undo / count    modules/production/lays addRoll / undoRoll / countLay (B-W2b-116: a roll spread on a
 *                                         lay, the last one undone, both ends counted; applied to the lay as it stands)
 *   production.trolley.load / unload / send / receive
 *                                         modules/production/cutissue loadTrolley, unloadTrolley, sendTrolley, receiveTrolley
 *                                         (B-W2b-117: by the trolley's label; applied as the trolley and the bundle stand
 *                                         when it arrives — a bundle voided or given a process since is refused in words)
 *   production.instruction.ack            modules/production/instructions acknowledge (B-W2b-214: Seen of a work instruction's
 *                                         version, the tablet's time kept; once per worker and version: a second Seen
 *                                         answers the first as a duplicate)
 *   product.change.report                 modules/product/changes reportFromFloor (B-W2b-226: a spec problem as a change request
 *                                         of the site, the tablet's time of the tap kept; the queue answers the request's id,
 *                                         then the tablet sends its photo online)
 *   inventory.putAway / binMove           modules/inventory/bin-moves moveByScan (B-W2b-292: a put-away or a move between bins by
 *                                         its two scans, the tablet's time kept; applied as the stock and the place stand when
 *                                         it arrives: a place blocked since, or stock gone, is refused in words)
 *   inventory.task.take / giveBack / done modules/inventory/tasks takeTask, giveBackTask, doneTask (B-W2b-292: a warehouse task's
 *                                         step, at the version sent or as the task stands; a quarantine move by the scan of the
 *                                         quarantine place, the same act as the office's confirm)
 *   inventory.count.scan / finishBin      modules/inventory/counts-depth scanUnit, finishBin (B-W2b-299: a unit scanned into a
 *                                         running count with the tablet's time, a bin finished; as the count and its lines stand
 *                                         when they arrive: a count submitted since, or a tag counted twice, is refused in words)
 *   inventory.pick.issue                  modules/inventory/issue issue (B-W2b-298: the pick list by bin, a stop taken by its scan,
 *                                         the tablet's time kept; a hide another tablet issued first is refused in words)
 *   inventory.substitute.issue            modules/inventory/substitutions issueSubstitute (B-W2b-298: an approved substitute issued
 *                                         with its own move; withdrawn or issued since: refused in words)
 *   shipping.carton.scan                  modules/shipping/packing/scan scanIntoCarton (B-W2b-384: a garment scanned into the carton
 *                                         named or the bench's open one, the tablet's time kept for a serial; applied as the shipment
 *                                         and its cartons stand when it arrives: a wrong garment, an extra piece, a hold placed since
 *                                         is refused in words by its code)
 *
 * The event's payload is the module's body without the envelope's fields (client event id, device time, taker).
 */

export interface QueuedEvent {
  readonly clientEventId: string
  readonly kind: FloorSyncKind
  readonly occurredAt?: string | undefined
  readonly workerId?: string | undefined
  readonly payload: Record<string, unknown>
}

export type Applied =
  | { readonly status: 'accepted' | 'duplicate'; readonly result: { readonly type: string; readonly id: string } }
  | { readonly status: 'refused'; readonly refusal: SyncRefusal; readonly moduleRefusal: { readonly type: string; readonly id: string } | null }

const refusedBy = (refusal: SyncRefusal, kept: { readonly type: string; readonly id: string } | null = null): Applied => ({ status: 'refused', refusal, moduleRefusal: kept })

/** A payload its module's body refuses: the first problem in words. */
function parsed<Schema extends z.ZodType>(schema: Schema, value: unknown): { ok: true; value: z.infer<Schema> } | { ok: false; refusal: SyncRefusal } {
  const result = schema.safeParse(value)
  if (result.success) return { ok: true, value: result.data }
  const issue = result.error.issues[0]
  return { ok: false, refusal: badEventRefusal(issue ? `${issue.message} (${issue.path.join('/') || 'payload'})` : 'the payload is not valid.') }
}

/** A module's error as a refusal: its own refusal (code and words, maybe fix and final), else by the error's code. */
export function refusalOfError(error: unknown): SyncRefusal | null {
  if (error instanceof ScanRefusedError) return moduleRefusal(error.refusal)
  if (error instanceof BundleRefusedError || error instanceof CutRefusedError) return moduleRefusal(error.refusal as ModuleRefusal)
  if (error instanceof PlantRefusedError) return moduleRefusal({ code: error.refusal.code, message: error.refusal.message, fix: error.refusal.fix })
  if (error instanceof OffStandardRefusedError) return moduleRefusal({ code: error.refusal.code, message: error.refusal.message, fix: error.refusal.fix })
  if (error instanceof CallRefusedError) return moduleRefusal({ code: error.refusal.code, message: error.refusal.message, fix: error.refusal.fix })
  if (error instanceof ClockRefusedError) return moduleRefusal({ code: error.refusal.code, message: error.refusal.message, fix: error.refusal.fix, final: error.refusal.final })
  if (error instanceof TimingRefusedError) return moduleRefusal({ code: error.refusal.code, message: error.refusal.message, fix: error.refusal.fix, final: error.refusal.final })
  if (error instanceof DispatchRefusedError) return moduleRefusal({ code: error.refusal.code, message: error.refusal.message, fix: error.refusal.fix })
  if (error instanceof InProcessRefusedError) return moduleRefusal({ code: error.refusal.code, message: error.refusal.message, fix: error.refusal.fix })
  // B-W2b-126
  if (error instanceof RepairRefusedError) return moduleRefusal({ code: error.refusal.code, message: error.refusal.message, ...(error.refusal.fix ? { fix: error.refusal.fix } : {}) })
  // B-W2b-125
  if (error instanceof IncidentRefusedError) return moduleRefusal({ code: error.refusal.code, message: error.refusal.message })
  // B-W2b-116
  if (error instanceof LayRefusedError) return moduleRefusal({ code: error.refusal.code, message: error.refusal.message })
  // B-W2b-117
  if (error instanceof CutIssueRefusedError) return moduleRefusal({ code: error.refusal.code, message: error.refusal.message })
  // B-W2b-292
  if (error instanceof TaskRefusedError) return moduleRefusal({ code: error.refusal.code, message: error.refusal.message })
  // B-W2b-299
  if (error instanceof CountScanRefusedError) return moduleRefusal({ code: error.refusal.code, message: error.refusal.message })
  // B-W2b-298
  if (error instanceof PickRefusedError) return moduleRefusal({ code: error.refusal.code, message: error.refusal.message })
  if (error instanceof SubstitutionRefusedError) return moduleRefusal({ code: error.refusal.code, message: error.refusal.message })
  if (error instanceof ScanIdsRefusedError) {
    const first = error.refusals[0]
    return first ? moduleRefusal({ code: first.code, message: first.message, fix: first.fix }) : moduleRefusal({ code: 'NUMBER_REFUSED', message: error.message })
  }
  if (error instanceof DomainError) return errorRefusal({ code: error.code, message: error.message, issues: error.issues })
  return null
}

const scanItem = batchContract.body.shape.items.element
const ACTION_OF = { 'production.scan.report': 'REPORT', 'production.scan.undo': 'UNDO', 'production.scan.ask': 'ASK_CORRECTION' } as const

async function applyScan(caller: CommandCaller, event: QueuedEvent, sentAt: string | undefined, workedAt: Date | null): Promise<Applied> {
  const item = parsed(scanItem, {
    ...event.payload,
    action: ACTION_OF[event.kind as keyof typeof ACTION_OF],
    clientScanId: event.clientEventId,
    ...(event.occurredAt ? { occurredAt: event.occurredAt } : {}),
    ...(event.workerId ? { workerId: event.workerId } : {}),
  })
  if (!item.ok) return refusedBy(item.refusal)
  const answer = (await sendBatch(caller, { ...(sentAt ? { sentAt } : {}), items: [item.value as BatchItem] }, { workedAt })).items[0]!
  if (answer.status === 'refused') return refusedBy(moduleRefusal(answer.refusal!), { type: 'FloorScanRefusal', id: answer.refusal!.refusalId })
  // owb-fl2 (S5): a second Done answers a basket's FORWARD move (no scan, no request).
  // The final inspection wrote this Done: the tablet's row says so and leaves the queue.
  const result = answer.inspectionId ? { type: 'Inspection', id: answer.inspectionId } : answer.scan ? { type: 'OperationScan', id: answer.scan.id } : answer.movedGroupId ? { type: 'BasketMove', id: answer.movedGroupId } : { type: 'ScanCorrectionRequest', id: answer.request!.id }
  return { status: answer.status, result }
}

const withWorkOrder = <Shape extends z.ZodRawShape>(body: z.ZodObject<Shape>) => body.extend({ workOrderId: id() })

async function applyCut(caller: CommandCaller, event: QueuedEvent, key: string): Promise<Applied> {
  const envelope = { clientEventId: event.clientEventId, ...(event.occurredAt ? { occurredAt: event.occurredAt } : {}) }
  if (event.kind === 'production.cut.remnant') {
    const body = parsed(withWorkOrder(remnantContract.body as z.ZodObject<z.ZodRawShape>).extend({ hideId: id() }), { ...event.payload, ...envelope })
    if (!body.ok) return refusedBy(body.refusal)
    const { workOrderId, hideId, remnant, note } = body.value as { workOrderId: string; hideId: string; remnant: { area: string; uom?: 'DM2' | 'FT2' | 'M2'; toLocationId: string } | null; note?: string | null }
    const result = await logCut(caller, workOrderId, { hideId, lines: [], done: { remnant }, note, ...envelope }, key)
    return { status: result.replayed ? 'duplicate' : 'accepted', result: result.cut ? { type: 'CutLog', id: result.cut.id } : { type: 'Hide', id: result.hide.id } }
  }
  const body = parsed(withWorkOrder(cutContract.body as z.ZodObject<z.ZodRawShape>), { ...event.payload, ...envelope })
  if (!body.ok) return refusedBy(body.refusal)
  const { workOrderId, ...input } = body.value as unknown as { workOrderId: string } & Parameters<typeof logCut>[2]
  const result = await logCut(caller, workOrderId, input, key)
  return { status: result.replayed ? 'duplicate' : 'accepted', result: result.cut ? { type: 'CutLog', id: result.cut.id } : { type: 'Hide', id: result.hide.id } }
}

async function applyBundle(caller: CommandCaller, event: QueuedEvent, key: string): Promise<Applied> {
  const body = parsed(withWorkOrder(makeBundlesContract.body as z.ZodObject<z.ZodRawShape>), { ...event.payload, clientEventId: event.clientEventId })
  if (!body.ok) return refusedBy(body.refusal)
  const { workOrderId, ...input } = body.value as unknown as { workOrderId: string } & Parameters<typeof makeBundles>[2]
  const result = await makeBundles(caller, workOrderId, input, key)
  const bundle = result.bundles[0]
  if (!bundle) return refusedBy(badEventRefusal('the make answered no bundle.'))
  return { status: result.replayed ? 'duplicate' : 'accepted', result: { type: 'Bundle', id: bundle.id } }
}

async function applyPlantReport(caller: CommandCaller, event: QueuedEvent, key: string): Promise<Applied> {
  const body = parsed(reportContract.body, { ...event.payload, ...(event.occurredAt ? { occurredAt: event.occurredAt } : {}) })
  if (!body.ok) return refusedBy(body.refusal)
  const result = await report(caller, body.value, key)
  return { status: result.replayed ? 'duplicate' : 'accepted', result: { type: 'MaintenanceRequest', id: result.request.id } }
}

/** B-W2b-29: a queued tile tapped or block ended, through the floor's own command (its key: `<device>.<client event id>`). */
async function applyOffStandard(caller: CommandCaller, event: QueuedEvent, key: string): Promise<Applied> {
  const envelope = { clientEventId: event.clientEventId, ...(event.occurredAt ? { occurredAt: event.occurredAt } : {}) }
  if (event.kind === 'production.offStandard.start') {
    const body = parsed(floorStartContract.body, { ...event.payload, ...envelope })
    if (!body.ok) return refusedBy(body.refusal)
    const result = await floorStart(caller, body.value, key)
    return { status: result.replayed ? 'duplicate' : 'accepted', result: { type: 'OffStandardEntry', id: result.block.id } }
  }
  const body = parsed(floorEndContract.body, { ...event.payload, ...envelope })
  if (!body.ok) return refusedBy(body.refusal)
  const result = await floorEnd(caller, body.value, key)
  return { status: result.replayed ? 'duplicate' : 'accepted', result: { type: 'OffStandardEntry', id: result.block.id } }
}

/** When it happened by the server's clock: the device's time, put right by how far its clock is off at the send. Null: the event has no time. */
export function pressedAt(occurredAt: string | undefined, sentAt: string | undefined): Date | null {
  const at = occurredAt ? parseInstant(occurredAt) : null
  const sent = sentAt ? parseInstant(sentAt) : null
  return at && sent ? new Date(at.getTime() + serverClock.now().getTime() - sent.getTime()) : at
}

/** B-W2b-35: a queued call or a step of one, through the calls' own commands (the key: `<device>.<client event id>`). */
async function applyCall(caller: CommandCaller, event: QueuedEvent, key: string, sentAt: string | undefined): Promise<Applied> {
  const occurredAt = event.occurredAt ? { occurredAt: event.occurredAt } : {}
  if (event.kind === 'andon.call.send') {
    const body = parsed(sendContract.body, { ...event.payload, clientEventId: event.clientEventId, ...occurredAt })
    if (!body.ok) return refusedBy(body.refusal)
    const result = await sendCall(caller, body.value, key, { workerId: event.workerId ?? null, at: pressedAt(event.occurredAt, sentAt) })
    return { status: result.replayed || result.existing ? 'duplicate' : 'accepted', result: { type: 'HelpCall', id: result.call.id } }
  }
  const body = parsed(queuedAnswerBody, { ...event.payload, ...occurredAt })
  if (!body.ok) return refusedBy(body.refusal)
  const { callId, step, ...rest } = body.value
  // By the server's clock: "I am here" said before the person called again must not count as said after it. Beside the body, which is the same
  // each time the answer is sent (its receipt knows it by that), while the clock of the send is not.
  const saidAt = pressedAt(event.occurredAt, sentAt)
  const context = caller.factoryContext
  const responder = context !== null && (holds(actorOf(context), PRODUCTION_CALLS_ANSWER) || (await answersThisAsFirstAider(caller, callId, step)))
  const result = !responder && (step === 'SOLVED' || step === 'CANCELLED') ? await closeAtStation(caller, callId, step, rest, key, saidAt) : await answerCall(caller, callId, step, rest, key, saidAt)
  return { status: result.replayed ? 'duplicate' : 'accepted', result: { type: 'HelpCall', id: result.call.id } }
}

/** B-W2b-49: a handover note kept offline, through its own command (the key: `<device>.<client event id>`). */
async function applyHandover(caller: CommandCaller, event: QueuedEvent, key: string): Promise<Applied> {
  const body = parsed(writeHandoverBody, { ...event.payload, ...(event.occurredAt ? { at: event.occurredAt } : {}) })
  if (!body.ok) return refusedBy(body.refusal)
  const result = await writeHandover(caller, body.value, key)
  return { status: result.replayed ? 'duplicate' : 'accepted', result: { type: 'HandoverNote', id: result.note.id } }
}

/** The next leader read a note while the network was gone. */
async function applyHandoverSeen(caller: CommandCaller, event: QueuedEvent, key: string): Promise<Applied> {
  const body = parsed(z.strictObject({ noteId: z.uuid(), version: z.number().int().positive().optional() }), event.payload)
  if (!body.ok) return refusedBy(body.refusal)
  const result = await seeHandover(caller, body.value.noteId, body.value.version, key)
  return { status: result.replayed ? 'duplicate' : 'accepted', result: { type: 'HandoverNote', id: result.note.id } }
}

/** B-W2b-33: a clock action kept offline, through the clock's own command (its key: `<device>.<client event id>`). */
async function applyClock(caller: CommandCaller, event: QueuedEvent, key: string, sentAt: string | undefined): Promise<Applied> {
  const body = parsed(queuedClockBody, { ...event.payload, clientEventId: event.clientEventId, ...(event.occurredAt ? { occurredAt: event.occurredAt } : {}) })
  if (!body.ok) return refusedBy(body.refusal)
  const result = await clockFromQueue(caller, { ...body.value, ...(event.workerId ? { workerId: event.workerId } : {}) }, key, sentAt)
  return { status: result.replayed ? 'duplicate' : 'accepted', result: { type: 'ClockEvent', id: result.id } }
}

/** B-W2b-40: a queued timing action, through the terminal's own command (its key: `<device>.<client event id>`). */
const TIMING = {
  'production.scan.start': { action: 'START', body: startBody },
  'production.scan.pause': { action: 'PAUSE', body: pauseBody },
  'production.scan.resume': { action: 'RESUME', body: resumeBody },
  'production.scan.handBack': { action: 'HAND_BACK', body: handBackBody },
  'production.scan.partial': { action: 'PARTIAL', body: partialBody },
} as const

async function applyTiming(caller: CommandCaller, event: QueuedEvent, workedAt: Date | null): Promise<Applied> {
  const spec = TIMING[event.kind as keyof typeof TIMING]
  const body = parsed(spec.body as z.ZodType, { ...event.payload, clientScanId: event.clientEventId, ...(event.occurredAt ? { occurredAt: event.occurredAt } : {}) })
  if (!body.ok) return refusedBy(body.refusal)
  const result = await timeOperation(caller, spec.action, { ...(body.value as Parameters<typeof timeOperation>[2]), workedAt })
  return { status: result.replayed ? 'duplicate' : 'accepted', result: { type: 'OperationScan', id: result.scan.id } }
}

/** B-W2b-47: a queued entry on behalf: the scans' report through onbehalf's own checks (the client event id is its clientScanId). */
async function applyOnBehalf(caller: CommandCaller, event: QueuedEvent, workedAt: Date | null): Promise<Applied> {
  const body = parsed(onBehalfBody, { ...event.payload, clientScanId: event.clientEventId, ...(event.occurredAt ? { occurredAt: event.occurredAt } : {}) })
  if (!body.ok) return refusedBy(body.refusal)
  const result = await reportOnBehalf(caller, body.value, { queued: true, workedAt })
  // owb-fl2 (S5): a second Done answers a basket's FORWARD move, or the ask for its new count (no scan), as applyScan answers it.
  const wrote = result.scan ? { type: 'OperationScan', id: result.scan.id } : result.movedGroupId ? { type: 'BasketMove', id: result.movedGroupId } : { type: 'ScanCorrectionRequest', id: result.countRequestId! }
  return { status: result.replayed ? 'duplicate' : 'accepted', result: wrote }
}

/** S5 N25: a queued start for a person: the START through onbehalf's own checks (the client event id is its clientScanId). */
async function applyStartFor(caller: CommandCaller, event: QueuedEvent, workedAt: Date | null): Promise<Applied> {
  const body = parsed(startForBody, { ...event.payload, clientScanId: event.clientEventId, ...(event.occurredAt ? { occurredAt: event.occurredAt } : {}) })
  if (!body.ok) return refusedBy(body.refusal)
  const result = await startFor(caller, body.value, { queued: true, workedAt })
  return { status: result.replayed ? 'duplicate' : 'accepted', result: { type: 'OperationScan', id: result.scan.id } }
}

/** B-W2b-47: a queued tick, through the checklists' own command (its key: `<device>.<client event id>`). */
async function applyTick(caller: CommandCaller, event: QueuedEvent): Promise<Applied> {
  const body = parsed(tickBody, { ...event.payload, clientEventId: event.clientEventId, ...(event.occurredAt ? { occurredAt: event.occurredAt } : {}) })
  if (!body.ok) return refusedBy(body.refusal)
  const result = await tickStep(caller, body.value)
  return { status: result.replayed ? 'duplicate' : 'accepted', result: { type: 'OperationChecklistResult', id: result.tick.id } }
}

/** B-W2b-47: a queued comment, through the floor notes' own command (its key: `<device>.<client event id>`). */
async function applyFloorNote(caller: CommandCaller, event: QueuedEvent): Promise<Applied> {
  const body = parsed(withWorkOrder(noteBody), { ...event.payload, clientEventId: event.clientEventId, ...(event.occurredAt ? { occurredAt: event.occurredAt } : {}) })
  if (!body.ok) return refusedBy(body.refusal)
  const { workOrderId, ...input } = body.value
  const result = await postFloorNote(caller, workOrderId, input)
  return { status: result.replayed ? 'duplicate' : 'accepted', result: { type: 'Message', id: result.messageId } }
}

/** B-W2b-96: a queued progress step of a machine request, through the plant's own command (its key: `<device>.<client event id>`). */
async function applyPlantProgress(caller: CommandCaller, event: QueuedEvent, key: string): Promise<Applied> {
  const body = parsed(queuedProgressBody, event.payload)
  if (!body.ok) return refusedBy(body.refusal)
  const { requestId, step, version } = body.value
  const result = await stepRequest(caller, requestId, step, version === undefined ? {} : { version }, key)
  return { status: result.replayed ? 'duplicate' : 'accepted', result: { type: 'MaintenanceRequest', id: result.request.id } }
}

/** B-W2b-99: a queued roving or end-of-line check, recorded in one step through its own command (the key: `<device>.<client event id>`). */
async function applyInProcess(caller: CommandCaller, event: QueuedEvent, key: string): Promise<Applied> {
  const body = parsed(openContract.body, event.payload)
  if (!body.ok) return refusedBy(body.refusal)
  if (!body.value.decision || (body.value.kind !== 'ROVING' && body.value.kind !== 'END_OF_LINE')) return refusedBy(badEventRefusal('only a roving or end-of-line check recorded in one step is kept offline (a first piece is signed online).'))
  const result = await openCheck(caller, body.value, key)
  return { status: 'accepted', result: { type: 'InProcessCheck', id: result.check.id } }
}

/** B-W2b-126: a queued repair scan, through the repair station's own command (its key: `<device>.<client event id>`). */
async function applyRepairScan(caller: CommandCaller, event: QueuedEvent, key: string): Promise<Applied> {
  const body = parsed(queuedScanBody, { ...event.payload, ...(event.occurredAt ? { occurredAt: event.occurredAt } : {}) })
  if (!body.ok) return refusedBy(body.refusal)
  const { reworkId, step, ...rest } = body.value
  if (step === 'OUT' && (rest.good === undefined || rest.scrap === undefined)) return refusedBy(badEventRefusal('a scan out says how many came out good and how many were scrapped.'))
  const result = await scanRepair(caller, reworkId, step, rest, key)
  return { status: result.replayed ? 'duplicate' : 'accepted', result: { type: 'ReworkOrder', id: result.repair.reworkId } }
}

/** B-W2b-125: a queued incident report, through the incidents' own command (its key: `<device>.<client event id>`). */
/** Something was said of this press while the queue was sending it: asked again. */
class PressMoved extends Error {}

async function applyIncidentReport(caller: CommandCaller, event: QueuedEvent, queued: QueuedContext, tries = 5): Promise<Applied> {
  const { tenantId, deviceId } = floorOf(caller)
  const system = queued.system?.(tenantId)
  const press = { deviceId, clientEventId: event.clientEventId }
  // One press, one incident: it may be here already, or settled by the safety people since it was refused.
  const before = system ? await pressSoFar(system, press) : null
  if (before?.end) {
    if (before.end.incidentId === null) refuse(refusalOf('REFUSED_REPORT_DONE'))
    return { status: 'duplicate', result: { type: 'Incident', id: before.end.incidentId! } }
  }
  const body = parsed(floorReportBody, { ...event.payload, ...(event.occurredAt ? { occurredAt: event.occurredAt } : {}) })
  if (!body.ok) return refusedBy(body.refusal)
  // Somebody of the office may press "Make the report" at this very moment: behind the lock of its refused lines nobody did.
  const stillOpen = async (tx: CommandTx) => {
    if (before && !(await standsStill(tx, press, before.stand))) throw new PressMoved()
  }
  try {
    const result = await reportFromFloor(caller, body.value, queued.key, { queued: true, pressedBy: queued.pressedBy ?? null, system, stillOpen })
    return { status: result.replayed ? 'duplicate' : 'accepted', result: { type: 'Incident', id: result.incident.id } }
  } catch (error) {
    if (error instanceof PressMoved && tries > 0) return applyIncidentReport(caller, event, queued, tries - 1)
    // Sent twice at once (a person signs in while the device sends it alone): the other one made it.
    const made = system ? (await pressSoFar(system, press)).end?.incidentId : null
    if (made) return { status: 'duplicate', result: { type: 'Incident', id: made } }
    throw error
  }
}

/** B-W2b-116: a queued roll, undo or count of a lay, through the lays' own commands (the key: `<device>.<client event id>`). */
async function applyLay(caller: CommandCaller, event: QueuedEvent, key: string): Promise<Applied> {
  const onLay = <Shape extends z.ZodRawShape>(body: z.ZodObject<Shape>) => body.extend({ layId: id() })
  const done = (replayed: boolean, layId: string): Applied => ({ status: replayed ? 'duplicate' : 'accepted', result: { type: 'Lay', id: layId } })
  if (event.kind === 'production.lay.roll') {
    const body = parsed(onLay(addRollContract.body), event.payload)
    if (!body.ok) return refusedBy(body.refusal)
    const { layId, ...input } = body.value
    return done((await addRoll(caller, layId, input, key)).replayed, layId)
  }
  if (event.kind === 'production.lay.undo') {
    const body = parsed(onLay(undoRollContract.body), event.payload)
    if (!body.ok) return refusedBy(body.refusal)
    const { layId, ...input } = body.value
    return done((await undoRoll(caller, layId, input, key)).replayed, layId)
  }
  const body = parsed(onLay(countLayContract.body), event.payload)
  if (!body.ok) return refusedBy(body.refusal)
  const { layId, ...input } = body.value
  return done((await countLay(caller, layId, input, key)).replayed, layId)
}

/** B-W2b-117: a queued trolley step, through the trolleys' own commands (the key: `<device>.<client event id>`). */
async function applyTrolley(caller: CommandCaller, event: QueuedEvent, key: string): Promise<Applied> {
  if (event.kind === 'production.trolley.load') {
    const body = parsed(loadTrolleyBody, event.payload)
    if (!body.ok) return refusedBy(body.refusal)
    const result = await loadTrolley(caller, body.value, key)
    return { status: result.replayed ? 'duplicate' : 'accepted', result: { type: 'CutIssue', id: result.trolley.id } }
  }
  if (event.kind === 'production.trolley.unload') {
    const body = parsed(unloadTrolleyBody, event.payload)
    if (!body.ok) return refusedBy(body.refusal)
    const result = await unloadTrolley(caller, body.value, key)
    return { status: result.replayed ? 'duplicate' : 'accepted', result: { type: 'CutIssue', id: result.trolley.id } }
  }
  if (event.kind === 'production.trolley.send') {
    const body = parsed(sendTrolleyBody, event.payload)
    if (!body.ok) return refusedBy(body.refusal)
    const result = await sendTrolley(caller, body.value, key)
    return { status: result.replayed ? 'duplicate' : 'accepted', result: { type: 'CutIssue', id: result.trolley.id } }
  }
  const body = parsed(receiveTrolleyBody, event.payload)
  if (!body.ok) return refusedBy(body.refusal)
  const result = await receiveTrolley(caller, body.value, key)
  return { status: result.replayed ? 'duplicate' : 'accepted', result: { type: 'CutIssue', id: result.trolley.id } }
}

/** B-W2b-214: a queued Seen, through the instructions' own command (its key: `<device>.<client event id>`). */
async function applyInstructionAck(caller: CommandCaller, event: QueuedEvent): Promise<Applied> {
  const body = parsed(seenBody, { ...event.payload, clientEventId: event.clientEventId, ...(event.occurredAt ? { occurredAt: event.occurredAt } : {}) })
  if (!body.ok) return refusedBy(body.refusal)
  const result = await acknowledge(caller, body.value)
  return { status: result.replayed ? 'duplicate' : 'accepted', result: { type: 'InstructionAcknowledgement', id: result.acknowledgement.id } }
}

/** B-W2b-226: a queued spec problem, through the change requests' own command (its key: `<device>.<client event id>`). */
async function applyChangeReport(caller: CommandCaller, event: QueuedEvent): Promise<Applied> {
  const body = parsed(floorRequestBody, { ...event.payload, clientEventId: event.clientEventId, ...(event.occurredAt ? { occurredAt: event.occurredAt } : {}) })
  if (!body.ok) return refusedBy(body.refusal)
  const result = await reportChangeFromFloor(caller, body.value)
  return { status: result.replayed ? 'duplicate' : 'accepted', result: { type: 'ChangeRequest', id: result.changeRequest.id } }
}

/**
 * owr-a-gh6 (glitch hunt 2026-12-07, row A8) — the warehouse acts the tablet tries online under the queue's own key (`<device>.<client
 * event id>`: put-away, bin move, a task's done, a count's unit and bin, a pick list's or a substitute's issue) carry the time of the TRY
 * in their payload: it wins over the queue's time (the item's `occurredAt`, a moment later). A replay after a lost answer is then the
 * same request as the try (the same hash under the same key: the try's receipt answers it); before, the time differed, the command
 * refused the key as used for another request (a conflict: "The office could not record it now") though the office had it. An older
 * kept item without its own time takes the queue's, as before.
 */
const timeFirst = (event: QueuedEvent, field: 'occurredAt' | 'scannedAt' = 'occurredAt'): Record<string, unknown> => ({ ...(event.occurredAt ? { [field]: event.occurredAt } : {}), ...event.payload })

/** B-W2b-292: a queued put-away or bin move, through the moves' own command (its key: `<device>.<client event id>`). */
async function applyMoveByScan(caller: CommandCaller, event: QueuedEvent, key: string): Promise<Applied> {
  const body = parsed(moveBody, timeFirst(event))
  if (!body.ok) return refusedBy(body.refusal)
  moveBodyProblems(body.value)
  const result = await moveByScan(caller, body.value, event.kind === 'inventory.putAway' ? 'PUT_AWAY' : 'MOVE', key)
  return { status: 'accepted', result: { type: 'StockMove', id: result.moveIds[0]! } }
}

/** B-W2b-292: a queued step of a warehouse task, through the tasks' own commands (the key: `<device>.<client event id>`). */
async function applyTaskStep(caller: CommandCaller, event: QueuedEvent, key: string): Promise<Applied> {
  const withTask = <Shape extends z.ZodRawShape>(body: z.ZodObject<Shape>) => body.extend({ taskId: id() })
  if (event.kind === 'inventory.task.done') {
    const body = parsed(withTask(doneBody), timeFirst(event))
    if (!body.ok) return refusedBy(body.refusal)
    const { taskId, ...rest } = body.value
    const result = await doneTask(caller, taskId, rest, key)
    return { status: 'accepted', result: { type: 'WarehouseTask', id: result.task.id } }
  }
  const body = parsed(withTask(stepBody), event.payload)
  if (!body.ok) return refusedBy(body.refusal)
  const { taskId, ...rest } = body.value
  const result = event.kind === 'inventory.task.take' ? await takeTask(caller, taskId, rest, key) : await giveBackTask(caller, taskId, rest, key)
  return { status: 'accepted', result: { type: 'WarehouseTask', id: result.task.id } }
}

/** B-W2b-299: a queued unit scan or a bin finished, through the counts' own commands (the key: `<device>.<client event id>`). */
async function applyCountScan(caller: CommandCaller, event: QueuedEvent, key: string): Promise<Applied> {
  if (event.kind === 'inventory.count.finishBin') {
    const body = parsed(countFinishBody.extend({ countId: id(), locationId: id() }), timeFirst(event))
    if (!body.ok) return refusedBy(body.refusal)
    const { countId, locationId, ...rest } = body.value
    const result = await finishCountBin(caller, countId, locationId, rest, key)
    return { status: 'accepted', result: { type: 'StockCount', id: result.count.id } }
  }
  const body = parsed(countScanBody.extend({ countId: id() }), timeFirst(event, 'scannedAt'))
  if (!body.ok) return refusedBy(body.refusal)
  const { countId, ...rest } = body.value
  const result = await scanCountUnit(caller, countId, rest, key)
  return { status: 'accepted', result: { type: 'StockCountScan', id: result.scanId } }
}

/** B-W2b-298: a queued issue from the pick list by bin, or an approved substitute's (the key: `<device>.<client event id>`). */
async function applyPickIssue(caller: CommandCaller, event: QueuedEvent, key: string): Promise<Applied> {
  if (event.kind === 'inventory.substitute.issue') {
    const body = parsed(substituteIssueBody.extend({ substitutionId: id() }), timeFirst(event))
    if (!body.ok) return refusedBy(body.refusal)
    const { substitutionId, ...rest } = body.value
    const result = await issueSubstitute(caller, substitutionId, rest, key)
    return { status: 'accepted', result: { type: 'MaterialSubstitution', id: result.substitution.id } }
  }
  const body = parsed(withWorkOrder(pickIssueContract.body), timeFirst(event))
  if (!body.ok) return refusedBy(body.refusal)
  const { workOrderId, ...rest } = body.value
  const result = await pickIssue(caller, workOrderId, rest, key)
  return { status: 'accepted', result: { type: 'StockMove', id: result.issue.id } }
}

/**
 * B-W2b-384: a queued scan into a carton, through the bench's own command (the key: `<device>.<client event id>`). A
 * packing rule of the database reached in a race (a hold placed between the check and the write) is refused in its words,
 * so the tablet does not send it again for ever.
 */
async function applyCartonScan(callers: PackCallers, event: QueuedEvent, key: string): Promise<Applied> {
  const body = parsed(scanContract.body.extend({ shipmentId: id() }), { ...event.payload, ...(event.occurredAt ? { occurredAt: event.occurredAt } : {}) })
  if (!body.ok) return refusedBy(body.refusal)
  const { shipmentId, ...rest } = body.value
  try {
    const result = await scanIntoCarton(callers, shipmentId, rest, key)
    return { status: 'accepted', result: { type: 'Parcel', id: result.scan.parcelId } }
  } catch (error) {
    const cause = (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: unknown; originalMessage?: unknown } } } } | null)?.meta?.driverAdapterError?.cause
    const words = cause?.originalCode === '23514' && typeof cause.originalMessage === 'string' ? databasePackingRefusal(cause.originalMessage) : null
    if (words) return refusedBy(moduleRefusal({ code: words.path.slice(words.path.indexOf('/') + 1), message: words.message }))
    // These words are kept and read again: what a piece of an order for named people is does not stand in them.
    throw await refusalWithoutNames(callers.caller, { shipmentId, said: [rest.code] }, error)
  }
}

export interface QueuedContext {
  readonly key: string
  readonly sentAt?: string | undefined
  /** When it was done, by the server's clock (production/scans/worked-at); null: nobody can say. */
  readonly workedAt?: Date | null | undefined
  /** The device's tenant acting as the system (platform/files systemCallerOf): what a module reads for the floor beyond its role. */
  readonly system?: ((tenantId: string) => CommandCaller) | undefined
  /** The report of an accident: who pressed it (null: nobody knows). Never simply who is signed in now. */
  readonly pressedBy?: string | null | undefined
}

/**
 * Applies one event through its module. `key`: the module command's Idempotency-Key (`<device>.<client event id>`); a
 * module refusal or a domain error is a refusal, anything else is thrown (the send fails; resending it is safe).
 */
export async function applyQueued(caller: CommandCaller, event: QueuedEvent, context: QueuedContext): Promise<Applied> {
  const workedAt = context.workedAt ?? null
  try {
    switch (event.kind) {
      case 'production.scan.report':
      case 'production.scan.undo':
      case 'production.scan.ask':
        return await applyScan(caller, event, context.sentAt, workedAt)
      case 'production.cut.log':
      case 'production.cut.remnant':
        return await applyCut(caller, event, context.key)
      case 'production.bundles.make':
        return await applyBundle(caller, event, context.key)
      case 'plant.report':
        return await applyPlantReport(caller, event, context.key)
      case 'production.offStandard.start':
      case 'production.offStandard.end':
        return await applyOffStandard(caller, event, context.key)
      case 'andon.call.send':
      case 'andon.call.answer':
        return await applyCall(caller, event, context.key, context.sentAt)
      case 'people.clock.record':
        return await applyClock(caller, event, context.key, context.sentAt)
      case 'production.scan.start':
      case 'production.scan.pause':
      case 'production.scan.resume':
      case 'production.scan.handBack':
      case 'production.scan.partial':
        return await applyTiming(caller, event, workedAt)
      case 'production.scan.onBehalf':
        return await applyOnBehalf(caller, event, workedAt)
      case 'production.scan.onBehalfStart':
        return await applyStartFor(caller, event, workedAt)
      case 'production.checklist.tick':
        return await applyTick(caller, event)
      case 'production.floorNote.post':
        return await applyFloorNote(caller, event)
      case 'andon.handover.write':
        return await applyHandover(caller, event, context.key)
      case 'plant.request.progress':
        return await applyPlantProgress(caller, event, context.key)
      case 'quality.inprocess.record':
        return await applyInProcess(caller, event, context.key)
      case 'quality.final.record':
      case 'quality.incoming.record':
      case 'quality.inprocess.results':
        return await recordFromQueue(caller, { clientEventId: event.clientEventId, kind: event.kind, payload: event.payload }, context.key)
      case 'production.repair.scan':
        return await applyRepairScan(caller, event, context.key)
      case 'safety.incident.report':
        return await applyIncidentReport(caller, event, context)
      // B-W2b-116
      case 'production.lay.roll':
      case 'production.lay.undo':
      case 'production.lay.count':
        return await applyLay(caller, event, context.key)
      // B-W2b-117
      case 'production.trolley.load':
      case 'production.trolley.unload':
      case 'production.trolley.send':
      case 'production.trolley.receive':
        return await applyTrolley(caller, event, context.key)
      // B-W2b-214
      case 'production.instruction.ack':
        return await applyInstructionAck(caller, event)
      // B-W2b-226
      case 'product.change.report':
        return await applyChangeReport(caller, event)
      // B-W2b-292
      case 'inventory.putAway':
      case 'inventory.binMove':
        return await applyMoveByScan(caller, event, context.key)
      case 'inventory.task.take':
      case 'inventory.task.giveBack':
      case 'inventory.task.done':
        return await applyTaskStep(caller, event, context.key)
      // B-W2b-299
      case 'inventory.count.scan':
      case 'inventory.count.finishBin':
        return await applyCountScan(caller, event, context.key)
      // B-W2b-298
      case 'inventory.pick.issue':
      case 'inventory.substitute.issue':
        return await applyPickIssue(caller, event, context.key)
      // B-W2b-384
      case 'shipping.carton.scan':
        if (!context.system) throw new Error('A queued carton scan needs the system caller of its request.')
        return await applyCartonScan({ caller, system: context.system }, event, context.key)
      // owb-fl3 (S5 floor): Do this first, Will be late, Tell the office (lead 88, shared-asks 09:15)
      case 'production.baskets.flag':
      case 'production.baskets.late':
      case 'floor.suggestion':
      // owb-fl-lm4 (S5 LM round): the team leader's Team card.
      case 'production.team.missing':
      case 'production.team.ask':
        return await applyBasketSignal(caller, event, context.key)
      // owb-fl2 (S5 floor): Move by hand (FORWARD, Take it here, BACK) and its Undo.
      case 'production.baskets.move':
      case 'production.baskets.moveUndo':
        return await applyBasketMove(caller, event, context.key)
      case 'andon.handover.seen':
        return await applyHandoverSeen(caller, event, context.key)
      // The team leader's share-out.
      case 'production.dispatch.give':
        return await applyShareOut(caller, event, context.key)
    }
  } catch (error) {
    const refusal = refusalOfError(error)
    if (refusal) return refusedBy(refusal)
    throw error
  }
}
