import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { THREADS_POST, THREADS_READ } from '@nexus/factory-domain/auth/permissions/catalogue'
import { sessionGrants } from '@nexus/factory-domain/auth/roles/roles'
import { saidAlways, inWords, DomainError, ForbiddenError, InvalidStateError, NotFoundError, UnauthenticatedError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { can, holds, type Actor, type ScopedRecord } from '@nexus/factory-domain/core/permissions'
import { toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { eventFor } from '@nexus/factory-domain/events/define'
import { HOME_VIEW } from '@nexus/factory-domain/insights/permissions'
import { canTransition } from '@nexus/factory-domain/state/machine'
import { events as taskEvents } from '@nexus/factory-domain/tasks/events'
import { TASKS_MANAGE } from '@nexus/factory-domain/tasks/permissions'
import { TASK_FILTERS } from '@nexus/factory-domain/views/filters/lists/home' // N33
import {
  BULK_MAX,
  // B-SA-071: one task on each of many records (POST /tasks/batch).
  batchRecordProblems,
  batchSkipWords,
  type BatchSkip,
  checklistOf,
  checklistProgress,
  cleanText,
  cleanTitle,
  DONE_DAYS,
  dueOf,
  isSnoozed,
  nextChecklist,
  relationOf,
  snoozeProblem,
  TASK_REFUSALS,
  TASK_TILES,
  taskFieldProblems,
  taskMachine,
  tileOf,
  WEEK_DAYS,
  type BulkAction,
  type ChecklistInput,
  type TaskRefusal,
  type TaskRelation,
  type TaskStatus,
  type TaskTile,
} from '@nexus/factory-domain/tasks/rules'
import { command, StaleVersionError, type CommandCaller, type CommandTools, type CommandTx } from '../../core/command'
import { actorOf, type OfficeContext } from '../../core/context'
import { serverClock } from '../../core/time'
import { heldRoles } from '../auth/roles/access'
import { asksOf, dayWhere, filterWhere } from '../list-filters/where' // N33
import { followInCommand } from '../threads/followers'
import { recordLabelOf } from '../threads/labels'
import { EVERY_PARTY_MARKER } from '../../modules/quality/wall'
import { EVERY_CUSTOMER_RECORDS } from '../audit/history-scope'
import { mayOnThread, resolveRecord } from '../threads/records'
import { ownOrderHolds, ownOrdersFilter } from '../threads/order-wall' // the designer's wall: a task on an order they are not on
// B-SA-071: "Each order's supervisor" — the production supervisor of a sales order or a work order (the one resolver), else the
// record's customer's default.
import { customerDefaultsOf, supervisorOf } from '../../modules/production/supervisor/resolver'
import { goneGroupIds, notOnGoneGroupsOrNone, onGoneGroup } from '../threads/chat/gone-groups' // owr-s1-l48b
import { taskClock, taskDay } from './clock'

/**
 * Tasks on any record (B-W2a-20; COL-037; design home.tasks "My tasks", shell.panels popup task-new and side panel
 * "Tasks on this record", home.today "task → Done · Snooze"; rules factory-domain tasks/rules). Storage: Task
 * (collab.prisma), every read and write of it here.
 *
 *   GET  /tasks                  mine (assigned to me), made by me, or a record's; with the tiles of My tasks
 *   GET  /tasks/:id              one task
 *   POST /tasks                  a new task, on a record (threads.post over it) or of my own
 *   PUT  /tasks/:id              its title, description, due day and time, checklist (an OPEN task)
 *   POST /tasks/:id/assign       to a colleague who may keep tasks (and read the record), or back to nobody
 *   POST /tasks/:id/status       DONE (done), OPEN (reopen, Undo), CANCELLED
 *   POST /tasks/:id/snooze       off Today until a time (an OPEN task), or awake again (null)
 *   POST /tasks/bulk             Mark done · Reassign · Set due over many, in ONE command (all or none)
 *   POST /tasks/batch            B-SA-071: one task on each of many records (1–100), one assignee or each record's supervisor, ONE
 *                                command and one batch (the assignee's bell: one item); each record made or skipped with why
 *   GET  /tasks/assignees        who may be given a task on a record, or of their own (B-W2a-40)
 *
 * Who sees a task: whoever made it, its assignee, and (a task on a record) whoever may read the record's thread. Who
 * changes it: a holder of tasks.manage among those, a record's task also for whoever may write notes on the record. The
 * assignee follows the record (ASSIGNEE) and the notification centre tells them (task.assigned). Every change is one
 * command with the task's version (409 on a stale one), its audit row and its event.
 */

const [taskCreated, taskAssigned, taskCompleted, taskChanged] = taskEvents

export const TASK_COLUMNS = {
  id: true,
  companyId: true,
  siteId: true,
  partyId: true,
  title: true,
  description: true,
  recordType: true,
  recordId: true,
  recordLabel: true,
  assigneeId: true,
  assignedById: true,
  assignedAt: true,
  dueDate: true,
  dueTime: true,
  checklist: true,
  status: true,
  closedAt: true,
  closedById: true,
  snoozedUntil: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  createdById: true,
  // B-TH-050 (thread-G19): the message it was made from.
  messageId: true,
} as const satisfies Prisma.TaskSelect
export type TaskRow = Prisma.TaskGetPayload<{ select: typeof TASK_COLUMNS }>

type Client = FactoryClient | CommandTx

/** The most tasks a list reads before it pages (a person's own tasks, a record's: a few hundred at most). */
export const LIST_LIMIT = 500

const NOT_FOUND = 'Task not found.'
const refused = (code: TaskRefusal): DomainError => new DomainError('conflict', TASK_REFUSALS[code], [{ path: `task/${code}`, message: TASK_REFUSALS[code] }])
const dayOf = (date: Date | null): BusinessDate | null => (date === null ? null : date.toISOString().slice(0, 10))
const dateOf = (day: BusinessDate): Date => new Date(`${day}T00:00:00.000Z`)

export function officeOf(caller: Pick<CommandCaller, 'factoryContext'>): OfficeContext {
  const context = caller.factoryContext
  if (!context) throw new UnauthenticatedError()
  if (context.audience !== 'office') throw new ForbiddenError()
  return context
}

const scopeOf = (row: Pick<TaskRow, 'companyId' | 'siteId' | 'partyId'>): ScopedRecord => ({ companyId: row.companyId, siteId: row.siteId, partyId: row.partyId })

/** Whether the task's record is an order this person is not on (a factory designer's wall); true for every other task and person. */
const reachedBy = (client: Client | CommandTx, context: OfficeContext, row: Pick<TaskRow, 'recordType' | 'recordId' | 'companyId' | 'siteId' | 'partyId'>): Promise<boolean> =>
  row.recordType && row.recordId ? ownOrderHolds(client, context, { type: row.recordType, id: row.recordId }, scopeOf(row)) : Promise.resolve(true)

/** What the person may do with a task: see it (and why), and change it. */
export function accessOf(actor: Actor, personId: string, row: Pick<TaskRow, 'createdById' | 'assigneeId' | 'recordType' | 'companyId' | 'siteId' | 'partyId'>, /* the order wall */ reached = true): { readonly relation: TaskRelation; readonly canChange: boolean } {
  const scope = scopeOf(row)
  // A record that may be anybody's and names no customer: by the record, only for who reaches everybody.
  const place = scope.partyId === null && row.recordType !== null && EVERY_CUSTOMER_RECORDS.has(row.recordType) ? { ...scope, partyId: EVERY_PARTY_MARKER } : scope
  const relation = relationOf(row, personId, row.recordType !== null && reached && mayOnThread(actor, THREADS_READ, row.recordType, place))
  if (relation === null) return { relation, canChange: false }
  const manages = can(actor, TASKS_MANAGE, scope) || (row.recordType === null && holds(actor, TASKS_MANAGE))
  const canChange = manages && (relation !== 'RECORD' || mayOnThread(actor, THREADS_POST, row.recordType, scope))
  return { relation, canChange }
}

/** A person as the assignee rule sees them: their live office roles (two-factor taken as proved: they prove it to sign in). */
async function personActor(client: Client, tenantId: string, userId: string, now: Date): Promise<Actor> {
  return { audience: 'office', tenantId, grants: sessionGrants({ requireMfa: false }, await heldRoles(client, userId, now), true) }
}

/** Whether this person may be given the task: ACTIVE, reaches My tasks, keeps tasks where it sits, and reads its record. */
export async function mayBeAssigned(client: Client, tenantId: string, userId: string, scope: ScopedRecord, onRecord: boolean, now: Date, /* B-W2b-371 */ recordType?: string | null): Promise<boolean> {
  const user = await client.user.findFirst({ where: { id: userId, status: 'ACTIVE' }, select: { id: true } })
  if (!user) return false
  const actor = await personActor(client, tenantId, userId, now)
  if (!holds(actor, HOME_VIEW)) return false
  if (!(can(actor, TASKS_MANAGE, scope) || (!onRecord && holds(actor, TASKS_MANAGE)))) return false
  return !onRecord || mayOnThread(actor, THREADS_READ, recordType, scope)
}

const ASSIGNEE_REFUSED = saidAlways('This person may not be given the task: they cannot keep tasks here, or cannot see its record.', 'A questa persona non si può dare l’attività: qui non gestisce attività, o non vede la sua scheda.')

/** The most people GET /tasks/assignees reads (by name). */
export const ASSIGNABLE_MAX = 500

/**
 * GET /tasks/assignees (B-W2a-40): the ACTIVE people a task may be given to — on the record named (the same checks as
 * making a task there: the caller reads it, may write on it and keeps tasks there; each person by `mayBeAssigned`), or of
 * its own (the caller keeps tasks). Names only, by name.
 */
export async function taskAssignees(caller: CommandCaller, query: { readonly recordType?: string | undefined; readonly recordId?: string | undefined }) {
  const context = officeOf(caller)
  const actor = actorOf(context)
  const now = serverClock.now()
  const onRecord = query.recordType !== undefined || query.recordId !== undefined
  if (onRecord && (!query.recordType || !query.recordId)) throw new ValidationError('Name the record.', [{ path: 'querystring/recordId', ...inWords('A record needs recordType and recordId.', 'Scegli la scheda dall’elenco.') }], 'Scegli la scheda.')
  return caller.withClient(async (client) => {
    let scope: ScopedRecord = { companyId: null, siteId: null, partyId: null }
    if (onRecord) {
      const found = await resolveRecord(client, query.recordType!, query.recordId!)
      if (!found || !mayOnThread(actor, THREADS_READ, query.recordType, found) || !(await ownOrderHolds(client, context, { type: query.recordType!, id: query.recordId! }, found))) throw new NotFoundError('Record not found.')
      if (!mayOnThread(actor, THREADS_POST, query.recordType, found) || !can(actor, TASKS_MANAGE, found)) throw new ForbiddenError('You may not make tasks on this record.', 'Non puoi creare attività su questa scheda.')
      scope = found
    } else if (!holds(actor, TASKS_MANAGE)) throw new ForbiddenError()
    const users = await client.user.findMany({ where: { status: 'ACTIVE' }, orderBy: [{ displayName: 'asc' }, { id: 'asc' }], take: ASSIGNABLE_MAX, select: { id: true, displayName: true } })
    const people: { id: string; name: string; me: boolean }[] = []
    for (const user of users) if (await mayBeAssigned(client, context.tenantId, user.id, scope, onRecord, now, query.recordType)) people.push({ id: user.id, name: user.displayName, me: user.id === context.actorId })
    return { people, complete: users.length < ASSIGNABLE_MAX }
  })
}

// ---- the answer ---------------------------------------------------------------------------------------------------------

async function namesOf(client: Client, rows: readonly TaskRow[]): Promise<Map<string, string>> {
  const ids = new Set<string>()
  for (const row of rows) {
    for (const id of [row.assigneeId, row.assignedById, row.closedById, row.createdById]) if (id) ids.add(id)
    for (const item of checklistOf(row.checklist)) if (item.doneById) ids.add(item.doneById)
  }
  if (ids.size === 0) return new Map()
  return new Map((await client.user.findMany({ where: { id: { in: [...ids] } }, select: { id: true, displayName: true } })).map((user) => [user.id, user.displayName]))
}

export function taskView(row: TaskRow, names: ReadonlyMap<string, string>, context: OfficeContext, now: Date, /** The day it counts on (./clock.ts). */ today: BusinessDate) {
  const person = (id: string | null) => (id ? { id, name: names.get(id) ?? '', me: id === context.actorId } : null)
  const access = accessOf(actorOf(context), context.actorId, row)
  const checklist = checklistOf(row.checklist)
  const status = row.status as TaskStatus
  const due = dayOf(row.dueDate)
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    record: row.recordType && row.recordId ? { type: row.recordType, id: row.recordId, label: row.recordLabel ?? '' } : null,
    companyId: row.companyId,
    siteId: row.siteId,
    partyId: row.partyId,
    assignee: person(row.assigneeId),
    assignedBy: person(row.assignedById),
    assignedAt: row.assignedAt ? toUtcIso(row.assignedAt) : null,
    dueDate: due,
    dueTime: row.dueTime,
    due: dueOf(due, today),
    checklist: checklist.map((item) => ({ id: item.id, text: item.text, done: item.done, doneAt: item.doneAt, doneBy: item.doneById ? { id: item.doneById, name: names.get(item.doneById) ?? '' } : null })),
    progress: checklistProgress(checklist),
    status,
    tile: tileOf({ status, dueDate: due, closedAt: row.closedAt }, today, now),
    closedAt: row.closedAt ? toUtcIso(row.closedAt) : null,
    closedBy: person(row.closedById),
    snoozedUntil: row.snoozedUntil ? toUtcIso(row.snoozedUntil) : null,
    snoozed: isSnoozed({ status, snoozedUntil: row.snoozedUntil }, now),
    createdBy: person(row.createdById),
    createdAt: toUtcIso(row.createdAt),
    updatedAt: toUtcIso(row.updatedAt),
    version: row.version,
    relation: access.relation,
    canChange: access.canChange,
    messageId: row.messageId, // B-TH-050
  }
}
export type TaskView = ReturnType<typeof taskView>

/** The task as the person may see it, or a 404 (not there, or not theirs to see: the same answer). */
async function readVisible(client: Client, context: OfficeContext, id: string): Promise<TaskRow> {
  const row = await client.task.findUnique({ where: { id }, select: TASK_COLUMNS })
  if (!row || accessOf(actorOf(context), context.actorId, row, await reachedBy(client, context, row)).relation === null) throw new NotFoundError(NOT_FOUND)
  if (await onGoneGroup(client, row)) throw new NotFoundError(NOT_FOUND) // owr-s1-l48b: a task of a deleted chat group is not there
  return row
}

/** GET /tasks/:id. */
export async function getTask(caller: CommandCaller, id: string) {
  const context = officeOf(caller)
  const now = serverClock.now()
  return caller.withClient(async (client) => {
    const row = await readVisible(client, context, id)
    return { task: taskView(row, await namesOf(client, [row]), context, now, await taskDay(client, context, row, now)) }
  })
}

// ---- the list -------------------------------------------------------------------------------------------------------------

export interface ListQuery {
  /** B-SA-072: + PARTY — the open tasks on one customer's records that the reader may read (the customer page's "Open tasks"). */
  readonly scope: 'MINE' | 'CREATED' | 'RECORD' | 'PARTY'
  readonly recordType?: string | undefined
  readonly recordId?: string | undefined
  /** B-SA-072: the customer of scope=PARTY. */
  readonly partyId?: string | undefined
  readonly tile?: TaskTile | undefined
  readonly status?: TaskStatus | 'ALL' | undefined
  readonly q?: string | undefined
  readonly f?: string | undefined
  readonly cursor?: string | undefined
  readonly limit: number
}

const NO_DUE = '9999-12-31'
const sortKey = (row: TaskRow) => [dayOf(row.dueDate) ?? NO_DUE, row.dueTime ?? '99:99', row.createdAt.toISOString(), row.id] as const
const compareRows = (a: TaskRow, b: TaskRow): number => {
  const [x, y] = [sortKey(a), sortKey(b)]
  for (let index = 0; index < x.length; index += 1) if (x[index] !== y[index]) return x[index]! < y[index]! ? -1 : 1
  return 0
}
const cursorOf = (row: TaskRow): string => Buffer.from(JSON.stringify(sortKey(row))).toString('base64url')
function afterCursor(cursor: string | undefined): readonly string[] | null {
  if (cursor === undefined || cursor === '') return null
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (Array.isArray(value) && value.length === 4 && value.every((part) => typeof part === 'string')) return value as string[]
  } catch {
    // fall through
  }
  throw new ValidationError('The cursor is not one this list gave.', [{ path: 'querystring/cursor', ...inWords('Send back nextCursor as it came.', 'Ricarica l’elenco dall’inizio.') }], 'Questa pagina dell’elenco non c’è più: ricarica l’elenco.')
}

