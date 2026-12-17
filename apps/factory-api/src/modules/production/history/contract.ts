import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { BASKET_TRACK_ACTS } from '@nexus/factory-domain/production/history/track'
import { filterTerm } from '@nexus/factory-domain/views/filters/term'

/**
 * Production › Who had what (S5 N26; session-5 plan.md § 2 N26): GET /production/history — the history of who had which basket,
 * newest first, in the caller's walls (read.ts). The terms (every one optional, all of them together):
 *
 *   q           an order number, a basket code, a person's name (a worker only where the site names them), a part of one
 *   order, basket, workOrder, customer, department (where it was or went), team, site   one id each
 *   person      a worker, an employee or an office user: a worker's or employee's only at a site that names workers (else 403)
 *   act         one act or several, comma between (GIVEN,TAKEN_BACK)
 *   from, to    the moment it happened: from (included) to (left out)
 *   f           the page's filter bar (N33, views/filters/lists/production HISTORY_FILTERS): customer, order, department, team, person,
 *               act, date, basket; beside the terms above
 *   before      the page: the last row of the page before; limit 1 to 200, 50 by default
 */

export const HISTORY_ACTS_TERM = new RegExp(`^(${BASKET_TRACK_ACTS.join('|')})(,(${BASKET_TRACK_ACTS.join('|')}))*$`)

export const historyQuery = {
  q: z.string().trim().min(1).max(100).optional(),
  order: id().optional(),
  basket: id().optional(),
  workOrder: id().optional(),
  customer: id().optional(),
  department: id().optional(),
  team: id().optional(),
  person: id().optional(),
  act: z.string().regex(HISTORY_ACTS_TERM).optional(),
  site: id().optional(),
  from: instant().optional(),
  to: instant().optional(),
  f: filterTerm(),
}

/**
 * Who a row names: an office user (always named), a worker (named only where the site names workers AND its PERFORMANCE gate is open;
 * else `hidden`: a person is on it, never who), a floor device where the site names no worker (FLOOR: the device's name), the
 * system, or a rule (a team given by a structure or a re-plan).
 */
export const historyPerson = output({
  kind: z.enum(['OFFICE', 'WORKER', 'FLOOR', 'SYSTEM', 'RULE']),
  id: id().nullable(),
  name: z.string().nullable(),
  hidden: z.boolean(),
})
export type HistoryPerson = z.infer<typeof historyPerson>

const named = output({ id: id(), name: z.string().nullable() })

export const historyRow = output({
  id: id(),
  at: instant(),
  deviceTime: instant().nullable(),
  act: z.enum(BASKET_TRACK_ACTS),
  /** The rows of one tap share it. */
  groupId: id(),
  companyId: id(),
  siteId: id(),
  /** null: not one basket (a team act: the whole order; a give of the whole step). */
  basket: output({ id: id(), code: z.string().nullable() }).nullable(),
  workOrder: output({ id: id(), number: z.string().nullable() }).nullable(),
  order: output({ id: id(), number: z.string().nullable() }).nullable(),
  customer: output({ id: id(), code: z.string().nullable(), name: z.string().nullable() }).nullable(),
  step: named.nullable(),
  department: output({ id: id(), name: z.string().nullable(), shortName: z.string().nullable() }).nullable(),
  toStep: named.nullable(),
  toDepartment: output({ id: id(), name: z.string().nullable(), shortName: z.string().nullable() }).nullable(),
  team: named.nullable(),
  to: historyPerson.nullable(),
  from: historyPerson.nullable(),
  by: historyPerson,
  /** The floor device it was done on (a phone is a HANDHELD); null: the office, the system or a rule. */
  byDevice: z.enum(['TABLET', 'HANDHELD', 'PC']).nullable(),
  reason: z.string().nullable(),
  /** The row this one ends (a take back's give), when the history has it. */
  endsId: id().nullable(),
  /** How long it was held: a holding row from its moment to the row that ended it (null: still held); an ending row from the row it ends. */
  held: output({ from: instant(), to: instant().nullable() }).nullable(),
  /** The row names a worker the site's rules keep back (to, from or by). */
  workerHidden: z.boolean(),
})
export type HistoryRowView = z.infer<typeof historyRow>

export const historyContract = defineContract({
  querystring: input({ ...historyQuery, before: id().optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }),
  response: {
    200: output({
      rows: z.array(historyRow),
      nextBefore: id().nullable(),
      /** The search found more orders or people than it reaches: only the newest are in; a longer search finds the rest. */
      searchCut: z.boolean(),
    }),
  },
})
