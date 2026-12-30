import { plusDays } from '@nexus/factory-domain/calendars/dates'
import { dayOf as calendarDayOf } from '@nexus/factory-domain/calendars/working-time'
import { inWords, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { businessDate, parseInstant, toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { HANDOVER_LIMITS, HANDOVER_LOOK, handoverProblems, newSince, shiftLabelAt, type HandoverTopic } from '@nexus/factory-domain/production/dispatch/handover'
import { PRODUCTION_DISPATCH_HANDOVER, PRODUCTION_DISPATCH_VIEW } from '@nexus/factory-domain/production/dispatch/permissions'
import { DISPATCH_REFUSALS } from '@nexus/factory-domain/production/dispatch/rules'
import type { Prisma } from '@nexus/factory-db'
import { command, type CommandCaller, type CommandTx } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { ownerKey, workingCalendarsFor } from '../../../platform/calendars/service'
import { assertEveryCustomer, contextOf, floorOf, may, readerOf, refuse, type DispatchContext } from './access'
import { deviceLine } from './mine'
import { leaderTeam } from '../baskets/team'
import { workDayOf } from '../baskets/work-day'
import { systemView } from '../scans/access'
import { dayColumn, dayOf, lineRowOf, siteRowOf, type LineRow, type Reader } from './store'
import type { SiteRow } from '../../planning/store'

/**
 * Shift handover notes (B-W2b-49; MES-033; design floor.supervisor "Handover note", floor.signin "the line's handover note if
 * new since your last shift", production.dispatch):
 *
 *   GET  /production/dispatch/handover?lineId&days     a line's notes, newest first, and the shift a note would go to now
 *                                                      (production.dispatch.view; office and the team leader's tablet)
 *   POST /production/dispatch/handover                 write or edit the note of a line and shift, one per shift
 *                                                      (production.dispatch.handover; both; queued offline as
 *                                                      andon.handover.write); an edit names the version it read
 *   GET  /production/dispatch/handover/new             what the person signing in has not seen: the notes of the tablet's
 *                                                      line since their previous session ended (floor.work)
 *
 * A team that has no line has its own note (body without `lineId`, the floor only): one per team and shift, on the site's calendar. The next
 * leader says "Seen", and its writer may take it back before that (../baskets/handovers.ts).
 *
 * On the floor the day and the shift are the WRITER'S own (../baskets/work-day.ts): written some minutes after the end it is still of the shift
 * that ended, and at 5:00 of a night shift of the day it began. By the clock it would be a note of the shift that has just begun, and the next
 * leader would never see it.
 *
 * A note never goes over another person's words: each writer has their own note of a shift, and saves over that one only. Somebody who names the
 * version they read edits the note they had before them (the old words stay in the audit log).
 *
 * The line's day and shift, never a person: who wrote a note stays in the audit log, no answer carries it, and nobody's
 * reading is stored ("Seen" stays on the tablet; the next session starts later than the note, so it does not come back).
 */

const NOTE_SELECT = { id: true, lineId: true, shiftDate: true, shiftLabel: true, topics: true, text: true, createdAt: true, updatedAt: true, version: true, createdById: true } as const satisfies Prisma.HandoverNoteSelect
type NoteRow = Prisma.HandoverNoteGetPayload<{ select: typeof NOTE_SELECT }>

const noteView = (note: NoteRow) => ({
  id: note.id,
  lineId: note.lineId,
  shiftDate: dayOf(note.shiftDate),
  shiftLabel: note.shiftLabel,
  topics: (note.topics as HandoverTopic[]).map((topic) => ({ topic, ...HANDOVER_LOOK[topic] })),
  text: note.text,
  writtenAt: toUtcIso(note.createdAt),
  updatedAt: toUtcIso(note.updatedAt),
  version: note.version,
})

/** The shift of a day at a time, on the line's own calendar (a team that has no line: its site's). */
export async function shiftLabelOf(db: Reader, owner: { readonly scope: 'LINE' | 'SITE'; readonly id: string }, day: BusinessDate, at: Date): Promise<string> {
  const calendar = (await workingCalendarsFor(db, [owner], { from: plusDays(day, -1), to: plusDays(day, 1) })).get(ownerKey(owner))?.calendar
  return shiftLabelAt(calendar ? calendarDayOf(calendar, day).shifts : [], at)
}

async function knownLine(caller: CommandCaller, context: DispatchContext, lineId: string, permission: typeof PRODUCTION_DISPATCH_VIEW | typeof PRODUCTION_DISPATCH_HANDOVER): Promise<{ line: LineRow; site: SiteRow }> {
  const found = await caller.withClient(async (db: Reader) => {
    const line = await lineRowOf(db, lineId)
    return line ? { line, site: await siteRowOf(db, line.siteId) } : null
  })
  if (!found?.site || !may(context, permission, { companyId: found.line.companyId, siteId: found.line.siteId })) throw new NotFoundError('Production line not found.')
  assertEveryCustomer(context, permission, { companyId: found.line.companyId, siteId: found.line.siteId }) // B-PR-07
  return { line: found.line, site: found.site }
}

/** The day and the shift a note written at `at` is of: on the floor the writer's own shift, in the office the one the clock names. */
async function shiftToWrite(caller: CommandCaller, context: DispatchContext, input: { readonly lineId: string | null; readonly site: SiteRow; readonly at: Date }): Promise<{ readonly day: BusinessDate; readonly shiftLabel: string }> {
  const { lineId, site, at } = input
  if (context.audience === 'floor') {
    // Read in the tenant's system view: the floor role reads no calendar.
    const work = await systemView(caller).withClient((db: Reader) => workDayOf(db, { siteId: site.id, lineId, timezone: site.timezone, leaderId: context.actorId, now: at }))
    return { day: work.day, shiftLabel: work.label }
  }
  const day = businessDate(at, site.timezone)
  return { day, shiftLabel: await readerOf(caller, context).withClient((db: Reader) => shiftLabelOf(db, lineId ? { scope: 'LINE', id: lineId } : { scope: 'SITE', id: site.id }, day, at)) }
}

/** The note of a shift that a page shows to be edited: the reader's own, else the newest. */
const standingNote = <Note extends { readonly createdById: string | null; readonly updatedAt: Date }>(notes: readonly Note[], actorId: string): Note | null =>
  notes.find((note) => note.createdById === actorId) ?? [...notes].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0] ?? null

/** GET /production/dispatch/handover. */
export async function lineHandover(caller: CommandCaller, query: { readonly lineId: string; readonly days?: number | undefined }) {
  const context = contextOf(caller)
  const { line, site } = await knownLine(caller, context, query.lineId, PRODUCTION_DISPATCH_VIEW)
  const now = serverClock.now()
  const today = businessDate(now, site.timezone)
  const { day, shiftLabel: shift } = await shiftToWrite(caller, context, { lineId: line.id, site, at: now })
  const days = query.days ?? HANDOVER_LIMITS.listDays
  const notes = await caller.withClient((db: Reader) => db.handoverNote.findMany({ where: { lineId: line.id, takenBackAt: null, shiftDate: { gte: dayColumn(plusDays(today, 1 - days)) } }, select: NOTE_SELECT, orderBy: [{ shiftDate: 'desc' }, { updatedAt: 'desc' }, { id: 'asc' }], take: HANDOVER_LIMITS.listNotes }))
  const standing = standingNote(notes.filter((note) => dayOf(note.shiftDate) === day && note.shiftLabel === shift), context.actorId)
  return {
    line: { id: line.id, code: line.code, name: line.name },
    day,
    shift,
    current: standing ? noteView(standing) : null,
    notes: notes.map(noteView),
    mayWrite: may(context, PRODUCTION_DISPATCH_HANDOVER, { companyId: line.companyId, siteId: line.siteId }),
  }
}

export interface HandoverBody {
  /** The line; absent: the leader's own team, when it has no line (the floor only). */
  readonly lineId?: string | undefined
  readonly date?: BusinessDate | undefined
  readonly shiftLabel?: string | undefined
  readonly topics: readonly HandoverTopic[]
  readonly text?: string | null | undefined
  /** The version read: an edit of a note that changed since is refused. */
  readonly version?: number | undefined
  /** The tablet's time of a note kept offline (it picks the shift). */
  readonly at?: string | undefined
}

/** Whose note it is: a line's, or a team's that has no line. */
interface NoteOwner {
  readonly lineId: string | null
  readonly teamId: string | null
  readonly companyId: string
  readonly site: SiteRow
}

/** The line named (an active one, with the right over it), or the team the signed-in leader leads at this device's site. */
async function ownerOf(caller: CommandCaller, context: DispatchContext, lineId: string | undefined): Promise<NoteOwner> {
  if (lineId) {
    const { line, site } = await knownLine(caller, context, lineId, PRODUCTION_DISPATCH_HANDOVER)
    if (line.status !== 'ACTIVE') refuse(DISPATCH_REFUSALS.LINE_INACTIVE)
    return { lineId: line.id, teamId: null, companyId: line.companyId, site }
  }
  if (context.audience !== 'floor') throw new ValidationError('Name the line of the note.', [{ path: 'body/lineId', ...inWords('Name the line.', 'Indica la linea.') }], 'Indica la linea della nota.')
  const floor = context
  // Read in the tenant's system view: the floor role reads no team.
  const found = await systemView(caller).withClient(async (db: Reader) => ({ team: await leaderTeam(db, floor, serverClock.now()), site: await siteRowOf(db, floor.siteId) }))
  if (!found.team || !found.site || !may(context, PRODUCTION_DISPATCH_HANDOVER, { companyId: found.team.companyId, siteId: found.team.siteId })) throw new NotFoundError('Team not found.')
  return { lineId: found.team.lineId, teamId: found.team.lineId ? null : found.team.id, companyId: found.team.companyId, site: found.site }
}

async function lockNote(tx: CommandTx, tenantId: string, lineId: string, day: BusinessDate, shiftLabel: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.handover', ${tenantId}::uuid::text, ${lineId}::uuid::text, ${day}::text, ${shiftLabel}::text), 0))`
}

/** POST /production/dispatch/handover (and the offline queue's andon.handover.write). */
export async function writeHandover(caller: CommandCaller, body: HandoverBody, idempotencyKey?: string) {
  const context = contextOf(caller)
  const problems = handoverProblems(body)
  if (problems.length > 0) throw new ValidationError(problems[0]!.message, problems.map((issue) => ({ ...issue, path: `body/${issue.path}` })))
  const owner = await ownerOf(caller, context, body.lineId)
  const { site } = owner
  const of = owner.lineId ? { lineId: owner.lineId } : { teamId: owner.teamId! }
  const at = (body.at ? parseInstant(body.at) : null) ?? serverClock.now()
  const written = await shiftToWrite(caller, context, { lineId: owner.lineId, site, at })
  const day = body.date ?? written.day
  if (day > businessDate(serverClock.now(), site.timezone)) throw new ValidationError('A note is written in its shift, not ahead of it.', [{ path: 'body/date', ...inWords('Pick today or an earlier day.', 'Scegli oggi o un giorno passato.') }], 'Una nota si scrive nel suo turno, non prima.')
  // Another day named without its shift: the shift that day has at this time.
  const shiftLabel = body.shiftLabel?.trim() || (day === written.day ? written.shiftLabel : await readerOf(caller, context).withClient((db: Reader) => shiftLabelOf(db, owner.lineId ? { scope: 'LINE', id: owner.lineId } : { scope: 'SITE', id: site.id }, day, at)))
  const text = body.text?.trim() || null
  const { result, replayed } = await command(caller, { name: 'production.writeHandoverNote', idempotencyKey, input: body }, async (tools) => {
    const { tx, now } = tools
    await lockNote(tx, context.tenantId, owner.lineId ?? owner.teamId!, day, shiftLabel)
    const ofShift = await tx.handoverNote.findMany({ where: { ...of, shiftDate: dayColumn(day), shiftLabel }, select: { ...NOTE_SELECT, takenBackAt: true } })
    // Their own note, also one they took back; with a version, the note the page showed them.
    const own = ofShift.find((one) => one.createdById === context.actorId) ?? null
    const stored = body.version === undefined ? own : (standingNote(ofShift.filter((one) => one.takenBackAt === null), context.actorId) ?? own)
    const scope = { companyId: owner.companyId, siteId: site.id }
    let note: NoteRow
    if (stored) {
      if (body.version !== undefined && stored.version !== body.version) refuse(DISPATCH_REFUSALS.STALE)
      const { count } = await tx.handoverNote.updateMany({ where: { id: stored.id, version: stored.version }, // New words are unread again; a note that was taken back stands again.
        data: { topics: [...body.topics], text, seenAt: null, takenBackAt: null, version: { increment: 1 }, updatedAt: now } })
      if (count !== 1) refuse(DISPATCH_REFUSALS.STALE)
      note = (await tx.handoverNote.findUnique({ where: { id: stored.id }, select: NOTE_SELECT }))!
      tools.audit({ recordType: 'HandoverNote', recordId: stored.id, ...scope, before: { topics: stored.topics, text: stored.text }, after: { topics: note.topics, text } })
    } else {
      const id = newId()
      note = await tx.handoverNote.create({ data: { id, siteId: site.id, lineId: owner.lineId, teamId: owner.teamId, shiftDate: dayColumn(day), shiftLabel, topics: [...body.topics], text, deviceId: context.audience === 'floor' ? context.deviceId : null, createdAt: now, updatedAt: now, createdById: context.actorId }, select: NOTE_SELECT })
      tools.audit({ recordType: 'HandoverNote', recordId: id, ...scope, after: { ...of, shiftDate: day, shiftLabel, topics: note.topics, text } })
    }
    tools.emit({ type: 'dispatch.handover_written', subject: owner.lineId ?? owner.teamId!, ...scope, payload: { noteId: note.id, siteId: site.id, lineId: owner.lineId, teamId: owner.teamId, shiftDate: day, shiftLabel, topics: [...(note.topics as HandoverTopic[])], by: context.audience === 'floor' ? 'FLOOR' : 'OFFICE' } })
    return { note: noteView(note), created: stored === null }
  })
  return { ...result, replayed }
}

/** GET /production/dispatch/handover/new: the tablet's line, the notes since the person's previous session. */
export async function newHandover(caller: CommandCaller) {
  const context = floorOf(caller)
  const now = serverClock.now()
  return caller.withClient(async (db: Reader) => {
    const lineId = await deviceLine(db, context.deviceId)
    if (!lineId) return { line: null, since: null, notes: [] }
    const line = await lineRowOf(db, lineId)
    const device = await db.device.findUnique({ where: { id: context.deviceId }, select: { currentSessionId: true } })
    const previous = await db.floorSession.findFirst({ where: { workerId: context.actorId, ...(device?.currentSessionId ? { id: { not: device.currentSessionId } } : {}) }, select: { startedAt: true, endedAt: true, lastSeenAt: true }, orderBy: [{ startedAt: 'desc' }, { id: 'desc' }] })
    const since = newSince(previous, now)
    const notes = await db.handoverNote.findMany({ where: { lineId, takenBackAt: null, updatedAt: { gt: since }, NOT: { createdById: context.actorId } }, select: NOTE_SELECT, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], take: HANDOVER_LIMITS.listNotes })
    return { line: line ? { id: line.id, code: line.code, name: line.name } : null, since: toUtcIso(since), notes: notes.map(noteView) }
  })
}
