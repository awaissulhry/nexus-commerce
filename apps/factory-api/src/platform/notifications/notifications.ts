import type { Prisma } from '@nexus/factory-db'
import { heldGrains, type Grain } from '@nexus/factory-domain/auth/grains/grains'
import { inWords, ForbiddenError, UnauthenticatedError, ValidationError } from '@nexus/factory-domain/core/errors'
import { BUSINESS_TIME_ZONE, businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import {
  BULK_MAX,
  NOTIFICATION_STATES,
  NOTIFICATION_TABS,
  paramsFor,
  peopleOf,
  recordsInGroup,
  sentenceOf,
  snoozeProblem,
  stateOf,
  TAB_CATEGORIES,
  type NotificationState,
  type NotificationTab,
} from '@nexus/factory-domain/notifications/rules'
import { NOTIFICATION_FILTERS } from '@nexus/factory-domain/views/filters/lists/home' // N33
import { command, type CommandCaller } from '../../core/command'
import { actorOf, type OfficeContext } from '../../core/context'
import { serverClock } from '../../core/time'
import { asksOf, choiceOf, dayWhere, filterWhere } from '../list-filters/where' // N33
import { withCallerNames } from './open-calls'
import { latestPerRecord, NOTIFICATION_COLUMNS, ownNotifications, type NotificationRow } from './store'
import { goneGroupIds, notOnGoneGroups } from '../threads/chat/gone-groups' // owr-s1-l48b

/**
 * The person's own notifications (B-W2a-20; PLT-138; design home.notifications, the shell's bell): office only, each
 * person only their own rows (another person's id is not found, as a wrong one). Read only what is theirs; write only
 * read, done and snooze (the table's guard keeps the words, record and event fixed).
 *
 *   GET  /notifications             a tab (All · Mentions · Assigned to me · Approvals · System), OPEN (not done, not
 *                                   snoozed now) by default, newest first, groups folded (PLT-142), with the tabs' counts
 *   GET  /notifications/counts      the bell: unread OPEN ones, per tab
 *   POST /notifications/read        mark read or unread (Mark read N; ⇧E all of a tab)
 *   POST /notifications/done        done (E) or back (Undo)
 *   POST /notifications/snooze      until a time, or (null) until there is new activity on the record (H)
 *   POST /notifications/wake        not snoozed any more
 *
 * A snooze "until new activity" (snoozedAt set, snoozedUntil null) ends when a newer notification of the same record
 * reaches the person. Each answer's sentence is in English (`sentence`) and as its key and params (the web's words);
 * params went through the grain filter (an amount the reader no longer holds the grain of is dropped).
 */

export function officeOf(caller: Pick<CommandCaller, 'factoryContext'>): OfficeContext {
  const context = caller.factoryContext
  if (!context) throw new UnauthenticatedError()
  if (context.audience !== 'office') throw new ForbiddenError()
  return context
}

export interface ListQuery {
  readonly tab: NotificationTab
  readonly state: NotificationState | 'ALL'
  readonly f?: string | undefined
  readonly unread?: boolean | undefined
  readonly cursor?: string | undefined
  readonly limit: number
}

const keyOf = (row: Pick<NotificationRow, 'recordType' | 'recordId'>) => `${row.recordType}:${row.recordId}`

function cursorOf(row: NotificationRow): string {
  return Buffer.from(JSON.stringify([row.createdAt.toISOString(), row.id])).toString('base64url')
}
function parseCursor(cursor: string | undefined): { at: Date; id: string } | null {
  if (cursor === undefined || cursor === '') return null
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (Array.isArray(value) && value.length === 2 && typeof value[0] === 'string' && typeof value[1] === 'string' && !Number.isNaN(Date.parse(value[0]))) return { at: new Date(value[0]), id: value[1] }
  } catch {
    // fall through
  }
  throw new ValidationError('The cursor is not one this list gave.', [{ path: 'querystring/cursor', ...inWords('Send back nextCursor as it came.', 'Ricarica l’elenco dall’inizio.') }], 'Questa pagina dell’elenco non c’è più: ricarica l’elenco.')
}

/**
 * The person's rows of some states (N33: one, or several), each with its state, newest first, after the cursor: SQL keeps what is surely in the state; a snooze "until
 * new activity" is decided against the newest notification of its record (they are few).
 */