// ── B-SA-072 ──
/**
 * The most tasks of one customer's records GET /tasks?scope=PARTY reads before it pages (Task.partyId has no index of its own: the
 * schema wave allows none, R10; measured at the end check).
 */
export const PARTY_LIST_LIMIT = 200
// ── end B-SA-072 ──

type Where = Prisma.TaskWhereInput
const ORDER: Prisma.TaskOrderByWithRelationInput[] = [{ dueDate: { sort: 'asc', nulls: 'last' } }, { dueTime: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }, { id: 'asc' }]

/** The rows of a tile (factory-domain `tileOf`), asked of the database (N33: they were picked from the newest 500 of the scope). */
function tileWhere(tile: TaskTile, today: BusinessDate, now: Date): Where {
  const day = dateOf(today)
  if (tile === 'DONE_7D') return { status: 'DONE', closedAt: { gte: new Date(now.getTime() - DONE_DAYS * 86_400_000) } }
  if (tile === 'NO_DATE') return { status: 'OPEN', dueDate: null }
  return { status: 'OPEN', dueDate: tile === 'OVERDUE' ? { lt: day } : tile === 'TODAY' ? day : { gt: day, lte: new Date(day.getTime() + WEEK_DAYS * 86_400_000) } }
}

/** What the filter bar asks (N33), beside the scope: it narrows a person's tasks, never widens them. */
const barWhere = (asks: ReturnType<typeof asksOf>, today: BusinessDate): Where =>
  filterWhere<typeof TASK_FILTERS, Where>(TASK_FILTERS, asks, {
    assignee: (ask) => ({ assigneeId: { in: [...ask.values] } }),
    createdBy: (ask) => ({ createdById: { in: [...ask.values] } }),
    due: (ask) => dayWhere<Where>(ask, { today, column: (dueDate) => ({ dueDate: dueDate as never }), open: { status: 'OPEN' } }),
    status: (ask) => ({ status: { in: [...ask.values] as TaskStatus[] } }),
    recordType: (ask) => ({ OR: [{ recordType: { in: [...ask.values] } }, ...(ask.values.includes('NONE') ? [{ recordType: null }] : [])] }),
    customer: (ask) => ({ partyId: { in: [...ask.values] } }),
  })
