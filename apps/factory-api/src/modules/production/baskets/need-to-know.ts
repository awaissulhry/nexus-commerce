import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import { holds } from '@nexus/factory-domain/core/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf, type FloorContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { giveDays, givenToday } from '../dispatch/gives'
import type { Reader } from '../scans/store'
import { basketPlacesOf } from './board-store'

const FLOOR_LEAD = 'floor.lead'

/** A basket of a restricted order opens for the team leader and for the person given it by name today; refused in `words` to anyone else. */
export async function assertNeedsToKnow(caller: CommandCaller, floor: FloorContext, basket: { readonly bundleId: string; readonly workOrderId: string }, words: string): Promise<void> {
  if (holds(actorOf(floor), FLOOR_LEAD)) return
  const days = await giveDays(caller, floor.siteId, serverClock.now())
  const given = await caller.withClient(async (db: Reader) => {
    // S5 N25: given TODAY (dispatch/gives.ts), naming it or as the whole step it stands at: a give of another day opens nothing.
    const operationId = (await basketPlacesOf(db, [basket.bundleId])).get(basket.bundleId)?.operationId ?? null
    return givenToday(db, { siteId: floor.siteId, workerId: floor.actorId, ...basket, operationId, days })
  })
  if (!given) throw new ForbiddenError(words)
}
