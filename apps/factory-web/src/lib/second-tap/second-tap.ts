/**
 * A second tap belongs to the first one. A finger that taps twice (a glove, a hurry, a page that seems slow) presses the same place again. When the page
 * changed in between, another button lies there by then: "Someone is hurt" where "I need my leader" was, a button of the page where the window had its
 * "Close". Nobody read that button, nobody aimed at it. So, on every page:
 *
 *   a press does not count when the press before it was at the same place within the last LOOK_MS, and what lies there now came there less than AIM_MS ago.
 *
 * LOOK_MS is long: on a slow line a window comes seconds after its press, and just then the person taps again. Nobody waits longer for it.
 * Nobody reads a new button and presses it in less than AIM_MS; a quick hand that opens a menu and takes a line it knows needs more. Who goes on tapping
 * after such a press is still in the same tapping, each time faster than TAPPING_MS; HAMMER_MS after this tapping began it counts all the same: they mean it.
 * A button of the same kind counts as soon as it could be read: who takes one line after the other out of a list presses the same place again and again, and each time the next line lies there.
 *
 * What always counts, at once:
 *   what helps a person who is hurt   the red button and the number to call: they have a rule of their own (floor/frame), for who hammers in fear
 *   a first press        on anything: after another place, a scroll, a key, a pause
 *   what was there       when the press before came down: the next key of a number pad, the row below, the same button again and again
 *   the same words       a button drawn anew in its place ("Next", "+"), in the same window: "Delete" of a menu is not "Delete" of the window it opens
 *   a key, a scanner     and a click that a screen reader or a program makes: they are no press of a finger
 *
 * It says nothing to the person: they tap again, as they would have.
 *
 * Pure: the listeners are in watch.ts.
 */
export const AIM_MS = 300
export const TAPPING_MS = 400
export const HAMMER_MS = 1_500
/** So long after a press the place is looked at; a press after that is a new one. */
export const LOOK_MS = 5_000
/** A finger that taps twice does not hit one and the same point. */
export const SAME_PLACE_PX = 32

export interface Press<Part> {
  readonly at: number
  readonly x: number
  readonly y: number
  /** What was pressed (a button, a link, a tab …); null: nothing that can be pressed. */
  readonly part: Part | null
  /** Its words, as a person or a screen reader has them. */
  readonly name: string
  /** Since when it lies where it is now; null: since before the press before this one. */
  readonly since: number | null
  /** The window it stands in; left out: the page itself. */
  readonly within?: Part | null
  /** What sort of button it is, by its looks; left out: it has none of its own. */
  readonly kind?: string
}

/** The last press that counted, and those at its place that did not: since when they tap like this, and the last one. */
export interface Tapping<Part> {
  readonly first: Press<Part>
  readonly eaten: { readonly from: number; readonly at: number } | null
}

export function tap<Part>(before: Tapping<Part> | null, now: Press<Part>): { readonly counts: boolean; readonly next: Tapping<Part> } {
  const anew = { counts: true, next: { first: now, eaten: null } }
  if (before === null || now.part === null || now.part === before.first.part || now.since === null) return anew
  const { first, eaten } = before
  if (Math.hypot(now.x - first.x, now.y - first.y) > SAME_PLACE_PX) return anew
  const sameWindow = (now.within ?? null) === (first.within ?? null)
  if (sameWindow && now.name !== '' && now.name === first.name) return anew
  if (eaten && now.at - eaten.from >= HAMMER_MS) return anew
  const unread = now.at - first.at < LOOK_MS && now.at - now.since < AIM_MS
  const alike = sameWindow && now.kind !== undefined && now.kind === first.kind
  const goesOn = !alike && eaten !== null && now.at - eaten.at < TAPPING_MS
  return unread || goesOn ? { counts: false, next: { first, eaten: { from: eaten?.from ?? (now.at - first.at < TAPPING_MS ? first.at : now.at), at: now.at } } } : anew
}
