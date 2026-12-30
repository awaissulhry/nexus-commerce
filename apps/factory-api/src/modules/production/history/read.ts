import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { inWords, ForbiddenError, UnauthenticatedError, ValidationError } from '@nexus/factory-domain/core/errors'
import { scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { parseInstant, toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { PRODUCTION_DISPATCH_VIEW } from '@nexus/factory-domain/production/dispatch/permissions'
import { BASKET_TRACK_ACTS, HOLDING_ACTS, namesShown, TEAM_ACTS, type BasketTrackAct } from '@nexus/factory-domain/production/history/track'
import { DEFAULT_SCAN_SUBJECT, scanSubjectOf } from '@nexus/factory-domain/production/settings/monitoring'
import { HISTORY_FILTERS } from '@nexus/factory-domain/views/filters/lists/production'
import type { Ask } from '@nexus/factory-domain/views/filters/spec'
import type { CommandCaller } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { asksOf, choiceOf, dayWhere, filterWhere } from '../../../platform/list-filters/where'
import { workerGatesFor } from '../../people/privacy/worker-gate'
import { codeSearchOf } from '../baskets/name'
import type { HistoryPerson, HistoryRowView } from './contract'
import { onItsClock, sitesToday } from '../../../core/today'

/**
 * Production › Who had what — the READ (S5 N26; session-5 plan.md § 2 N26, § 3 the walls; contract.ts for the terms). A read, so no
 * command. The walls, all of them on every row:
 *
 *   company, site, customer   production.dispatch.view's grants over the row's company, site and customer (scopeWhere): a person
 *                             limited to some customers reads only rows of those customers (never a row of no customer: a sample of
 *                             no customer is for people who reach every customer); the screen's company when the session names one
 *   worker names              Owner Q2 = A, the Baskets board's stricter rule: a worker (to, from or by) is named only where the
 *                             row's site names workers (ProductionSettings.scanSubject WORKER) AND its PERFORMANCE legal gate is open
 *                             (people/privacy worker-gate); else the row says a person is on it (`hidden`, `workerHidden`), never who
 *                             — not their id either. `q` matches a worker's name only at such sites; `person` naming a worker (or
 *                             an employee) of another site is refused in words (403). An office user is always named.
 *   no floor, no portal       the manifest: office only. Nothing here counts a person's work (Statuto art. 4). No money.
 */

export interface HistoryQuery {
  readonly q?: string | undefined
  readonly order?: string | undefined
  readonly basket?: string | undefined
  readonly workOrder?: string | undefined
  readonly customer?: string | undefined
  readonly department?: string | undefined
  readonly team?: string | undefined
  readonly person?: string | undefined
  readonly act?: string | undefined
  readonly site?: string | undefined
  readonly from?: string | undefined
  readonly to?: string | undefined
  /** N33: the filter bar's term (HISTORY_FILTERS). */
  readonly f?: string | undefined
}

/** The words of the person filter refused at a site that keeps its workers back. */
export const PERSON_HIDDEN_WORDS = 'This site does not show who had a basket: search by basket, order or department instead.'

/** The scope columns of BasketTrack (ownership/baskets.json keyColumns, + the company). */
export const HISTORY_SCOPE_COLUMNS = { company: 'companyId', site: 'siteId', party: 'partyId' } as const

/** The most matches one search term looks through, per kind (orders, baskets, people). */
const SEARCH_REACH = 200

const ROW_SELECT = {
  id: true,
  at: true,
  deviceTime: true,
  act: true,
  groupId: true,
  companyId: true,
  siteId: true,
  partyId: true,
  salesOrderId: true,
  workOrderId: true,
  bundleId: true,
  operationId: true,
  departmentId: true,
  toOperationId: true,
  toDepartmentId: true,
  teamId: true,
  workerId: true,
  fromWorkerId: true,
  byUserId: true,
  byWorkerId: true,
  deviceId: true,
  endsId: true,
  sourceType: true,
  reason: true,
} as const satisfies Prisma.BasketTrackSelect
export type HistoryRow = Prisma.BasketTrackGetPayload<{ select: typeof ROW_SELECT }>

export function officeOfHistory(caller: Pick<CommandCaller, 'factoryContext'>): OfficeContext {
  const context = caller.factoryContext
  if (!context) throw new UnauthenticatedError()
  if (context.audience !== 'office') throw new ForbiddenError()
  return context
}

function instantOf(value: string | undefined, path: string): Date | undefined {
  if (value === undefined) return undefined
  const parsed = parseInstant(value)
  if (parsed === null) throw new ValidationError('Not a time.', [{ path: `querystring/${path}`, ...inWords('Expected an ISO 8601 time with a zone.', 'Serve un’ora ISO 8601 con il fuso.') }], 'Non è un’ora.')
  return parsed
}

/** The acts of the `act` term (unknown words left out; none: every act). */
export function actsOf(term: string | undefined): BasketTrackAct[] {
  if (!term) return []
  return [...new Set(term.split(',').map((word) => word.trim()))].filter((word): word is BasketTrackAct => (BASKET_TRACK_ACTS as readonly string[]).includes(word))
}

/** Whether each site names its workers in the office's history (see the file's head): one read per site, never per row. */
export async function siteNaming(client: FactoryClient, siteIds: readonly (string | null | undefined)[]): Promise<(siteId: string) => boolean> {
  const ids = [...new Set(siteIds.filter((id): id is string => typeof id === 'string'))]
  if (ids.length === 0) return () => false
  const subjects = new Map((await client.productionSettings.findMany({ where: { id: { in: ids } }, select: { id: true, scanSubject: true } })).map((row) => [row.id, scanSubjectOf(row)]))
  const gates = await workerGatesFor(client, ids)
  return (siteId) => namesShown({ scanSubject: subjects.get(siteId) ?? DEFAULT_SCAN_SUBJECT, gateOpen: gates.at(siteId).open })
}

/** The person term: a worker, an employee (their workers) or an office user. A worker of a site that keeps names back: 403. */
async function personWhere(client: FactoryClient, personId: string): Promise<Prisma.BasketTrackWhereInput> {
  const asWorker = await client.worker.findMany({ where: { OR: [{ id: personId }, { employeeId: personId }] }, select: { id: true, siteId: true } })
  if (asWorker.length > 0) {
    const named = await siteNaming(client, asWorker.map((worker) => worker.siteId))
    const shown = asWorker.filter((worker) => named(worker.siteId))
    if (shown.length === 0) throw new ForbiddenError(PERSON_HIDDEN_WORDS)
    const ids = shown.map((worker) => worker.id)
    return { siteId: { in: [...new Set(shown.map((worker) => worker.siteId))] }, OR: [{ workerId: { in: ids } }, { fromWorkerId: { in: ids } }, { byWorkerId: { in: ids } }] }
  }
  return { byUserId: personId }
}

/** A where of the history, and whether its search found more orders or people than it reaches (then older ones are left out). */
export interface HistorySearch {
  readonly where: Prisma.BasketTrackWhereInput
  readonly cut: boolean
}

/** The q term: an order number, a basket code, a worker's name where the site names workers, an office user's name. */
async function searchWhere(client: FactoryClient, q: string): Promise<HistorySearch> {
  const like = { contains: q, mode: 'insensitive' as const }
  // An order and a person are found first, then their rows (the history keeps no reference to them): the newest SEARCH_REACH of each, and
  // `cut` says when there are more. A basket is searched through the row itself: no limit.
  const newest = { orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }], take: SEARCH_REACH + 1 }
  const foundOrders = await client.salesOrder.findMany({ where: { number: like }, select: { id: true }, ...newest })
  const foundWorkers = await client.worker.findMany({ where: { displayName: like }, select: { id: true, siteId: true }, ...newest })
  const foundUsers = await client.user.findMany({ where: { displayName: like }, select: { id: true }, ...newest })
  const [orders, workers, users] = [foundOrders.slice(0, SEARCH_REACH), foundWorkers.slice(0, SEARCH_REACH), foundUsers.slice(0, SEARCH_REACH)]
  const named = await siteNaming(client, workers.map((worker) => worker.siteId))
  const workerIds = workers.filter((worker) => named(worker.siteId)).map((worker) => worker.id)
  const parts: Prisma.BasketTrackWhereInput[] = [
    ...(orders.length > 0 ? [{ salesOrderId: { in: orders.map((row) => row.id) } }] : []),
    { bundle: { is: { code: { ...like, contains: codeSearchOf(q) } } } },
    ...(workerIds.length > 0 ? [{ workerId: { in: workerIds } }, { fromWorkerId: { in: workerIds } }, { byWorkerId: { in: workerIds } }] : []),
    ...(users.length > 0 ? [{ byUserId: { in: users.map((row) => row.id) } }] : []),
  ]
  return { where: { OR: parts }, cut: [foundOrders, foundWorkers, foundUsers].some((found) => found.length > SEARCH_REACH) }
}

