import type { FactoryClient, Prisma } from '@nexus/factory-db'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { TEAMS_BOARD_FILTERS } from '@nexus/factory-domain/views/filters/lists/production'
import type { CommandTx } from '../../../core/command'
import { asksOf, choiceOf, dayWhere, filterWhere } from '../../../platform/list-filters/where'
import type { DeptStep } from './progress'

/**
 * N33 — the filter bar of Production › Teams (`f` of GET /production/teams/board): which of the orders the board already shows this reader
 * stay in their columns. It never adds an order (`keptOf` asks only about the ids it is given), and a team's own load and marks stay.
 */

type OrderWhere = Prisma.SalesOrderWhereInput

export interface TeamsBoardFilter {
  /** What an order's columns answer, for the read of "No team yet". */
  readonly where: OrderWhere
  /** Of these orders of the board, the ones the bar keeps. `bars`: each order's departments, as its card draws them. */
  readonly keptOf: (client: FactoryClient | CommandTx, orderIds: readonly string[], bars: ReadonlyMap<string, readonly DeptStep[]>) => Promise<ReadonlySet<string>>
}

/** The bar of this read (null: none). */
export function teamsBoardFilter(actor: Actor, f: string | undefined, today: BusinessDate): TeamsBoardFilter | null {
  const asks = asksOf(actor, TEAMS_BOARD_FILTERS, f)
  if (asks.size === 0) return null
  const departments = choiceOf(asks, 'department')
  const where = filterWhere<typeof TEAMS_BOARD_FILTERS, OrderWhere>(TEAMS_BOARD_FILTERS, asks, {
    customer: ({ values }) => ({ partyId: { in: [...values] } }),
    order: ({ values }) => ({ id: { in: [...values] } }),
    product: ({ values }) => ({ lines: { some: { takenOut: false, styleId: { in: [...values] } } } }),
    // "not started" on the card: no further than Confirmed.
    state: ({ values }) => (values.length > 1 ? {} : { status: values.includes('NOT_STARTED') ? 'CONFIRMED' : { not: 'CONFIRMED' } }),
    // Every order of the board is still here: a promise that has passed is late, as its card says.
    promised: (ask) => dayWhere<OrderWhere>(ask, { today, column: (promiseDate) => ({ promiseDate }) }),
    // An order of two teams stays in both columns: its card says "2 teams".
    team: ({ values }) => ({ orderTeams: { some: { endedAt: null, teamId: { in: [...values] } } } }),
    department: null,
  })
  return {
    where,
    keptOf: async (client, orderIds, bars) => {
      const rows = orderIds.length === 0 ? [] : await client.salesOrder.findMany({ where: { AND: [{ id: { in: [...orderIds] } }, where] }, select: { id: true } })
      return new Set(rows.flatMap(({ id }) => (!departments || bars.get(id)?.some((step) => step.state === 'NOW' && departments.includes(String(step.no))) ? [id] : [])))
    },
  }
}
