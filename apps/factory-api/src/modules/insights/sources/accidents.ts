import type { Prisma } from '@nexus/factory-db'
import { scopeWhere } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { accidentWords, inailDeadlineWords, inailMissingWords } from '@nexus/factory-domain/insights/words'
import { SAFETY_INCIDENTS_VIEW } from '@nexus/factory-domain/safety/incidents/permissions'
import { countdownOf, fatalDueAtOf } from '@nexus/factory-domain/safety/incidents/rules'
import { deadlineWords } from '../../safety/incidents/notices'
import { capped, SOURCE_LIMIT, type Source, type SourceInput } from './common'

/**
 * A person was hurt at work. Both rows say the place, the time and the accident's number: never who, never what was written of it, never the
 * kind of report (GDPR art. 9; who may read those reads them on the accident's own page).
 *
 *   ACCIDENT_REPORTED  an open accident that nobody of safety opened yet; then, opened by one of them (the first opening is the only one that
 *                      is kept), until somebody says how serious it is: the Owner who opens it first never hides it from the safety person
 *   INAIL_DEADLINE     the report to INAIL, one row for one accident, until it is sent or not needed: its hours, by the nearest one; and before
 *                      they can run what is missing for them: "lost days" without the days or without the person, or the medical certificate. A
 *                      fatal accident's 24 hours run from the accident, also while nobody wrote whose report it is. People from outside are not
 *                      counted. Another severity, a report, or closing the accident ends it
 */
const placed = (viewer: SourceInput['viewer']) => scopeWhere(viewer.actor, SAFETY_INCIDENTS_VIEW, { company: 'companyId', site: 'siteId' }) as Prisma.IncidentWhereInput

export const accidentsReported: Source = async ({ caller, viewer }) => {
  const { rows, complete } = capped(
    await caller.withClient((db) =>
      db.incident.findMany({
        where: { AND: [placed(viewer), { kind: 'INJURY', status: 'OPEN', OR: [{ seenAt: null }, { severity: null }] }] },
        orderBy: [{ reportedAt: 'asc' }, { id: 'asc' }],
        take: SOURCE_LIMIT + 1,
        // Never `what` or `place`: a person writes there what they like.
        select: { id: true, number: true, companyId: true, siteId: true, occurredAt: true, reportedAt: true, seenAt: true, site: { select: { name: true } }, area: { select: { name: true } }, station: { select: { name: true } } },
      }),
    ),
    SOURCE_LIMIT,
  )
  const candidates = rows.map((row): AttentionCandidate => {
    const state = row.seenAt === null ? 'NEW' : 'NOT_JUDGED'
    return {
      kind: 'ACCIDENT_REPORTED',
      state,
      severity: 'HIGH',
      record: { type: 'Incident', id: row.id, label: row.number },
      scope: { companyId: row.companyId, siteId: row.siteId, partyId: null },
      ...accidentWords({ seen: row.seenAt !== null, place: row.station?.name ?? row.area?.name ?? row.site.name, happenedAt: deadlineWords(row.occurredAt) }),
      due: null,
      since: row.reportedAt,
      condition: [state],
    }
  })
  return { kind: 'ACCIDENT_REPORTED', candidates, complete }
}

const ACCIDENT = { id: true, number: true, companyId: true, siteId: true, occurredAt: true, reportedAt: true } as const
type Accident = Prisma.IncidentGetPayload<{ select: typeof ACCIDENT }>

/** An injury somebody still works on, of this severity. */
const judged = (viewer: SourceInput['viewer'], severity: 'LOST_DAYS' | 'FATAL'): Prisma.IncidentWhereInput[] => [placed(viewer), { kind: 'INJURY', status: 'OPEN', severity }]
/** One from outside is reported by their own company. */
const HURT_HERE = { involvement: 'INJURED', employeeId: { not: null } } satisfies Prisma.IncidentPersonWhereInput
/** The days are answered by a report for them, also one that is not needed; and a report of a fatal accident that stands has none. */
const DAYS_SAID = { OR: [{ type: { not: 'FATAL' } }, { status: { not: 'NOT_NEEDED' } }] } satisfies Prisma.InailFilingWhereInput

