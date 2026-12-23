import { z } from 'zod'
import { newIdempotencyKey, type ApiClient } from '../../lib/api/client'
import { floorWrite, seg, type TaskOutcome, type TaskProblem } from '../tasks/shared/task-api'
import type { BasketRead } from './api'

/**
 * owr-s5-6 step 1 (F2; design R44 (a) "another team's basket opens with one button and a logged line"; P/floor.js floorBasket `other`,
 * P/teams.js helpTake) — "Help: take it" on the card of another team's basket: ONE call, online only (the take gives the basket to this
 * worker at its step: the server's `POST /production/baskets/:bundleId/help-take`, logged once). After it the basket page reads again
 * and the basket opens. Pure, apart from the call.
 */

const answerSchema = z.object({ bundleId: z.string(), code: z.string(), already: z.boolean() })
export type HelpTakeAnswer = z.infer<typeof answerSchema>

/**
 * The take (online only; the client id is its key: a resend answers the first take). owr-s5-ov-c1 (BLOCKS.md C47): `overrideReason`, the
 * worker's words when the first take answered that a skill WARNING needs them (takeNeedsReason), as Give to… sends its reason.
 */
export function helpTakeBasket(api: ApiClient, bundleId: string, overrideReason?: string): Promise<TaskOutcome<HelpTakeAnswer>> {
  const clientEventId = newIdempotencyKey()
  const reason = overrideReason?.trim()
  return floorWrite(api, 'POST', `/production/baskets/${seg(bundleId)}/help-take`, { body: { clientEventId, ...(reason ? { overrideReason: reason } : {}) }, schema: answerSchema, idempotencyKey: clientEventId })
}

/** "Help this team today": every basket of this basket's team in the own department opens as one's own until tonight; `stop` takes it back. */
const teamAnswerSchema = z.object({ team: z.object({ id: z.string(), name: z.string() }).nullable() })
export function helpTeamToday(api: ApiClient, bundleId: string): Promise<TaskOutcome<z.infer<typeof teamAnswerSchema>>> {
  const clientEventId = newIdempotencyKey()
  return floorWrite(api, 'POST', `/production/baskets/${seg(bundleId)}/help-team`, { body: { clientEventId }, schema: teamAnswerSchema, idempotencyKey: clientEventId })
}
export function stopHelpingTeam(api: ApiClient): Promise<TaskOutcome<z.infer<typeof teamAnswerSchema>>> {
  const clientEventId = newIdempotencyKey()
  return floorWrite(api, 'POST', '/production/baskets/help-team/stop', { body: { clientEventId }, schema: teamAnswerSchema, idempotencyKey: clientEventId })
}

/**
 * owr-s5-ov-c1 (C47): the take's answer says the step's person check only WARNS (a missing skill at a WARN site: 409
 * `refusal/OVERRIDE_REASON_NEEDED`) — the Help: take it window opens and asks why, then sends the take again with the reason. A hold
 * (NOT_QUALIFIED) or an authorisation (NOT_AUTHORISED) stays a refusal in the floor's words.
 */
export const takeNeedsReason = (problem: TaskProblem): boolean => problem.kind === 'refused' && problem.code === 'OVERRIDE_REASON_NEEDED'

/** Why "Help: take it" cannot go now: busy with a tap, no network, or no department picked on this phone; null: it can. */
export type HelpTakeHeld = 'busy' | 'offline' | 'noDepartment' | null

export function helpTakeHeld(input: { readonly busy: boolean; readonly online: boolean; readonly departmentId: string | null }): HelpTakeHeld {
  if (input.busy) return 'busy'
  if (!input.online) return 'offline'
  if (!input.departmentId) return 'noDepartment'
  return null
}

/** The card of another team's basket shows ONE take button (a restricted basket keeps "Ask the team leader"). */
export const takesToHelp = (read: Pick<BasketRead, 'restricted' | 'basket'>): boolean => read.restricted === 'OTHER_TEAM' && read.basket !== null
