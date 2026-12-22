import type { Prisma } from '@nexus/factory-db'
import { newId } from '@nexus/factory-domain/core/ids'
import { DEFAULT_SCAN_SUBJECT, scanSubjectOf } from '@nexus/factory-domain/production/settings/monitoring'
import { FROM_PERSON_ACTS, HOLDING_ACTS, TEAM_ACTS, trackReason, type BasketTrackAct, type BasketTrackSource } from '@nexus/factory-domain/production/history/track'
import type { CommandCaller, CommandTools } from '../../../core/command'
import { basketTeamOf, departmentLooks, operationsOf, stepDepartmentsOf } from '../baskets/store'
import { systemView } from '../scans/access'
import type { Reader } from '../scans/store'

/**
 * Who had which basket — the WRITE (S5 N26, owner round 2026-12-17; session-5 plan.md § 2 N26, § 4; research-parts/3-history.md
 * § 5 option B; factory-db baskets.prisma BasketTrack, append-only). Every hand act on a basket or an order calls `trackActs` INSIDE
 * its own command, after its own write, with the acts it did: the rows are written in the same transaction (the act and its
 * history stand or fall together). Callers (the guard track-coverage.vitest.test.ts holds every write of DispatchAssignment,
 * OrderTeam and BasketMove next to a call):
 *
 *   dispatch/assignments.ts   a give (GIVEN, or PASSED_ON from who held it), a reassign (PASSED_ON), the office's remove (REMOVED)
 *   dispatch/take-back.ts     the floor's take back (TAKEN_BACK, by the worker on the device; it runs in the system view)
 *   dispatch/withdraw.ts      S5 N25: take back any time, one basket, a whole give or a whole order (TAKEN_BACK; floor: the system view)
 *   dispatch/order-give.ts    S5 N25: a whole order to one person (GIVEN / PASSED_ON, one group) and its one Undo (TAKEN_BACK / PASSED_ON)
 *   dispatch/moves.ts         the office board's drag (who gained or lost a basket: GIVEN / PASSED_ON / REMOVED)
 *   baskets/help-take.ts      a worker takes a basket to help (HELP_TAKEN)
 *   baskets/moves.ts          a basket moved on or taken here (MOVED), sent back (SENT_BACK), a move undone (MOVE_UNDONE)
 *   baskets/check-undo.ts     the quick undo of a release puts the basket back at its quality step (SENT_BACK, or MOVE_UNDONE)
 *   terminal/timing.ts        the team leader takes paused or running work over (TAKEN_OVER)
 *   order-teams/write.ts, structures/handlers.ts, structures/replan.ts, people/units/merge.ts
 *                             an order given to a team or taken off it (TEAM_GIVEN / TEAM_TAKEN_OFF), by hand or by rule
 *   terminal/timing.ts, scans/hooks/onbehalf.ts
 *                             S5 N25: a basket started (STARTED_FOR) or done (DONE_FOR) for a person, by the team leader or the office
 *
 * What a caller gives (TrackAct): the act, its site, its work order and basket (none: a team act, or the whole step), the step and
 * where it went, to whom and from whom, the record it wrote (source) and the person's words. What this file finds once per call
 * (never per row): the work order's company and customer (the brand wall's keys), the order (the basket's cell's order line's;
 * a work order of one order for a whole step), the team the basket is with (the basket read's rule, basketTeamOf), the step's
 * department of that moment (factory-domain baskets/steps departmentOfStep), each worker's employee, the site's rule for naming
 * workers, and the earlier row an ending act ends (endsId: a take back, a pass on, a removal or a take over ends that person's
 * latest open holding row of the basket at that step — the undo of a Start for only that start's row, a withdraw only its give's row; an
 * undo ends its move's row; a team taken off ends the team's open "order to a team"). A caller may give any of these when it knows them better (a hint), e.g. the
 * order it read already.
 *
 * Who did it (by): the office user; on the floor the worker signed in on the device (only where the site names workers) and the
 * device; the system (a rule) nobody. A caller that runs a floor act in the system view (take-back) says who with `by`.
 *
 * THE FLOOR: its role inserts these rows and never reads one back, and it cannot read an order line or an order. A floor command
 * therefore reads what this file needs of those BEFORE it opens (`prefetchTrack(caller, keys)`: the tenant's system view, as the
 * baskets' order facts are read) and hands it in (`{ prefetch }`); everything else (work orders, steps, departments, teams, workers,
 * the site's rule) the floor reads itself, in the command. The rows are written with createMany (no RETURNING: no SELECT grant).
 * An office or system command needs no prefetch: this file reads it all in the command's own transaction (it sees the act's rows).
 *
 * Nothing here counts a person's work (Statuto art. 4). No money.
 */

