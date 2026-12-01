/**
 * owr-s5-25 step 7 (look S5 W-84 (1); prototype js/fplus.js:103 `fNet`, js/floor.js:122 `fl-foot`; the lead's pick A) — where the floor
 * frame says what its queue does. Pure.
 *
 *   no network   ONE low line in the FOOT of every floor page (BASE's lib/floor-offline FloorOfflineLine: "No network. Your work is saved
 *                on this phone." · "✓ n wait"), first in the foot as the design draws it — never the DS OfflineBanner's card at the top
 *   refused      the DS card at the top stays ONLY while the office refused actions and the network is there: the red count and "Open
 *                queue" — the refused actions' one door (the queue page, /floor/sync), where the worker must act. Kept beside the design,
 *                why: the refused actions need a door (the prototype has no refused state)
 *   sending      online with actions still on their way: nothing (the design shows nothing while the network is there)
 *   the queue    the queue's own page keeps its quiet "Everything is recorded" (`showSynced`) once nothing waits
 */

/** A count as the frame says it: a whole number, never below 0. */
const countOf = (value: number | undefined): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0)

/** Does the DS card stand at the top of the frame? Only with the network there: refused actions, or the queue page with nothing waiting. */
export function topCardShows(frame: { readonly online: boolean; readonly pending: number; readonly refused?: number | undefined; readonly showSynced?: boolean | undefined }): boolean {
  if (!frame.online) return false
  if (countOf(frame.refused) > 0) return true
  return Boolean(frame.showSynced) && countOf(frame.pending) === 0
}
