import { addDays } from '@nexus/factory-domain/people/employees/rules'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { siteDay } from '../../../core/zones'
import { leaderTeam } from '../../production/baskets/team'
import { floorOf, systemView } from '../../production/scans/access'
import { basketsOnTheirName } from './left-baskets'

/** Somebody who left longer ago is no news on the first page any more; their baskets stand in the list as every day. */
export const FREE_BASKETS_DAYS = 14

/** GET /people/floor/free-baskets (floor.lead at the device's site): the people who left the signed-in leader's team with baskets on their name. */
export async function freeBasketsOfMyTeam(caller: CommandCaller) {
  const context = floorOf(caller)
  const now = new Date()
  return systemView(caller).withClient(async (client) => {
    const tx = client as CommandTx
    const team = await leaderTeam(tx, context, now)
    if (!team) return { people: [] }
    const since = new Date(`${addDays(await siteDay(tx, context.siteId, now), -FREE_BASKETS_DAYS)}T00:00:00.000Z`)
    const left = await tx.teamMember.findMany({
      where: { teamId: team.id, until: { gte: since }, employee: { status: 'LEFT', addedByMistakeAt: null, endDate: { gte: since } } },
      orderBy: [{ until: 'desc' }, { id: 'desc' }],
      take: 50,
      select: { employeeId: true, employee: { select: { firstName: true, lastName: true, workers: { select: { id: true, siteId: true } } } } },
    })
    // Whoever changed teams before they left is told to the leader of the last one only.
    const last = new Map<string, string>()
    for (const row of await tx.teamMember.findMany({ where: { employeeId: { in: left.map((one) => one.employeeId) } }, orderBy: [{ since: 'desc' }, { id: 'desc' }], select: { employeeId: true, teamId: true } })) if (!last.has(row.employeeId)) last.set(row.employeeId, row.teamId)
    const mine = [...new Map(left.filter((row) => last.get(row.employeeId) === team.id).map((row) => [row.employeeId, row])).values()]
    const counts = await basketsOnTheirName(tx, mine.map((row) => row.employeeId), now)
    return {
      people: mine.flatMap((row) => {
        const baskets = counts.get(row.employeeId) ?? 0
        return baskets > 0 ? [{ workerId: row.employee.workers.find((worker) => worker.siteId === context.siteId)?.id ?? row.employeeId, name: `${row.employee.firstName} ${row.employee.lastName}`.trim(), baskets }] : []
      }),
    }
  })
}
