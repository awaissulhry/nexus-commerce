import type { LiveChange } from './bus'

/** A page reads its list again right after its own act. It has this long until the act is counted as news after all. */
export const READS_AGAIN_MS = 2_500

/**
 * What a list shows as "3 updates · Show": the changes it was told of and has not read yet. What the page did itself is no news: it reads the list again after its
 * own act, and only then the live line speaks of it. So a hint about its own act is counted only when the list was NOT read again since (an act of the foot's "Undo",
 * of another window of the page). News as ever: an act whose answer was lost, and what a job of the server does later because of the act (its hint has no mark).
 * One case is let go: a slow read that began before the act and ended after its answer, when the act itself makes no new read. The list says only when a read ended.
 */
export function createUpdates(show: (next: number | ((count: number) => number)) => void, later: (run: () => void, ms: number) => void) {
  let readAt = Number.NEGATIVE_INFINITY
  return {
    /** As `setState`: 0 says that the list was read. */
    set(next: number | ((count: number) => number)): void {
      if (next === 0) readAt = Date.now()
      show(next)
    },
    /** One change of the live line that this list shows; `{}` when the line came back and nobody knows whose changes were missed. */
    news(change: Pick<LiveChange, 'ownSince'>, more = 1): void {
      const count = () => show((before) => before + more)
      const { ownSince } = change
      if (ownSince === undefined) count()
      else if (readAt < ownSince) later(() => readAt < ownSince && count(), READS_AGAIN_MS)
    },
  }
}