async function rowsIn(caller: CommandCaller, context: OfficeContext, tab: NotificationTab, states: readonly NotificationState[], extra: Prisma.NotificationWhereInput, take: number, after: { at: Date; id: string } | null, now: Date) {
  const categories = [...TAB_CATEGORIES[tab]]
  const keyset: Prisma.NotificationWhereInput = after ? { OR: [{ createdAt: { lt: after.at } }, { createdAt: after.at, id: { lt: after.id } }] } : {}
  return caller.withClient(async (client) => {
    // owr-s1-l48b: an item of a deleted chat group leaves the lists and the counts (its door opens nothing; the row stays).
    const base: Prisma.NotificationWhereInput = { AND: [{ userId: context.actorId, category: { in: categories } }, extra, keyset, notOnGoneGroups(await goneGroupIds(client))] }
    const order = [{ createdAt: 'desc' as const }, { id: 'desc' as const }]
    const SURE: Readonly<Record<NotificationState, Prisma.NotificationWhereInput>> = {
      DONE: { doneAt: { not: null } },
      OPEN: { doneAt: null, OR: [{ snoozedAt: null }, { snoozedUntil: { lte: now } }] },
      SNOOZED: { doneAt: null, snoozedUntil: { gt: now } },
    }
    const sure: Prisma.NotificationWhereInput = { OR: states.map((state) => SURE[state]) }
    const maybe: Prisma.NotificationWhereInput | null = states.some((state) => state !== 'DONE') ? { doneAt: null, snoozedAt: { not: null }, snoozedUntil: null } : null
    const rows = (await client.notification.findMany({ where: { AND: [base, sure] }, orderBy: order, take, select: NOTIFICATION_COLUMNS })).map((row) => ({ ...row, state: stateOf(row, now, null) }))
    if (maybe) {
      const waiting = await client.notification.findMany({ where: { AND: [base, maybe] }, orderBy: order, take: 500, select: NOTIFICATION_COLUMNS })
      const latest = await latestPerRecord(client, context.actorId, waiting.map((row) => row.recordId))
      for (const row of waiting) {
        const state = stateOf(row, now, latest.get(keyOf(row)) ?? null)
        if (states.includes(state)) rows.push({ ...row, state })
      }
      rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
    }
    return rows.slice(0, take)
  })
}

async function namesFor(caller: CommandCaller, rows: readonly NotificationRow[]): Promise<Map<string, string>> {
  const ids = [...new Set(rows.flatMap((row) => peopleOf(row)))]
  if (ids.length === 0) return new Map()
  return caller.withClient(async (client) => new Map((await client.user.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true } })).map((user) => [user.id, user.displayName])))
}

function viewOf(row: NotificationRow, names: ReadonlyMap<string, string>, state: NotificationState, group: { key: string; count: number; ids: string[]; records: number }, held: ReadonlySet<Grain>) {
  const people = Object.fromEntries(peopleOf(row).map((id) => [id, names.get(id) ?? '']))
  // The words with only the amounts the reader holds the grain of now (the params field is filtered again by the API).
  const params = paramsFor(row.params, held)
  return {
    id: row.id,
    category: row.category,
    eventType: row.eventType,
    record: { type: row.recordType, id: row.recordId, label: row.recordLabel },
    companyId: row.companyId,
    anchor: row.anchor,
    messageKey: row.messageKey,
    params,
    sentence: sentenceOf({ ...row, params }, names, 'en'),
    actor: row.actorId ? { id: row.actorId, name: names.get(row.actorId) ?? '' } : null,
    people,
    state,
    read: row.readAt !== null,
    readAt: row.readAt ? toUtcIso(row.readAt) : null,
    doneAt: row.doneAt ? toUtcIso(row.doneAt) : null,
    snoozed: row.snoozedAt ? { at: toUtcIso(row.snoozedAt), until: row.snoozedUntil ? toUtcIso(row.snoozedUntil) : null } : null,
    createdAt: toUtcIso(row.createdAt),
    group,
  }
}

