import type { Actor } from '@nexus/factory-domain/core/permissions'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { PORTAL_PRODUCTION_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal'
import { rowTest, type Ask } from '@nexus/factory-domain/views/filters/spec'
import { asksOf } from '../../../platform/list-filters/where'

/**
 * N33 — the filter bar of My production (GET /portal/production?f=, /portal/production/board?f= and the list's file). Its rows are
 * made in code from the partner's own orders (./read.ts listRows), so the bar keeps them there, before the search and the chips: ONE
 * term for the List, the Board and the file, and a chip never counts an order the page does not show. The product choices come from
 * the same read (platform/list-filters/portal).
 */

/** What the bar reads of one row of My production. */
export interface ProductionBarRow {
  readonly stage: string | null
  readonly health: string | null
  readonly waitingOn: string
  /** WAITING_ON_US, ANSWERED (in its own order or another of its batch), NONE: no problem reported. */
  readonly problem: string
  readonly product: readonly string[]
  readonly promised: BusinessDate | null
  readonly ordered: BusinessDate | null
}

/** What the term asks (400: a field the list does not have; 403: a field the person may not use). */
export const productionAsks = (actor: Actor, term: string | undefined): ReadonlyMap<string, Ask> => asksOf(actor, PORTAL_PRODUCTION_FILTERS, term)

/** The problem field's value of a row's problem state. */
export const problemValueOf = (state: string | null | undefined): string => (state === undefined || state === null ? 'NONE' : state === 'WAITING_ON_US' ? 'WAITING_ON_US' : 'ANSWERED')

/** The test of a row: true when it meets every ask. Every order of My production is still to ship: a past promise is Late. */
export const productionKeeps = (asks: ReadonlyMap<string, Ask>, today: BusinessDate): ((row: ProductionBarRow) => boolean) =>
  rowTest(
    PORTAL_PRODUCTION_FILTERS,
    asks,
    {
      stage: (row) => row.stage,
      health: (row) => row.health,
      waitingOn: (row) => row.waitingOn,
      problem: (row) => row.problem,
      product: (row) => row.product,
      promised: (row) => row.promised,
      ordered: (row) => row.ordered,
    },
    today,
  )
