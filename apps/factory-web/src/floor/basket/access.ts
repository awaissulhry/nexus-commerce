import type { TaskProblem } from '../tasks/shared/task-api'
import type { BasketRead } from './api'
import type { RaiseOutcome } from './help/model'

/**
 * owr-s5-15 — "Ask the team leader" on a locked basket is ONE tap (design P/floor.js:53; P/core.js:388 ASKS_F `access` "Let me work on
 * this basket", hidden from the Ask window; P/core.js:659: the team leader's Answered gives the basket to the asker), without React, so
 * the tests hold it. Floor rule (the Owner, 11-26): taps before = the Ask window + the need + Send (3); after = 1.
 *
 *   the foot     of a RESTRICTED basket's lock: the yellow "Asked" chip while this person's ask waits (the read's `access.asked`, or
 *                the tap just made on this page); else the ONE big purple button, which sends the ask (the site's ASK_ACCESS type);
 *                a site with no such type (none, or the office switched it off): the button opens the Ask window as before
 *   one tap      today's raise (POST /production/calls/station with the type and the basket, online first; saved on the phone with
 *                no network): told, already told or saved = asked; no department picked = the pick's words; else the refusal
 *   opens        the page renews itself (page/renew.ts): the team leader's Answered gives the basket, and it opens for the asker
 */

export type LockFoot = 'asked' | 'oneTap' | 'window'

/** What the foot of a RESTRICTED basket's lock draws (another team's basket keeps "Help: take it": null). */
export function lockFootOf(read: Pick<BasketRead, 'restricted' | 'access'>, askedHere: boolean): LockFoot | null {
  if (read.restricted !== 'RESTRICTED') return null
  if (askedHere || read.access?.asked) return 'asked'
  return read.access?.typeId ? 'oneTap' : 'window'
}

/** The one tap's outcome as the page keeps it: asked (the chip), or the problem the lock says in words. */
export function accessOutcomeOf(outcome: RaiseOutcome, pickWords: string): { readonly asked: boolean; readonly problem: TaskProblem | null } {
  switch (outcome.kind) {
    case 'told':
    case 'already':
    case 'saved':
      return { asked: true, problem: null }
    case 'department':
      return { asked: false, problem: { kind: 'refused', code: 'NO_STATION', message: pickWords, fix: null } }
    case 'problem':
      return { asked: false, problem: outcome.problem }
  }
}