/** GET /notifications: one page of a tab, newest first; a group shows once, as its newest row, with its members' ids. */
export async function listNotifications(caller: CommandCaller, query: ListQuery) {
  const context = officeOf(caller)
  const now = serverClock.now()
  const after = parseCursor(query.cursor)
  // N33: what the bar asks, beside the person's own rows; the state is the read's own (a snooze "until new activity" is decided in code).
  const asks = asksOf(actorOf(context), NOTIFICATION_FILTERS, query.f)
  const bar = filterWhere<typeof NOTIFICATION_FILTERS, Prisma.NotificationWhereInput>(NOTIFICATION_FILTERS, asks, {
    kind: (ask) => ({ category: { in: [...ask.values] as NotificationRow['category'][] } }),
    state: () => ({}),
    unread: (ask) => ({ OR: ask.values.map((value) => ({ readAt: value === 'yes' ? null : { not: null } })) }),
    recordType: (ask) => ({ recordType: { in: [...ask.values] } }),
    when: (ask) => dayWhere<Prisma.NotificationWhereInput>(ask, { today: businessDate(now), column: (createdAt) => ({ createdAt: createdAt as never }), zone: BUSINESS_TIME_ZONE }),
  })
  const extra: Prisma.NotificationWhereInput = { AND: [bar, query.unread ? { readAt: null } : {}] }
  const states = (choiceOf(asks, 'state') as readonly NotificationState[] | undefined) ?? (query.state === 'ALL' ? NOTIFICATION_STATES : [query.state])
  // Read one page more than asked so groups fold inside it; a group cut by the page end goes on in the next one.
  const rows = await rowsIn(caller, context, query.tab, states, extra, query.limit * 3 + 1, after, now)
  const groups = new Map<string, typeof rows>()
  const order: string[] = []
  for (const row of rows) {
    const key = `${row.groupKey ?? row.id}:${row.state}` // N33: rows of two states never fold into one
    if (!groups.has(key)) {
      if (order.length === query.limit) break
      groups.set(key, [])
      order.push(key)
    }
    groups.get(key)!.push(row)
  }
  const shown = order.map((key) => groups.get(key)!)
  // The row each group shows: with who called, while a call for a person who is hurt is open.
  const tops = await caller.withClient((client) => withCallerNames(client, shown.map((group) => group[0]!)))
  const consumed = shown.reduce((sum, group) => sum + group.length, 0)
  const last = shown.at(-1)?.at(-1)
  const names = await namesFor(caller, shown.map((group) => group[0]!))
  return {
    asOf: toUtcIso(now),
    tab: query.tab,
    state: query.state,
    counts: await countsFor(caller, context, now),
    // B-TH-045: a batch group spans several records — how many of the reader's own (its rows are made only where they may read).
    items: shown.map((group, index) => viewOf(tops[index]!, names, group[0]!.state, { key: group[0]!.groupKey ?? group[0]!.id, count: group.length, ids: group.map((row) => row.id), records: recordsInGroup(group) }, heldGrains(actorOf(context)))),
    nextCursor: rows.length > consumed && last ? cursorOf(last) : null,
    live: { events: ['notification.created'] },
  }
}

/** Unread OPEN notifications per tab (the bell and the tabs; 0 is an answer). */
async function countsFor(caller: CommandCaller, context: OfficeContext, now: Date) {
  const rows = await rowsIn(caller, context, 'ALL', ['OPEN'], { readAt: null }, 1000, null, now)
  const tabs = NOTIFICATION_TABS.map((tab) => ({ tab, unread: rows.filter((row) => (TAB_CATEGORIES[tab] as readonly string[]).includes(row.category)).length }))
  return { unread: rows.length, complete: rows.length < 1000, tabs }
}

/** GET /notifications/counts: the bell. */
export async function notificationCounts(caller: CommandCaller) {
  const context = officeOf(caller)
  const now = serverClock.now()
  return { asOf: toUtcIso(now), ...(await countsFor(caller, context, now)), live: { events: ['notification.created'] } }
}

type Change = { readonly readAt?: Date | null; readonly doneAt?: Date | null; readonly snoozedAt?: Date | null; readonly snoozedUntil?: Date | null }

