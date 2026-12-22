import { businessDate } from '@nexus/factory-domain/core/time'
import { lineOfWorker } from '@nexus/factory-domain/production/baskets/station-pick'
import type { FloorContext } from '../../../core/context'
import type { Reader } from '../scans/store'

/**
 * owr-s5-42: the line the signed-in worker works on now at the device's site — a running loan's line, else the line of their live
 * team there (factory-domain lineOfWorker); null: no employee record, no team, a team with no line, two lines on a move day. Read as
 * the system (People), as the team's home reads a team (team.ts leaderTeam).
 */
export async function workerLineOf(db: Reader, context: Pick<FloorContext, 'siteId' | 'actorId'>, now: Date): Promise<string | null> {
  const worker = await db.worker.findUnique({ where: { id: context.actorId }, select: { employeeId: true } })
  if (!worker?.employeeId) return null
  const loans = await db.lineLoan.findMany({ where: { employeeId: worker.employeeId, siteId: context.siteId, startsAt: { lte: now }, endsAt: { gt: now } }, select: { toLineId: true } })
  const site = await db.site.findUnique({ where: { id: context.siteId }, select: { timezone: true } })
  const day = new Date(`${businessDate(now, site?.timezone)}T00:00:00.000Z`)
  const teams = await db.teamMember.findMany({
    where: { employeeId: worker.employeeId, siteId: context.siteId, since: { lte: day }, OR: [{ until: null }, { until: { gte: day } }], team: { status: 'ACTIVE' } },
    select: { team: { select: { lineId: true } } },
  })
  return lineOfWorker({ loanLineIds: loans.map((loan) => loan.toLineId), teamLineIds: teams.map((row) => row.team.lineId) })
}
