/**
 * What the page does with an answer about the session. Pure.
 *
 * 25 December 2026 (the Owner's rule for a sign-in that ends while a person works): the page is not thrown away. One layer lies
 * over it, so that nobody reads what is behind it, and says "You were signed out". After the sign-in the same page stands there with
 * what was typed. When another person signs in, the page and its rows are not shown to them: they start on Today.
 */
import type { SessionState } from './session-read'

export type SessionStep =
  | 'stay' // The server did not answer: nothing is known, nothing changes.
  | 'in' // Somebody is signed in: the first answer of this page.
  | 'same' // The person who was there still is, or is back.
  | 'ended' // The person of this page is signed out: the layer.
  | 'other' // Somebody else is signed in now: this page is not theirs.
  | 'anon' // Nobody was here: the sign-in page.

/** `known`: whose page this is (null before the first answer). `open`: a page that needs no sign-in never gets the layer. */
export function sessionStep(known: string | null, answer: { state: SessionState; id: string | null }, open: boolean): SessionStep {
  if (answer.state === 'none') return 'stay'
  if (answer.state === 'out') return known && !open ? 'ended' : 'anon'
  if (!known || open) return 'in'
  return known === answer.id ? 'same' : 'other'
}

/** A call of a page was refused with 401. It is only a doubt (a shop's own sign-in can end with 401 too): the server is asked. */
export const REFUSED = 'nexus:refused'
/** After an answer "still signed in" the next doubts wait this long. */
export const REFUSED_CALM_MS = 5_000
/** The calls of the sign-in itself say 401 for a wrong password; that is no doubt about this page. */
export const isRefusal = (path: string, status: number): boolean => status === 401 && !/\/api\/auth\//.test(path)