/** N33: what the filter bar asks, beside the walls. The person is its own read (personWhere: refused where names stay back). */
function barWhere(asks: ReadonlyMap<string, Ask>, today: BusinessDate, zone: string): Prisma.BasketTrackWhereInput {
  return filterWhere<typeof HISTORY_FILTERS, Prisma.BasketTrackWhereInput>(HISTORY_FILTERS, asks, {
    customer: ({ values }) => ({ partyId: { in: [...values] } }),
    order: ({ values }) => ({ salesOrderId: { in: [...values] } }),
    department: ({ values }) => ({ OR: [{ departmentId: { in: [...values] } }, { toDepartmentId: { in: [...values] } }] }),
    team: ({ values }) => ({ teamId: { in: [...values] } }),
    person: null,
    act: ({ values }) => ({ act: { in: values as BasketTrackAct[] } }),
    date: (ask) => dayWhere<Prisma.BasketTrackWhereInput>(ask, { today, zone, column: (at) => (at ? { at } : { id: { in: [] } }) }),
    basket: ({ values }) => ({ bundleId: { in: [...values] } }),
  })
}

/** The history as a where in the caller's walls, with every term given, and whether the search was cut (exported for the export source). */
export async function historyWhere(client: FactoryClient, actor: Actor, context: Pick<OfficeContext, 'companyId'>, query: HistoryQuery): Promise<HistorySearch> {
  const scope = scopeWhere(actor, PRODUCTION_DISPATCH_VIEW, HISTORY_SCOPE_COLUMNS) as Prisma.BasketTrackWhereInput
  const from = instantOf(query.from, 'from')
  const to = instantOf(query.to, 'to')
  const acts = actsOf(query.act)
  const asks = asksOf(actor, HISTORY_FILTERS, query.f)
  const people = choiceOf(asks, 'person') ?? []
  const search = query.q ? await searchWhere(client, query.q) : null
  const where: Prisma.BasketTrackWhereInput = {
    AND: [
      scope,
      ...(context.companyId ? [{ companyId: context.companyId }] : []),
      ...(from || to ? [{ at: { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) } }] : []),
      ...(query.order ? [{ salesOrderId: query.order }] : []),
      ...(query.basket ? [{ bundleId: query.basket }] : []),
      ...(query.workOrder ? [{ workOrderId: query.workOrder }] : []),
      ...(query.customer ? [{ partyId: query.customer }] : []),
      ...(query.department ? [{ OR: [{ departmentId: query.department }, { toDepartmentId: query.department }] }] : []),
      ...(query.team ? [{ teamId: query.team }] : []),
      ...(query.site ? [{ siteId: query.site }] : []),
      ...(acts.length > 0 ? [{ act: { in: acts } }] : []),
      ...(query.person ? [await personWhere(client, query.person)] : []),
      onItsClock(await sitesToday(client, serverClock.now()), (day, zone) => barWhere(asks, day, zone)),
      ...(people.length > 0 ? [{ OR: await Promise.all(people.map((person) => personWhere(client, person))) }] : []),
      ...(search ? [search.where] : []),
    ],
  }
  return { where, cut: search?.cut ?? false }
}

