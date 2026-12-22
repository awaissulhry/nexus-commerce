import type { Prisma } from '@nexus/factory-db'
import { scopeWhere } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import type { AttentionCandidate } from '@nexus/factory-domain/insights/attention'
import { accidentWords, inailDeadlineWords } from '@nexus/factory-domain/insights/words'
import { SAFETY_INCIDENTS_VIEW } from '@nexus/factory-domain/safety/incidents/permissions'
import { countdownOf } from '@nexus/factory-domain/safety/incidents/rules'
import { deadlineWords } from '../../safety/incidents/notices'
import { capped, SOURCE_LIMIT, type Source, type SourceInput } from './common'

/**
 * A person was hurt at work. Both rows say the place, the time and the accident's number: never who, never what was written of it, never the
 * kind of report (GDPR art. 9; who may read those reads them on the accident's own page).
 *
 *   ACCIDENT_REPORTED  an open accident that nobody of safety opened yet; then, opened by one of them (the first opening is the only one that
 *                      is kept), until somebody says how serious it is: the Owner who opens it first never hides it from the safety person
 *   INAIL_DEADLINE     a report to INAIL whose hours run, one row for one accident, by its nearest hour; gone when it is sent or not needed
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

export const inailDeadlines: Source = async ({ caller, viewer }) => {
  const { rows, complete } = capped(
    await caller.withClient((db) =>
      db.inailFiling.findMany({
        where: { status: 'DUE', dueAt: { not: null }, incident: { AND: [placed(viewer), { status: { not: 'CANCELLED' } }] } },
        orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
        take: SOURCE_LIMIT + 1,
        select: { dueAt: true, createdAt: true, incident: { select: { id: true, number: true, companyId: true, siteId: true } } },
      }),
    ),
    SOURCE_LIMIT,
  )
  const now = viewer.now
  const nearest = new Map<string, (typeof rows)[number]>()
  for (const row of rows) if (!nearest.has(row.incident.id)) nearest.set(row.incident.id, row)
  const candidates = [...nearest.values()].map(({ dueAt, createdAt, incident }): AttentionCandidate => {
    const { late, under24h, minutesLeft } = countdownOf(dueAt!, now)
    const state = late ? 'LATE' : 'DUE'
    return {
      kind: 'INAIL_DEADLINE',
      state,
      severity: 'HIGH',
      record: { type: 'Incident', id: incident.id, label: incident.number },
      scope: { companyId: incident.companyId, siteId: incident.siteId, partyId: null },
      ...inailDeadlineWords({ number: incident.number, dueAt: deadlineWords(dueAt!), minutesLeft }),
      due: businessDate(dueAt!),
      since: createdAt,
      // A row somebody put aside comes back when its last day begins, and when it is late.
      condition: [state, under24h || late ? 'LAST_DAY' : 'TIME'],
    }
  })
  return { kind: 'INAIL_DEADLINE', candidates, complete }
}
