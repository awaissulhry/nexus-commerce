import { pageTurns } from '../router-guard/turn'

/** Does something for later when the page has what it asked for itself (router-guard/turn.ts) and is quiet. Returns the way to call it off. */
export function whenQuiet(bring: () => void): () => void {
  let gone = false
  const now = () => void (gone || bring())
  // Safari has no requestIdleCallback.
  void pageTurns()
    .comes()
    .then(() => (typeof requestIdleCallback === 'function' ? requestIdleCallback(now, { timeout: 5000 }) : setTimeout(now, 200)))
  return () => void (gone = true)
}