/** The fields a tile speaks of itself: not asked of the tiles' numbers. */
const TILE_FIELDS: ReadonlySet<string> = new Set(['due', 'status'])

/** GET /tasks: one page, ordered by due day (none last), then time and age; tiles over the whole scope. */
// B-SA-072: scope=PARTY — the tasks on the customer's records, each only when the reader may read its record (never by being its
// maker or assignee alone: a customer-limited person naming another customer gets nothing, the same answer as an unknown customer).

export async function listTasks(caller: CommandCaller, query: ListQuery) {
  const context = officeOf(caller)
  const actor = actorOf(context)
  const now = serverClock.now()
  const after = afterCursor(query.cursor)
  return caller.withClient(async (client) => {
    const clock = await taskClock(client, context, now)
    let where: Prisma.TaskWhereInput
    if (query.scope === 'RECORD') {
      if (!query.recordType || !query.recordId) throw new ValidationError('Name the record.', [{ path: 'querystring/recordId', ...inWords('A record list needs recordType and recordId.', 'Scegli la scheda dall’elenco.') }], 'Scegli la scheda.')
      const scope = await resolveRecord(client, query.recordType, query.recordId)
      if (!scope || !mayOnThread(actor, THREADS_READ, query.recordType, scope) || !(await ownOrderHolds(client, context, { type: query.recordType, id: query.recordId }, scope))) throw new NotFoundError('Record not found.')
      where = { recordType: query.recordType, recordId: query.recordId }
    } else if (query.scope === 'PARTY') {
      // B-SA-072
      if (!query.partyId) throw new ValidationError('Name the customer.', [{ path: 'querystring/partyId', ...inWords('A customer list needs partyId.', 'Scegli il cliente dall’elenco.') }], 'Scegli il cliente.')
      where = { partyId: query.partyId, recordType: { not: null }, recordId: { not: null } }
    } else {
      where = query.scope === 'MINE' ? { assigneeId: context.actorId } : { createdById: context.actorId }
    }
    const text = query.q?.trim()
    const limit = query.scope === 'PARTY' ? PARTY_LIST_LIMIT : LIST_LIMIT // B-SA-072
    const asks = asksOf(actor, TASK_FILTERS, query.f)
    const ofTiles: typeof asks = new Map([...asks].filter(([key]) => !TILE_FIELDS.has(key)))
    // owr-s1-l48b: a task of a deleted chat group leaves every list (its door opens nothing; the row stays).
    const base: Where = { AND: [where, text ? { title: { contains: text, mode: 'insensitive' } } : {}, notOnGoneGroupsOrNone(await goneGroupIds(client))] }
    const status = query.status ?? (query.tile === 'DONE_7D' ? 'DONE' : 'OPEN')
    const onOrder = await ownOrdersFilter(client, context)
    const reached = (row: Pick<TaskRow, 'recordType' | 'recordId' | 'companyId' | 'siteId' | 'partyId'>) => !row.recordType || !row.recordId || onOrder({ type: row.recordType, id: row.recordId }, scopeOf(row))
    const seen = (row: Parameters<typeof accessOf>[2] & Pick<TaskRow, 'recordId'>) => (query.scope === 'PARTY' ? mayOnThread(actor, THREADS_READ, row.recordType, scopeOf(row)) && reached(row) /* B-SA-072 */ : accessOf(actor, context.actorId, row, reached(row)).relation !== null)
    // N33: the state, the tile and the bar are asked before the limit, the most urgent first: what is cut are the last ones.
    const read = await client.task.findMany({
      where: { AND: [base, clock.where((today) => barWhere(asks, today)), asks.has('status') || status === 'ALL' ? {} : { status }, query.tile ? clock.where((today) => tileWhere(query.tile!, today, now)) : {}] },
      orderBy: ORDER,
      take: limit,
      select: TASK_COLUMNS,
    })
    const counted = await client.task.findMany({
      where: { AND: [base, clock.where((today) => barWhere(ofTiles, today)), clock.where((today) => ({ OR: TASK_TILES.map((tile) => tileWhere(tile, today, now)) }))] },
      orderBy: ORDER,
      take: limit,
      select: { id: true, status: true, dueDate: true, closedAt: true, createdById: true, assigneeId: true, recordType: true, recordId: true, companyId: true, siteId: true, partyId: true },
    })
    const tileRows = counted.filter(seen).map((row) => tileOf({ status: row.status as TaskStatus, dueDate: dayOf(row.dueDate), closedAt: row.closedAt }, clock.of(row), now))
    const tiles = TASK_TILES.map((tile) => ({ tile, count: tileRows.filter((entry) => entry === tile).length }))
    const shown = read.filter(seen).sort(compareRows)
    const fromCursor = after === null ? shown : shown.filter((row) => compareRows(row, { ...row, dueDate: after[0] === NO_DUE ? null : dateOf(after[0]!), dueTime: after[1] === '99:99' ? null : after[1]!, createdAt: new Date(after[2]!), id: after[3]! }) > 0)
    const page = fromCursor.slice(0, query.limit)
    const names = await namesOf(client, page)
    return {
      asOf: toUtcIso(now),
      today: clock.own,
      tiles,
      total: shown.length,
      complete: read.length < limit && counted.length < limit, // B-SA-072
      items: page.map((row) => taskView(row, names, context, now, clock.of(row))),
      nextCursor: fromCursor.length > query.limit ? cursorOf(page[page.length - 1]!) : null,
      live: { events: taskEvents.map((event) => event.type) },
    }
  })
}

