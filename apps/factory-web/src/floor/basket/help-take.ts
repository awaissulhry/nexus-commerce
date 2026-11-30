import { z } from 'zod'
import { newIdempotencyKey, type ApiClient } from '../../lib/api/client'
import { floorWrite, seg, type TaskOutcome } from '../tasks/shared/task-api'
import type { BasketRead } from './api'

/**
 * owr-s5-6 step 1 (F2; design R44 (a) "another team's basket opens with one button and a logged line"; P/floor.js floorBasket `other`,
 * P/teams.js helpTake) — "Help: take it" on the card of another team's basket: ONE call, online only (the take gives the basket to this
 * worker at its step: the server's `POST /production/baskets/:bundleId/help-take`, logged once). After it the basket page reads again
 * and the basket opens. Pure, apart from the call.
 */

const answerSchema = z.object({ bundleId: z.string(), code: z.string(), already: z.boolean() })
export type HelpTakeAnswer = z.infer<typeof answerSchema>

/** The take (online only; the client id is its key: a resend answers the first take). */
export function helpTakeBasket(api: ApiClient, bundleId: string): Promise<TaskOutcome<HelpTakeAnswer>> {
  const clientEventId = newIdempotencyKey()
  return floorWrite(api, 'POST', `/production/baskets/${seg(bundleId)}/help-take`, { body: { clientEventId }, schema: answerSchema, idempotencyKey: clientEventId })
}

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