/** Who did the act, when the command's own context does not say it (a floor act run in the system view). */
export interface TrackBy {
  readonly userId?: string | null
  readonly workerId?: string | null
  readonly employeeId?: string | null
  readonly deviceId?: string | null
}

/** One act as a caller tells it (see the file's head). Undefined hints are found here; a hint given (null included) is kept. */
export interface TrackAct {
  readonly act: BasketTrackAct
  readonly siteId: string
  /** The basket's work order (null: a team act). */
  readonly workOrderId?: string | null
  /** The basket (null or none: the whole order of a team act, or the whole step of a give that names no basket). */
  readonly bundleId?: string | null
  /** The order: a team act's (required); a basket act's when the caller read it already. */
  readonly salesOrderId?: string | null
  readonly operationId?: string | null
  readonly toOperationId?: string | null
  readonly departmentId?: string | null
  readonly toDepartmentId?: string | null
  /** The team: a team act's (required); undefined for a basket act: the team the basket is with now. */
  readonly teamId?: string | null
  readonly toWorkerId?: string | null
  readonly fromWorkerId?: string | null
  readonly by?: TrackBy
  /** The row it ends; undefined: found here for an ending act. */
  readonly endsId?: string | null
  /**
   * The record of the row it ends, when only that one may end. MOVE_UNDONE: the BasketMove undone. TAKEN_BACK of a Start for (S5 N25):
   * the START undone — a give of the same basket to the same person stays open. TAKEN_BACK of a give (dispatch/withdraw.ts): its
   * DispatchAssignment — a Start for of the same person stays; when the office's board split or joined the row since (no history row:
   * nobody changed), the person's latest give.
   */
  readonly endsSourceId?: string | null
  readonly source: { readonly type: BasketTrackSource; readonly id: string }
  readonly reason?: string | null
  readonly deviceTime?: Date | null
}

/** An earlier row an act may end (open: no row ends it yet). */
export interface OpenTrackRow {
  readonly id: string
  readonly act: BasketTrackAct
  readonly siteId: string
  readonly workOrderId: string | null
  readonly bundleId: string | null
  readonly operationId: string | null
  readonly salesOrderId: string | null
  readonly teamId: string | null
  readonly workerId: string | null
  readonly sourceId: string
  readonly at: Date
}

/** What the floor role cannot read (see the file's head): each basket's and work order's order, and the open rows. */
export interface TrackPrefetch {
  /** bundleId → its order; workOrderId → its one order (null: none, or several). */
  readonly orders: ReadonlyMap<string, string | null>
  readonly open: readonly OpenTrackRow[]
}

/** The keys of a prefetch: the work orders and baskets an act may touch, the moves an undo may end, the orders of team acts. */
export interface TrackKeys {
  readonly workOrderIds: readonly string[]
  readonly bundleIds?: readonly string[]
  readonly sourceIds?: readonly string[]
  readonly salesOrderIds?: readonly string[]
}

const OPEN_SELECT = { id: true, act: true, siteId: true, workOrderId: true, bundleId: true, operationId: true, salesOrderId: true, teamId: true, workerId: true, sourceId: true, at: true } as const

const uniq = (values: Iterable<string | null | undefined>): string[] => [...new Set([...values].filter((value): value is string => typeof value === 'string'))]

