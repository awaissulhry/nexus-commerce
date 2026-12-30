import type { Prisma } from '@nexus/factory-db'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { PLANT_VIEW } from '@nexus/factory-domain/plant/permissions'
import type { MachineStatus } from '@nexus/factory-domain/plant/rules'
import { PLANT_CHECKS_MANAGE } from '@nexus/factory-domain/plant/statutory/permissions'
import { CHECK_LIMITS, dateOf, dayOf, daysBetween, dueStateOf, projectedDates, type CheckIntervalUnit, type CheckOutcome, type CheckPlanStatus } from '@nexus/factory-domain/plant/statutory/rules'
import { holds } from '@nexus/factory-domain/core/permissions'
import { CHECK_RESULT_FILTERS } from '@nexus/factory-domain/views/filters/lists/plant'
import { said, ValidationError } from '@nexus/factory-domain/core/errors'
import type { CommandCaller } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { dayToSay, onItsDay, sitesToday } from '../../../core/today'
import { asksOf, dayWhere, filterWhere } from '../../../platform/list-filters/where'
import { officeOf, scopeOf } from '../access'
import { cursorOf, dueWhere, planBar } from './plans'
import { PLAN_COLUMNS, planViews, reportOnFile, RESULT_COLUMNS, resultViews } from './store'

/**
 * The page's reads (B-W2b-124; QHS-205; design plant.preventive "Tiles", "Calendar", "Check register", tab "Check register
 * (print)": any period up to three years, for an inspector). Office, plant.view over the plans' and results' sites.
 *
 *   GET /plant/checks/counts[?siteId]                 the tiles: checks overdue, due in 30 days, reports missing
 *   GET /plant/checks/calendar?from&to[&siteId]       chips on days: a plan's next due date (overdue / due soon / planned),
 *                                                     its later checks projected by the interval, and the checks done
 *   GET /plant/checks/results[?…]                     the register, newest check first (a cursor of `<day>|<id>`)
 *
 * "Reports missing": a result in force (no later result corrects it) with no AVAILABLE CHECK_REPORT file of its own or of a
 * result it corrects. No money, no worker anywhere.
 */

const siteFilter = (siteId: string | undefined) => (siteId ? { siteId } : {})

type Db = Parameters<Parameters<CommandCaller['withClient']>[0]>[0]

/** The results in force with no report on file, among those the caller sees: every one (N33: a filter never works on the newest rows only). */
async function missingReports(client: Db, where: Prisma.MachineCheckResultWhereInput): Promise<string[]> {
  const missing: string[] = []
  for (let after: string | null = null; ; ) {
    const from: Prisma.MachineCheckResultWhereInput = after ? { id: { gt: after } } : {}
    const rows: { id: string; correctsId: string | null }[] = await client.machineCheckResult.findMany({ where: { AND: [where, { correctedBy: { none: {} } }, from] }, orderBy: { id: 'asc' }, take: CHECK_LIMITS.page * 4, select: { id: true, correctsId: true } })
    const onFile = await reportOnFile(client, rows)
    missing.push(...rows.filter((row) => !onFile.get(row.id)).map((row) => row.id))
    if (rows.length < CHECK_LIMITS.page * 4) return missing
    after = rows.at(-1)!.id
  }
}

/** N33 — the filter bar of the check register. `without`: the tile "Reports missing" speaks about that field itself. `wall`: the rows whose reports are looked up. */
export async function resultBar(client: Db, context: OfficeContext, term: string | undefined, wall: Prisma.MachineCheckResultWhereInput, without?: 'reportMissing'): Promise<Prisma.MachineCheckResultWhereInput> {
  const asks = new Map([...asksOf(actorOf(context), CHECK_RESULT_FILTERS, term)].filter(([key]) => key !== without))
  const missing = asks.has('reportMissing') ? await missingReports(client, wall) : []
  const clock = asks.has('date') ? await sitesToday(client, new Date()) : null
  return filterWhere<typeof CHECK_RESULT_FILTERS, Prisma.MachineCheckResultWhereInput>(CHECK_RESULT_FILTERS, asks, {
    machine: (ask) => ({ machineId: { in: [...ask.values] } }),
    check: (ask) => ({ checkTypeId: { in: [...ask.values] } }),
    outcome: (ask) => ({ outcome: { in: ask.values as CheckOutcome[] } }),
    reportMissing: ({ values }) => ({ OR: values.map((value) => ({ id: value === 'yes' ? { in: missing } : { notIn: missing } })) }),
    date: (ask) => onItsDay<Prisma.MachineCheckResultWhereInput>(clock!, (today) => dayWhere<Prisma.MachineCheckResultWhereInput>(ask, { today, column: (value) => (value ? { performedOn: value } : { id: { in: [] } }) })),
    body: (ask) => ({ outsideBodyPartyId: { in: [...ask.values] } }),
    site: (ask) => ({ siteId: { in: [...ask.values] } }),
  })
}

