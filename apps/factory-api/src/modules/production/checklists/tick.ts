import { inWords, NotFoundError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { overrideOutcome, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import { can, holds } from '@nexus/factory-domain/core/permissions'
import { parseInstant, toUtcIso } from '@nexus/factory-domain/core/time'
import { effectiveMoves } from '@nexus/factory-domain/production/baskets/place'
import { basketRoute } from '@nexus/factory-domain/production/baskets/route'
import { noPhotoCheck, nothingTickedRefusal, openSteps, photoNeededRefusal, pointsRefusal, stepsClosedRefusal, stepUnknownRefusal, standingTicks, type ChecklistOutcome } from '@nexus/factory-domain/production/checklists/rules'
import { PRODUCTION_SCAN_OVERRIDE } from '@nexus/factory-domain/production/guards/permissions'
import { notOnIt, tilePointsProblem } from '@nexus/factory-domain/quality/final/tiles'
import { clientIdReusedRefusal, standingKey, standingScans, subjectRefusal, unknownBundleRefusal } from '@nexus/factory-domain/production/scans/rules'
import { command, IdempotencyKeyReusedError, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf, type FloorContext } from '../../../core/context'
import { passChecks } from '../../../platform/overrides/overrides'
import { readEdits, readMoves } from '../baskets/store'
import { lockBundleForScan, readBundleByCode } from '../bundles/store'
import { floorOf, refuse as refuseScan } from '../scans/access'
import { refuseIfHeld } from '../scans/scans'
import { lockBundleScans, readBundleScans, readHeader, readOperations, scanWorkOrderLock } from '../scans/store'
import { floorRecordSubjectFor, hasAcknowledgedNotice } from '../settings/subject'
import { employeesOf } from '../terminal/store'
import { resolveBundle, type BundleRef } from '../terminal/timing'
import { readTickByClient, readTicks, stepsOfOperation, TICK, type TickRow } from './store'
import { basketStepsAt, ticksThatCount, type BasketStep } from './tiles'
import { basketChecklist, floorViewerOf, type BasketChecklistView } from './views'

/**
 * A step ticked inside an operation (B-W2b-47; MES-102): ONE command on the floor (production.scan, its own site), keyed
 * `<device>.<clientEventId>`, in the scans' lock order, so a tick and the bundle's Finish take turns: the report sees every
 * tick before it, a tick after the report is refused. Who: the signed-in worker, or the station where the site records
 * stations, by the site's floor rules (the database's guard is the last word: the work order open and not held, the bundle
 * ACTIVE). The same outcome again answers the tick that stands and writes nothing; another outcome is a new row that
 * stands from now on (factory-domain checklists/rules: a wrong tick is never removed).
 *
 * owr-ov-c5 (BLOCKS.md C33; the Owner's override rule of 12-03/04): "No photo possible". A plain tick on a step proved by a photo is
 * refused (CHECKLIST_PHOTO_NEEDED) — except for a team leader (production.scan.override at the work order's site): the kit's 409
 * `override/NO_PHOTO` asks the reason first; with it, the PIN (the route's floor step-up, asked only then: the PIN never reaches this
 * module), then ONE NOT_APPLICABLE tick with no photo, which meets the step (checklists/rules stepMet), its audit row `overridden`. A
 * queued tick (the offline queue: no PIN) never passes it.
 *
 * A tile of the final check (./tiles.ts): its tick carries the points that stood on the screen, each good or not on this garment; the
 * check a person signs counts their own ticks, so another person's tick is no "same outcome". A tick by mistake is taken off again
 * (TAKEN_OFF: a row more; the step is open) until the step is reported.
 */

export interface TickInput extends BundleRef {
  readonly workOrderOperationId: string
  readonly clientEventId: string
  readonly stepCode: string
  readonly outcome?: ChecklistOutcome | undefined
  /** A tile of the final check: its points as they stood on the screen (quality/final/tiles: good, or `NA_` not on this garment). */
  readonly points?: readonly string[] | undefined
  readonly occurredAt?: string | undefined
  /** owr-ov-c5 (C33): "No photo possible" — `{ reason, codes: ['NO_PHOTO'] }`, the team leader's, signed with the PIN. */
  readonly override?: OverrideInput | undefined
}

/** owr-ov-c5 (C33): the route's floor step-up (the PIN), asked once the reason is given; none from the offline queue. */
export interface TickOptions {
  readonly stepUp?: (() => void) | undefined
}

export interface TickAnswer {
  readonly tick: { readonly id: string; readonly stepCode: string; readonly outcome: ChecklistOutcome; readonly at: string }
  readonly checklist: BasketChecklistView
}

const keyOf = (context: FloorContext, clientEventId: string) => `${context.deviceId}.${clientEventId}`

/** A tick as a command answers it: plain JSON. */
interface Ticked extends TickOf {
  readonly bundleId: string
  readonly workOrderOperationId: string
}
type TickOf = TickAnswer['tick']

const plain = (row: TickRow): Ticked => ({ id: row.id, bundleId: row.bundleId, workOrderOperationId: row.workOrderOperationId, stepCode: row.stepCode, outcome: row.outcome as ChecklistOutcome, at: toUtcIso(row.serverTime) })

/** The same tile tapped again: nothing to write; the answer is the tick that stands (thrown out of the command). */
class SameOutcome extends Error {
  constructor(readonly tick: Ticked) {
    super('The step stands as it is.')
  }
}

async function answerOf(caller: CommandCaller, context: FloorContext, row: Ticked): Promise<TickAnswer> {
  const { bundleId, workOrderOperationId, ...tick } = row
  return caller.withClient(async (db) => {
    const viewer = await floorViewerOf(db, context)
    return { tick, checklist: await basketChecklist(db, { bundleId, operationId: workOrderOperationId, viewer, lead: holds(actorOf(context), 'floor.lead'), check: true }) }
  })
}

/** A resend under the same client event id: the tick recorded first (same step and bundle), else CLIENT_ID_REUSED. */
async function sentBefore(caller: CommandCaller, context: FloorContext, input: TickInput): Promise<Ticked | null> {
  const row = await caller.withClient((db) => readTickByClient(db, context.deviceId, input.clientEventId))
  if (!row) return null
  // The code sent again names the same bundle (its ticket, an old ticket or one of its coupons: readBundleByCode reads them all).
  const named = input.bundleId ?? (input.code !== undefined ? (await caller.withClient((db) => readBundleByCode(db, input.code!.trim().toUpperCase())))?.id : undefined)
  if (row.stepCode !== input.stepCode || row.workOrderOperationId !== input.workOrderOperationId || named !== row.bundleId) refuseScan(clientIdReusedRefusal(input.clientEventId))
  return plain(row)
}

export async function tickStep(caller: CommandCaller, input: TickInput, options: TickOptions = {}): Promise<TickAnswer & { readonly replayed: boolean }> {
  const context = floorOf(caller)
  const before = await sentBefore(caller, context, input)
  if (before) return { ...(await answerOf(caller, context, before)), replayed: true }
  const { bundle, scanned, workOrder } = await resolveBundle(caller, context, input)
  const deviceTime = input.occurredAt ? parseInstant(input.occurredAt) : null
  // owr-ov-c5 (C33): who may sign "No photo possible" here (online only: the PIN), and the PIN once a reason passes the photo step.
  const signer = options.stepUp !== undefined && can(actorOf(context), PRODUCTION_SCAN_OVERRIDE, { companyId: workOrder.companyId, siteId: workOrder.siteId })
  const signed = signer && input.override ? await noPhotoSigned(caller, input, options.stepUp!) : false
  try {
    const { result, replayed } = await command(
      caller,
      { name: 'production.tickChecklistStep', idempotencyKey: keyOf(context, input.clientEventId), input: { ...input, bundleId: bundle.id }, ...(deviceTime ? { deviceTime } : {}) },
      (tools) => tickInCommand(tools, context, input, bundle.id, bundle.workOrderId, scanned, deviceTime, { signer, override: signed ? input.override : undefined }),
    )
    return { ...(await answerOf(caller, context, result)), replayed }
  } catch (error) {
    if (error instanceof SameOutcome) return { ...(await answerOf(caller, context, error.tick)), replayed: true }
    if (error instanceof IdempotencyKeyReusedError) refuseScan(clientIdReusedRefusal(input.clientEventId))
    // The same tick sent twice at once (the unique key refused the second): the first one's record is the answer.
    const first = await sentBefore(caller, context, input).catch(() => null)
    if (first) return { ...(await answerOf(caller, context, first)), replayed: true }
    throw error
  }
}

/**
 * owr-ov-c5 (C33): the step named is a photo step and the reason passes it — then the PIN (the step-up throws its 403 until it is
 * proved). The command reads the step again; an override not signed here counts for nothing there.
 */
async function noPhotoSigned(caller: CommandCaller, input: TickInput, stepUp: () => void): Promise<boolean> {
  const step = (await caller.withClient((db) => stepsOfOperation(db, input.workOrderOperationId))).find((entry) => entry.code === input.stepCode)
  if (step?.photo !== true || overrideOutcome([noPhotoCheck(step)], input.override).overridden.length === 0) return false
  stepUp()
  return true
}

/**
 * The points a tick answers. A tile that is no step of the routing always names them; the routing's own step may be ticked plainly (it
 * then says its own word only). At packing each tile IS one point, its word on the button: a plain tick answers it.
 */
function pointsOf(step: BasketStep, input: TickInput, packing: boolean): { readonly marks: readonly string[]; readonly problem: string | null } {
  const outcome = input.outcome ?? 'DONE'
  const sent = input.points ?? []
  if (outcome !== 'DONE') return { marks: [], problem: sent.length > 0 ? `${step.words}: only a tick answers points.` : null }
  const marks = sent.length === 0 && packing && step.points?.length === 1 ? [...step.points] : sent
  if (marks.length === 0 && !step.tile) return { marks, problem: null }
  return { marks, problem: tilePointsProblem(step, marks) }
}

interface NoPhotoPass {
  /** The caller may sign "No photo possible" (production.scan.override at the site, online). */
  readonly signer: boolean
  /** The reason, once the PIN was proved for it. */
  readonly override: OverrideInput | undefined
}

async function tickInCommand(tools: CommandTools, context: FloorContext, input: TickInput, bundleId: string, workOrderId: string, scanned: string, deviceTime: Date | null, noPhoto: NoPhotoPass): Promise<Ticked> {
  const { tx, now } = tools
  await scanWorkOrderLock(tx, context.tenantId, workOrderId)
  const locked = await lockBundleForScan(tx, bundleId, scanned)
  if (!locked) throw new NotFoundError(unknownBundleRefusal().message)
  await lockBundleScans(tx, context.tenantId, locked.bundle.siteId, locked.bundle.id)
  await refuseIfHeld(tools, locked.bundle.id, workOrderId)
  const workOrder = (await readHeader(tx, workOrderId))!
  const operations = await readOperations(tx, workOrder.id)
  const operation = operations.find((entry) => entry.id === input.workOrderOperationId)
  if (!operation) refuseScan({ code: 'NOT_AN_OPERATION', ...inWords(`This is not an operation of work order ${workOrder.number}.`, `Questa non è una fase dell’ordine di lavoro ${workOrder.number}.`), fix: 'Scan the bundle again and pick one of its operations.', final: true })
  const moves = (await readMoves(tx, [locked.bundle.id])).get(locked.bundle.id) ?? []
  const route = basketRoute(operations, (await readEdits(tx, [locked.bundle.id])).get(locked.bundle.id) ?? [])
  const at = await basketStepsAt(tx, { workOrder, route, operationId: operation!.id, bundleId: locked.bundle.id, moves })
  const steps = at.steps
  const step = steps.find((entry) => entry.code === input.stepCode)
  if (!step) refuseScan(stepUnknownRefusal(input.stepCode))
  const off = input.outcome === 'TAKEN_OFF'
  // A screen from before may still answer a point that this garment has not: that answer says nothing.
  const onIt = (mark: string): boolean => !at.notOnIt.some((code) => mark === code || mark === notOnIt(code))
  const points = pointsOf(step!, input.points ? { ...input, points: input.points.filter(onIt) } : input, at.way === null)
  if (points.problem) refuseScan(pointsRefusal(points.problem))
  // Reported: its steps are closed — unless a hand put the basket back since (whatever for), where the final check may ask a new round of ticks.
  const reported = standingScans(await readBundleScans(tx, locked.bundle.id)).get(standingKey(locked.bundle.id, operation!.id))
  const back = effectiveMoves(moves).filter((move) => move.kind !== 'FORWARD').at(-1)?.serverTime ?? null
  if (reported && !(at.tiles.length > 0 && back !== null && back.getTime() > reported.serverTime.getTime())) refuseScan(stepsClosedRefusal(locked.bundle.code))
  // owb-fl-f1a: a step proved by a photo takes no plain tick (DONE nor NOT_APPLICABLE): its photo comes through the basket's QC
  // photo route (baskets/photo.ts), which writes the tick with it.
  // owr-ov-c5 (C33): the team leader's "No photo possible" passes it with the reason and the PIN: a NOT_APPLICABLE tick, no photo.
  if (step!.photo && !off && !noPhoto.signer) refuseScan(photoNeededRefusal(step!))
  const noPhotoPassed = step!.photo === true && !off && (await passChecks(tools, [noPhotoCheck(step!)], noPhoto.override)).length > 0
  const viewer = await floorViewerOf(tx, context)
  const acknowledged = viewer.scanSubject === 'WORKER' ? await hasAcknowledgedNotice(tx, workOrder.siteId, context.actorId) : false
  const notNamed = subjectRefusal({ scanSubject: viewer.scanSubject, workerId: context.actorId, acknowledged, stationId: viewer.stationId })
  if (notNamed) refuseScan(notNamed)
  const ticks = ticksThatCount(at, await readTicks(tx, locked.bundle.id, operation!.id))
  const outcome: ChecklistOutcome = noPhotoPassed ? 'NOT_APPLICABLE' : (input.outcome ?? 'DONE')
  const stands = standingTicks(ticks).get(input.stepCode)
  if (off && !stands) refuseScan(nothingTickedRefusal(step!))
  // On a tile the tick is one person's answer: the same one again only when it is theirs, with the same points.
  const theirs = !step!.points || stands?.workerId === null || (viewer.scanSubject === 'WORKER' && stands?.workerId === context.actorId)
  if (stands?.outcome === outcome && theirs && [...stands.points].sort().join() === [...points.marks].sort().join()) throw new SameOutcome(plain(stands))
  const subject = await floorRecordSubjectFor(tx, { siteId: workOrder.siteId, workerId: context.actorId, stationId: viewer.stationId })
  const employees = subject.workerId ? await employeesOf(tx, [subject.workerId]) : new Map<string, string | null>()
  const row = await tx.operationChecklistResult.create({
    data: {
      id: newId(),
      siteId: workOrder.siteId,
      workOrderId: workOrder.id,
      workOrderOperationId: operation!.id,
      bundleId: locked.bundle.id,
      stepCode: input.stepCode,
      outcome,
      points: [...points.marks],
      workerId: subject.workerId,
      employeeId: subject.workerId ? (employees.get(subject.workerId) ?? null) : null,
      stationId: subject.stationId,
      deviceId: context.deviceId,
      clientEventId: input.clientEventId,
      deviceTime,
      serverTime: now,
      createdById: subject.workerId ? context.actorId : null,
    },
    select: TICK,
  })
  const open = openSteps(steps, [...ticks, row]).length
  tools.audit({ action: 'production.tickChecklistStep', recordType: 'OperationChecklistResult', recordId: row.id, companyId: workOrder.companyId, siteId: workOrder.siteId, after: { workOrderId: workOrder.id, bundleId: locked.bundle.id, operationId: operation!.id, stepCode: row.stepCode, outcome, workerId: subject.workerId, stationId: subject.stationId } })
  tools.emit({
    type: 'production.checklist_step_ticked',
    subject: workOrder.id,
    companyId: workOrder.companyId,
    siteId: workOrder.siteId,
    payload: { workOrderId: workOrder.id, number: workOrder.number, siteId: workOrder.siteId, bundleId: locked.bundle.id, operationId: operation!.id, stepCode: row.stepCode, outcome, open },
  })
  return plain(row)
}