// ---- writes -----------------------------------------------------------------------------------------------------------------

export interface CreateBody {
  readonly title: string
  readonly description?: string | null | undefined
  readonly record?: { readonly type: string; readonly id: string } | null | undefined
  /** A task without a record: the company it is about (its company tag), if any. */
  readonly companyId?: string | null | undefined
  readonly assigneeId?: string | null | undefined
  readonly dueDate?: BusinessDate | null | undefined
  readonly dueTime?: string | null | undefined
  readonly checklist?: readonly ChecklistInput[] | undefined
  // ---- B-TH-050 (thread-G19): "Make a task" on a message: a message of the record's own conversation.
  readonly messageId?: string | null | undefined
}

/** B-TH-050: the words of a task's message that is not one of its record's conversation. */
export const TASK_MESSAGE_WORDS = Object.freeze({
  noRecord: saidAlways('A task made from a message is on the message’s record: name the record.', 'Un’attività nata da un messaggio è sulla scheda del messaggio: scegli la scheda.'),
  notFound: saidAlways('Not a message of this record’s conversation.', 'Non è un messaggio della chat di questa scheda.'),
})

const fieldsAudit = (row: Pick<TaskRow, 'title' | 'dueDate' | 'dueTime' | 'assigneeId' | 'status'> & { checklist: unknown }) => ({
  title: row.title,
  dueDate: dayOf(row.dueDate),
  dueTime: row.dueTime,
  assigneeId: row.assigneeId,
  status: row.status,
  checklistItems: checklistOf(row.checklist).length,
})

