import type { Prisma } from '@nexus/factory-db'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { lateOf, mostFloorDays, type Late } from '@nexus/factory-domain/production/late'
import { OPEN_STATUSES as OPEN_WORK } from '@nexus/factory-domain/production/work-orders/machine'
import { OPEN_STATUSES, type SalesOrderStatus } from '@nexus/factory-domain/sales/orders/orders'
import { basketPlacesOf } from '../../production/baskets/board-store'
import type { Reader } from './store'
import { onItsDay, type GroupToday } from '../../../core/today'

/**
 * "Late" of an ORDER in Sales, by the one rule every page asks (factory-domain production/late): it is late until it has LEFT. The day the
 * customer was promised is over, or the floor said "will be late" of work that is not finished and the office has not answered. The lists,
 * their filter and their counts, the customers' counts, Today and the order's page all read it here, so a number opens the rows it counts.
 */

const asDay = (day: BusinessDate): Date => new Date(`${day}T00:00:00Z`)

/** What the floor says, by order: the most days of its open warnings. Read before a filter or a count, so that both ask the same orders. */
export type FloorSays = ReadonlyMap<string, number>

/** Of these orders, or of every order (few warnings stand at one time). A basket at Ready to ship is made: its warning says nothing any more. */
export async function floorSaysOf(db: Reader, orderIds?: readonly string[]): Promise<FloorSays> {
  const out = new Map<string, number>()
  if (orderIds?.length === 0) return out
  const ofOrders = { salesOrderLine: { is: { takenOut: false, ...(orderIds ? { orderId: { in: [...new Set(orderIds)] } } : {}) } } } satisfies Prisma.WorkOrderSizeWhereInput
  const works = await db.workOrder.findMany({
    where: { status: { in: [...OPEN_WORK] }, kind: { not: 'REPAIR' }, floorLateWarnings: { some: { state: 'OPEN' } }, sizes: { some: ofOrders } },
    select: { id: true, floorLateWarnings: { where: { state: 'OPEN' }, select: { bundleId: true, days: true } }, sizes: { where: ofOrders, select: { salesOrderLine: { select: { orderId: true } } } } },
  })
  if (works.length === 0) return out
  const bundles = await db.bundle.findMany({ where: { status: 'ACTIVE', workOrderId: { in: works.map((work) => work.id) }, workOrderSize: ofOrders }, select: { id: true, workOrderId: true, workOrderSize: { select: { salesOrderLine: { select: { orderId: true } } } } } })
  const places = await basketPlacesOf(db, bundles.map((bundle) => bundle.id))
  const says = new Map<string, number[]>()
  for (const work of works) {
    for (const orderId of new Set(work.sizes.flatMap((cell) => (cell.salesOrderLine ? [cell.salesOrderLine.orderId] : [])))) {
      const own = bundles.filter((bundle) => bundle.workOrderId === work.id && bundle.workOrderSize.salesOrderLine?.orderId === orderId)
      const atWork = new Set(own.filter((bundle) => (places.get(bundle.id)?.operationId ?? null) !== null).map((bundle) => bundle.id))
      // Every basket of this work order is made: nothing it warned of can still be late here.
      if (own.length > 0 && atWork.size === 0) continue
      for (const warning of work.floorLateWarnings) if (warning.bundleId === null || atWork.has(warning.bundleId)) says.set(orderId, [...(says.get(orderId) ?? []), warning.days])
    }
  }
  for (const [orderId, days] of says) out.set(orderId, mostFloorDays(days)!)
  return out
}

/** One order: late, and which of the two; null: not late, or it has left. `today` is the day of the order's company. */
export const orderLateOf = (order: { readonly id: string; readonly status: SalesOrderStatus; readonly promiseDate: BusinessDate | null }, today: BusinessDate, floor: FloorSays): Late | null =>
  lateOf({ finished: !OPEN_STATUSES.includes(order.status), promised: order.promiseDate, today, floorDays: floor.get(order.id) ?? null })

/** The same as a filter: the rows `orderLateOf` calls late, each on the day of its own company. */
export const lateWhere = (today: GroupToday, floor: FloorSays): Prisma.SalesOrderWhereInput => ({
  status: { in: [...OPEN_STATUSES] },
  OR: [onItsDay<Prisma.SalesOrderWhereInput>(today, (day) => ({ promiseDate: { lt: asDay(day) } })), { id: { in: [...floor.keys()] } }],
})
/** The floor's word alone, for a filter that asks the day itself. */
export const floorLateWhere = (floor: FloorSays): Prisma.SalesOrderWhereInput => ({ status: { in: [...OPEN_STATUSES] }, id: { in: [...floor.keys()] } })
