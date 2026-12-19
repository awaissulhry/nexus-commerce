import type { Actor } from '@nexus/factory-domain/core/permissions'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { JOB_CHIPS, type JobChip, type JobState } from '@nexus/factory-domain/purchasing/portal-jobs/jobs'
import { PORTAL_JOBS_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal-supplier'
import { rowTest, type Ask } from '@nexus/factory-domain/views/filters/spec'
import { asksOf } from '../../../platform/list-filters/where'

/**
 * N33 F3 — the filter bar of the workshop's jobs (GET /portal/jobs?f=). Every value of a job card is made in code (its state from the
 * kit, the reports and the notices; its due day; its style behind the work order, read in the system scope), so the bar keeps the cards
 * there, BEFORE the search's and the chips' counts: the chips, "to accept", "late" and the chip the list opens with are said of the jobs
 * the term keeps. The cards are the newest 300 of the workshop's jobs (the list says so when there are more). No fee, no amount (C2).
 */

/** What the term asks (400: a field the list does not have; 403: a field the person may not use). */
export const portalJobsAsks = (actor: Actor, term: string | undefined): ReadonlyMap<string, Ask> => asksOf(actor, PORTAL_JOBS_FILTERS, term)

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