/** Reads a prefetch (the office or the system view: the floor role reads neither an order line nor this table). */
export async function readTrackPrefetch(db: Reader, keys: TrackKeys): Promise<TrackPrefetch> {
  const workOrderIds = uniq(keys.workOrderIds)
  const bundleIds = uniq(keys.bundleIds ?? [])
  const sourceIds = uniq(keys.sourceIds ?? [])
  const salesOrderIds = uniq(keys.salesOrderIds ?? [])
  const orders = new Map<string, string | null>()
  if (workOrderIds.length > 0 || bundleIds.length > 0) {
    const bundles = bundleIds.length === 0 ? [] : await db.bundle.findMany({ where: { id: { in: bundleIds } }, select: { id: true, workOrderSizeId: true } })
    const cells = await db.workOrderSize.findMany({
      where: { OR: [...(workOrderIds.length > 0 ? [{ workOrderId: { in: workOrderIds } }] : []), ...(bundles.length > 0 ? [{ id: { in: uniq(bundles.map((row) => row.workOrderSizeId)) } }] : [])] },
      select: { id: true, workOrderId: true, salesOrderLineId: true },
    })
    const lineIds = uniq(cells.map((cell) => cell.salesOrderLineId))
    const lines = new Map(lineIds.length === 0 ? [] : (await db.salesOrderLine.findMany({ where: { id: { in: lineIds } }, select: { id: true, orderId: true } })).map((line) => [line.id, line.orderId]))
    const orderOf = (cell: { readonly salesOrderLineId: string | null } | undefined): string | null => (cell?.salesOrderLineId ? (lines.get(cell.salesOrderLineId) ?? null) : null)
    const cellOf = new Map(cells.map((cell) => [cell.id, cell]))
    for (const bundle of bundles) orders.set(bundle.id, orderOf(cellOf.get(bundle.workOrderSizeId)))
    for (const workOrderId of workOrderIds) {
      const theirs = uniq(cells.filter((cell) => cell.workOrderId === workOrderId).map((cell) => orderOf(cell)))
      orders.set(workOrderId, theirs.length === 1 ? theirs[0]! : null)
    }
  }
  const where: Prisma.BasketTrackWhereInput[] = [
    ...(bundleIds.length > 0 ? [{ bundleId: { in: bundleIds }, act: { in: [...HOLDING_ACTS] } }] : []),
    ...(workOrderIds.length > 0 ? [{ workOrderId: { in: workOrderIds }, bundleId: null, act: { in: [...HOLDING_ACTS] } }] : []),
    ...(sourceIds.length > 0 ? [{ sourceId: { in: sourceIds }, act: { in: ['MOVED', 'SENT_BACK'] as BasketTrackAct[] } }] : []),
    ...(salesOrderIds.length > 0 ? [{ salesOrderId: { in: salesOrderIds }, act: 'TEAM_GIVEN' as const }] : []),
  ]
  const open = where.length === 0 ? [] : await db.basketTrack.findMany({ where: { endedBy: { none: {} }, OR: where }, select: OPEN_SELECT, orderBy: [{ at: 'asc' }, { id: 'asc' }] })
  return { orders, open }
}

/**
 * A floor command's prefetch, read BEFORE it opens through the tenant's system view (see the file's head); an office or system
 * caller needs none (undefined: trackActs reads in the command).
 */
export async function prefetchTrack(caller: CommandCaller, keys: TrackKeys): Promise<TrackPrefetch | undefined> {
  if (caller.factoryContext?.audience !== 'floor') return undefined
  return systemView(caller).withClient((db: Reader) => readTrackPrefetch(db, keys))
}

/** The keys of the acts themselves (the office's and the system's read in the command). */
export function trackKeysOf(acts: readonly TrackAct[]): TrackKeys {
  return {
    workOrderIds: uniq(acts.map((act) => act.workOrderId)),
    bundleIds: uniq(acts.map((act) => act.bundleId)),
    sourceIds: uniq(acts.map((act) => act.endsSourceId)),
    salesOrderIds: uniq(acts.filter((act) => TEAM_ACTS.includes(act.act)).map((act) => act.salesOrderId)),
  }
}

