import type { LiveState } from '../live/bus'

/** owr-b-86 (G528): whether the browser has a network (`navigator.onLine`); a server render counts as online. */
export type BrowserNetwork = 'online' | 'offline'

/**
 * owr-b-86 (G528; owr-b-3 W12's ONE notice, no new part): which words the shell's live notice says, or none. The browser has no network →
 * "No network — nothing can be saved until it is back" (every request fails at once: lib/api/client turns a fetch that cannot reach the
 * API into `unavailable`, and the office keeps nothing to send later). The network is there but the API does not answer (gh-b-2: the
 * bus says `offline` only then) → the old words, "Updates paused — reconnecting…". Live or connecting (the stream down, the API
 * answering: the poll reads) → nothing.
 */
export function liveNoticeOf(live: LiveState | undefined, network: BrowserNetwork | undefined): 'noNetwork' | 'paused' | null {
  if (network === 'offline') return 'noNetwork'
  return live === 'offline' ? 'paused' : null
}
