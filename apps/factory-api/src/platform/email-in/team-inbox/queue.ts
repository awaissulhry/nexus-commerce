import type { Prisma } from '@nexus/factory-db'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { BUSINESS_TIME_ZONE, businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { QUEUE_VIEWS, workStateOf, type QueueView } from '@nexus/factory-domain/mail-depth/rules'
import { encodeCursor } from '@nexus/factory-domain/threads/timeline'
import { TEAM_INBOX_FILTERS, TEAM_INBOX_VIEW_SAYS } from '@nexus/factory-domain/views/filters/lists/home' // N33
import type { CommandCaller } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { asksOf, dayWhere, filterWhere } from '../../list-filters/where' // N33
import { afterCursor, cursorOf } from '../../threads/threads'
import { attachmentsOf } from '../sort'
import { closedMails } from '../whose'
import type { QueueMailView } from './contract'
import { INBOX_COLUMNS, mayWork, namesOf } from './inboxes'
import { officeOf, WORK_COLUMNS, type Reader } from './store'

/**
 * A team inbox's queue (B-W2b-394; COL-027; design home.mail "Team inboxes" tile → chip, the Assignee column): its mail in one
 * view, newest first. OPEN is what still waits for someone (not closed, not snoozed now: a snooze that passed is over by
 * itself); MINE and UNASSIGNED narrow it; SNOOZED, FOLLOW_UP (a follow-up waits for the partner), CLOSED and ALL. A REJECTED
 * mail is never listed. GET /email/team-inboxes/:teamInboxId/mail (email.triage; the inbox's members, or a manager).
 */

export const QUEUE_COLUMNS = {
  ...WORK_COLUMNS,
  receivedAt: true,
  fromAddress: true,
  fromName: true,
  subject: true,
  dmarcVerdict: true,
  spamVerdict: true,
  attachments: true,
} as const satisfies Prisma.InboundEmailSelect
type QueueRow = Prisma.InboundEmailGetPayload<{ select: typeof QUEUE_COLUMNS }>

const iso = (date: Date | null): string | null => (date === null ? null : toUtcIso(date))

/** The where of a view (the mail of one inbox, never a REJECTED one). */
export function viewWhere(inboxId: string, view: QueueView, me: string, now: Date): Prisma.InboundEmailWhereInput {
  const base: Prisma.InboundEmailWhereInput = { teamInboxId: inboxId, status: { not: 'REJECTED' } }
  const open: Prisma.InboundEmailWhereInput = { ...base, closedAt: null, OR: [{ snoozedUntil: null }, { snoozedUntil: { lte: now } }] }
  switch (view) {
    case 'OPEN':
      return open
    case 'MINE':
      return { ...open, assigneeId: me }
    case 'UNASSIGNED':
      return { ...open, assigneeId: null }
    case 'SNOOZED':
      return { ...base, closedAt: null, snoozedUntil: { gt: now } }
    case 'FOLLOW_UP':
      return { ...base, followUpUntil: { not: null } }
    case 'CLOSED':
      return { ...base, closedAt: { not: null } }
    default:
      return base
  }
}

type Where = Prisma.InboundEmailWhereInput
/** What the filter bar asks (N33), beside the inbox and its view; `without`: the fields a view says itself. */
function barWhere(asks: ReturnType<typeof asksOf>, now: Date, without: readonly (string | undefined)[] = []): Where {
  return filterWhere<typeof TEAM_INBOX_FILTERS, Where>(TEAM_INBOX_FILTERS, new Map([...asks].filter(([key]) => !without.includes(key))), {
    assignee: (ask) => ({ OR: [{ assigneeId: { in: ask.values.filter((value) => value !== 'NONE') } }, ...(ask.values.includes('NONE') ? [{ assigneeId: null }] : [])] }),
    // As a row says its state (`workStateOf`): closed first, then snoozed until later, else open.
    state: (ask) => ({ OR: ask.values.map((state): Where => (state === 'CLOSED' ? { closedAt: { not: null } } : state === 'SNOOZED' ? { closedAt: null, snoozedUntil: { gt: now } } : { closedAt: null, OR: [{ snoozedUntil: null }, { snoozedUntil: { lte: now } }] })) }),
    followUp: (ask) => ({ OR: ask.values.map((value) => ({ followUpUntil: value === 'yes' ? { not: null } : null })) }),
    received: (ask) => dayWhere<Where>(ask, { today: businessDate(now), column: (receivedAt) => ({ receivedAt: receivedAt as never }), zone: BUSINESS_TIME_ZONE }),
  })
}

/** The views of some mails as the person sees them (their threads' records, the assignees' names, the inquiries made of them). */
export async function queueViewsOf(db: Reader, context: OfficeContext, rows: readonly QueueRow[], now: Date): Promise<QueueMailView[]> {
  const threadIds = [...new Set(rows.flatMap((row) => (row.threadId ? [row.threadId] : [])))]
  const threads = threadIds.length === 0 ? [] : await db.thread.findMany({ where: { id: { in: threadIds } }, select: { id: true, recordType: true, recordId: true } })
  const names = await namesOf(db, rows.flatMap((row) => (row.assigneeId ? [row.assigneeId] : [])))
  const ids = rows.map((row) => row.id)
  const inquiries = ids.length === 0 ? [] : await db.inquiry.findMany({ where: { sourceEmailId: { in: ids } }, select: { id: true, number: true, sourceEmailId: true } })
  const shut = await closedMails(db, context, rows)
  return rows.map((row) => {
    const closed = shut.has(row.id)
    const thread = closed ? null : (threads.find((entry) => entry.id === row.threadId) ?? null)
    const inquiry = closed ? null : (inquiries.find((entry) => entry.sourceEmailId === row.id) ?? null)
    return {
      id: row.id,
      status: row.status,
      receivedAt: toUtcIso(row.receivedAt),
      from: closed ? { address: null, name: null } : { address: row.fromAddress, name: row.fromName },
      subject: closed ? null : row.subject,
      closed,
      may: { passOn: row.status !== 'REJECTED' },
      verdicts: { dmarc: row.dmarcVerdict, spam: row.spamVerdict },
      attachmentCount: closed ? 0 : attachmentsOf(row).length,
      thread,
      teamInboxId: row.teamInboxId,
      state: workStateOf(row, now),
      assignee: row.assigneeId ? { id: row.assigneeId, name: names.get(row.assigneeId) ?? '—' } : null,
      mine: row.assigneeId === context.actorId,
      assignedAt: iso(row.assignedAt),
      closedAt: iso(row.closedAt),
      snoozedUntil: iso(row.snoozedUntil),
      followUpUntil: iso(row.followUpUntil),
      inquiry: inquiry ? { id: inquiry.id, number: inquiry.number } : null,
      version: row.version,
    }
  })
}

/** GET /email/team-inboxes/:teamInboxId/mail */
export async function listQueue(caller: CommandCaller, inboxId: string, query: { readonly view: QueueView; readonly f?: string | undefined; readonly cursor?: string | undefined; readonly limit: number }) {
  const context = officeOf(caller)
  const cursor = cursorOf(query.cursor)
  const now = serverClock.now()
  return caller.withClient(async (db) => {
    const inbox = isUuid(inboxId) ? await db.teamInbox.findUnique({ where: { id: inboxId }, select: INBOX_COLUMNS }) : null
    if (!inbox || !mayWork(context, inbox)) throw new NotFoundError('Team inbox not found.')
    const asks = asksOf(actorOf(context), TEAM_INBOX_FILTERS, query.f)
    const rows = await db.inboundEmail.findMany({
      where: { AND: [viewWhere(inbox.id, query.view, context.actorId, now), barWhere(asks, now), afterCursor(cursor, 'receivedAt') as Prisma.InboundEmailWhereInput] },
      orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      select: QUEUE_COLUMNS,
    })
    const shown = rows.slice(0, query.limit)
    const last = shown.at(-1)
    const counts = asks.size === 0 ? null : Object.fromEntries(await Promise.all(QUEUE_VIEWS.map(async (view) => [view, await db.inboundEmail.count({ where: { AND: [viewWhere(inbox.id, view, context.actorId, now), barWhere(asks, now, ['state', TEAM_INBOX_VIEW_SAYS[view]])] } })] as const)))
    return { counts, mails: await queueViewsOf(db, context, shown, now), nextCursor: rows.length > query.limit && last ? encodeCursor({ at: last.receivedAt, id: last.id }) : null }
  })
}
