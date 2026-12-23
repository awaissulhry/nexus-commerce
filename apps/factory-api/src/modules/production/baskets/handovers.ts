import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import type { HandoverTopic } from '@nexus/factory-domain/production/dispatch/handover'
import { DISPATCH_REFUSALS } from '@nexus/factory-domain/production/dispatch/rules'
import { command, type CommandCaller } from '../../../core/command'
import type { FloorContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { floorOf, refuse } from '../calls/access'
import { systemView } from '../scans/access'
import type { Reader } from '../scans/store'
import { voicesOf } from './handover-voice-read'
import { leaderTeam } from './team'
import { workDayOf, type WorkDay } from './work-day'

/**
 * The handover between two team leaders, as the leader's phone reads it (the note itself: ../dispatch/handover.ts writeHandover, one for each
 * shift of a line, or of a team that has no line):
 *
 *   for me    what the leader before left. A team on a line: the line's newest note. A team without one: its own newest note when its team
 *             worked the last shift; else the notes of the teams that did (another team took the evening), at most three. Never the notes of
 *             the shift that runs now: those are for the next one
 *             The running shift is this LEADER'S own (./work-day.ts), as the note's is its writer's: both change hands at the same moment
 *   mine      the note this leader wrote for their shift, and when it was read
 *   readAt    when the next leader read this leader's note of the shift before (the writer is at home by then: they learn it the next day)
 *
 *   POST /production/baskets/team/handover/:noteId/seen        the next leader read it, in the words they had before them (`version`: words
 *                                                              saved since stay unread). Of another team's note only while it is
 *                                                              offered to them. Only WHEN is kept on the note, never who: the
 *                                                              writer learns that it arrived, and nobody's reading is measured
 *   POST /production/baskets/team/handover/:noteId/take-back   its writer, before anybody read it; saved again it stands again
 */

/** How far back a note of another shift is still news (a long weekend). */
const DAYS_BACK = 4
/** The notes of other teams at most. */
const OTHERS = 3

const NOTE = { id: true, lineId: true, teamId: true, shiftDate: true, shiftLabel: true, topics: true, text: true, createdAt: true, updatedAt: true, version: true, seenAt: true, createdById: true, team: { select: { name: true } } } as const

interface TeamOfNotes {
  readonly id: string
  readonly name: string
  readonly lineId: string | null
}

export async function handoversOf(db: Reader, input: { readonly team: TeamOfNotes; readonly siteId: string; readonly work: WorkDay; readonly leaderId: string }) {
  const { team, siteId, work, leaderId } = input
  const day = new Date(`${work.today}T00:00:00.000Z`)
  const from = new Date(day.getTime() - DAYS_BACK * 86_400_000)
  // Of a shift that has begun: a row dated later is no note anybody could have written.
  const rows = await db.handoverNote.findMany({ where: { siteId, takenBackAt: null, shiftDate: { lte: day, ...(team.lineId ? {} : { gte: from }) }, ...(team.lineId ? { lineId: team.lineId } : { teamId: { not: null } }) }, orderBy: [{ shiftDate: 'desc' }, { updatedAt: 'desc' }, { id: 'asc' }], take: 60, select: NOTE })
  const running = (row: (typeof rows)[number]) => row.shiftDate.toISOString().slice(0, 10) === work.day && row.shiftLabel === work.label
  const mine = rows.find((row) => running(row) && row.createdById === leaderId) ?? null
  const before = rows.filter((row) => !running(row))
  const last = before[0]
  const same = last ? before.filter((row) => row.shiftDate.getTime() === last.shiftDate.getTime() && row.shiftLabel === last.shiftLabel) : []
  // Of a line also the running shift's note when somebody else wrote it (two leaders of one line, one after the other); every writer of that shift.
  const ofLine = rows.filter((row) => row.id !== mine?.id)
  const newest = ofLine[0]
  const forMe = team.lineId ? ofLine.filter((row) => row.shiftDate.getTime() === newest!.shiftDate.getTime() && row.shiftLabel === newest!.shiftLabel).slice(0, OTHERS) : same.some((row) => row.teamId === team.id) ? same.filter((row) => row.teamId === team.id) : same.slice(0, OTHERS)
  const voices = await voicesOf(db, [...forMe.map((row) => row.id), ...(mine ? [mine.id] : [])], siteId)
  const view = (row: (typeof rows)[number]) => ({
    id: row.id,
    shiftDate: row.shiftDate.toISOString().slice(0, 10),
    shiftLabel: row.shiftLabel,
    topics: [...(row.topics as HandoverTopic[])],
    text: row.text,
    // When these words were saved; reading them changes neither this nor them.
    writtenAt: toUtcIso(row.updatedAt),
    version: row.version,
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
        const now = serverClock.now()
        const team = await leaderTeam(db, context, now)
        const note = team ? await db.handoverNote.findFirst({ where: { id: noteId, siteId: context.siteId, ...(team.lineId ? { lineId: team.lineId } : { teamId: { not: null } }) }, select: { id: true, createdById: true, teamId: true } }) : null
        if (!team || !note) return null
        const offered = async () => {
          const site = await db.site.findUnique({ where: { id: context.siteId }, select: { timezone: true } })
          const work = await workDayOf(db, { siteId: context.siteId, lineId: team.lineId, timezone: site?.timezone ?? null, leaderId: context.actorId, now })
          return (await handoversOf(db, { team, siteId: context.siteId, work, leaderId: context.actorId })).notes.some((one) => one.id === note.id)
        }
        // Another team's note is this leader's to read only while it is offered to them.
        return { note, companyId: team.companyId, forThem: note.teamId === null || note.teamId === team.id || (await offered()) }
      })
    : null
  if (!found) throw new NotFoundError('Handover note not found.')
  return found
}

type Change = 'SEEN' | 'TAKEN_BACK'

async function change(caller: CommandCaller, noteId: string, to: Change, version: number | undefined, idempotencyKey?: string): Promise<{ readonly note: { readonly id: string; readonly seenAt: string | null }; readonly replayed: boolean }> {
  const context = floorOf(caller)
  const { note, companyId, forThem } = await readNote(caller, context, noteId)
  const own = note.createdById === context.actorId
  // Reading one's own note says nothing to anybody; taking back another leader's is not possible.
  if (to === 'TAKEN_BACK' && !own) throw new NotFoundError('Handover note not found.')
  const { result, replayed } = await command(caller, { name: to === 'SEEN' ? 'production.seeHandoverNote' : 'production.takeHandoverNoteBack', idempotencyKey, input: { noteId, version } }, async (tools) => {
    const { tx, now } = tools
    await tx.$queryRaw`SELECT "id" FROM "HandoverNote" WHERE "id" = ${noteId}::uuid FOR UPDATE`
    const row = (await tx.handoverNote.findUnique({ where: { id: noteId }, select: { seenAt: true, takenBackAt: true, version: true, updatedAt: true } }))!
    if (to === 'TAKEN_BACK' && row.seenAt) refuse(DISPATCH_REFUSALS.NOTE_READ)
    // Words saved after the ones they read stay unread: the note comes to them again.
    const does = to === 'SEEN' ? !own && forThem && !row.seenAt && !row.takenBackAt && (version === undefined || version === row.version) : !row.takenBackAt
    const scope = { companyId, siteId: context.siteId }
    if (does) {
      await tx.handoverNote.update({ where: { id: noteId }, data: { ...(to === 'SEEN' ? { seenAt: now } : { takenBackAt: now }), version: { increment: 1 }, /* the words did not change */ updatedAt: row.updatedAt }, select: { id: true } })
      tools.emit({ type: 'dispatch.handover_changed', subject: noteId, ...scope, payload: { noteId, siteId: context.siteId, change: to } })
    }
    tools.audit({ recordType: 'HandoverNote', recordId: noteId, ...scope, after: { change: to, done: does } })
    const seenAt = to === 'SEEN' ? (row.seenAt ?? (does ? now : null)) : null
    return { note: { id: noteId, seenAt: seenAt ? toUtcIso(seenAt) : null } }
  })
  return { ...result, replayed }
}

export const seeHandover = (caller: CommandCaller, noteId: string, version: number | undefined, idempotencyKey?: string) => change(caller, noteId, 'SEEN', version, idempotencyKey)
export const takeHandoverBack = (caller: CommandCaller, noteId: string, idempotencyKey?: string) => change(caller, noteId, 'TAKEN_BACK', undefined, idempotencyKey)
