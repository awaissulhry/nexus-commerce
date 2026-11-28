import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { TEAM_ASK_CODES, teamAskKindOf, type TeamAskKind } from '@nexus/factory-domain/production/baskets/team-day'
import { OPEN_CALL_STATUSES } from '@nexus/factory-domain/production/calls/rules'
import type { Reader } from '../scans/store'

/**
 * The readers of the team leader's Team card writes (owb- order workflow, S5 LM round, owb-fl-lm4; factory-domain
 * production/baskets/team-day). No import of the team read (./team.ts imports these), so S3's Teams board can call them too:
 *
 *   missingTodayOf(db, teamIds, day)   the leader's "People missing today" of each team for that business day (only the teams
 *                                      whose leader set it; a team missing from the map shows its counted number)
 *   openTeamAskOf(db, teamId)          the team's open "Ask the office for help" (its kind and when), or null
 *
 * Pass the reader's own client (the office's, or a system view after the floor's checks): the rows are the tenant's, scoped by
 * row-level security; the caller keeps to the teams it may see.
 */

/** The leader's number of missing people per team for `day` ('YYYY-MM-DD', the site's business day). */
export async function missingTodayOf(db: Reader, teamIds: readonly string[], day: BusinessDate | string): Promise<Map<string, number>> {
  const wanted = [...new Set(teamIds)]
  if (wanted.length === 0) return new Map()
  const rows = await db.teamDayMissing.findMany({ where: { teamId: { in: wanted }, day: new Date(`${day}T00:00:00.000Z`) }, select: { teamId: true, missing: true } })
  return new Map(rows.map((row) => [row.teamId, row.missing]))
}

/** The team's open ask to the office (the oldest, if two ever stand), or null. */
export async function openTeamAskOf(db: Reader, teamId: string): Promise<{ readonly kind: TeamAskKind; readonly at: Date; readonly callId: string } | null> {
  const call = await db.helpCall.findFirst({
    where: { teamId, status: { in: [...OPEN_CALL_STATUSES] }, type: { code: { in: [...TEAM_ASK_CODES] } } },
    orderBy: [{ sentAt: 'asc' }, { id: 'asc' }],
    select: { id: true, sentAt: true, type: { select: { code: true } } },
  })
  const kind = call ? teamAskKindOf(call.type.code) : null
  return call && kind ? { kind, at: call.sentAt, callId: call.id } : null
}
