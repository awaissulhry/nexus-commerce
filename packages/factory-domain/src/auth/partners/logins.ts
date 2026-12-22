import { accessEndsSoon } from './rules'

/**
 * Where a portal login stands, as ONE state in words, and what the office does next with it. Pure: the list of logins (the API), its page
 * and one organisation's card read the same rule.
 *
 *   ASKS         the person cannot sign in and asked for a new link
 *   LINK_WAITS   a link waits for its one use (the first visit, or a new password)
 *   NO_LINK      never came in, and the link ended or was stopped
 *   SIGNS_IN     comes in
 *   ENDS_SOON    comes in, and the last day is near
 *   ENDED        the last day has passed
 *   PAUSED       the office (or their own admin) closed the login; it comes back with the same rights
 * A login that was taken away after it was used is no login any more: it stands in no list (null).
 */

export const LOGIN_STATES = ['ASKS', 'LINK_WAITS', 'NO_LINK', 'ENDED', 'ENDS_SOON', 'SIGNS_IN', 'PAUSED'] as const
export type LoginState = (typeof LOGIN_STATES)[number]

export interface LoginFacts {
  readonly status: 'INVITED' | 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED'
  readonly everCameIn: boolean
  readonly linkOpen: boolean
  readonly asks: boolean
  readonly accessUntil: Date | null
}

export function loginState(facts: LoginFacts, now: Date): LoginState | null {
  if (facts.status === 'DEACTIVATED') return facts.everCameIn ? null : 'NO_LINK'
  if (facts.status === 'SUSPENDED') return 'PAUSED'
  if (facts.status === 'ACTIVE' && facts.accessUntil !== null && facts.accessUntil.getTime() <= now.getTime()) return 'ENDED'
  if (facts.asks) return 'ASKS'
  if (facts.linkOpen) return 'LINK_WAITS'
  if (facts.status === 'INVITED') return 'NO_LINK'
  return accessEndsSoon(facts.accessUntil, now) ? 'ENDS_SOON' : 'SIGNS_IN'
}

/** Which link the office can give: the invitation's own (never came in), one for a new password (a customer's person), or a sign-in of 15 minutes. */
export type LinkWay = 'INVITATION' | 'PASSWORD' | 'SIGN_IN'

/** The link for this person now; null: none (paused, ended, or mail works and they get their own code by e-mail). */
export function linkWay(person: { readonly status: LoginFacts['status']; readonly everCameIn: boolean; readonly kind: string | null; readonly state: LoginState }, mailReady: boolean): LinkWay | null {
  if (person.status === 'INVITED' || (person.status === 'DEACTIVATED' && !person.everCameIn)) return 'INVITATION'
  if (person.status !== 'ACTIVE' || person.state === 'ENDED' || mailReady) return null
  return person.kind === 'CUSTOMER' ? 'PASSWORD' : 'SIGN_IN'
}
