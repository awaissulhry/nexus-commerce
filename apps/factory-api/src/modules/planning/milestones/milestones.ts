import type { Prisma } from '@nexus/factory-db'
import type { WaitingTile } from '@nexus/factory-domain/planning/milestones/rules'
import { MILESTONE_FILTERS, MILESTONE_VALUES, type MilestoneFacts } from '@nexus/factory-domain/views/filters/lists/planning'
import { rowTest } from '@nexus/factory-domain/views/filters/spec'
import { actorOf } from '../../../core/context'
import type { CommandCaller } from '../../../core/command'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { serverClock } from '../../../core/time'
import { asksOf, filterWhere } from '../../../platform/list-filters/where'
import { officeContextOf } from '../access'
import { readWorld } from './world'
import { groupToday, testOnItsDay } from '../../../core/today'

/**
 * GET /planning/milestones (B-W2b-263; design planning.milestones sec:gates "Waiting on a gate", sec:calendar "Milestones by
 * date; switch to a list or one row per order"; planning.view): the open sales orders the caller plans for — of the company
 * asked (the screen's), one order (`orderId`, whatever its status), or those whose number, customer reference or customer matches `q` —
 * each with its gates (what may happen now, in words) and its milestones, and the tiles' counts of orders waiting on a gate. N33: a
 * milestone's owner, state and target are known once its order is worked out, so every open order is, then the bar and the tile leave
 * orders out, and only then the answer is cut.
 */
export async function readMilestones(caller: CommandCaller, query: { readonly companyId?: string | undefined; readonly orderId?: string | undefined; readonly q?: string | undefined; readonly f?: string | undefined; readonly tile?: WaitingTile | undefined }) {
  const context = officeContextOf(caller)
  const world = { actor: actorOf(context), actorId: context.actorId, now: serverClock.now() }
  const asks = asksOf(world.actor, MILESTONE_FILTERS, query.f)
  const where = filterWhere<typeof MILESTONE_FILTERS, Prisma.SalesOrderWhereInput>(MILESTONE_FILTERS, asks, {
    customer: ({ values }) => ({ partyId: { in: [...values] } }),
    order: ({ values }) => ({ id: { in: [...values] } }),
    milestone: null,
    owner: null,
    state: null,
    target: null,
  })
  const testOf = (day: BusinessDate) => rowTest<typeof MILESTONE_FILTERS, MilestoneFacts>(MILESTONE_FILTERS, asks, MILESTONE_VALUES, day)
  return caller.withClient(async (db) => {
    // Late, this week: on the clock of the company of each order.
    const days = await groupToday(db, world.now)
    const passes = asks.size === 0 ? undefined : testOnItsDay<MilestoneFacts>(days, testOf, (row) => row.order.companyId)
    return readWorld(db, world, { companyId: query.companyId ?? context.companyId, orderIds: query.orderId ? [query.orderId] : undefined, q: query.q, where, passes, tile: query.tile })
  })
}