function emitAbout(tools: Pick<CommandTools, 'emit'>, row: Pick<TaskRow, 'id' | 'recordType' | 'recordId' | 'companyId' | 'siteId'>) {
  const about = { taskId: row.id, recordType: row.recordType, recordId: row.recordId }
  const where = { subject: row.id, companyId: row.companyId, siteId: row.siteId }
  return {
    created: (assigneeId: string | null) => tools.emit(eventFor(taskCreated, { ...where, payload: { ...about, assigneeId } })),
    // B-SA-071: + the batch of one "Add task to N" (the assignee's bell folds it into one item).
    assigned: (assigneeId: string | null, assignedById: string | null, batchId?: string) => tools.emit(eventFor(taskAssigned, { ...where, payload: { ...about, assigneeId, assignedById, ...(batchId ? { batchId } : {}) } })),
    completed: () => tools.emit(eventFor(taskCompleted, { ...where, payload: about })),
    changed: (status: TaskStatus, fields: string[]) => tools.emit(eventFor(taskChanged, { ...where, payload: { ...about, status, fields } })),
  }
}

/** The assignee follows the task's record (ASSIGNEE) unless they have a follow row already. */
async function assigneeFollows(tools: CommandTools, row: Pick<TaskRow, 'recordType' | 'recordId' | 'companyId' | 'siteId'>, assigneeId: string, by: string): Promise<void> {
  if (!row.recordType || !row.recordId) return
  await followInCommand(tools, { type: row.recordType, id: row.recordId, companyId: row.companyId, siteId: row.siteId }, assigneeId, 'ASSIGNEE', by)
}

/** POST /tasks. */
export async function createTask(caller: CommandCaller, body: CreateBody, idempotencyKey?: string) {
  const context = officeOf(caller)
  const actor = actorOf(context)
  const problems = taskFieldProblems(body, true)
  if (problems.length > 0) throw new ValidationError('The task is not valid.', problems, 'L’attività non va bene.')
  const record = body.record ?? null
  if (record && body.companyId) throw new ValidationError('A task on a record takes the record’s company.', [{ path: 'body/companyId', ...inWords('Leave it out for a task on a record.', 'Per un’attività su una scheda lascialo vuoto.') }], 'Un’attività su una scheda prende la società della scheda.')
  if (body.messageId && !record) throw new ValidationError(TASK_MESSAGE_WORDS.noRecord, [{ path: 'body/messageId', message: TASK_MESSAGE_WORDS.noRecord }]) // B-TH-050

  const { result } = await command(caller, { name: 'tasks.create', idempotencyKey, input: body }, async (tools) => {
    const { tx, now } = tools
    let scope: ScopedRecord = { companyId: body.companyId ?? null, siteId: null, partyId: null }
    let label: string | null = null
    if (record) {
      const found = await resolveRecord(tx, record.type, record.id)
      if (!found || !mayOnThread(actor, THREADS_READ, record.type, found) || !(await ownOrderHolds(tx, context, record, found))) throw new NotFoundError('Record not found.')
      if (!mayOnThread(actor, THREADS_POST, record.type, found) || !can(actor, TASKS_MANAGE, found)) throw new ForbiddenError('You may not make tasks on this record.', 'Non puoi creare attività su questa scheda.')
      scope = found
      label = await recordLabelOf(tx, record.type, record.id)
      if (label === null) throw new NotFoundError('Record not found.')
      // ---- B-TH-050: the message is one of this record's conversation (its reader reads every message of it: threads.read above).
      if (body.messageId) {
        const thread = await tx.thread.findFirst({ where: { recordType: record.type, recordId: record.id }, select: { id: true } })
        const message = thread ? await tx.message.findFirst({ where: { id: body.messageId, threadId: thread.id }, select: { id: true } }) : null
        if (!message) throw new ValidationError(TASK_MESSAGE_WORDS.notFound, [{ path: 'body/messageId', message: TASK_MESSAGE_WORDS.notFound }])
      }
      // ---- end B-TH-050
    } else if (body.companyId) {
      if (!(await tx.company.findUnique({ where: { id: body.companyId }, select: { id: true } })) || !can(actor, TASKS_MANAGE, { companyId: body.companyId })) throw new NotFoundError('Company not found.')
    } else if (!holds(actor, TASKS_MANAGE)) throw new ForbiddenError()
    // No assignee named: the task is its maker's own (My tasks); null: nobody's yet.
    const assigneeId = body.assigneeId === undefined ? context.actorId : body.assigneeId
    if (assigneeId !== null && !(await mayBeAssigned(tx, context.tenantId, assigneeId, scope, record !== null, now, record?.type))) throw new ValidationError(ASSIGNEE_REFUSED, [{ path: 'body/assigneeId', message: ASSIGNEE_REFUSED }])
    const row = await insertTaskInCommand(tools, context, { ...body, record, scope, label, assigneeId }) // B-SA-071: the one write of a new task
    return { task: taskView(row, await namesOf(tx, [row]), context, now, await taskDay(tx, context, row, now)) }
  })
  return result
}

// ── B-SA-071: the write of a new task, checked before by its caller (POST /tasks, and each record of POST /tasks/batch) ──
interface NewTask extends CreateBody {
  readonly record: { readonly type: string; readonly id: string } | null
  readonly scope: ScopedRecord
  readonly label: string | null
  readonly assigneeId: string | null
  /** The batch of one "Add task to N" (its assignee events carry it). */
  readonly batchId?: string | undefined
}

/** Writes a task the caller has checked (who reads and writes the record, who may be given it): its row, audit, events and follow. */
async function insertTaskInCommand(tools: CommandTools, context: OfficeContext, task: NewTask): Promise<TaskRow> {
  const { tx, now } = tools
  const { record, scope, label, assigneeId } = task
  const id = newId()
  const checklist = nextChecklist([], task.checklist ?? [], { userId: context.actorId, now: toUtcIso(now), newId })
  const row = await tx.task.create({
    data: {
      id,
      companyId: scope.companyId ?? null,
      siteId: scope.siteId ?? null,
      partyId: scope.partyId ?? null,
      title: cleanTitle(task.title),
      description: task.description ? cleanText(task.description) || null : null,
      recordType: record?.type ?? null,
      recordId: record?.id ?? null,
      recordLabel: label,
      assigneeId,
      assignedById: assigneeId ? context.actorId : null,
      assignedAt: assigneeId ? now : null,
      dueDate: task.dueDate ? dateOf(task.dueDate) : null,
      dueTime: task.dueDate ? (task.dueTime ?? null) : null,
      checklist: checklist as unknown as Prisma.InputJsonValue,
      createdAt: now,
      updatedAt: now,
      createdById: context.actorId,
      ...(task.messageId ? { messageId: task.messageId } : {}), // B-TH-050
    },
    select: TASK_COLUMNS,
  })
  tools.audit({ recordType: 'Task', recordId: id, companyId: row.companyId, siteId: row.siteId, after: { ...fieldsAudit(row), recordType: row.recordType, recordId: row.recordId, ...(row.messageId ? { messageId: row.messageId } : {}), ...(task.batchId ? { batchId: task.batchId } : {}) } })
  if (row.recordType && row.recordId) tools.audit({ action: 'tasks.create', recordType: row.recordType, recordId: row.recordId, companyId: row.companyId, siteId: row.siteId, after: { taskId: id, title: row.title } })
  const emit = emitAbout(tools, row)
  emit.created(assigneeId)
  if (assigneeId) {
    emit.assigned(assigneeId, context.actorId, task.batchId)
    await assigneeFollows(tools, row, assigneeId, context.actorId)
  }
  return row
}
// ── end B-SA-071 ──

