import type { Prisma } from '@nexus/factory-db'
import { scopeWhere } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { accidentWords, inailDeadlineWords, inailMissingWords, type InailMissing } from '@nexus/factory-domain/insights/words'
import { SAFETY_INCIDENTS_VIEW } from '@nexus/factory-domain/safety/incidents/permissions'
import { countdownOf, fatalDueAtOf } from '@nexus/factory-domain/safety/incidents/rules'
import { deadlineWords } from '../../safety/incidents/notices'
import { HURT_FACTS, questionOfRow, runsUnwritten } from '../../safety/incidents/owed'
import { UNNAMED_HURT } from '../../safety/incidents/store'
import { capped, SOURCE_LIMIT, type Source, type SourceInput } from './common'

/**
 * A person was hurt at work. Both rows say the place, the time and the accident's number: never who, never what was written of it, never the
 * kind of report (GDPR art. 9; who may read those reads them on the accident's own page).
 *
 *   ACCIDENT_REPORTED  an open accident that nobody of safety opened yet; then, opened by one of them (the first opening is the only one that
 *                      is kept), until somebody says how serious it is: the Owner who opens it first never hides it from the safety person
 *   INAIL_DEADLINE     the report to INAIL, one row for one accident, until nothing is owed any more: its hours, by the nearest one; and before they
 *                      can run what is missing for them, asked of each hurt person (safety/incidents/owed.ts, the same as "Close"): who was hurt,
 *                      how many days they stay away, the medical certificate. A fatal accident's 24 hours run from the accident, also while nobody
 *                      wrote whose report it is; sent, the normal report is asked. People from outside are not counted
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
        select: { id: true, number: true, companyId: true, siteId: true, occurredAt: true, reportedAt: true, seenAt: true, site: { select: { name: true, timezone: true } }, area: { select: { name: true } }, station: { select: { name: true } } },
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
      ...accidentWords({ seen: row.seenAt !== null, place: row.station?.name ?? row.area?.name ?? row.site.name, happenedAt: deadlineWords(row.occurredAt, row.site.timezone) }),
      due: null,
      since: row.reportedAt,
      condition: [state],
    }
  })
  return { kind: 'ACCIDENT_REPORTED', candidates, complete }
}

const ACCIDENT = { id: true, number: true, companyId: true, siteId: true, occurredAt: true, reportedAt: true, site: { select: { timezone: true } } } as const
type Accident = Prisma.IncidentGetPayload<{ select: typeof ACCIDENT }>

export const inailDeadlines: Source = async ({ caller, viewer }) => {
  const take = SOURCE_LIMIT + 1
  const { filings, asked } = await caller.withClient(async (db) => ({
    // The nearest hour first; those that wait for the medical certificate have none and come last.
    filings: await db.inailFiling.findMany({
      where: { status: { in: ['DUE', 'WAITING_CERTIFICATE'] }, incident: { AND: [placed(viewer), { status: { not: 'CANCELLED' } }] } },
      orderBy: [{ dueAt: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
      take,
      select: { status: true, dueAt: true, createdAt: true, incident: { select: ACCIDENT } },
    }),
    // What "Close" asks too (safety/incidents/owed.ts and the names): of an accident with lost days, or a fatal one, that somebody still works
    // on, and of any other whose hurt person has no name yet.
    asked: await db.incident.findMany({
      where: { AND: [placed(viewer), { kind: 'INJURY', status: 'OPEN', OR: [{ severity: { in: ['LOST_DAYS', 'FATAL'] } }, { severity: { not: null }, people: { some: UNNAMED_HURT } }] }] },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      take,
      select: { ...ACCIDENT, kind: true, severity: true, people: HURT_FACTS, _count: { select: { people: { where: UNNAMED_HURT } } } },
    }),
  }))
  const rows = new Map<string, AttentionCandidate>()
  // One row for one accident: what is most urgent of it is said first.
  const add = (accident: Accident, row: Pick<AttentionCandidate, 'state' | 'severity' | 'sentence' | 'blocks' | 'due' | 'dueAt' | 'since' | 'condition'>) => {
    if (rows.has(accident.id)) return
    rows.set(accident.id, { kind: 'INAIL_DEADLINE', record: { type: 'Incident', id: accident.id, label: accident.number }, scope: { companyId: accident.companyId, siteId: accident.siteId, partyId: null }, ...row })
  }
  const running = (accident: Accident, dueAt: Date, since: Date, unwritten: boolean) => {
    const { late, under24h, minutesLeft } = countdownOf(dueAt, viewer.now)
    const state = late ? 'LATE' : 'DUE'
    add(accident, { state, severity: 'HIGH', ...inailDeadlineWords({ number: accident.number, dueAt: deadlineWords(dueAt, accident.site.timezone), minutesLeft, fatal: unwritten }), due: businessDate(dueAt, accident.site.timezone), dueAt, since, condition: [state, under24h || late ? 'LAST_DAY' : 'TIME', ...(unwritten ? ['NOT_WRITTEN'] : [])] })
  }
  const missing = (accident: Accident, state: InailMissing, since: Date) =>
    // Waiting for a doctor's paper is nobody's delay, and the normal report after a fatal accident's is a question to a specialist: not red.
    add(accident, { state, severity: state === 'CERTIFICATE' || state === 'NORMAL' || state === 'NOT_NAMED' ? 'MEDIUM' : 'HIGH', ...inailMissingWords(state, accident.number), due: null, since, condition: [state] })

  for (const row of filings) if (row.status === 'DUE' && row.dueAt) running(row.incident, row.dueAt, row.createdAt, false)
  const waits = new Set(filings.filter((row) => row.status === 'WAITING_CERTIFICATE').map((row) => row.incident.id))
  for (const row of asked) {
    const question = questionOfRow(row)
    if (runsUnwritten({ question, fatal: row.severity === 'FATAL' })) running(row, fatalDueAtOf(row.occurredAt), row.reportedAt, true)
    // Two people, two answers: neither hides the other.
    else if (question === 'DAYS') missing(row, waits.has(row.id) ? 'CERTIFICATE_AND_DAYS' : 'NO_DAYS', row.reportedAt)
    else if (question === 'NOBODY') missing(row, 'NOBODY', row.reportedAt)
    else if (question === 'NORMAL' && !waits.has(row.id)) missing(row, 'NORMAL', row.reportedAt)
  }
  for (const row of filings) if (row.status === 'WAITING_CERTIFICATE') missing(row.incident, 'CERTIFICATE', row.createdAt)
  for (const row of asked) if (row._count.people > 0) missing(row, 'NOT_NAMED', row.reportedAt)
  return { kind: 'INAIL_DEADLINE', candidates: [...rows.values()], complete: filings.length < take && asked.length < take }
}
