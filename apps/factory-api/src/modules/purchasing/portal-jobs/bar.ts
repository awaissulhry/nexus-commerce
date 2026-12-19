import type { Prisma } from '@nexus/factory-db'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { JOB_CHIPS, jobChipOf, jobStateOf, type JobChip, type JobState } from '@nexus/factory-domain/purchasing/portal-jobs/jobs'
import { SUBCONTRACT_ORDER_STATUSES, type SubcontractOrderStatus } from '@nexus/factory-domain/purchasing/subcontracting/rules'
import { PORTAL_JOBS_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal-supplier'
import { rowTest, type Ask, type DayAsk } from '@nexus/factory-domain/views/filters/spec'
import { asksOf, dayWhere, filterWhere } from '../../../platform/list-filters/where'

/**
 * N33 F3 — the filter bar of the workshop's jobs (GET /portal/jobs?f=). Every field of the bar is a question to the database, asked
 * BEFORE the list takes its newest jobs (`portalJobsWhere`): the state from the order's status and answer (`jobStateOf` read the other
 * way round), the day due back (the date agreed, else the one asked), the style by its id (the work orders of that style, read in the
 * system scope: ids only). The cards read are then kept by the exact test (`portalJobKeeps`), before the search and the chips' counts,
 * so the chips, "to accept", "late" and the chip the list opens with are said of the jobs the term keeps. The search (it reads the
 * masked style name) and the chips (from the kit, the reports and the operations) are made in code: the answer says when the read
 * was cut (`complete: false`), and the page says so. No fee, no amount (C2).
 */

/** What the term asks (400: a field the list does not have; 403: a field the person may not use). */
export const portalJobsAsks = (actor: Actor, term: string | undefined): ReadonlyMap<string, Ask> => asksOf(actor, PORTAL_JOBS_FILTERS, term)

/** The statuses of a job not done yet (`jobChipOf` is not DONE): only then is a past due-back day late. */
const OPEN_STATUSES: readonly SubcontractOrderStatus[] = SUBCONTRACT_ORDER_STATUSES.filter((status) => jobChipOf({ status, accepted: true, declined: false, kitLines: [], operations: [] }) !== 'DONE')
export const OPEN_JOB: Prisma.SubcontractOrderWhereInput = { status: { in: [...OPEN_STATUSES] }, declinedAt: null }

/** The jobs in one of these states, by the order's own columns: `jobStateOf` for every status, answered or not, declined or not. */
export function jobStatesWhere(states: readonly string[]): Prisma.SubcontractOrderWhereInput {
  const any: Prisma.SubcontractOrderWhereInput[] = []
  for (const accepted of [false, true])
    for (const declined of [false, true]) {
      const statuses = SUBCONTRACT_ORDER_STATUSES.filter((status) => states.includes(jobStateOf({ status, accepted, declined })))
      if (statuses.length > 0) any.push({ status: { in: statuses }, acceptedAt: accepted ? { not: null } : null, declinedAt: declined ? { not: null } : null })
    }
  return { OR: any }
}

/** The day due back as the card says it: the date the office agreed to, else the one it asked for. */
function dueBackWhere(ask: DayAsk, today: BusinessDate): Prisma.SubcontractOrderWhereInput {
  const day = (column: 'proposedDate' | 'expectedBackDate') =>
    dayWhere<Prisma.SubcontractOrderWhereInput>(ask, { today, column: (range) => (column === 'proposedDate' ? { proposedDate: range ?? null } : { expectedBackDate: range ?? null }), open: OPEN_JOB })
  return {
    OR: [
      { AND: [{ proposedDateDecision: 'ACCEPTED' }, day('proposedDate')] },
      // Not agreed: no answer yet (NULL) or REFUSED — `not` alone would leave out the NULLs.
      { AND: [{ OR: [{ proposedDateDecision: null }, { proposedDateDecision: { not: 'ACCEPTED' } }] }, day('expectedBackDate')] },
    ],
  }
}

/** The term as a where beside the list's own wall: it only narrows. `styleOrders`: the work orders of the styles asked (system scope). */
export const portalJobsWhere = (asks: ReadonlyMap<string, Ask>, today: BusinessDate, styleOrders: readonly string[]): { AND: Prisma.SubcontractOrderWhereInput[] } =>
  filterWhere<typeof PORTAL_JOBS_FILTERS, Prisma.SubcontractOrderWhereInput>(PORTAL_JOBS_FILTERS, asks, {
    state: (ask) => jobStatesWhere(ask.values),
    dueBack: (ask) => dueBackWhere(ask, today),
    product: () => ({ workOrderId: { in: [...styleOrders] } }),
  })

/** What the bar reads of a job card. */
export interface JobBarRow {
  readonly state: JobState
  readonly chip: JobChip
  /** The day the goods are due back (the date agreed, else the one asked). */
  readonly dueBack: BusinessDate | string | null
  /** The work order's style (its id: the choices name it as the card does). */
  readonly styleId: string | null
}

/** The test of a job card: true when it meets every ask. A job done is never late. */
export const portalJobKeeps = (asks: ReadonlyMap<string, Ask>, today: BusinessDate): ((row: JobBarRow) => boolean) =>
  rowTest(PORTAL_JOBS_FILTERS, asks, { state: (row) => row.state, dueBack: (row) => ({ day: row.dueBack, open: row.chip !== 'DONE' }), product: (row) => row.styleId }, today)

/** The chip the list opens with: the first with something to do, else every open job; under a term, else the first chip with a job. */
export function openingChipOf(counts: ReadonlyMap<JobChip, number>, filtered: boolean): JobChip {
  const todo = (['NEW', 'KIT', 'BACK', 'WORK'] as const).find((chip) => counts.get(chip)! > 0)
  return todo ?? (filtered ? JOB_CHIPS.find((chip) => counts.get(chip)! > 0) : undefined) ?? 'WORK'
}
