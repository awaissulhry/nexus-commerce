import type { FloorContext } from '../../../core/context'
import type { Reader } from '../scans/store'

/**
 * "Help this team today" (./help-take-contract.ts). It is said on the worker's floor session with the day (FloorSession.helpTeamId, helpDay): their
 * newest word of the day counts, on every device; tomorrow it is over by itself. The basket read, the home list and the person's own take ask
 * `helpedTeamOf`: a basket of that team is then as one of the own team. A basket of a restricted order stays with the people it was given to.
 */
export async function helpedTeamOf(db: Reader, context: Pick<FloorContext, 'siteId' | 'actorId'>, day: string): Promise<string | null> {
  const said = await db.floorSession.findFirst({ where: { siteId: context.siteId, workerId: context.actorId, helpDay: new Date(`${day}T00:00:00.000Z`) }, orderBy: [{ helpSaidAt: 'desc' }, { id: 'desc' }], select: { helpTeamId: true } })
  return said?.helpTeamId ?? null
}

/** Is this basket's team the reader's own today: their team, or the one they help? (null team: every team's.) */
export const isOwnTeam = (team: string | null, reader: { readonly workerTeam: string | null; readonly helpTeam: string | null }): boolean =>
  team === null || reader.workerTeam === null || team === reader.workerTeam || team === reader.helpTeam
