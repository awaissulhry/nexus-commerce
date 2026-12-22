import { AsOfMemory } from '../shared/as-of'
import type { HelpStation } from './api'

/**
 * From the red button of the incident page to the call it sent: the help screen opens on that call (who has seen it, who comes), never on
 * the list of whom to call. The two screens share what this visit read of the calls, so it stands there at once, with no network too.
 */

/** The station's calls as this visit last read them, under 'station'. */
export const SEEN_CALLS = new AsOfMemory<HelpStation>(1)

let next: string | null = null

/** The help screen opens on this call. */
export const followCall = (callId: string): void => {
  next = callId
}
export const callToFollow = (): string | null => next
/** The screen took it: opened again later, it shows whom to call. */
export const followTaken = (): void => {
  next = null
}
