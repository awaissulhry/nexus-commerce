import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import type { CheckResult, OverrideInput } from '@nexus/factory-domain/core/overrides'
import { businessDate, toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { TEAM_DAY_REFUSALS } from '@nexus/factory-domain/production/baskets/team-day'
import { HAND_REFUSALS, isRefusal, rowGives, withdrawPlan, type WithdrawPlan } from '@nexus/factory-domain/production/dispatch/hand'
import { PRODUCTION_DISPATCH_MANAGE } from '@nexus/factory-domain/production/dispatch/permissions'
import { DISPATCH_REFUSALS, isPastDay } from '@nexus/factory-domain/production/dispatch/rules'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { passChecks } from '../../../platform/overrides/overrides'
import { assertPersonDecides } from '../../people/privacy/decide'
import { trackActs, type TrackAct, type TrackBy } from '../history/track'
import { systemView } from '../scans/access'
import type { Reader } from '../scans/store'
import { contextOf, knownSite, refuse, type DispatchContext } from './access'
import { assignmentView, emitChange } from './assignments'
import { givesToday, todayAt } from './gives'
import { heldBack } from './held-back'
import { orderBaskets } from './order-baskets'
import { ownTeamChecks, type WholeStep } from './own-team'
import { assignmentRow, lockDay, workerOf, type AssignmentRow } from './store'
import type { SiteRow } from '../../planning/store'

/**
 * S5 N25 — Take back, any time (G2; session-5 plan.md § 2 N25 "Take back = NEW POST /production/dispatch/assignments/:id/withdraw (any
 * time, leader and office). Today only a 2-minute Undo exists."; § 3 "Nothing deleted: Take back = a NEW row"):
 *
 *   POST /production/dispatch/assignments/:assignmentId/withdraw   { version, bundleIds?, reason?, override? }
 *        a give of today taken back from its person: the baskets named (none: the whole give; a give of the whole step is taken back
 *        whole), whatever device or person made it, at any time of the day. office + floor; production.dispatch.manage.
 *   POST /production/dispatch/orders/:salesOrderId/withdraw        { workerId, reason?, override? }
 *        the matching take back of a whole order: every basket of the order given to that person today (on the floor: the leader's
 *        team's baskets of the order), in ONE command, ONE history group.
 *        A give of a whole step that also holds another order's baskets stays; the answer names it (`left`; alone: WHOLE_STEP_SHARED).
 *
 * Nothing official is deleted: the history (BasketTrack, append-only) keeps the give and adds a NEW row TAKEN_BACK naming the give it
 * ends (endsId: the give's own open row of the basket, never a Start for of the same person), with who, when, the device and the words. The day's plan of work
 * (DispatchAssignment) follows helper A's take back and the office's remove: a row that keeps baskets keeps them (its list shrinks,
 * version + 1), a row that keeps none goes; its audit row keeps the row as it was (`before`). The floor database role deletes no
 * DispatchAssignment (the floor role deletes nothing), so on the floor the checks run first (the session, the right at its site, a person
 * decides, the own team) and the write runs in the tenant's system view, as take-back.ts does: the audit row and the history name the
 * floor's worker and device. A past day stays as it was (PAST_DAY). The own-team check (G8, ./own-team.ts): another team's basket is a
 * warning passed with a reason; another team's restricted order refuses.
 */

export interface WithdrawBody {
  readonly version: number
  readonly bundleIds?: readonly string[] | undefined
  readonly reason?: string | undefined
  readonly override?: OverrideInput | undefined
}

export interface OrderWithdrawBody {
  readonly workerId: string
  readonly reason?: string | undefined
  readonly override?: OverrideInput | undefined
}

/** The audit action of a take back (one row per give row changed). */
export const WITHDRAW_ACTION = 'production.withdrawGive'

/** Who takes it back, as the audit and the history say it (the floor's worker and device; the office's own context needs none). */
const byOf = (context: DispatchContext): TrackBy | undefined => (context.audience === 'floor' ? { workerId: context.actorId, deviceId: context.deviceId } : undefined)

/** Where the write runs: the office as itself; the floor in the tenant's system view (see the file's head). */
const writerOf = (caller: CommandCaller, context: DispatchContext): CommandCaller => (context.audience === 'floor' ? systemView(caller) : caller)

/** One give row taken back (all or some of its baskets), inside the act's command: the plan, the write, the audit, the event, the history. */
async function withdrawRow(
  tools: CommandTools,
  input: { readonly context: DispatchContext; readonly site: Pick<SiteRow, 'id' | 'companyId'>; readonly day: BusinessDate; readonly row: AssignmentRow; readonly plan: WithdrawPlan; readonly reason: string | null; readonly groupId?: string | undefined },
): Promise<{ readonly removed: string | null; readonly kept: AssignmentRow | null }> {
  const { tx, now } = tools
  const { row, plan, site, context } = input
  if (plan.kept) {
    const { count } = await tx.dispatchAssignment.updateMany({ where: { id: row.id, version: row.version }, data: { bundleIds: [...plan.kept], version: { increment: 1 }, updatedAt: now } })
    if (count !== 1) refuse(DISPATCH_REFUSALS.STALE)
  } else {
    const { count } = await tx.dispatchAssignment.deleteMany({ where: { id: row.id, version: row.version } })
    if (count !== 1) refuse(DISPATCH_REFUSALS.STALE)
  }
  const by = byOf(context)
  tools.audit({
    action: WITHDRAW_ACTION,
    recordType: 'DispatchAssignment',
    recordId: row.id,
    companyId: site.companyId,
    siteId: site.id,
    before: { workDate: input.day, stationId: row.stationId, workOrderOperationId: row.workOrderOperationId, bundleIds: [...row.bundleIds], workerId: row.workerId },
    after: { takenBack: [...plan.taken], kept: plan.kept ? [...plan.kept] : [], ...(by ? { byWorkerId: by.workerId, deviceId: by.deviceId } : {}), at: toUtcIso(now) },
    ...(input.reason ? { reason: input.reason } : {}),
  })
  emitChange(tools, site, input.day, 'REMOVED', [row], { workOrderId: row.workOrderId, workOrderOperationId: row.workOrderOperationId })
  // The history: a NEW row per basket (the whole step: one), TAKEN_BACK from the row's person, ending their open holding row.
  if (row.workOrderId && row.workerId) {
    const bundles: (string | null)[] = plan.taken.length === 0 ? [null] : [...plan.taken]
    const acts = bundles.map((bundleId): TrackAct => ({ act: 'TAKEN_BACK', siteId: row.siteId, workOrderId: row.workOrderId, operationId: row.workOrderOperationId, bundleId, fromWorkerId: row.workerId, endsSourceId: row.id, source: { type: 'DispatchAssignment', id: row.id }, reason: input.reason, ...(by ? { by } : {}) }))
    await trackActs(tools, acts, input.groupId ? { groupId: input.groupId } : {})
  }
  return { removed: plan.kept ? null : row.id, kept: plan.kept ? await assignmentRow(tx, row.id) : null }
}

/** POST /production/dispatch/assignments/:assignmentId/withdraw (see the file's head). */
export async function withdrawGive(caller: CommandCaller, assignmentId: string, body: WithdrawBody, idempotencyKey?: string) {
  const context = contextOf(caller)
  // D.Lgs. 152/1997 art. 1-bis: a person decides, as in every dispatch write (on the floor: the signed-in person; checked before the
  // system view writes).
  assertPersonDecides(context, 'DISPATCH_ASSIGNMENT')
  // Read before the command, said inside it (./held-back.ts): after a take back whose answer was lost the row is gone, or keeps less.
  const held = await heldBack(async () => {
    const known = await caller.withClient((db: Reader) => assignmentRow(db, assignmentId))
    if (!known) throw new NotFoundError('Assignment not found.')
    const site = await knownSite(caller, context, known.siteId, PRODUCTION_DISPATCH_MANAGE).catch(() => {
      throw new NotFoundError('Assignment not found.')
    })
    if (!known.workerId) refuse(HAND_REFUSALS.NOT_GIVEN)
    const first = withdrawPlan(known.bundleIds, body.bundleIds)
    if (isRefusal(first)) refuse(first)
    const teamChecks: readonly CheckResult[] =
      known.workOrderId && known.workOrderOperationId ? await ownTeamChecks(caller, context, { bundleIds: (first as WithdrawPlan).taken, wholeSteps: known.bundleIds.length > 0 ? [] : [{ workOrderId: known.workOrderId, operationId: known.workOrderOperationId }], personId: null }) : []
    return { day: known.workDate.toISOString().slice(0, 10), site, teamChecks }
  })
  const reason = body.reason?.trim() || null
  const key = idempotencyKey ?? (context.audience === 'floor' ? `${context.deviceId}.withdraw.${assignmentId}.${body.version}` : undefined)
  const { result } = await command(writerOf(caller, context), { name: WITHDRAW_ACTION, idempotencyKey: key, input: { assignmentId, ...body } }, async (tools) => {
    const { day, site, teamChecks } = held()
    if (isPastDay(day, businessDate(tools.now, site.timezone))) refuse(DISPATCH_REFUSALS.PAST_DAY)
    await lockDay(tools.tx, context.tenantId, site.id, day)
    const row = await assignmentRow(tools.tx, assignmentId)
    if (!row || row.siteId !== site.id) throw new NotFoundError('Assignment not found.')
    if (row.version !== body.version) refuse(DISPATCH_REFUSALS.STALE)
    const plan = withdrawPlan(row.bundleIds, body.bundleIds)
    if (isRefusal(plan)) refuse(plan)
    await passChecks(tools, teamChecks, body.override)
    const done = await withdrawRow(tools, { context, site, day, row, plan: plan as WithdrawPlan, reason })
    return { removed: done.removed, assignment: done.kept ? assignmentView(done.kept) : null, takenBack: [...(plan as WithdrawPlan).taken] }
  })
  return result
}

/** A give row of the person to take back for the order: the baskets of the order it names, or (`wholeStep`) the whole row. */
interface PlannedRow {
  readonly rowId: string
  readonly named: readonly string[] | undefined
  readonly wholeStep: WholeStep | null
}

/** What a whole order takes back from this person now, what it leaves, the own-team warnings; or the refusal. */
async function toTakeBackOf(caller: CommandCaller, context: DispatchContext, input: { readonly salesOrderId: string; readonly siteId: string; readonly workerId: string; readonly now: Date }) {
  // The order's baskets at the site (on the floor: the leader's team's), read in the system view after the act's checks.
  const { baskets, mixed, noTeam } = await orderBaskets(caller, context, { salesOrderId: input.salesOrderId, siteId: input.siteId })
  if (noTeam) refuse(TEAM_DAY_REFUSALS.NO_TEAM)
  const ofOrder = new Map(baskets.map((basket) => [basket.bundleId, basket]))
  const workOrders = new Set(baskets.map((basket) => basket.workOrderId))
  const day = await caller.withClient((db: Reader) => todayAt(db, input.siteId, input.now))
  const rows = await caller.withClient((db: Reader) => givesToday(db, input.siteId, day, input.workerId))
  // Each of the person's rows of today with a basket of the order: the baskets of the order it names; a whole-step row of a work order
  // of the order: whole — but not of a work order that carries another order's baskets too (that step is not this order's alone): that
  // give stays, and the answer names it (`left`) when a basket of this order stands at its step.
  const planned: PlannedRow[] = []
  const left: string[] = []
  for (const row of rows) {
    if (!row.workOrderId || !workOrders.has(row.workOrderId)) continue
    if (row.bundleIds.length === 0) {
      if (!mixed.has(row.workOrderId)) planned.push({ rowId: row.id, named: undefined, wholeStep: row.workOrderOperationId ? { workOrderId: row.workOrderId, operationId: row.workOrderOperationId } : null })
      else if (baskets.some((basket) => rowGives(row, basket))) left.push(row.id)
      continue
    }
    // Only what they still have: a basket worked on past the give's step is done, not taken back.
    const named = row.bundleIds.filter((bundleId) => {
      const basket = ofOrder.get(bundleId)
      return basket !== undefined && rowGives(row, basket)
    })
    if (named.length > 0) planned.push({ rowId: row.id, named, wholeStep: null })
  }
  if (planned.length === 0) refuse(left.length > 0 ? HAND_REFUSALS.WHOLE_STEP_SHARED : HAND_REFUSALS.NOTHING_TO_TAKE_BACK)
  const teamChecks = await ownTeamChecks(caller, context, { bundleIds: planned.flatMap((entry) => entry.named ?? []), wholeSteps: planned.flatMap((entry) => (entry.wholeStep ? [entry.wholeStep] : [])), personId: null })
  return { day, planned, left, teamChecks }
}

/** POST /production/dispatch/orders/:salesOrderId/withdraw (see the file's head). */
export async function withdrawOrder(caller: CommandCaller, salesOrderId: string, body: OrderWithdrawBody, idempotencyKey?: string) {
  const context = contextOf(caller)
  assertPersonDecides(context, 'DISPATCH_ASSIGNMENT')
  const worker = await caller.withClient((db: Reader) => workerOf(db, body.workerId))
  if (!worker || (context.audience === 'floor' && worker.siteId !== context.siteId)) throw new NotFoundError('Worker not found.')
  const site = await knownSite(caller, context, worker.siteId, PRODUCTION_DISPATCH_MANAGE)
  const now = serverClock.now()
  // Read before the command, said inside it (./held-back.ts): after a take back whose answer was lost nothing of the order is left.
  const held = await heldBack(() => toTakeBackOf(caller, context, { salesOrderId, siteId: site.id, workerId: worker.id, now }))
  const reason = body.reason?.trim() || null
  const { result } = await command(writerOf(caller, context), { name: 'production.withdrawOrder', idempotencyKey, input: { salesOrderId, ...body } }, async (tools) => {
    const { day, planned, left, teamChecks } = held()
    if (isPastDay(day, businessDate(tools.now, site.timezone))) refuse(DISPATCH_REFUSALS.PAST_DAY)
    await lockDay(tools.tx, context.tenantId, site.id, day)
    await passChecks(tools, teamChecks, body.override)
    const groupId = newId()
    const takenBack: string[] = []
    const removed: string[] = []
    for (const entry of planned) {
      const row = await assignmentRow(tools.tx, entry.rowId)
      // A row that changed since (another take back, a reassign) keeps what it has now: only what still stands is taken back.
      if (!row || row.workerId !== worker.id) continue
      const named = entry.named?.filter((bundleId) => row.bundleIds.includes(bundleId))
      if (entry.named && (!named || named.length === 0)) continue
      const plan = withdrawPlan(row.bundleIds, named)
      if (isRefusal(plan)) continue
      const done = await withdrawRow(tools, { context, site, day, row, plan, reason, groupId })
      takenBack.push(...plan.taken)
      if (done.removed) removed.push(done.removed)
    }
    if (takenBack.length === 0 && removed.length === 0) refuse(HAND_REFUSALS.NOTHING_TO_TAKE_BACK)
    return { groupId, takenBack, removed, left }
  })
  return result
}
