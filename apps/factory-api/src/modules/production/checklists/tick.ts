import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { overrideOutcome, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import { can, holds } from '@nexus/factory-domain/core/permissions'
import { parseInstant, toUtcIso } from '@nexus/factory-domain/core/time'
import { noPhotoCheck, openSteps, photoNeededRefusal, stepsClosedRefusal, stepUnknownRefusal, standingTicks, type ChecklistOutcome } from '@nexus/factory-domain/production/checklists/rules'
import { PRODUCTION_SCAN_OVERRIDE } from '@nexus/factory-domain/production/guards/permissions'
import { clientIdReusedRefusal, standingKey, standingScans, subjectRefusal } from '@nexus/factory-domain/production/scans/rules'
import { command, IdempotencyKeyReusedError, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf, type FloorContext } from '../../../core/context'
import { passChecks } from '../../../platform/overrides/overrides'
import { lockBundleForScan, readBundleByCode } from '../bundles/store'
import { floorOf, refuse as refuseScan } from '../scans/access'
import { refuseIfHeld } from '../scans/scans'
import { lockBundleScans, readBundleScans, readHeader, readOperations, scanWorkOrderLock } from '../scans/store'
import { floorRecordSubjectFor, hasAcknowledgedNotice } from '../settings/subject'
import { employeesOf } from '../terminal/store'
import { resolveBundle, type BundleRef } from '../terminal/timing'
import { readTickByClient, readTicks, stepsOfOperation, TICK, type TickRow } from './store'
import { checklistView, floorViewerOf, tickNames, type ChecklistView } from './views'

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
 */

export interface TickInput extends BundleRef {
  readonly workOrderOperationId: string
  readonly clientEventId: string
  readonly stepCode: string
  readonly outcome?: ChecklistOutcome | undefined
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
  readonly checklist: ChecklistView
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
    const ticks = await readTicks(db, bundleId, workOrderOperationId)
    return { tick, checklist: checklistView(await stepsOfOperation(db, workOrderOperationId), ticks, viewer, await tickNames(db, ticks, viewer, holds(actorOf(context), 'floor.lead'))) }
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
  if (!locked) throw new NotFoundError('Not a bundle ticket of this site.')
  await lockBundleScans(tx, context.tenantId, locked.bundle.siteId, locked.bundle.id)
  await refuseIfHeld(tools, locked.bundle.id, workOrderId)
  const workOrder = (await readHeader(tx, workOrderId))!
  const operation = (await readOperations(tx, workOrder.id)).find((entry) => entry.id === input.workOrderOperationId)
  if (!operation) refuseScan({ code: 'NOT_AN_OPERATION', message: `This is not an operation of work order ${workOrder.number}.`, fix: 'Scan the bundle again and pick one of its operations.', final: true })
  const steps = await stepsOfOperation(tx, operation!.id)
  const step = steps.find((entry) => entry.code === input.stepCode)
  if (!step) refuseScan(stepUnknownRefusal(input.stepCode))
  if (standingScans(await readBundleScans(tx, locked.bundle.id)).has(standingKey(locked.bundle.id, operation!.id))) refuseScan(stepsClosedRefusal(locked.bundle.code))
  // owb-fl-f1a: a step proved by a photo takes no plain tick (DONE nor NOT_APPLICABLE): its photo comes through the basket's QC
  // photo route (baskets/photo.ts), which writes the tick with it.
  // owr-ov-c5 (C33): the team leader's "No photo possible" passes it with the reason and the PIN: a NOT_APPLICABLE tick, no photo.
  if (step!.photo && !noPhoto.signer) refuseScan(photoNeededRefusal(step!))
  const noPhotoPassed = step!.photo === true && (await passChecks(tools, [noPhotoCheck(step!)], noPhoto.override)).length > 0
  const viewer = await floorViewerOf(tx, context)
  const acknowledged = viewer.scanSubject === 'WORKER' ? await hasAcknowledgedNotice(tx, workOrder.siteId, context.actorId) : false
  const notNamed = subjectRefusal({ scanSubject: viewer.scanSubject, workerId: context.actorId, acknowledged, stationId: viewer.stationId })
  if (notNamed) refuseScan(notNamed)
  const ticks = await readTicks(tx, locked.bundle.id, operation!.id)
  const outcome: ChecklistOutcome = noPhotoPassed ? 'NOT_APPLICABLE' : (input.outcome ?? 'DONE')
  const stands = standingTicks(ticks).get(input.stepCode)
  if (stands?.outcome === outcome) throw new SameOutcome(plain(stands))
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