/** The holding acts a DispatchAssignment stands for (TAKEN_OVER and STARTED_FOR stand for a scan). */
const GIVE_ACTS: readonly BasketTrackAct[] = ['GIVEN', 'PASSED_ON', 'HELP_TAKEN']

/** The row an act ends among the open ones (the latest that matches, never one this call ended already); null: none. */
export function endedRowOf(act: TrackAct, row: { readonly workOrderId: string | null; readonly salesOrderId: string | null; readonly teamId: string | null }, open: readonly OpenTrackRow[], ended: ReadonlySet<string>): string | null {
  const candidates = open.filter((entry) => !ended.has(entry.id))
  let found: OpenTrackRow | undefined
  if (act.act === 'MOVE_UNDONE') {
    found = act.endsSourceId ? candidates.filter((entry) => entry.sourceId === act.endsSourceId && (entry.act === 'MOVED' || entry.act === 'SENT_BACK')).at(-1) : undefined
  } else if (act.act === 'TEAM_TAKEN_OFF') {
    found = candidates.filter((entry) => entry.act === 'TEAM_GIVEN' && entry.salesOrderId === row.salesOrderId && entry.teamId === row.teamId).at(-1)
  } else if (FROM_PERSON_ACTS.includes(act.act) && act.fromWorkerId) {
    const bundleId = act.bundleId ?? null
    const holding = candidates.filter(
      (entry) =>
        HOLDING_ACTS.includes(entry.act) &&
        entry.workerId === act.fromWorkerId &&
        entry.siteId === act.siteId &&
        entry.bundleId === bundleId &&
        (bundleId !== null || entry.workOrderId === row.workOrderId) &&
        (!act.operationId || entry.operationId === null || entry.operationId === act.operationId),
    )
    // An act of a give (passed on, removed, taken back) ends a give: a Start for of the same person only where no give of theirs is open.
    const give = act.source.type === 'DispatchAssignment' ? holding.filter((entry) => GIVE_ACTS.includes(entry.act)).at(-1) : undefined
    found = act.endsSourceId ? (holding.filter((entry) => entry.sourceId === act.endsSourceId).at(-1) ?? give) : (give ?? holding.at(-1))
  }
  return found?.id ?? null
}

type Tools = Pick<CommandTools, 'tx' | 'context' | 'now'>

/**
 * Writes the acts' rows in the command's transaction (see the file's head): one groupId for the call unless given; answers the rows'
 * ids in the acts' order. A floor command hands in its prefetch; without one it is a mistake of the caller (500), never a silent gap.
 */