/** GET /plant/checks/counts, each tile under its own list's bar (N33). */
export async function checkCounts(caller: CommandCaller, query: { readonly siteId?: string | undefined; readonly f?: string | undefined; readonly f2?: string | undefined }) {
  const context = officeOf(caller)
  const results: Prisma.MachineCheckResultWhereInput = { AND: [scopeOf(context, PLANT_VIEW) as Prisma.MachineCheckResultWhereInput, siteFilter(query.siteId)] }
  return caller.withClient(async (client) => {
    const clock = await sitesToday(client, new Date())
    const plans: Prisma.MachineCheckPlanWhereInput = { AND: [scopeOf(context, PLANT_VIEW) as Prisma.MachineCheckPlanWhereInput, siteFilter(query.siteId), planBar(context, query.f, clock, 'due')] }
    const due = (state: 'OVERDUE' | 'DUE_SOON') => client.machineCheckPlan.count({ where: { AND: [plans, onItsDay<Prisma.MachineCheckPlanWhereInput>(clock, (today) => dueWhere(state, today))] } })
    const [overdue, soon] = [await due('OVERDUE'), await due('DUE_SOON')]
    const missing = await missingReports(client, { AND: [results, await resultBar(client, context, query.f2, results, 'reportMissing')] })
    return { tiles: { OVERDUE: overdue, DUE_SOON: soon, REPORTS_MISSING: missing.length }, today: dayToSay(clock, query.siteId) }
  })
}

/** GET /plant/checks/calendar. */
export async function checkCalendar(caller: CommandCaller, query: { readonly from: BusinessDate; readonly to: BusinessDate; readonly siteId?: string | undefined }) {
  const context = officeOf(caller)
  if (query.to < query.from) throw queryIssue('to', said('The calendar ends on or after its first day.', 'Il calendario finisce il suo primo giorno o dopo.'))
  if (daysBetween(query.from, query.to) > CHECK_LIMITS.calendarDays) throw queryIssue('to', said(`The calendar shows at most ${CHECK_LIMITS.calendarDays} days at once.`, `Il calendario mostra al massimo ${CHECK_LIMITS.calendarDays} giorni alla volta.`))
  const now = new Date()
  const scope = scopeOf(context, PLANT_VIEW)
  return caller.withClient(async (client) => {
    // Every ACTIVE plan due by the window's end: its next due date when inside, its later checks projected inside.
    const planRows = await client.machineCheckPlan.findMany({
      where: { AND: [scope as Prisma.MachineCheckPlanWhereInput, siteFilter(query.siteId), { status: 'ACTIVE', nextDueOn: { lte: dateOf(query.to) } }] },
      orderBy: [{ nextDueOn: 'asc' }, { id: 'asc' }],
      take: CHECK_LIMITS.page * 4,
      select: PLAN_COLUMNS,
    })
    const clock = await sitesToday(client, now)
    const plans = await planViews(client, planRows, now)
    const chips: {
      kind: 'DUE' | 'PROJECTED' | 'DONE'
      date: BusinessDate
      state: 'OVERDUE' | 'DUE_SOON' | 'PLANNED' | 'DONE'
      planId: string | null
      resultId: string | null
      site: (typeof plans)[number]['site']
      machine: { id: string; assetNumber: string; status: MachineStatus; locked: boolean }
      checkType: (typeof plans)[number]['checkType']
      outsideBody: string | null
      outcome: CheckOutcome | null
    }[] = []
    for (const plan of plans) {
      const machine = { id: plan.machine.id, assetNumber: plan.machine.assetNumber, status: plan.machine.status, locked: plan.machine.locked }
      const base = { planId: plan.id, resultId: null, site: plan.site, machine, checkType: plan.checkType, outsideBody: plan.outsideBody?.name ?? null, outcome: null }
      if (plan.nextDueOn >= query.from) {
        const state = plan.due.state === 'ENDED' ? 'PLANNED' : plan.due.state
        chips.push({ kind: 'DUE', date: plan.nextDueOn, state, ...base })
      }
      for (const date of projectedDates({ nextDueOn: plan.nextDueOn, interval: plan.interval, intervalUnit: plan.intervalUnit as CheckIntervalUnit }, query.from, query.to)) {
        const state = dueStateOf({ status: plan.status as CheckPlanStatus, nextDueOn: date }, dayToSay(clock, plan.site.id)).state
        chips.push({ kind: 'PROJECTED', date, state: state === 'OVERDUE' || state === 'ENDED' ? 'PLANNED' : state, ...base })
      }
    }
    // The checks done in the window (in force: a corrected result shows as its correction).
    const doneRows = await client.machineCheckResult.findMany({
      where: { AND: [scope as Prisma.MachineCheckResultWhereInput, siteFilter(query.siteId), { performedOn: { gte: dateOf(query.from), lte: dateOf(query.to) }, correctedBy: { none: {} } }] },
      orderBy: [{ performedOn: 'asc' }, { id: 'asc' }],
      take: CHECK_LIMITS.page * 4,
      select: RESULT_COLUMNS,
    })
    const done = await resultViews(client, doneRows)
    const locked = new Map(plans.map((plan) => [plan.machine.id, plan.machine.locked]))
    for (const result of done) {
      chips.push({
        kind: 'DONE',
        date: result.performedOn,
        state: 'DONE',
        planId: result.planId,
        resultId: result.id,
        site: result.site,
        machine: { id: result.machine.id, assetNumber: result.machine.assetNumber, status: result.machine.status, locked: locked.get(result.machine.id) ?? false },
        checkType: result.checkType,
        outsideBody: result.outsideBody?.name ?? null,
        outcome: result.outcome,
      })
    }
    chips.sort((a, b) => a.date.localeCompare(b.date) || a.machine.assetNumber.localeCompare(b.machine.assetNumber) || a.checkType.code.localeCompare(b.checkType.code))
    return { from: query.from, to: query.to, today: dayToSay(clock, query.siteId), chips, canManage: canManageAnywhere(context) }
  })
}