/** One page after `before` (newest first) and the next anchor (exported for the export source). */
export async function historyPage(client: FactoryClient, where: Prisma.BasketTrackWhereInput, before: string | null | undefined, limit: number): Promise<{ rows: HistoryRow[]; nextBefore: string | null }> {
  let page: Prisma.BasketTrackWhereInput = {}
  if (before) {
    const anchor = await client.basketTrack.findFirst({ where: { AND: [where, { id: before }] }, select: { id: true, at: true } })
    if (!anchor) throw new ValidationError('No such row to page from.', [{ path: 'querystring/before', ...inWords('Not a row of this history.', 'Non è una riga di questo storico.') }], 'La riga da cui continuare non c’è.')
    page = { OR: [{ at: { lt: anchor.at } }, { at: anchor.at, id: { lt: anchor.id } }] }
  }
  const rows = await client.basketTrack.findMany({ where: { AND: [where, page] }, orderBy: [{ at: 'desc' }, { id: 'desc' }], take: limit + 1, select: ROW_SELECT })
  const more = rows.length > limit
  const shown = more ? rows.slice(0, limit) : rows
  return { rows: shown, nextBefore: more ? shown[shown.length - 1]!.id : null }
}

const uniq = (values: Iterable<string | null>): string[] => [...new Set([...values].filter((value): value is string => value !== null))]

