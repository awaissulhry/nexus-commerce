import type { FactoryClient } from '@nexus/factory-db'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { lateOf, mostFloorDays, promisedDayOf, type Late } from '@nexus/factory-domain/production/late'
import { OPEN_STATUSES } from '@nexus/factory-domain/production/work-orders/machine'
import type { CommandTx } from '../../../core/command'
import { dayOf } from '../../people/employees/access'
import { basketPlacesOf, LIVE_WORK } from '../baskets/board-store'

/**
 * Which of these orders are late for the people who make them (the Teams page, a team's own page, Today), by the one rule every page
 * asks (factory-domain production/late). The caller has checked who reads and passes orders the reader reaches.
 *
 *   the promised day   the order's promise; an order without one: the earliest due day of its open work orders
 *   finished           nothing is left to make: every basket stands at Ready to ship and no open work order still waits for its baskets
 *                      (an order nothing was made for yet is not finished). A team that has only some of the baskets is asked about those.
 *   the floor says     the open "will be late" of a basket that is not finished, or of a whole work order; the most days of several
 */

type Client = FactoryClient | CommandTx

export interface LateOrder {
  readonly id: string
  readonly status: string
  readonly promiseDate: Date | null
}

/** Late, or null. `bundleIds`: only these baskets of the order (a team's own share); left out or empty: the whole order. */
export type OrderLate = (orderId: string, bundleIds?: readonly string[]) => Late | null

/** An order that left or ended is never late. */
const ENDED: readonly string[] = ['SHIPPED', 'DELIVERED', 'CLOSED', 'CANCELLED']

/** `today`: the day it is asked on, or each order's own (orders of several plants in one answer). */
export async function orderLatesOf(db: Client, orders: readonly LateOrder[], today: BusinessDate | ((orderId: string) => BusinessDate)): Promise<OrderLate> {
  const todayFor = typeof today === 'string' ? () => today : today
  const open = new Map(orders.filter((order) => !ENDED.includes(order.status)).map((order) => [order.id, order]))
  if (open.size === 0) return () => null
  const ofOrders = { salesOrderLine: { is: { orderId: { in: [...open.keys()] }, takenOut: false } } }
  const works = await db.workOrder.findMany({
    where: { status: { not: 'CANCELLED' }, kind: { not: 'REPAIR' }, sizes: { some: ofOrders } },
    select: {
      id: true,
      status: true,
      dueDate: true,
      sizes: { where: ofOrders, select: { salesOrderLine: { select: { orderId: true } } } },
      floorLateWarnings: { where: { state: 'OPEN' }, select: { bundleId: true, days: true } },
    },
  })
  const worksOf = new Map<string, (typeof works)[number][]>()
  for (const work of works) {
    for (const orderId of new Set(work.sizes.flatMap((cell) => (cell.salesOrderLine ? [cell.salesOrderLine.orderId] : [])))) worksOf.set(orderId, [...(worksOf.get(orderId) ?? []), work])
  }
  const isOpen = (work: { readonly status: string }): boolean => (OPEN_STATUSES as readonly string[]).includes(work.status)
  const promisedOf = (order: LateOrder): BusinessDate | null => {
    const dues = (worksOf.get(order.id) ?? []).filter((work) => isOpen(work) && work.dueDate !== null).map((work) => dayOf(work.dueDate!)).sort()
    return promisedDayOf([order.promiseDate ? dayOf(order.promiseDate) : null], dues[0] ?? null)
  }

  // Only an order whose day is over, or that the floor spoke of, can be late: where the baskets of the others stand is not read.
  const asked = [...open.values()].filter((order) => (promisedOf(order) ?? todayFor(order.id)) < todayFor(order.id) || (worksOf.get(order.id) ?? []).some((work) => isOpen(work) && work.floorLateWarnings.length > 0))
  const bundles = asked.length === 0
    ? []
    : await db.bundle.findMany({
        where: { status: 'ACTIVE', workOrder: { status: { in: [...LIVE_WORK] }, kind: { not: 'REPAIR' } }, workOrderSize: { salesOrderLine: { is: { orderId: { in: asked.map((order) => order.id) }, takenOut: false } } } },
        select: { id: true, workOrderId: true, workOrderSize: { select: { salesOrderLine: { select: { orderId: true } } } } },
      })
  const places = await basketPlacesOf(db, bundles.map((bundle) => bundle.id))
  const askedIds = new Set(asked.map((order) => order.id))

  return (orderId, bundleIds = []) => {
    const order = open.get(orderId)
    if (!order || !askedIds.has(orderId)) return null
    const own = bundles.filter((bundle) => bundle.workOrderSize.salesOrderLine?.orderId === orderId)
    const atWork = own.filter((bundle) => (bundleIds.length === 0 || bundleIds.includes(bundle.id)) && (places.get(bundle.id)?.operationId ?? null) !== null)
    const work = worksOf.get(orderId) ?? []
    const withBaskets = new Set(own.map((bundle) => bundle.workOrderId))
    const waiting = bundleIds.length === 0 ? work.filter((row) => isOpen(row) && !withBaskets.has(row.id)) : []
    const finished = atWork.length === 0 && waiting.length === 0 && (bundleIds.length > 0 || work.length > 0)
    const going = new Set([...atWork.map((bundle) => bundle.workOrderId), ...waiting.map((row) => row.id)])
    const says = work
      .filter((row) => going.has(row.id))
      .flatMap((row) => row.floorLateWarnings.filter((warning) => warning.bundleId === null || atWork.some((bundle) => bundle.id === warning.bundleId)))
      .map((warning) => warning.days)
    return lateOf({ finished, promised: promisedOf(order), today: todayFor(orderId), floorDays: mostFloorDays(says) })
  }
}