/** Inside a command: the task locked and read, visible and changeable by the person, at the version they read. */
async function lockForChange(tools: CommandTools, context: OfficeContext, id: string, version: number): Promise<TaskRow> {
  await tools.tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${id}::uuid FOR UPDATE`
  const row = await tools.tx.task.findUnique({ where: { id }, select: TASK_COLUMNS })
  const access = row ? accessOf(actorOf(context), context.actorId, row, await reachedBy(tools.tx, context, row)) : null
  if (!row || !access || access.relation === null || (await onGoneGroup(tools.tx, row)) /* owr-s1-l48b */) throw new NotFoundError(NOT_FOUND)
  if (!access.canChange) throw new ForbiddenError('You may see this task but not change it.', 'Puoi vedere questa attività, non cambiarla.')
  if (row.version !== version) throw new StaleVersionError('Task', id, row.version, version)
  return row
}

/** The update of one task: its changed columns and a version bump, compare-and-set on the version read. */
async function writeTask(tx: CommandTx, row: TaskRow, data: Prisma.TaskUncheckedUpdateManyInput, now: Date): Promise<TaskRow> {
  const { count } = await tx.task.updateMany({ where: { id: row.id, version: row.version }, data: { ...(data as Prisma.TaskUpdateManyMutationInput), version: row.version + 1, updatedAt: now } })
  if (count === 0) throw new StaleVersionError('Task', row.id, row.version + 1, row.version)
  return tx.task.findUniqueOrThrow({ where: { id: row.id }, select: TASK_COLUMNS })
}

export interface UpdateBody {
  readonly version: number
  readonly title?: string | undefined
  readonly description?: string | null | undefined
  readonly dueDate?: BusinessDate | null | undefined
  readonly dueTime?: string | null | undefined
  readonly checklist?: readonly ChecklistInput[] | undefined
}

/** PUT /tasks/:id: words, due day and time, checklist (an OPEN task only). */
export async function updateTask(caller: CommandCaller, id: string, body: UpdateBody, idempotencyKey?: string) {
  const context = officeOf(caller)
  const problems = taskFieldProblems(body, false)
  if (problems.length > 0) throw new ValidationError('The task is not valid.', problems, 'L’attività non va bene.')
  const { result } = await command(caller, { name: 'tasks.update', idempotencyKey, input: { id, ...body } }, async (tools) => {
    const { tx, now } = tools
    const row = await lockForChange(tools, context, id, body.version)
    if (row.status !== 'OPEN') throw refused('CLOSED')
    const data: Prisma.TaskUncheckedUpdateManyInput = {}
    const fields: string[] = []
    if (body.title !== undefined) {
      data.title = cleanTitle(body.title)
      fields.push('title')
    }
    if (body.description !== undefined) {
      data.description = body.description ? cleanText(body.description) || null : null
      fields.push('description')
    }
    if (body.dueDate !== undefined) {
      data.dueDate = body.dueDate ? dateOf(body.dueDate) : null
      fields.push('dueDate')
      if (body.dueDate === null) data.dueTime = null
    }
    if (body.dueTime !== undefined) {
      const day = body.dueDate === undefined ? dayOf(row.dueDate) : body.dueDate
      if (body.dueTime !== null && day === null) throw new ValidationError('A due time needs its day.', [{ path: 'body/dueTime', ...inWords('A due time needs its day.', 'Un’ora di scadenza ha bisogno del suo giorno.') }])
      data.dueTime = body.dueTime
      fields.push('dueTime')
    }
    if (body.checklist !== undefined) {
      data.checklist = nextChecklist(checklistOf(row.checklist), body.checklist, { userId: context.actorId, now: toUtcIso(now), newId }) as unknown as Prisma.InputJsonValue
      fields.push('checklist')
    }
    const next = await writeTask(tx, row, data, now)
    tools.audit({ recordType: 'Task', recordId: id, companyId: row.companyId, siteId: row.siteId, before: fieldsAudit(row), after: fieldsAudit(next) })
    emitAbout(tools, next).changed(next.status as TaskStatus, fields)
    return { task: taskView(next, await namesOf(tx, [next]), context, now, await taskDay(tx, context, next, now)) }
  })
  return result
}

/** POST /tasks/:id/assign. */
export async function assignTask(caller: CommandCaller, id: string, body: { readonly version: number; readonly assigneeId: string | null }, idempotencyKey?: string) {
  const context = officeOf(caller)
  const { result } = await command(caller, { name: 'tasks.assign', idempotencyKey, input: { id, ...body } }, async (tools) => {
    const { tx, now } = tools
    const row = await lockForChange(tools, context, id, body.version)
    const next = await assignInCommand(tools, context, row, body.assigneeId)
    return { task: taskView(next, await namesOf(tx, [next]), context, now, await taskDay(tx, context, next, now)) }
  })
  return result
}

async function assignInCommand(tools: CommandTools, context: OfficeContext, row: TaskRow, assigneeId: string | null): Promise<TaskRow> {
  const { tx, now } = tools
  if (row.status !== 'OPEN') throw refused('CLOSED')
  if (assigneeId === null && row.assigneeId === null) throw refused('NOT_ASSIGNED')
  if (assigneeId !== null && assigneeId === row.assigneeId) throw refused('ALREADY_ASSIGNED')
  if (assigneeId !== null && !(await mayBeAssigned(tx, context.tenantId, assigneeId, scopeOf(row), row.recordType !== null, now, row.recordType))) throw new ValidationError(ASSIGNEE_REFUSED, [{ path: 'body/assigneeId', message: ASSIGNEE_REFUSED }])
  const next = await writeTask(tx, row, assigneeId === null ? { assigneeId: null, assignedById: null, assignedAt: null } : { assigneeId, assignedById: context.actorId, assignedAt: now }, now)
  tools.audit({ action: 'tasks.assign', recordType: 'Task', recordId: row.id, companyId: row.companyId, siteId: row.siteId, before: { assigneeId: row.assigneeId }, after: { assigneeId } })
  emitAbout(tools, next).assigned(assigneeId, assigneeId ? context.actorId : null)
  if (assigneeId) await assigneeFollows(tools, next, assigneeId, context.actorId)
  return next
}

/** POST /tasks/:id/status: done, reopen (Undo), cancel. A closed task is no longer snoozed. */
export async function setTaskStatus(caller: CommandCaller, id: string, body: { readonly version: number; readonly status: TaskStatus }, idempotencyKey?: string) {
  const context = officeOf(caller)
  const { result } = await command(caller, { name: 'tasks.setStatus', idempotencyKey, input: { id, ...body } }, async (tools) => {
    const { tx, now } = tools
    const row = await lockForChange(tools, context, id, body.version)
    const next = await statusInCommand(tools, context, row, body.status)
    return { task: taskView(next, await namesOf(tx, [next]), context, now, await taskDay(tx, context, next, now)) }
  })
  return result
}

async function statusInCommand(tools: CommandTools, context: OfficeContext, row: TaskRow, status: TaskStatus): Promise<TaskRow> {
  const { tx, now } = tools
  if (row.status === status) throw refused('ALREADY_IN_STATE')
  const check = canTransition(taskMachine, row.status, status)
  if (!check.ok) throw new InvalidStateError(check.message)
  const next = await writeTask(tx, row, status === 'OPEN' ? { status, closedAt: null, closedById: null } : { status, closedAt: now, closedById: context.actorId, snoozedUntil: null }, now)
  tools.audit({ action: 'tasks.setStatus', recordType: 'Task', recordId: row.id, companyId: row.companyId, siteId: row.siteId, before: { status: row.status }, after: { status } })
  const emit = emitAbout(tools, next)
  if (status === 'DONE') emit.completed()
  else emit.changed(status, ['status'])
  return next
}

// ── B-OP-025 (order page plan N1; review R-12): a task marked done by a module that checked the right itself ──
/**
 * An OPEN task marked DONE inside the caller's command, as POST /tasks/:id/status DONE marks it (the machine, the one writer, the
 * audit row, task.completed), for a module whose own check stands in for the task's access rule: the order's Still to do (the
 * task's own right over its work order, or its assignee) and a promise change closing a refused re-promise's follow-up. The row
 * locked; `version` the one the person read (409 on a stale one), null: as it is now.
 */
export async function markTaskDoneInCommand(tools: CommandTools, context: OfficeContext, taskId: string, version: number | null): Promise<TaskRow> {
  await tools.tx.$queryRaw`SELECT id FROM "Task" WHERE id = ${taskId}::uuid FOR UPDATE`
  const row = await tools.tx.task.findUnique({ where: { id: taskId }, select: TASK_COLUMNS })
  if (!row) throw new NotFoundError(NOT_FOUND)
  if (version !== null && row.version !== version) throw new StaleVersionError('Task', taskId, row.version, version)
  return statusInCommand(tools, context, row, 'DONE')
}
// ── end B-OP-025 ──

/** POST /tasks/:id/snooze: off Today until a time (an OPEN task), or (null) awake again. */
export async function snoozeTask(caller: CommandCaller, id: string, body: { readonly version: number; readonly until: string | null }, idempotencyKey?: string) {
  const context = officeOf(caller)
  const { result } = await command(caller, { name: 'tasks.snooze', idempotencyKey, input: { id, ...body } }, async (tools) => {
    const { tx, now } = tools
    const row = await lockForChange(tools, context, id, body.version)
    if (row.status !== 'OPEN') throw refused('CLOSED')
    const until = body.until === null ? null : new Date(body.until)
    if (until === null && row.snoozedUntil === null) throw refused('NOT_SNOOZED')
    if (until !== null) {
      const problem = snoozeProblem(until, now)
      if (problem) throw new ValidationError(problem, [{ path: 'body/until', message: problem }])
    }
    const next = await writeTask(tx, row, { snoozedUntil: until }, now)
    tools.audit({ action: 'tasks.snooze', recordType: 'Task', recordId: id, companyId: row.companyId, siteId: row.siteId, before: { snoozedUntil: row.snoozedUntil ? toUtcIso(row.snoozedUntil) : null }, after: { snoozedUntil: until ? toUtcIso(until) : null } })
    emitAbout(tools, next).changed('OPEN', ['snoozedUntil'])
    return { task: taskView(next, await namesOf(tx, [next]), context, now, await taskDay(tx, context, next, now)) }
  })
  return result
}

export interface BulkBody {
  readonly action: BulkAction
  readonly items: readonly { readonly id: string; readonly version: number }[]
  readonly assigneeId?: string | null | undefined
  readonly dueDate?: BusinessDate | null | undefined
}

/** POST /tasks/bulk: Mark done · Reassign · Set due, over every task listed, in ONE command (any refusal refuses all). */
export async function bulkTasks(caller: CommandCaller, body: BulkBody, idempotencyKey?: string) {
  const context = officeOf(caller)
  if (body.items.length === 0 || body.items.length > BULK_MAX) throw new ValidationError(`Choose 1 to ${BULK_MAX} tasks.`, [{ path: 'body/items', ...inWords(`Choose 1 to ${BULK_MAX} tasks.`, `Scegli da 1 a ${BULK_MAX} attività.`) }])
  if (new Set(body.items.map((item) => item.id)).size !== body.items.length) throw new ValidationError('A task is listed twice.', [{ path: 'body/items', ...inWords('A task is listed twice.', 'Un’attività c’è due volte.') }])
  if (body.action === 'REASSIGN' && body.assigneeId === undefined) throw new ValidationError('Choose whom to give them to.', [{ path: 'body/assigneeId', ...inWords('Choose whom to give them to (null: nobody).', 'Scegli a chi darle (o a nessuno).') }], 'Scegli a chi darle.')
  if (body.action === 'SET_DUE' && body.dueDate === undefined) throw new ValidationError('Choose the due day.', [{ path: 'body/dueDate', ...inWords('Choose the due day (null: none).', 'Scegli il giorno di scadenza (o nessuno).') }], 'Scegli il giorno di scadenza.')
  const { result } = await command(caller, { name: 'tasks.bulk', idempotencyKey, input: body }, async (tools) => {
    const { tx, now } = tools
    const issues: Issue[] = []
    const done: TaskRow[] = []
    for (const [index, item] of body.items.entries()) {
      try {
        const row = await lockForChange(tools, context, item.id, item.version)
        if (body.action === 'DONE') done.push(await statusInCommand(tools, context, row, 'DONE'))
        else if (body.action === 'REASSIGN') done.push(await assignInCommand(tools, context, row, body.assigneeId ?? null))
        else {
          if (row.status !== 'OPEN') throw refused('CLOSED')
          const next = await writeTask(tx, row, { dueDate: body.dueDate ? dateOf(body.dueDate) : null, ...(body.dueDate ? {} : { dueTime: null }) }, now)
          tools.audit({ action: 'tasks.setDue', recordType: 'Task', recordId: row.id, companyId: row.companyId, siteId: row.siteId, before: { dueDate: dayOf(row.dueDate) }, after: { dueDate: body.dueDate ?? null } })
          emitAbout(tools, next).changed('OPEN', ['dueDate'])
          done.push(next)
        }
      } catch (error) {
        if (error instanceof DomainError) issues.push({ path: `body/items/${index}`, message: error.message })
        else throw error
      }
    }
    // All or none: one task that cannot take the change leaves every task as it was.
    if (issues.length > 0) throw new DomainError('conflict', `${issues.length} of ${body.items.length} tasks cannot take this change; nothing was changed.`, issues, { en: `${issues.length} of ${body.items.length} tasks cannot take this change; nothing was changed.`, it: `${issues.length} attività su ${body.items.length} non possono cambiare così: non è cambiato niente.` })
    const names = await namesOf(tx, done)
    const clock = await taskClock(tx, context, now)
    return { action: body.action, tasks: done.map((row) => taskView(row, names, context, now, clock.of(row))) }
  })
  return result
}

// ── B-SA-071 (sales page plan N5, pick P10; 11-customer-page §3.9 "Add task to N"): one task on each of many records, one batch ──
export interface BatchBody {
  readonly title: string
  readonly records: readonly { readonly type: string; readonly id: string }[]
  /** One person, or SUPERVISOR: each record's own production supervisor (a sales order's own, else its customer's default). */
  readonly assignee: 'SUPERVISOR' | { readonly userId: string }
  readonly description?: string | null | undefined
  readonly dueDate?: BusinessDate | null | undefined
  readonly dueTime?: string | null | undefined
}

/**
 * Who "Each order's supervisor" is on a record: a sales order's or a work order's production supervisor (the one resolver: the
 * order's own, else its customer's default; a work order's single order's, else the default), any other record's customer's default
 * (null: none — the record is skipped with why).
 */
async function supervisorFor(tx: CommandTx, record: { readonly type: string; readonly id: string }, scope: ScopedRecord): Promise<string | null> {
  if (record.type === 'SalesOrder' || record.type === 'WorkOrder') return (await supervisorOf(tx, record))?.userId ?? null
  if (!scope.partyId) return null
  return (await customerDefaultsOf(tx, [scope.partyId])).get(scope.partyId)?.supervisorId ?? null
}

/**
 * POST /tasks/batch: one task on each record named (1–100, each once), ONE command and one `batchId` — the assignee's bell folds the
 * batch into one item (task.assigned carries it). A record is made or skipped with why, never all-or-none: an unknown record or one
 * the maker may not read (NOT_FOUND, the same words — nothing says it exists, so a person limited to some customers naming another's
 * order learns nothing), one the maker may not write tasks on (MAY_NOT), one with no supervisor (NO_SUPERVISOR), one the assignee
 * cannot open (CANNOT_OPEN: "{name} cannot open it" — the assignee must read each record). A skipped record the maker cannot read
 * carries no label.
 */
export async function batchTasks(caller: CommandCaller, body: BatchBody, idempotencyKey?: string) {
  const context = officeOf(caller)
  const actor = actorOf(context)
  const problems = [...taskFieldProblems(body, true), ...batchRecordProblems(body.records)]
  if (problems.length > 0) throw new ValidationError('The tasks are not valid.', problems, 'Le attività non vanno bene.')
  const { result } = await command(caller, { name: 'tasks.batch', idempotencyKey, input: body }, async (tools) => {
    const { tx, now } = tools
    const batchId = newId()
    const made: TaskRow[] = []
    const skipped: { record: { type: string; id: string }; label: string | null; code: BatchSkip; words: { it: string; en: string } }[] = []
    const skip = (record: { type: string; id: string }, label: string | null, code: BatchSkip, name: string | null = null) => skipped.push({ record: { type: record.type, id: record.id }, label, code, words: batchSkipWords(code, name) })
    const people = new Map<string, string>()
    const nameOf = async (userId: string): Promise<string> => {
      if (!people.has(userId)) people.set(userId, (await tx.user.findUnique({ where: { id: userId }, select: { displayName: true } }))?.displayName ?? '')
      return people.get(userId)!
    }
    for (const record of body.records) {
      const found = await resolveRecord(tx, record.type, record.id)
      if (!found || !mayOnThread(actor, THREADS_READ, record.type, found) || !(await ownOrderHolds(tx, context, record, found))) {
        skip(record, null, 'NOT_FOUND')
        continue
      }
      const label = await recordLabelOf(tx, record.type, record.id)
      if (label === null) {
        skip(record, null, 'NOT_FOUND')
        continue
      }
      if (!mayOnThread(actor, THREADS_POST, record.type, found) || !can(actor, TASKS_MANAGE, found)) {
        skip(record, label, 'MAY_NOT')
        continue
      }
      const assigneeId = body.assignee === 'SUPERVISOR' ? await supervisorFor(tx, record, found) : body.assignee.userId
      if (assigneeId === null) {
        skip(record, label, 'NO_SUPERVISOR')
        continue
      }
      if (!(await mayBeAssigned(tx, context.tenantId, assigneeId, found, true, now, record.type))) {
        skip(record, label, 'CANNOT_OPEN', await nameOf(assigneeId))
        continue
      }
      made.push(await insertTaskInCommand(tools, context, { title: body.title, description: body.description, dueDate: body.dueDate, dueTime: body.dueTime, record, scope: found, label, assigneeId, batchId }))
    }
    const names = await namesOf(tx, made)
    const clock = await taskClock(tx, context, now)
    if (made.length === 0) tools.audit({ recordType: 'Task', recordId: batchId, after: { batchId, made: 0, skipped: skipped.length } }) // fx-3: every record skipped is still an answer (200), its attempt audited
    return {
      batchId,
      made: made.map((row) => ({ record: { type: row.recordType!, id: row.recordId! }, task: taskView(row, names, context, now, clock.of(row)) })),
      skipped,
    }
  })
  return result
}
// ── end B-SA-071 ──
