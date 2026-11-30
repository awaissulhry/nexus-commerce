import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { CLIENT_SCAN_ID } from '@nexus/factory-domain/production/scans/rules'

/**
 * owr-s5-6 step 1 (F2; design R44 (a) "another team's basket opens with one button and a logged line"; P/floor.js floorBasket `other`,
 * P/teams.js helpTake) — "Help: take it": a worker takes a basket of ANOTHER team that stands in their own department.
 *
 *   POST /production/baskets/:bundleId/help-take   floor.work at the device's site; ONE command keyed `<device>.<clientEventId>`
 *
 * The take gives the worker the basket the way "given by name" does today (a DispatchAssignment naming the worker and the basket at
 * its step: the basket read's `given` fact), so the basket opens for them; the row's note is HELP_TAKE_NOTE, and the basket's history
 * reads it as "Helped another team". No price, no customer name, no person id in the answer.
 */

/** The note a help-take's assignment carries: the basket's history line ("Helped another team") is read from it. */
export const HELP_TAKE_NOTE = 'Helped another team'

/** The audit action of a help-take (the assignment's row and the order's log line). */
export const HELP_TAKE_ACTION = 'production.baskets.helpTake'

export const helpTakeBody = input({
  /** The phone's id for the act (A1 §3.8): one take, once. */
  clientEventId: z.string().regex(CLIENT_SCAN_ID, 'Expected 8 to 64 letters, digits, dots, colons, underscores or hyphens.'),
  occurredAt: instant().optional(),
})
export type HelpTakeBody = z.infer<typeof helpTakeBody>

const helpTakeAnswer = output({
  bundleId: id(),
  code: z.string(),
  /** The basket was given to this worker already (by the team leader, or an earlier take): nothing new was written. */
  already: z.boolean(),
})
export type HelpTakeAnswer = z.infer<typeof helpTakeAnswer>

export const helpTakeContract = defineContract({
  params: input({ bundleId: id() }),
  body: helpTakeBody,
  response: { 201: helpTakeAnswer, 200: helpTakeAnswer },
})
