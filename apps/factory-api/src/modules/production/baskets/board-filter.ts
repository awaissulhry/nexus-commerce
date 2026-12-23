import type { Prisma } from '@nexus/factory-db'
import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import { businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import { BASKET_BOARD_FILTERS, type BasketMark } from '@nexus/factory-domain/views/filters/lists/production'
import type { Ask } from '@nexus/factory-domain/views/filters/spec'
import { actorOf, type FloorContext, type OfficeContext } from '../../../core/context'
import { asksOf, choiceOf, dayWhere, filterWhere } from '../../../platform/list-filters/where'
import { ofCustomers } from '../bundles/tracked'
import type { BasketFact } from './board-store'

/**
 * N33 — the filter bar of Production › Baskets board (`f` of GET /production/baskets/board). It stands beside the reader's own wall and
 * only narrows. What a column says (the customer, the order, the product, the day) narrows the read itself, so the board's limit counts
 * the baskets that match; where a basket is, whose it is and what its card says are the card's own facts (board-store), kept as drawn.
 */

type Asks = ReadonlyMap<string, Ask>
const NONE: Asks = new Map()

/** What the bar asks. The floor has no filter bar (N33: "especially for the office"). */
export function boardAsks(context: OfficeContext | FloorContext, f: string | undefined): Asks {
  if (!f) return NONE
  if (context.audience !== 'office') throw new ForbiddenError()
  return asksOf(actorOf(context), BASKET_BOARD_FILTERS, f)
}

const boardWhere = (asks: Asks, today: BusinessDate): Prisma.BundleWhereInput =>
  filterWhere<typeof BASKET_BOARD_FILTERS, Prisma.BundleWhereInput>(BASKET_BOARD_FILTERS, asks, {
    customer: ({ values }) => ofCustomers(values),
    order: ({ values }) => ({ workOrderSize: { salesOrderLine: { is: { orderId: { in: [...values] } } } } }),
    product: ({ values }) => ({ workOrder: { is: { styleId: { in: [...values] } } } }),
    // Every basket of the board is of open work: a day that has passed is late.
    due: (ask) => dayWhere<Prisma.BundleWhereInput>(ask, { today, column: (dueDate) => ({ workOrder: { is: { dueDate } } }) }),
    department: null,
    team: null,
    state: null,
    mark: null,
  })

/** The same over plants in several zones: "late" and "today" are asked of each plant's baskets on its own clock. */
export function boardWhereAt(asks: Asks, now: Date, sites: readonly { readonly id: string; readonly timezone: string }[]): Prisma.BundleWhereInput {
  const byDay = new Map<BusinessDate, string[]>()
  for (const site of sites) { const day = businessDate(now, site.timezone); byDay.set(day, [...(byDay.get(day) ?? []), site.id]) }
  const [first, ...others] = [...byDay.keys()]
  if (first === undefined || others.length === 0 || !asks.has('due')) return boardWhere(asks, first ?? businessDate(now, undefined))
  return { OR: [...byDay].map(([day, siteIds]) => ({ AND: [{ siteId: { in: siteIds } }, boardWhere(asks, day)] })) }
}

export type FilteredFact = Pick<BasketFact, 'department' | 'teams' | 'ready' | 'state' | 'first' | 'problem' | 'lateBy'>

const MARKED: Readonly<Record<BasketMark, (fact: FilteredFact) => boolean>> = { FIRST: (fact) => fact.first, PROBLEM: (fact) => fact.problem !== null, LATE: (fact) => fact.lateBy !== null }

/** The bar's fields a basket's facts answer (null: none is asked). A basket with two teams is with both, as its card draws them. */
export function keepsBasket(asks: Asks): ((fact: FilteredFact) => boolean) | null {
  const [departments, teams, states, marks] = [choiceOf(asks, 'department'), choiceOf(asks, 'team'), choiceOf(asks, 'state'), choiceOf(asks, 'mark') as readonly BasketMark[] | undefined]
  if (!departments && !teams && !states && !marks) return null
  return (fact) =>
    (!departments || (fact.department !== null && departments.includes(fact.department.id))) &&
    (!teams || fact.teams.some((team) => teams.includes(team.id))) &&
    (!states || states.includes(fact.ready ? 'READY' : fact.state)) &&
    (!marks || marks.some((mark) => MARKED[mark](fact)))
}
