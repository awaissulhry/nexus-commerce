import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import { holds } from '@nexus/factory-domain/core/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf, type FloorContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { giveDays, givenToday } from '../dispatch/gives'
import { systemView } from '../scans/access'
import type { Reader } from '../scans/store'
import { scanSubjectFor } from '../settings/subject'
import { basketPlacesOf } from './board-store'
import { basketScopesOf } from './store'
import { leaderTeam } from './team'

const FLOOR_LEAD = 'floor.lead'

/**
 * Which orders for named people a team leader opens: those their own team has, or has a share of, today; one that no team has, every leader opens, or
 * nobody could hand it out. Another team's leader is asked as everybody is: named for it today, or not (quality/final/named-only.ts says the same of a
 * check and of a box). A site whose floor names nobody has nobody to name, so its leaders open all. A worker leads none.
 */
export async function leadsOf(caller: CommandCaller, floor: FloorContext): Promise<(teams: readonly { readonly teamId: string }[]) => boolean> {
  if (!holds(actorOf(floor), FLOOR_LEAD)) return () => false
  if ((await caller.withClient((db: Reader) => scanSubjectFor(db, floor.siteId))) !== 'WORKER') return () => true
  const team = await systemView(caller).withClient((db: Reader) => leaderTeam(db, floor, serverClock.now()))
  return (teams) => teams.length === 0 || (team !== null && teams.some((one) => one.teamId === team.id))
}

/**
 * A basket of a restricted order opens for the leader of its team and for the person given it by name today; refused in `words` to anyone else.
 * `alsoAt`: steps that count besides the one it stands at (who cut it is asked about it when it stands at the next one already).
 */
export async function assertNeedsToKnow(caller: CommandCaller, floor: FloorContext, basket: { readonly bundleId: string; readonly workOrderId: string }, words: string, alsoAt?: (db: Reader) => Promise<readonly string[]>): Promise<void> {
  if (holds(actorOf(floor), FLOOR_LEAD)) {
    const leads = await leadsOf(caller, floor)
    const teams = await systemView(caller).withClient(async (db: Reader) => {
      const bundle = await db.bundle.findUnique({ where: { id: basket.bundleId }, select: { id: true, workOrderSizeId: true } })
      return bundle ? ((await basketScopesOf(db, [bundle])).get(bundle.id)?.teams ?? []) : []
    })
    if (leads(teams)) return
  }
  const days = await giveDays(caller, floor.siteId, serverClock.now())
  const given = await caller.withClient(async (db: Reader) => {
    // S5 N25: given TODAY (dispatch/gives.ts), naming it or as the whole step it stands at: a give of another day opens nothing.
    const operationId = (await basketPlacesOf(db, [basket.bundleId])).get(basket.bundleId)?.operationId ?? null
    for (const at of [operationId, ...((await alsoAt?.(db)) ?? [])]) if (await givenToday(db, { siteId: floor.siteId, workerId: floor.actorId, ...basket, operationId: at, days })) return true
    return false
  })
  if (!given) throw new ForbiddenError(words)
}
