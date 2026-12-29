import type { Prisma } from '@nexus/factory-db'
import { inWords, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { QUALITY_CAPA_MANAGE, QUALITY_CAPA_VIEW } from '@nexus/factory-domain/quality/capa/permissions'
import { CAPA_LIMITS, CAPA_STATUSES, type CapaPriority, type CapaStatus, type CapaType, type CapaView, type SourceType } from '@nexus/factory-domain/quality/capa/rules'
import { QUALITY_COMPLAINTS_VIEW } from '@nexus/factory-domain/quality/complaints/permissions'
import { QUALITY_NCR_VIEW } from '@nexus/factory-domain/quality/ncr/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { type GroupToday, groupToday, onItsDay, onTheirDay } from '../../../core/today'
import { officePeople } from '../complaints/list'
import { officeOf, refuse } from './access'
import { capaBar, OPEN_CAPA as OPEN } from './bar' // N33
import { asDay, byCapa, CAPA_COLUMNS, capaSummary, capasOfHiddenSources, customersOf, namesOf, readActions, readSources, remindable, sourceFactsOf, sourceLabels, teamOf } from './store'

/**
 * The CAPA list, its tiles and its people (B-W2b-108; design quality.capa capa-metrics, capa-grid, the board by stage and
 * the pickers of capa-new and capa-action):
 *
 *   GET /quality/capa          `view` open (default) | mine (I own it, am in its team, or own an open action) | overdue (an
 *                              open action past its day) | closed | cancelled | all, or `status` (comma list); type,
 *                              priority, customerId, owner (me | id), sourceType + sourceId (the CAPAs of an NCR or a
 *                              complaint), q (number, title, customer code or name); newest first; `limit` ≤ 200 (50) and
 *                              `nextCursor` (`<createdAt ISO>|<id>`). Each row: sources (count + the first five the reader
 *                              may see), customer, owner and team (names in `people`), stage, next due, actions open /
 *                              overdue / done, priority, age.
 *                              N33: `f`, the filter bar (./bar.ts), on the list and on the tiles.
 *   GET /quality/capa/counts   the tiles Open, Actions overdue (open actions past their day), Mine. Effectiveness, approval
 *                              and on-time are W3.
 *   GET /quality/capa/people   who may own a CAPA of a company (and customer), be in its team, own or be the escalation
 *                              path of an action: ACTIVE office people who see CAPAs there (live roles), whether they may
 *                              manage them, and whether a reminder task may be given to them.
 */

const SCOPE = { company: 'companyId', party: { field: 'customerId', nullable: true } } as const

export interface ListQuery {
  readonly view?: CapaView | undefined
  readonly status?: string | undefined
  readonly type?: CapaType | undefined
  readonly priority?: CapaPriority | undefined
  readonly customerId?: string | undefined
  readonly owner?: string | undefined
  readonly sourceType?: SourceType | undefined
  readonly sourceId?: string | undefined
  readonly q?: string | undefined
  /** N33: the filter bar's term. */
  readonly f?: string | undefined
  readonly cursor?: string | undefined
  readonly limit?: number | undefined
}

function viewWhere(view: CapaView, me: string, clock: GroupToday): Prisma.CapaWhereInput {
  switch (view) {
    case 'open':
      return OPEN
    case 'mine':
      return { AND: [OPEN, { OR: [{ ownerId: me }, { team: { array_contains: [{ userId: me }] } }, { actions: { some: { ownerId: me, status: 'OPEN' } } }] }] }
    case 'overdue':
      return { AND: [OPEN, onItsDay<Prisma.CapaWhereInput>(clock, (today) => ({ actions: { some: { status: 'OPEN', dueOn: { lt: asDay(today) } } } }))] }
    case 'closed':
      return { status: 'CLOSED' }
    case 'cancelled':
      return { status: 'CANCELLED' }
    case 'all':
      return {}
  }
}

const scopeOfCaller = (caller: CommandCaller) => scopeWhere(actorOf(officeOf(caller)), QUALITY_CAPA_VIEW, SCOPE) as Prisma.CapaWhereInput
/** B-PR-10: the caller's CAPAs less those answering a record of a customer it does not reach (store.ts capasOfHiddenSources). */
type WallDb = Parameters<typeof capasOfHiddenSources>[0]
const wallOf = async (db: WallDb, actor: Actor): Promise<Prisma.CapaWhereInput> => {
  const hidden = await capasOfHiddenSources(db, actor)
  return hidden.length > 0 ? { id: { notIn: hidden } } : {}
}
const wallOfCaller = (caller: CommandCaller, db: WallDb): Promise<Prisma.CapaWhereInput> => wallOf(db, actorOf(officeOf(caller)))

const searchWhere = (q: string | undefined): Prisma.CapaWhereInput =>
  q?.trim()
    ? { OR: [{ number: { contains: q.trim(), mode: 'insensitive' } }, { title: { contains: q.trim(), mode: 'insensitive' } }, { customer: { OR: [{ code: { contains: q.trim(), mode: 'insensitive' } }, { legalName: { contains: q.trim(), mode: 'insensitive' } }, { tradeName: { contains: q.trim(), mode: 'insensitive' } }] } }] }
    : {}

/** N33: what the CAPAs a person reads say in their customer and their owner, each once (the choices of the bar). */
export async function capasSay(db: WallDb, actor: Actor, column: 'customerId' | 'ownerId'): Promise<string[]> {
  const rows = await db.capa.findMany({ where: { AND: [scopeWhere(actor, QUALITY_CAPA_VIEW, SCOPE) as Prisma.CapaWhereInput, await wallOf(db, actor)] }, distinct: [column], select: { customerId: true, ownerId: true } })
  return rows.flatMap((row) => row[column] ?? [])
}

/** GET /quality/capa */
export async function listCapas(caller: CommandCaller, query: ListQuery) {
  const context = officeOf(caller)
  const actor = actorOf(context)
  const now = serverClock.now()
  const clock = await caller.withClient((client) => groupToday(client, now))
  const limit = Math.min(query.limit ?? CAPA_LIMITS.listDefault, CAPA_LIMITS.list)
  const filters: Prisma.CapaWhereInput[] = [scopeOfCaller(caller)]
  if (query.status) {
    const statuses = query.status.split(',').map((value) => value.trim()).filter((value) => value !== '')
    if (statuses.some((value) => !(CAPA_STATUSES as readonly string[]).includes(value))) refuse([{ path: 'query/status', ...inWords(`Statuses among ${CAPA_STATUSES.join(', ')}.`, `Gli stati possibili: ${CAPA_STATUSES.join(', ')}.`) }], 'Unknown status.', 'Stato sconosciuto.')
    filters.push({ status: { in: statuses as CapaStatus[] } })
  } else filters.push(viewWhere(query.view ?? 'open', context.actorId, clock))
  if (query.type) filters.push({ type: query.type })
  if (query.priority) filters.push({ priority: query.priority })
  if (query.customerId) filters.push({ customerId: query.customerId })
  if (query.owner) {
    const owner = query.owner === 'me' ? context.actorId : query.owner
    if (!isUuid(owner)) refuse([{ path: 'query/owner', ...inWords('me, or a person by id.', 'Scrivi "me", oppure il codice di una persona.') }], 'Unknown owner.', 'Responsabile sconosciuto.')
    filters.push({ ownerId: owner })
  }
  if (query.sourceType || query.sourceId) {
    if (!query.sourceType || !query.sourceId || !isUuid(query.sourceId)) refuse([{ path: 'query/sourceId', ...inWords('Name the record by its type and id together.', 'Indica il documento con il tipo e il codice insieme.') }], 'Name the record.', 'Indica il documento.')
    filters.push({ sources: { some: { recordType: query.sourceType, recordId: query.sourceId } } })
  }
  filters.push(searchWhere(query.q), capaBar(actor, query.f, clock))
  if (query.cursor) {
    const [at, id] = query.cursor.split('|')
    const when = at ? new Date(at) : null
    if (!when || Number.isNaN(when.getTime()) || !id || !isUuid(id)) refuse([{ path: 'query/cursor', ...inWords('Not a cursor of this list.', 'Questa pagina dell’elenco non esiste più: riapri l’elenco.') }], 'Not a cursor of this list.', 'Questa pagina dell’elenco non esiste più: riapri l’elenco.')
    filters.push({ OR: [{ createdAt: { lt: when! } }, { createdAt: when!, id: { lt: id } }] })
  }
  return caller.withClient(async (client) => {
    const rows = await client.capa.findMany({ where: { AND: [...filters, await wallOfCaller(caller, client)] }, select: CAPA_COLUMNS, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit + 1 })
    const shown = rows.slice(0, limit)
    const ids = shown.map((row) => row.id)
    const sources = await readSources(client, ids)
    const actions = await readActions(client, ids)
    const facts = await sourceFactsOf(client, sources)
    const labels = sourceLabels(facts, (ncr) => can(actor, QUALITY_NCR_VIEW, { companyId: ncr.companyId, siteId: ncr.siteId }), (complaint) => can(actor, QUALITY_COMPLAINTS_VIEW, { companyId: complaint.companyId, partyId: complaint.partyId }))
    const customers = await customersOf(client, shown)
    const sourcesOf = byCapa(sources)
    const actionsOf = byCapa(actions)
    const last = shown[shown.length - 1]
    return {
      capas: shown.map((row) => capaSummary(row, { sources: sourcesOf.get(row.id) ?? [], actions: actionsOf.get(row.id) ?? [], customer: row.customerId ? (customers.get(row.customerId) ?? null) : null, labels }, clock)),
      nextCursor: rows.length > limit && last ? `${toUtcIso(last.createdAt)}|${last.id}` : null,
      people: await namesOf(client, shown.flatMap((row) => [row.ownerId, ...teamOf(row.team).map((member) => member.userId)])),
      asOf: toUtcIso(now),
    }
  })
}

/** GET /quality/capa/counts */
export async function capaCounts(caller: CommandCaller, query: Pick<ListQuery, 'q' | 'f'> = {}) {
  const context = officeOf(caller)
  const now = serverClock.now()
  return caller.withClient(async (client) => {
    const clock = await groupToday(client, now)
    const scope: Prisma.CapaWhereInput = { AND: [scopeOfCaller(caller), searchWhere(query.q), capaBar(actorOf(context), query.f, clock), await wallOfCaller(caller, client)] } // B-PR-10, N33
    return {
      tiles: {
        open: await client.capa.count({ where: { AND: [scope, OPEN] } }),
        actionsOverdue: await client.capaAction.count({ where: { AND: [{ status: 'OPEN', capa: { AND: [scope, OPEN] } }, onTheirDay<Prisma.CapaActionWhereInput>(clock, (ids) => ({ capa: { companyId: { in: ids } } }), (today) => ({ dueOn: { lt: asDay(today) } }))] } }),
        mine: await client.capa.count({ where: { AND: [scope, viewWhere('mine', context.actorId, clock)] } }),
      },
      asOf: toUtcIso(now),
    }
  })
}

/** GET /quality/capa/people?companyId&customerId */
export async function capaPeople(caller: CommandCaller, query: { readonly companyId: string; readonly customerId?: string | undefined }) {
  const context = officeOf(caller)
  const scope = { companyId: query.companyId, ...(query.customerId ? { partyId: query.customerId } : {}) }
  if (!can(actorOf(context), QUALITY_CAPA_VIEW, scope)) throw new NotFoundError('Company not found.', 'La società non si trova.')
  const now = serverClock.now()
  return caller.withClient(async (client) => {
    if (!(await client.company.findUnique({ where: { id: query.companyId }, select: { id: true } }))) throw new NotFoundError('Company not found.', 'La società non si trova.')
    const people = await officePeople(client, context.tenantId, now)
    return {
      people: people
        .filter((person) => can(person.actor, QUALITY_CAPA_VIEW, scope))
        .map((person) => ({ id: person.id, name: person.name, manages: can(person.actor, QUALITY_CAPA_MANAGE, scope), remindable: remindable(person.actor, scope), me: person.id === context.actorId }))
        .sort((a, b) => (a.me === b.me ? a.name.localeCompare(b.name) : a.me ? -1 : 1)),
    }
  })
}