/** A 400 naming one query field. */
const queryIssue = (field: string, message: string): ValidationError => new ValidationError(message, [{ path: `query/${field}`, message }])

/** Whether the caller keeps the checks of some site (the page's New plan and Record a check result; each write asks its site). */
const canManageAnywhere = (context: ReturnType<typeof officeOf>): boolean => holds(actorOf(context), PLANT_CHECKS_MANAGE)

export interface RegisterQuery {
  readonly siteId?: string | undefined
  readonly machineId?: string | undefined
  readonly checkTypeId?: string | undefined
  readonly planId?: string | undefined
  readonly outcome?: CheckOutcome | undefined
  readonly from?: BusinessDate | undefined
  readonly to?: BusinessDate | undefined
  /** Only results in force (no later result corrects them). */
  readonly inForce?: boolean | undefined
  /** Only results in force with no report on file (the tile "Reports missing"). */
  readonly reportMissing?: boolean | undefined
  /** N33: the filter bar. */
  readonly f?: string | undefined
  readonly cursor?: string | undefined
  readonly limit: number
}

/** GET /plant/checks/results: the check register. */
export async function listResults(caller: CommandCaller, query: RegisterQuery) {
  const context = officeOf(caller)
  if (query.from && query.to && query.to < query.from) throw queryIssue('to', said('The period ends on or after its first day.', 'Il periodo finisce il suo primo giorno o dopo.'))
  const filters: Prisma.MachineCheckResultWhereInput[] = [scopeOf(context, PLANT_VIEW) as Prisma.MachineCheckResultWhereInput, siteFilter(query.siteId)]
  if (query.machineId) filters.push({ machineId: query.machineId })
  if (query.checkTypeId) filters.push({ checkTypeId: query.checkTypeId })
  if (query.planId) filters.push({ planId: query.planId })
  if (query.outcome) filters.push({ outcome: query.outcome })
  if (query.from) filters.push({ performedOn: { gte: dateOf(query.from) } })
  if (query.to) filters.push({ performedOn: { lte: dateOf(query.to) } })
  if (query.inForce || query.reportMissing) filters.push({ correctedBy: { none: {} } })
  return caller.withClient(async (client) => {
    filters.push(await resultBar(client, context, query.f, { AND: [...filters] }))
    if (query.reportMissing) filters.push({ id: { in: await missingReports(client, { AND: filters }) } })
    const cursor = cursorOf(query.cursor)
    if (cursor) filters.push({ OR: [{ performedOn: { lt: dateOf(cursor.day) } }, { performedOn: dateOf(cursor.day), id: { lt: cursor.id } }] })
    const rows = await client.machineCheckResult.findMany({ where: { AND: filters }, orderBy: [{ performedOn: 'desc' }, { id: 'desc' }], take: query.limit + 1, select: RESULT_COLUMNS })
    const page = rows.slice(0, query.limit)
    const last = page.at(-1)
    return { results: await resultViews(client, page), nextCursor: rows.length > query.limit && last ? `${dayOf(last.performedOn)}|${last.id}` : null, today: dayToSay(await sitesToday(client, new Date()), query.siteId), from: query.from ?? null, to: query.to ?? null }
  })
}