/** One command over the person's own rows: those of the ids sent, of a whole tab, or read in one press at `readAt`; unknown ids are listed back. */
async function change(caller: CommandCaller, name: 'notifications.read' | 'notifications.done' | 'notifications.snooze' | 'notifications.wake', input: { readonly ids?: readonly string[] | undefined; readonly tab?: NotificationTab | undefined; readonly readAt?: string | undefined }, value: (row: NotificationRow, now: Date) => Change | null, idempotencyKey?: string) {
  const context = officeOf(caller)
  if (!input.ids && !input.tab && !input.readAt) throw new ValidationError('Name the notifications.', [{ path: 'body/ids', ...inWords('Send ids, or a tab for all of it.', 'Scegli le notifiche, o una scheda intera.') }], 'Scegli le notifiche.')
  if (input.ids && input.ids.length > BULK_MAX) throw new ValidationError(`At most ${BULK_MAX} at once.`, [{ path: 'body/ids', ...inWords(`At most ${BULK_MAX} at once.`, `Al massimo ${BULK_MAX} insieme.`) }])
  const { result } = await command(caller, { name, idempotencyKey, input }, async (tools) => {
    const { tx, now } = tools
    const rows = input.ids
      ? await ownNotifications(tx, context.actorId, input.ids)
      : input.readAt
        ? await tx.notification.findMany({ where: { userId: context.actorId, readAt: new Date(input.readAt), doneAt: null }, take: 1000, select: NOTIFICATION_COLUMNS })
        : await tx.notification.findMany({ where: { userId: context.actorId, category: { in: [...TAB_CATEGORIES[input.tab!]] }, doneAt: null, readAt: null }, take: 1000, select: NOTIFICATION_COLUMNS })
    let changed = 0
    for (const row of rows) {
      const data = value(row, now)
      if (data === null) continue
      await tx.notification.update({ where: { id: row.id }, data: { ...data, version: row.version + 1, updatedAt: now }, select: { id: true } })
      changed += 1
    }
    const found = new Set(rows.map((row) => row.id))
    const unknown = (input.ids ?? []).filter((id) => !found.has(id))
    // One audit row for the person's own list: which rows, never their words.
    tools.audit({ recordType: 'Notification', recordId: context.actorId, after: { ids: rows.map((row) => row.id), changed, ...(input.tab ? { tab: input.tab } : {}) } })
    return { changed, unknown, at: toUtcIso(now) }
  })
  return result
}

/** POST /notifications/read: these, a whole tab, or (Undo) back to unread exactly what one press marked. */
export function markRead(caller: CommandCaller, body: { readonly ids?: readonly string[] | undefined; readonly tab?: NotificationTab | undefined; readonly readAt?: string | undefined; readonly read: boolean }, key?: string) {
  if (body.readAt && body.read) throw new ValidationError('Only an Undo names the press it takes back.', [{ path: 'body/readAt', ...inWords('Send it with read: false.', 'Ricarica la pagina.') }], 'Questa pressione non si può annullare: ricarica la pagina.')
  return change(caller, 'notifications.read', body, (row, now) => (body.read ? (row.readAt ? null : { readAt: now }) : row.readAt ? { readAt: null } : null), key)
}

/** Only a read press is undone by its moment; the others name their rows. */
const withoutMoment = async (work: ReturnType<typeof change>) => {
  const { at: _at, ...answer } = await work
  return answer
}

/** POST /notifications/done: done (it is read too) or back. */
export function markDone(caller: CommandCaller, body: { readonly ids: readonly string[]; readonly done: boolean }, key?: string) {
  return withoutMoment(change(caller, 'notifications.done', body, (row, now) => (body.done ? (row.doneAt ? null : { doneAt: now, readAt: row.readAt ?? now, snoozedAt: null, snoozedUntil: null }) : row.doneAt ? { doneAt: null } : null), key))
}

/** POST /notifications/snooze: until a time, or (null) until there is new activity on the record. */
export function snooze(caller: CommandCaller, body: { readonly ids: readonly string[]; readonly until: string | null }, key?: string) {
  const until = body.until === null ? null : new Date(body.until)
  const problem = snoozeProblem(until, serverClock.now())
  if (problem) throw new ValidationError(problem, [{ path: 'body/until', message: problem }])
  return withoutMoment(change(caller, 'notifications.snooze', body, (row, now) => (row.doneAt ? null : { snoozedAt: now, snoozedUntil: until }), key))
}

/** POST /notifications/wake: back on the list now. */
export function wake(caller: CommandCaller, body: { readonly ids: readonly string[] }, key?: string) {
  return withoutMoment(change(caller, 'notifications.wake', body, (row) => (row.snoozedAt ? { snoozedAt: null, snoozedUntil: null } : null), key))
}
