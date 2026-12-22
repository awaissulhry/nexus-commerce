import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import type { PlacedBasket } from '@nexus/factory-domain/production/dispatch/hand'
import type { CommandCaller } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { basketPlacesOf, ofSalesOrder, ofTeamOrders, onlyTeamBaskets } from '../baskets/board-store'
import { leaderTeam } from '../baskets/team'
import { NO_TEAM_ON_THE_FLOOR } from '../order-teams/no-team'
import { systemView } from '../scans/access'
import type { Reader } from '../scans/store'
import type { DispatchContext } from './access'
import type { Reader as DispatchReader } from './store'
import { bundleFlows } from './world'

/**
 * S5 N25 (G6) — the baskets of a whole order a hand act reaches (give the order, take it back): the ACTIVE baskets of the order at the
 * site whose work order is dispatched (RELEASED, IN_PROGRESS, ON_HOLD), each with the step it stands at (baskets/board-store
 * basketPlacesOf). On the floor: only the baskets of the team the caller leads today (board-store onlyTeamBaskets: the order's open
 * team rows, the basket read's one rule), or every basket at the site of an order no team has (as "My team" lists it); in the office: the named team's, or every basket of the order at the site.
 *
 * Read in the tenant's system view AFTER the act's checks (the right at the site, the customer's wall): the floor role reads no order
 * line and no OrderTeam. An unknown order answers as not found.
 *
 *   mixed   the work orders that also carry ACTIVE baskets of ANOTHER order: a give of their whole step is not this order's alone
 *   noTeam  on the floor: the caller leads no team at the site today (so no basket is reached: the act says that, not "nothing left")
 *   doneHere  per basket: it was reported at the step it stands at already (sent back there, or a move taken back), so a give of that
 *           step refuses it (./assignments.ts BUNDLE_NOT_OPEN): the order's give leaves it out rather than refusing the whole order
 */

const DISPATCHED = ['RELEASED', 'IN_PROGRESS', 'ON_HOLD'] as const

export interface OrderBasket extends PlacedBasket {
  readonly doneHere: boolean
}

export interface OrderBaskets {
  readonly baskets: readonly OrderBasket[]
  readonly mixed: ReadonlySet<string>
  readonly noTeam: boolean
}

export async function orderBaskets(caller: CommandCaller, context: DispatchContext, input: { readonly salesOrderId: string; readonly siteId: string; readonly teamId?: string | undefined }): Promise<OrderBaskets> {
  if (!isUuid(input.salesOrderId)) throw new NotFoundError('Order not found.')
  return systemView(caller).withClient(async (db: Reader) => {
    const order = await db.salesOrder.findUnique({ where: { id: input.salesOrderId }, select: { id: true } })
    if (!order) throw new NotFoundError('Order not found.')
    const open = { siteId: input.siteId, status: 'ACTIVE' as const, workOrder: { is: { status: { in: [...DISPATCHED] } } } }
    const teamId = context.audience === 'floor' ? ((await leaderTeam(db, context, serverClock.now()))?.id ?? null) : (input.teamId ?? null)
    let bundles: { readonly id: string; readonly workOrderId: string }[]
    const nobodys = context.audience === 'floor' && teamId !== null && (await db.salesOrder.count({ where: { id: input.salesOrderId, ...NO_TEAM_ON_THE_FLOOR } })) > 0
    if ((context.audience === 'floor' || teamId) && !nobodys) {
      const rows = teamId ? await db.orderTeam.findMany({ where: { teamId, salesOrderId: input.salesOrderId, endedAt: null }, select: { salesOrderId: true, bundleIds: true } }) : []
      const reached = rows.length === 0 ? [] : await db.bundle.findMany({ where: { AND: [open, ofTeamOrders(rows)] }, select: { id: true, workOrderId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
      const facts = reached.map((bundle) => ({ ...bundle, bundleId: bundle.id, salesOrderId: input.salesOrderId }))
      bundles = teamId ? await onlyTeamBaskets(db, teamId, rows, facts) : []
    } else {
      bundles = await db.bundle.findMany({ where: { AND: [open, ofSalesOrder(input.salesOrderId)] }, select: { id: true, workOrderId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
    }
    const places = await basketPlacesOf(db, bundles.map((bundle) => bundle.id))
    const workOrderIds = [...new Set(bundles.map((bundle) => bundle.workOrderId))]
    const flows = await bundleFlows(db as unknown as DispatchReader, workOrderIds)
    const all = workOrderIds.length === 0 ? [] : await db.bundle.findMany({ where: { workOrderId: { in: workOrderIds }, status: 'ACTIVE', NOT: ofSalesOrder(input.salesOrderId) }, select: { workOrderId: true } })
    return {
      baskets: bundles.map((bundle) => {
        const operationId = places.get(bundle.id)?.operationId ?? null
        return { bundleId: bundle.id, workOrderId: bundle.workOrderId, operationId, doneHere: operationId !== null && flows.reported(bundle.id, operationId) }
      }),
      mixed: new Set(all.map((bundle) => bundle.workOrderId)),
      noTeam: context.audience === 'floor' && teamId === null,
    }
  })
}