/** The rows as the page and the file show them: names looked up once per page, the walls on every person (see the file's head). */
export async function historyViews(client: FactoryClient, rows: readonly HistoryRow[]): Promise<HistoryRowView[]> {
  if (rows.length === 0) return []
  const named = await siteNaming(client, rows.map((row) => row.siteId))
  const shownWorkers = uniq(rows.flatMap((row) => (named(row.siteId) ? [row.workerId, row.fromWorkerId, row.byWorkerId] : [])))
  const byIds = <T extends { id: string }>(list: readonly T[]) => new Map(list.map((entry) => [entry.id, entry]))
  const ids = (pick: (row: HistoryRow) => string | null) => uniq(rows.map(pick))
  const bundles = byIds(await client.bundle.findMany({ where: { id: { in: ids((row) => row.bundleId) } }, select: { id: true, code: true } }))
  const workOrders = byIds(await client.workOrder.findMany({ where: { id: { in: ids((row) => row.workOrderId) } }, select: { id: true, number: true } }))
  const orders = byIds(await client.salesOrder.findMany({ where: { id: { in: ids((row) => row.salesOrderId) } }, select: { id: true, number: true } }))
  const parties = byIds(await client.party.findMany({ where: { id: { in: ids((row) => row.partyId) } }, select: { id: true, code: true, tradeName: true, legalName: true } }))
  const steps = byIds(await client.workOrderOperation.findMany({ where: { id: { in: uniq(rows.flatMap((row) => [row.operationId, row.toOperationId])) } }, select: { id: true, name: true } }))
  const departments = byIds(await client.department.findMany({ where: { id: { in: uniq(rows.flatMap((row) => [row.departmentId, row.toDepartmentId])) } }, select: { id: true, name: true, shortName: true } }))
  const teams = byIds(await client.team.findMany({ where: { id: { in: ids((row) => row.teamId) } }, select: { id: true, name: true } }))
  const workers = byIds(shownWorkers.length === 0 ? [] : await client.worker.findMany({ where: { id: { in: shownWorkers } }, select: { id: true, displayName: true } }))
  const users = byIds(await client.user.findMany({ where: { id: { in: ids((row) => row.byUserId) } }, select: { id: true, displayName: true } }))
  const devices = byIds(await client.device.findMany({ where: { id: { in: ids((row) => row.deviceId) } }, select: { id: true, name: true, kind: true } }))
  // How long it was held: the rows that end these, and the rows these end.
  const holding = rows.filter((row) => HOLDING_ACTS.includes(row.act) || row.act === 'TEAM_GIVEN').map((row) => row.id)
  const enders = new Map<string, Date>()
  if (holding.length > 0) for (const row of await client.basketTrack.findMany({ where: { endsId: { in: holding } }, orderBy: [{ at: 'asc' }, { id: 'asc' }], select: { endsId: true, at: true } })) if (row.endsId && !enders.has(row.endsId)) enders.set(row.endsId, row.at)
  const ended = new Map((await client.basketTrack.findMany({ where: { id: { in: ids((row) => row.endsId) } }, select: { id: true, at: true } })).map((row) => [row.id, row.at]))

  const worker = (workerId: string | null, siteId: string): HistoryPerson | null => {
    if (!workerId) return null
    return named(siteId) ? { kind: 'WORKER', id: workerId, name: workers.get(workerId)?.displayName ?? null, hidden: false } : { kind: 'WORKER', id: null, name: null, hidden: true }
  }
  const byOf = (row: HistoryRow): HistoryPerson => {
    if (row.byUserId) return { kind: 'OFFICE', id: row.byUserId, name: users.get(row.byUserId)?.displayName ?? null, hidden: false }
    if (row.byWorkerId) return worker(row.byWorkerId, row.siteId)!
    if (row.deviceId) return { kind: 'FLOOR', id: row.deviceId, name: devices.get(row.deviceId)?.name ?? null, hidden: false }
    return TEAM_ACTS.includes(row.act) ? { kind: 'RULE', id: null, name: null, hidden: false } : { kind: 'SYSTEM', id: null, name: null, hidden: false }
  }
  const department = (id: string | null) => (id ? { id, name: departments.get(id)?.name ?? null, shortName: departments.get(id)?.shortName ?? null } : null)
  const step = (id: string | null) => (id ? { id, name: steps.get(id)?.name ?? null } : null)
  return rows.map((row): HistoryRowView => {
    const to = worker(row.workerId, row.siteId)
    const from = worker(row.fromWorkerId, row.siteId)
    const by = byOf(row)
    const party = row.partyId ? parties.get(row.partyId) : undefined
    const endedAt = row.endsId ? ended.get(row.endsId) : undefined
    const endAt = enders.get(row.id)
    const holds = HOLDING_ACTS.includes(row.act) || row.act === 'TEAM_GIVEN'
    return {
      id: row.id,
      at: toUtcIso(row.at),
      deviceTime: row.deviceTime ? toUtcIso(row.deviceTime) : null,
      act: row.act,
      groupId: row.groupId,
      companyId: row.companyId,
      siteId: row.siteId,
      basket: row.bundleId ? { id: row.bundleId, code: bundles.get(row.bundleId)?.code ?? null } : null,
      workOrder: row.workOrderId ? { id: row.workOrderId, number: workOrders.get(row.workOrderId)?.number ?? null } : null,
      order: row.salesOrderId ? { id: row.salesOrderId, number: orders.get(row.salesOrderId)?.number ?? null } : null,
      customer: row.partyId ? { id: row.partyId, code: party?.code ?? null, name: party ? (party.tradeName ?? party.legalName) : null } : null,
      step: step(row.operationId),
      department: department(row.departmentId),
      toStep: step(row.toOperationId),
      toDepartment: department(row.toDepartmentId),
      team: row.teamId ? { id: row.teamId, name: teams.get(row.teamId)?.name ?? null } : null,
      to,
      from,
      by,
      byDevice: row.deviceId ? (devices.get(row.deviceId)?.kind ?? null) : null,
      reason: row.reason,
      endsId: row.endsId,
      held: endedAt ? { from: toUtcIso(endedAt), to: toUtcIso(row.at) } : holds ? { from: toUtcIso(row.at), to: endAt ? toUtcIso(endAt) : null } : null,
      workerHidden: [to, from, by].some((person) => person?.hidden === true),
    }
  })
}

/** GET /production/history (see the file's head and contract.ts). */
export async function readHistory(caller: CommandCaller, query: HistoryQuery & { readonly before?: string | undefined; readonly limit: number }): Promise<{ rows: HistoryRowView[]; nextBefore: string | null; searchCut: boolean }> {
  const context = officeOfHistory(caller)
  const actor = actorOf(context)
  return caller.withClient(async (client) => {
    const { where, cut } = await historyWhere(client, actor, context, query)
    const { rows, nextBefore } = await historyPage(client, where, query.before, query.limit)
    return { rows: await historyViews(client, rows), nextBefore, searchCut: cut }
  })
}