export async function trackActs(tools: Tools, acts: readonly TrackAct[], options: { readonly groupId?: string; readonly prefetch?: TrackPrefetch | undefined } = {}): Promise<{ readonly groupId: string; readonly ids: readonly string[] }> {
  const groupId = options.groupId ?? newId()
  if (acts.length === 0) return { groupId, ids: [] }
  const { tx, context, now } = tools
  const floor = context.audience === 'floor'
  if (floor && !options.prefetch) throw new Error('trackActs: a floor command reads its prefetch (prefetchTrack) before it opens')
  if (floor && acts.some((act) => TEAM_ACTS.includes(act.act))) throw new Error('trackActs: an order is given to a team in the office or by a rule, never on the floor')
  const prefetch = options.prefetch ?? (await readTrackPrefetch(tx, trackKeysOf(acts)))

  // Once per call: the work orders, the sites' rule for naming workers, the order teams, the steps' departments, the employees.
  const workOrderIds = uniq(acts.map((act) => act.workOrderId))
  const workOrders = new Map(workOrderIds.length === 0 ? [] : (await tx.workOrder.findMany({ where: { id: { in: workOrderIds } }, select: { id: true, companyId: true, siteId: true, partyId: true } })).map((row) => [row.id, row]))
  const siteIds = uniq(acts.map((act) => act.siteId))
  const sites = new Map((await tx.site.findMany({ where: { id: { in: siteIds } }, select: { id: true, companyId: true } })).map((row) => [row.id, row]))
  const settings = new Map((await tx.productionSettings.findMany({ where: { id: { in: siteIds } }, select: { id: true, scanSubject: true } })).map((row) => [row.id, scanSubjectOf(row)]))
  const namesWorkers = (siteId: string): boolean => (settings.get(siteId) ?? DEFAULT_SCAN_SUBJECT) === 'WORKER'
  const orderOfAct = (act: TrackAct): string | null =>
    act.salesOrderId !== undefined ? act.salesOrderId : act.bundleId ? (prefetch.orders.get(act.bundleId) ?? null) : act.workOrderId ? (prefetch.orders.get(act.workOrderId) ?? null) : null
  const teamOrders = uniq(acts.filter((act) => act.teamId === undefined).map(orderOfAct))
  const teams = teamOrders.length === 0 ? [] : await tx.orderTeam.findMany({ where: { salesOrderId: { in: teamOrders }, endedAt: null }, select: { salesOrderId: true, teamId: true, inCharge: true, bundleIds: true } })
  const teamsOf = (salesOrderId: string | null) => teams.filter((team) => team.salesOrderId === salesOrderId)
  const needSteps = acts.some((act) => (act.operationId && act.departmentId === undefined) || (act.toOperationId && act.toDepartmentId === undefined))
  const departments = new Map<string, string | null>()
  if (needSteps) {
    const stepOrders = uniq(acts.filter((act) => act.operationId || act.toOperationId).map((act) => act.workOrderId))
    const operations = await operationsOf(tx, stepOrders)
    const found = await stepDepartmentsOf(tx, stepOrders, [...operations.values()].flat(), await departmentLooks(tx))
    for (const [operationId, look] of found) departments.set(operationId, look?.id ?? null)
  }
  const teamOrderParties = uniq(acts.filter((act) => TEAM_ACTS.includes(act.act)).map((act) => act.salesOrderId))
  const parties = new Map(teamOrderParties.length === 0 ? [] : (await tx.salesOrder.findMany({ where: { id: { in: teamOrderParties } }, select: { id: true, partyId: true } })).map((row) => [row.id, row.partyId]))
  const workerIds = uniq(acts.flatMap((act) => [act.toWorkerId, act.fromWorkerId, act.by?.workerId, floor ? context.actorId : null]))
  const employees = new Map(workerIds.length === 0 ? [] : (await tx.worker.findMany({ where: { id: { in: workerIds } }, select: { id: true, employeeId: true } })).map((row) => [row.id, row.employeeId]))
  const employeeOf = (workerId: string | null): string | null => (workerId ? (employees.get(workerId) ?? null) : null)

  const byOf = (act: TrackAct): Required<TrackBy> => {
    const by: TrackBy = act.by ?? (context.audience === 'office' ? { userId: context.actorId } : context.audience === 'floor' ? { workerId: context.actorId, deviceId: context.deviceId } : {})
    const workerId = by.workerId && namesWorkers(act.siteId) ? by.workerId : null
    return { userId: workerId ? null : (by.userId ?? null), workerId, employeeId: workerId ? (by.employeeId ?? employeeOf(workerId)) : null, deviceId: by.deviceId ?? null }
  }

  const open = [...prefetch.open]
  const ended = new Set<string>()
  const data: Prisma.BasketTrackCreateManyInput[] = []
  for (const act of acts) {
    const id = newId()
    const team = TEAM_ACTS.includes(act.act)
    const workOrder = act.workOrderId ? workOrders.get(act.workOrderId) : undefined
    if (!team && !workOrder) throw new Error(`trackActs: ${act.act} names a work order this command cannot read`)
    const site = sites.get(workOrder?.siteId ?? act.siteId)
    if (!site) throw new Error(`trackActs: ${act.act} names a site this command cannot read`)
    const salesOrderId = orderOfAct(act)
    if (team && (!salesOrderId || !act.teamId)) throw new Error('trackActs: a team act names its order and its team')
    const bundleId = team ? null : (act.bundleId ?? null)
    const teamId = act.teamId !== undefined ? act.teamId : bundleId ? basketTeamOf(teamsOf(salesOrderId), bundleId) : (teamsOf(salesOrderId).find((entry) => entry.inCharge)?.teamId ?? null)
    const operationId = team ? null : (act.operationId ?? null)
    const toOperationId = team ? null : (act.toOperationId ?? null)
    const row = { workOrderId: workOrder?.id ?? null, salesOrderId, teamId }
    const endsId = act.endsId !== undefined ? act.endsId : endedRowOf({ ...act, siteId: site.id }, row, open, ended)
    if (endsId) ended.add(endsId)
    const toWorkerId = team ? null : (act.toWorkerId ?? null)
    const fromWorkerId = team ? null : (act.fromWorkerId ?? null)
    const by = byOf({ ...act, siteId: site.id })
    data.push({
      id,
      companyId: workOrder?.companyId ?? site.companyId,
      siteId: site.id,
      partyId: team ? (parties.get(salesOrderId!) ?? null) : (workOrder!.partyId ?? null),
      salesOrderId,
      workOrderId: row.workOrderId,
      bundleId,
      act: act.act,
      operationId,
      departmentId: act.departmentId !== undefined ? act.departmentId : operationId ? (departments.get(operationId) ?? null) : null,
      toOperationId,
      toDepartmentId: act.toDepartmentId !== undefined ? act.toDepartmentId : toOperationId ? (departments.get(toOperationId) ?? null) : null,
      teamId,
      workerId: toWorkerId,
      employeeId: employeeOf(toWorkerId),
      fromWorkerId,
      fromEmployeeId: employeeOf(fromWorkerId),
      byUserId: by.userId,
      byWorkerId: by.workerId,
      byEmployeeId: by.employeeId,
      deviceId: by.deviceId,
      endsId,
      sourceType: act.source.type,
      sourceId: act.source.id,
      groupId,
      reason: trackReason(act.reason),
      at: now,
      deviceTime: act.deviceTime ?? null,
    })
    // A later act of this call may end this one (a give, then its pass on).
    if (HOLDING_ACTS.includes(act.act) || act.act === 'MOVED' || act.act === 'SENT_BACK' || act.act === 'TEAM_GIVEN') {
      open.push({ id, act: act.act, siteId: site.id, workOrderId: row.workOrderId, bundleId, operationId, salesOrderId, teamId, workerId: toWorkerId, sourceId: act.source.id, at: now })
    }
  }
  await tx.basketTrack.createMany({ data })
  return { groupId, ids: data.map((row) => row.id) }
}

