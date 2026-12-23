import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { CLIENT_SCAN_ID } from '@nexus/factory-domain/production/scans/rules'
import { DISPATCH_LIMITS } from '@nexus/factory-domain/production/dispatch/rules'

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
  /**
   * owr-s5-ov-c1 (BLOCKS.md C47): why the worker takes it anyway when THE person check of the step only WARNS (a missing skill at a WARN
   * site), as Give to… takes it (POST /production/dispatch/assignments `overrideReason`): kept on the assignment with who decided, and
   * in its audit row. The first take sends none; a warning answers 409 `refusal/OVERRIDE_REASON_NEEDED` and the phone asks the reason.
   * A hold (NOT_QUALIFIED) and an authorisation (NOT_AUTHORISED) are refused whatever the reason.
   */
  overrideReason: z.string().trim().min(1).max(DISPATCH_LIMITS.overrideReason).optional(),
})
export type HelpTakeBody = z.infer<typeof helpTakeBody>

const helpTakeAnswer = output({
  bundleId: id(),
  code: z.string(),
  /** The basket was given to this worker already (by the team leader, or an earlier take): nothing new was written. */
  already: z.boolean(),
})
export type HelpTakeAnswer = z.infer<typeof helpTakeAnswer>

/**
 * "Help this team today": the worker says once that they help the team of this basket today, and every basket of that team in their department
 * opens as their own until the day ends or they take it back (`stop`). One line in the log; no person is given anything.
 *
 *   POST /production/baskets/:bundleId/help-team   floor.work at the device's site, the take's own rules (./help-take.ts)
 *   POST /production/baskets/help-team/stop        takes it back
 */
const helpTeamBody = input({ clientEventId: z.string().regex(CLIENT_SCAN_ID, 'Expected 8 to 64 letters, digits, dots, colons, underscores or hyphens.') })
const helpTeamAnswer = output({ team: output({ id: id(), name: z.string() }).nullable() })
export const helpTeamContract = defineContract({ params: input({ bundleId: id() }), body: helpTeamBody, response: { 200: helpTeamAnswer } })
export const helpTeamStopContract = defineContract({ body: helpTeamBody, response: { 200: helpTeamAnswer } })

export const helpTakeContract = defineContract({
  params: input({ bundleId: id() }),
  body: helpTakeBody,
  response: { 201: helpTakeAnswer, 200: helpTakeAnswer },
})
