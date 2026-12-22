import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import type { HandoverTopic } from '@nexus/factory-domain/production/dispatch/handover'
import { DISPATCH_REFUSALS } from '@nexus/factory-domain/production/dispatch/rules'
import { command, type CommandCaller } from '../../../core/command'
import type { FloorContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { floorOf, refuse } from '../calls/access'
import { shiftLabelOf } from '../dispatch/handover'
import { systemView } from '../scans/access'
import type { Reader } from '../scans/store'
import { voicesOf } from './handover-voice-read'
import { leaderTeam } from './team'

/**
 * The handover between two team leaders, as the leader's phone reads it (the note itself: ../dispatch/handover.ts writeHandover, one for each
 * shift of a line, or of a team that has no line):
 *
 *   for me    what the leader before left. A team on a line: the line's newest note. A team without one: its own newest note when its team
 *             worked the last shift; else the notes of the teams that did (another team took the evening), at most three. Never the notes of
 *             the shift that runs now: those are for the next one
 *   mine      the note this leader wrote for the running shift, and when it was read
 *   readAt    when the next leader read this leader's note of the shift before (the writer is at home by then: they learn it the next day)
 *
 *   POST /production/baskets/team/handover/:noteId/seen        the next leader read it. Only WHEN is kept on the note, never who: the
 *                                                              writer learns that it arrived, and nobody's reading is measured
 *   POST /production/baskets/team/handover/:noteId/take-back   its writer, before anybody read it; saved again it stands again
 */

/** How far back a note of another shift is still news (a long weekend). */
const DAYS_BACK = 4
/** The notes of other teams at most. */
const OTHERS = 3

const NOTE = { id: true, lineId: true, teamId: true, shiftDate: true, shiftLabel: true, topics: true, text: true, createdAt: true, updatedAt: true, seenAt: true, createdById: true, team: { select: { name: true } } } as const

interface TeamOfNotes {
  readonly id: string
  readonly name: string
  readonly lineId: string | null
}

export async function handoversOf(db: Reader, input: { readonly team: TeamOfNotes; readonly siteId: string; readonly today: BusinessDate; readonly now: Date; readonly leaderId: string }) {
  const { team, siteId, today, now, leaderId } = input
  const day = new Date(`${today}T00:00:00.000Z`)
  const from = new Date(day.getTime() - DAYS_BACK * 86_400_000)
  const label = await shiftLabelOf(db, team.lineId ? { scope: 'LINE', id: team.lineId } : { scope: 'SITE', id: siteId }, today, now)
  // Of a shift that has begun: a row dated later is no note anybody could have written.
  const rows = await db.handoverNote.findMany({ where: { siteId, takenBackAt: null, shiftDate: { lte: day, ...(team.lineId ? {} : { gte: from }) }, ...(team.lineId ? { lineId: team.lineId } : { teamId: { not: null } }) }, orderBy: [{ shiftDate: 'desc' }, { updatedAt: 'desc' }, { id: 'asc' }], take: 60, select: NOTE })
  const running = (row: (typeof rows)[number]) => row.shiftDate.getTime() === day.getTime() && row.shiftLabel === label
  const mine = rows.find((row) => running(row) && row.createdById === leaderId) ?? null
  const before = rows.filter((row) => !running(row))
  const last = before[0]
  const same = last ? before.filter((row) => row.shiftDate.getTime() === last.shiftDate.getTime() && row.shiftLabel === last.shiftLabel) : []
  // A line has one note a shift, also the running one when somebody else wrote it (two leaders of one line, one after the other).
  const forMe = team.lineId ? rows.slice(0, 1) : same.some((row) => row.teamId === team.id) ? same.filter((row) => row.teamId === team.id) : same.slice(0, OTHERS)
  const voices = await voicesOf(db, [...forMe.map((row) => row.id), ...(mine ? [mine.id] : [])], siteId)
  const view = (row: (typeof rows)[number]) => ({
    id: row.id,
    shiftDate: row.shiftDate.toISOString().slice(0, 10),
    shiftLabel: row.shiftLabel,
    topics: [...(row.topics as HandoverTopic[])],
    text: row.text,
    writtenAt: toUtcIso(row.createdAt),
    voice: voices.get(row.id) ? { fileId: voices.get(row.id)! } : null,
    /** Another team's: its name. */
    team: row.teamId !== null && row.teamId !== team.id ? (row.team?.name ?? null) : null,
    mine: row.createdById === leaderId,
    seenAt: row.seenAt ? toUtcIso(row.seenAt) : null,
  })
  const readBack = before.find((row) => row.createdById === leaderId) ?? null
  return { notes: forMe.map(view), mine: mine ? view(mine) : null, readAt: readBack?.seenAt ? toUtcIso(readBack.seenAt) : null }
}

/** A note of this device's site that the signed-in leader may read: of their line, or of a team without one. */
async function readNote(caller: CommandCaller, context: FloorContext, noteId: string) {
  const found = isUuid(noteId)
    ? await systemView(caller).withClient(async (db: Reader) => {
        const team = await leaderTeam(db, context, serverClock.now())
        const note = team ? await db.handoverNote.findFirst({ where: { id: noteId, siteId: context.siteId, ...(team.lineId ? { lineId: team.lineId } : { teamId: { not: null } }) }, select: { id: true, createdById: true } }) : null
        return team && note ? { note, companyId: team.companyId } : null
      })
    : null
  if (!found) throw new NotFoundError('Handover note not found.')
  return found
}

type Change = 'SEEN' | 'TAKEN_BACK'

async function change(caller: CommandCaller, noteId: string, to: Change, idempotencyKey?: string): Promise<{ readonly note: { readonly id: string; readonly seenAt: string | null }; readonly replayed: boolean }> {
  const context = floorOf(caller)
  const { note, companyId } = await readNote(caller, context, noteId)
  const own = note.createdById === context.actorId
  // Reading one's own note says nothing to anybody; taking back another leader's is not possible.
  if (to === 'TAKEN_BACK' && !own) throw new NotFoundError('Handover note not found.')
  const { result, replayed } = await command(caller, { name: to === 'SEEN' ? 'production.seeHandoverNote' : 'production.takeHandoverNoteBack', idempotencyKey, input: { noteId } }, async (tools) => {
    const { tx, now } = tools
    await tx.$queryRaw`SELECT "id" FROM "HandoverNote" WHERE "id" = ${noteId}::uuid FOR UPDATE`
    const row = (await tx.handoverNote.findUnique({ where: { id: noteId }, select: { seenAt: true, takenBackAt: true } }))!
    if (to === 'TAKEN_BACK' && row.seenAt) refuse(DISPATCH_REFUSALS.NOTE_READ)
    const does = to === 'SEEN' ? !own && !row.seenAt && !row.takenBackAt : !row.takenBackAt
    const scope = { companyId, siteId: context.siteId }
    if (does) {
      await tx.handoverNote.update({ where: { id: noteId }, data: { ...(to === 'SEEN' ? { seenAt: now } : { takenBackAt: now }), version: { increment: 1 }, updatedAt: now }, select: { id: true } })
      tools.emit({ type: 'dispatch.handover_changed', subject: noteId, ...scope, payload: { noteId, siteId: context.siteId, change: to } })
    }
    tools.audit({ recordType: 'HandoverNote', recordId: noteId, ...scope, after: { change: to, done: does } })
    const seenAt = to === 'SEEN' ? (row.seenAt ?? (does ? now : null)) : null
    return { note: { id: noteId, seenAt: seenAt ? toUtcIso(seenAt) : null } }
  })
  return { ...result, replayed }
}

export const seeHandover = (caller: CommandCaller, noteId: string, idempotencyKey?: string) => change(caller, noteId, 'SEEN', idempotencyKey)
export const takeHandoverBack = (caller: CommandCaller, noteId: string, idempotencyKey?: string) => change(caller, noteId, 'TAKEN_BACK', idempotencyKey)