/** An order's team row as a team act reads it. */
export interface TeamRowFact {
  readonly id: string
  readonly teamId: string
  readonly siteId: string
}

/**
 * The history of an order's teams changing (by hand, by a rule, a replan, a merge of units): a team on the order after and not before
 * is TEAM_GIVEN (its new row the source), a team before and not after TEAM_TAKEN_OFF (its ended row the source; it ends the team's open
 * TEAM_GIVEN). A team that stays (a new share, a change of charge) changes no hands: no row.
 */
export function teamActs(input: { readonly salesOrderId: string; readonly before: readonly TeamRowFact[]; readonly after: readonly TeamRowFact[]; readonly reason?: string | null | undefined; readonly by?: TrackBy | undefined }): TrackAct[] {
  const was = new Set(input.before.map((row) => row.teamId))
  const now = new Set(input.after.map((row) => row.teamId))
  const once = (rows: readonly TeamRowFact[]) => [...new Map(rows.map((row) => [row.teamId, row])).values()]
  const common = { salesOrderId: input.salesOrderId, reason: input.reason ?? null, ...(input.by ? { by: input.by } : {}) }
  return [
    ...once(input.before.filter((row) => !now.has(row.teamId))).map((row): TrackAct => ({ ...common, act: 'TEAM_TAKEN_OFF', siteId: row.siteId, teamId: row.teamId, source: { type: 'OrderTeam', id: row.id } })),
    ...once(input.after.filter((row) => !was.has(row.teamId))).map((row): TrackAct => ({ ...common, act: 'TEAM_GIVEN', siteId: row.siteId, teamId: row.teamId, source: { type: 'OrderTeam', id: row.id } })),
  ]
}
