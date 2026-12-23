import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import type { CheckResult, OverrideInput } from '@nexus/factory-domain/core/overrides'
import { toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { TEAM_DAY_REFUSALS } from '@nexus/factory-domain/production/baskets/team-day'
import { givenBasketsOf, HAND_REFUSALS, orderSteps } from '@nexus/factory-domain/production/dispatch/hand'
import { PRODUCTION_DISPATCH_MANAGE } from '@nexus/factory-domain/production/dispatch/permissions'
import { DISPATCH_REFUSALS } from '@nexus/factory-domain/production/dispatch/rules'
import { openStretchOf, stretchesOf } from '@nexus/factory-domain/production/terminal/rules'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { assertPersonDecides } from '../../people/privacy/decide'
import { basketPlacesOf } from '../baskets/board-store'
import { prefetchTrack, trackActs, type TrackAct } from '../history/track'
import { systemView } from '../scans/access'
import { lockBundleScans, scanWorkOrderLock, type Reader } from '../scans/store'
import { readOperationRows } from '../terminal/store'
import { contextOf, knownSite, refuse, type DispatchContext } from './access'
import { assignInCommand, assignmentView, emitChange, type PreparedAssign } from './assignments'
import { giveDays, giveIsOver, givesToday } from './gives'
import { heldBack } from './held-back'
import { orderBaskets } from './order-baskets'
import { ownTeamChecks } from './own-team'
import { assignmentRow, lockDay, workerOf } from './store'

/**
 * S5 N25 — a whole order given at once, and its one Undo (G6; session-5 plan.md § 2 N25 "Whole order = ONE command that gives every team
 * basket of the order, step by step; ONE Undo for all"; research-parts/1-leader-phone.md § 5 G6: today's give refuses baskets at
 * different steps):
 *
 *   POST /production/dispatch/orders/:salesOrderId/give   { workerId, teamId?, overrideReason?, note?, override? }
 *        every basket of the order (on the floor: the leader's team's, ./order-baskets.ts; in the office: the named team's, or every
 *        basket of the order at the person's site) that is not ready to ship and not the person's today already, given to that person
 *        at the step each stands at — one give per step, through the give itself (./assignments.ts assignInCommand: the same rules,
 *        locks, the pass on of someone else's give, someone's running work paused for them, audit and events), ALL in ONE command with
 *        ONE history group (BasketTrack.groupId), answered for the one Undo. Every warning is the give's own (a skill, another team's
 *        person, someone's running work); another team's restricted order refuses.
 *   POST /production/dispatch/give-groups/:groupId/undo   { }
 *        the one Undo of such a group: each basket still held as the group gave it goes back — to nobody (taken back, TAKEN_BACK) or to
 *        the person it was passed on from (given back, PASSED_ON). A basket changed since (given on, worked on, moved) stays as it is and
 *        is named in `changed`. On the floor the Undo is the giver's own (the person who gave it, or at a site that names no worker
 *        its device); anyone else takes back with the acts of ./withdraw.ts. Written in ONE command with its own history group. office + floor; production.dispatch.manage; only today.
 *
 * The floor reads an order, a team and the history through the tenant's system view after its checks; the undo writes there too (a take
 * back deletes a day row: the floor role deletes nothing), naming the floor's worker and device. Nothing counts a person's work.
 */

export interface OrderGiveBody {
  readonly workerId: string
  /** The office: one team's baskets of the order (the floor gives its own team's). */
  readonly teamId?: string | undefined
  readonly overrideReason?: string | undefined
  readonly note?: string | undefined
  readonly override?: OverrideInput | undefined
}

/** What a whole order gives this person now: the steps and their baskets, the own-team warnings, the history's facts; or the refusal. */
async function toGiveOf(caller: CommandCaller, context: DispatchContext, input: { readonly salesOrderId: string; readonly teamId: string | undefined; readonly workerId: string; readonly siteId: string; readonly now: Date }) {
  const { baskets, noTeam } = await orderBaskets(caller, context, { salesOrderId: input.salesOrderId, siteId: input.siteId, teamId: input.teamId })
  if (noTeam) refuse(TEAM_DAY_REFUSALS.NO_TEAM)
  const days = await giveDays(caller, input.siteId, input.now)
  const rows = await caller.withClient((db: Reader) => givesToday(db, input.siteId, days, input.workerId))
  // A basket reported at the step it stands at already is no open work there (./order-baskets.ts doneHere): left out, never a refusal.
  const open = baskets.filter((basket) => !basket.doneHere)
  const doneHere = baskets.filter((basket) => basket.doneHere).map((basket) => basket.bundleId)
  const plan = orderSteps(open, givenBasketsOf(rows, input.workerId, open))
  if (plan.steps.size === 0) refuse(HAND_REFUSALS.NOTHING_TO_GIVE)
  const toGive = [...plan.steps.values()].flat()
  const workOrderIds = [...new Set(baskets.filter((basket) => toGive.includes(basket.bundleId)).map((basket) => basket.workOrderId))]
  // Both read once for the whole act: the floor's own team (its person; its baskets are its own), the history's facts.
  const teamChecks: readonly CheckResult[] = await ownTeamChecks(caller, context, { bundleIds: toGive, personId: input.workerId })
  const track = await prefetchTrack(caller, { workOrderIds, bundleIds: toGive })
  return { plan, days, teamChecks, track, doneHere }
}

/** POST /production/dispatch/orders/:salesOrderId/give (see the file's head). */
export async function giveOrder(caller: CommandCaller, salesOrderId: string, body: OrderGiveBody, idempotencyKey?: string) {
  const context = contextOf(caller)
  const worker = await caller.withClient((db: Reader) => workerOf(db, body.workerId))
  if (!worker || (context.audience === 'floor' && worker.siteId !== context.siteId)) throw new NotFoundError('Worker not found.')
  const site = await knownSite(caller, context, worker.siteId, PRODUCTION_DISPATCH_MANAGE)
  const now = serverClock.now()
  // Read before the command, said inside it (./held-back.ts): a repeat after a lost answer finds every basket given already, by itself.
  const held = await heldBack(() => toGiveOf(caller, context, { salesOrderId, teamId: body.teamId, workerId: worker.id, siteId: site.id, now }))
  const groupId = newId()
  const { result } = await command(caller, { name: 'production.giveOrder', idempotencyKey, input: { salesOrderId, ...body } }, async (tools) => {
    const { plan, days, teamChecks, track, doneHere } = held()
    const gives = await giveSteps(tools, { context, site, workerId: worker.id, body, steps: plan.steps, days, teamChecks, track, groupId })
    return { groupId, gives, ready: [...plan.ready], already: [...plan.theirs], doneHere }
  })
  return result
}

/** The gives of one press: what is given at each step, in ONE command, with ONE history group (its one Undo). */
export interface StepsGiven {
  readonly context: DispatchContext
  readonly site: PreparedAssign['site']
  readonly workerId: string
  readonly body: Pick<OrderGiveBody, 'overrideReason' | 'note' | 'override'>
  /** operationId → the baskets given there: of any work order, each step in its own give. */
  readonly steps: ReadonlyMap<string, readonly string[]>
  readonly teamChecks: readonly CheckResult[]
  readonly track: PreparedAssign['track']
  readonly days: PreparedAssign['days']
  readonly groupId: string
}

/** Step by step through the give itself (./assignments.ts assignInCommand). Used by a whole order (above) and by the baskets named (./give-many.ts). */
export async function giveSteps(tools: CommandTools, act: StepsGiven) {
  const gives: { readonly operationId: string; readonly bundleIds: string[]; readonly assignment: ReturnType<typeof assignmentView>; readonly backTo: string | null }[] = []
  let checks = act.teamChecks
  for (const [operationId, bundleIds] of act.steps) {
    const passing = checks
    const prepared: PreparedAssign = { context: act.context, site: act.site, days: act.days, body: { workerId: act.workerId, workOrderOperationId: operationId, bundleIds, overrideReason: act.body.overrideReason, note: act.body.note, override: act.body.override }, track: act.track, teamChecks: () => passing, groupId: act.groupId }
    const given = await assignInCommand(tools, prepared)
    checks = [] // passed with the first step's warnings: one reason for the whole act
    gives.push({ operationId, bundleIds: [...bundleIds], assignment: given.assignment, backTo: given.backTo })
  }
  return gives
}

/** One basket of a group to undo: where it is held now, and whom it goes back to (null: nobody). */
interface UndoItem {
  readonly rowId: string
  /** The day of the give (before midnight in a night shift: the day before). */
  readonly day: BusinessDate
  readonly bundleId: string
  readonly workOrderId: string
  readonly operationId: string
  readonly fromWorkerId: string
  readonly backTo: string | null
}

/** POST /production/dispatch/give-groups/:groupId/undo (see the file's head). */
export async function undoGiveGroup(caller: CommandCaller, groupId: string, idempotencyKey?: string) {
  const context = contextOf(caller)
  assertPersonDecides(context, 'DISPATCH_ASSIGNMENT')
  const now = serverClock.now()
  // The group's gives, read in the system view (the floor role reads no history); the caller's right at their site is checked next.
  const given = await systemView(caller).withClient((db: Reader) =>
    db.basketTrack.findMany({ where: { groupId, act: { in: ['GIVEN', 'PASSED_ON'] }, sourceType: 'DispatchAssignment', bundleId: { not: null } }, select: { siteId: true, workOrderId: true, bundleId: true, operationId: true, workerId: true, fromWorkerId: true, sourceId: true, byWorkerId: true, deviceId: true }, orderBy: [{ at: 'asc' }, { id: 'asc' }] }),
  )
  const siteId = given[0]?.siteId
  if (!siteId || given.some((row) => row.siteId !== siteId)) refuse(HAND_REFUSALS.GROUP_UNKNOWN)
  if (context.audience === 'floor' && given.some((row) => (row.byWorkerId ? row.byWorkerId !== context.actorId : row.deviceId !== context.deviceId))) refuse(HAND_REFUSALS.GROUP_UNKNOWN)
  const site = await knownSite(caller, context, siteId!, PRODUCTION_DISPATCH_MANAGE).catch(() => refuse(HAND_REFUSALS.GROUP_UNKNOWN))
  const days = await giveDays(caller, site.id, now)
  const rows = await caller.withClient((db: Reader) => givesToday(db, site.id, days))
  const changed: string[] = []
  const items: UndoItem[] = []
  for (const row of given) {
    if (!row.bundleId || !row.workOrderId || !row.operationId || !row.workerId) continue
    const held = rows.find((entry) => entry.id === row.sourceId && entry.workerId === row.workerId && entry.bundleIds.includes(row.bundleId!))
    if (!held) changed.push(row.bundleId)
    else items.push({ rowId: held.id, day: held.workDate.toISOString().slice(0, 10), bundleId: row.bundleId, workOrderId: row.workOrderId, operationId: row.operationId, fromWorkerId: row.workerId, backTo: row.fromWorkerId })
  }
  // The act writes in the tenant's system view on the floor (a take back deletes a day row); its history's facts are read there too.
  const writer = context.audience === 'floor' ? systemView(caller) : caller
  const by = context.audience === 'floor' ? { workerId: context.actorId, deviceId: context.deviceId } : undefined
  const key = idempotencyKey ?? (context.audience === 'floor' ? `${context.deviceId}.undo-give.${groupId}` : undefined)
  const { result } = await command(writer, { name: 'production.undoGiveGroup', idempotencyKey: key, input: { groupId } }, async (tools) => {
    const ofDays = [...new Set(items.map((item) => item.day))].sort()
    if (ofDays.some((day) => giveIsOver(day, days))) refuse(DISPATCH_REFUSALS.PAST_DAY)
    for (const day of ofDays) await lockDay(tools.tx, context.tenantId, site.id, day)
    const undone: string[] = []
    const acts: TrackAct[] = []
    const touched = new Set<string>()
    for (const item of items) {
      const { day } = item
      const row = await assignmentRow(tools.tx, item.rowId)
      if (!row || row.workerId !== item.fromWorkerId || !row.bundleIds.includes(item.bundleId) || (await workedSince(tools, context, site.id, item))) {
        changed.push(item.bundleId)
        continue
      }
      const kept = row.bundleIds.filter((bundleId) => bundleId !== item.bundleId)
      const acted = { act: item.backTo ? ('PASSED_ON' as const) : ('TAKEN_BACK' as const), siteId: site.id, workOrderId: item.workOrderId, operationId: item.operationId, bundleId: item.bundleId, fromWorkerId: item.fromWorkerId, ...(by ? { by } : {}) }
      if (item.backTo) {
        // Back to the person it was passed on from: their own row of the step today (or a new one) takes it.
        const target = (await givesToday(tools.tx as unknown as Reader, site.id, day, item.backTo)).find((entry) => entry.workOrderOperationId === item.operationId && entry.bundleIds.length > 0)
        const targetId = target?.id ?? (kept.length === 0 ? row.id : newId())
        if (target && target.id !== row.id) {
          const { count } = await tools.tx.dispatchAssignment.updateMany({ where: { id: target.id, version: target.version }, data: { bundleIds: [...new Set([...target.bundleIds, item.bundleId])], version: { increment: 1 }, updatedAt: tools.now } })
          if (count !== 1) refuse(DISPATCH_REFUSALS.STALE)
        } else if (!target && kept.length > 0) {
          const worker = await workerOf(tools.tx, item.backTo)
          await tools.tx.dispatchAssignment.create({ data: { id: targetId, siteId: site.id, workDate: row.workDate, lineId: row.lineId, stationId: row.stationId, workOrderId: row.workOrderId, workOrderOperationId: row.workOrderOperationId, bundleIds: [item.bundleId], workerId: item.backTo, employeeId: worker?.employeeId ?? null, note: row.note, createdAt: tools.now, updatedAt: tools.now, createdById: context.actorId }, select: { id: true } })
        }
        if (targetId === row.id) {
          const worker = await workerOf(tools.tx, item.backTo)
          const { count } = await tools.tx.dispatchAssignment.updateMany({ where: { id: row.id, version: row.version }, data: { workerId: item.backTo, employeeId: worker?.employeeId ?? null, overrideReason: null, overrideById: null, version: { increment: 1 }, updatedAt: tools.now } })
          if (count !== 1) refuse(DISPATCH_REFUSALS.STALE)
        } else {
          await takeOff(tools, row, kept)
        }
        acts.push({ ...acted, toWorkerId: item.backTo, source: { type: 'DispatchAssignment', id: targetId } })
      } else {
        await takeOff(tools, row, kept)
        acts.push({ ...acted, source: { type: 'DispatchAssignment', id: row.id } })
      }
      tools.audit({
        action: 'production.undoGiveGroup',
        recordType: 'DispatchAssignment',
        recordId: row.id,
        companyId: site.companyId,
        siteId: site.id,
        before: { workerId: row.workerId, bundleIds: [...row.bundleIds] },
        after: { groupId, bundleId: item.bundleId, backTo: item.backTo, ...(by ? { byWorkerId: by.workerId, deviceId: by.deviceId } : {}), at: toUtcIso(tools.now) },
      })
      emitChange(tools, site, day, item.backTo ? 'REASSIGNED' : 'REMOVED', [row], { workOrderId: row.workOrderId, workOrderOperationId: row.workOrderOperationId })
      undone.push(item.bundleId)
      touched.add(row.id)
    }
    if (undone.length === 0) refuse(HAND_REFUSALS.GROUP_UNKNOWN)
    await trackActs(tools, acts)
    return { undone, changed }
  })
  return result
}

/** A row gives up one basket: its list shrinks, or the row goes when it keeps none. */
async function takeOff(tools: CommandTools, row: { readonly id: string; readonly version: number; readonly bundleIds: readonly string[] }, kept: readonly string[]): Promise<void> {
  const { count } = kept.length > 0 ? await tools.tx.dispatchAssignment.updateMany({ where: { id: row.id, version: row.version }, data: { bundleIds: [...kept], version: { increment: 1 }, updatedAt: tools.now } }) : await tools.tx.dispatchAssignment.deleteMany({ where: { id: row.id, version: row.version } })
  if (count !== 1) refuse(DISPATCH_REFUSALS.STALE)
}

/** Whether the basket was worked on since (locked first): someone has it open at the step now, or it stands at another step (done, moved). */
async function workedSince(tools: CommandTools, context: DispatchContext, siteId: string, item: UndoItem): Promise<boolean> {
  await scanWorkOrderLock(tools.tx, context.tenantId, item.workOrderId)
  await lockBundleScans(tools.tx, context.tenantId, siteId, item.bundleId)
  const db = tools.tx as unknown as Reader
  if (openStretchOf(stretchesOf(await readOperationRows(db, item.bundleId, item.operationId))) !== null) return true
  return (await basketPlacesOf(db, [item.bundleId])).get(item.bundleId)?.operationId !== item.operationId
}