export const inailDeadlines: Source = async ({ caller, viewer }) => {
  const take = SOURCE_LIMIT + 1
  const { due, waiting, fatal, noDays, nobody } = await caller.withClient(async (db) => {
    const filing = { select: { dueAt: true, createdAt: true, incident: { select: ACCIDENT } }, orderBy: [{ dueAt: 'asc' as const }, { id: 'asc' as const }], take }
    const accident = { select: ACCIDENT, orderBy: [{ occurredAt: 'asc' as const }, { id: 'asc' as const }], take }
    const open = { AND: [placed(viewer), { status: { not: 'CANCELLED' as const } }] }
    return {
      due: await db.inailFiling.findMany({ ...filing, where: { status: 'DUE', dueAt: { not: null }, incident: open } }),
      waiting: await db.inailFiling.findMany({ ...filing, where: { status: 'WAITING_CERTIFICATE', incident: open } }),
      // Fatal, or a life in danger, and no such report stands: of several hurt people somebody must say whose it is; or nobody is written down.
      fatal: await db.incident.findMany({ ...accident, where: { AND: [...judged(viewer, 'FATAL'), { inailFilings: { none: { type: 'FATAL', status: { not: 'NOT_NEEDED' } } } }, { OR: [{ people: { some: HURT_HERE } }, { people: { none: { involvement: 'INJURED' } } }] }] } }),
      noDays: await db.incident.findMany({ ...accident, where: { AND: [...judged(viewer, 'LOST_DAYS'), { people: { some: { ...HURT_HERE, inailFilings: { none: DAYS_SAID } } } }] } }),
      nobody: await db.incident.findMany({ ...accident, where: { AND: [...judged(viewer, 'LOST_DAYS'), { people: { none: { involvement: 'INJURED' } } }] } }),
    }
  })
  const rows = new Map<string, AttentionCandidate>()
  // One row for one accident: the first list that has it says what is most urgent.
  const add = (accident: Accident, row: Pick<AttentionCandidate, 'state' | 'severity' | 'sentence' | 'blocks' | 'due' | 'since' | 'condition'>) => {
    if (rows.has(accident.id)) return
    rows.set(accident.id, { kind: 'INAIL_DEADLINE', record: { type: 'Incident', id: accident.id, label: accident.number }, scope: { companyId: accident.companyId, siteId: accident.siteId, partyId: null }, ...row })
  }
  const running = (accident: Accident, dueAt: Date, since: Date, unwritten: boolean) => {
    const { late, under24h, minutesLeft } = countdownOf(dueAt, viewer.now)
    const state = late ? 'LATE' : 'DUE'
    add(accident, { state, severity: 'HIGH', ...inailDeadlineWords({ number: accident.number, dueAt: deadlineWords(dueAt), minutesLeft, fatal: unwritten }), due: businessDate(dueAt), since, condition: [state, under24h || late ? 'LAST_DAY' : 'TIME', ...(unwritten ? ['NOT_WRITTEN'] : [])] })
  }
  const missing = (accident: Accident, state: 'NO_DAYS' | 'NOBODY' | 'CERTIFICATE', since: Date) =>
    // Waiting for a doctor's paper is nobody's delay: it stands first, but not red.
    add(accident, { state, severity: state === 'CERTIFICATE' ? 'MEDIUM' : 'HIGH', ...inailMissingWords(state, accident.number), due: null, since, condition: [state] })
  for (const row of due) running(row.incident, row.dueAt!, row.createdAt, false)
  for (const row of fatal) running(row, fatalDueAtOf(row.occurredAt), row.reportedAt, true)
  for (const row of noDays) missing(row, 'NO_DAYS', row.reportedAt)
  for (const row of nobody) missing(row, 'NOBODY', row.reportedAt)
  for (const row of waiting) missing(row.incident, 'CERTIFICATE', row.createdAt)
  return { kind: 'INAIL_DEADLINE', candidates: [...rows.values()], complete: [due, waiting, fatal, noDays, nobody].every((list) => list.length < take) }
}
