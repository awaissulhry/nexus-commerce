/**
 * The red buttons that call for a person who is hurt are never held, never pale and never late: a tap on one calls, at once. One thing alone is no tap on
 * it: that of a finger that was on its way to something else as the red button came under it. "I need my leader", tapped twice, called everybody: 30 ms
 * after the first tap the red button lay where the picture had been.
 *
 * Nobody sees a button and presses it in less than 0.3 s. So the question is not when they tapped last, but HOW LONG RED HAD BEEN UNDER THIS FINGER as it
 * came down:
 *
 *   0.3 s or more   it calls: also who hammers on the place in fear, half a second after red came there
 *   less            it calls all the same, unless the finger came down on another button, or where the last press was (whenever that was: a slow page may
 *                   bring the red button a second later, right under the next tap of an impatient hand)
 *
 * Red is red: a page that draws the button anew in its place, or another red one there, begins nothing anew. The time is the finger's own (when it touched
 * the glass, not when a busy phone came to it). A key and a screen reader's click have no finger, and call.
 *
 * Pure but for `redBoxes`; the guard of the floor asks it (./same-place.ts).
 */

/** Every button that calls for a person who is hurt carries this mark, wherever it stands (red-button.vitest.test.ts looks at all of them). */
export const RED = '[data-hurt-button]'
export const SEEN_MS = 300
/** How often the page is looked at after a press, and once nobody has pressed for a while. */
export const LOOK_MS = 50
export const SLOW_LOOK_MS = 250
export const SLOW_AFTER_MS = 15_000
const KEPT_MS = 1_000

export interface Point {
  readonly x: number
  readonly y: number
}
export interface Box {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}
/** Where red lay at a moment. */
export interface Look {
  readonly at: number
  readonly boxes: readonly Box[]
}

const holds = (box: Box, { x, y }: Point): boolean => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom

/** One more look; the old ones go (the last one stays: a page that slept has no other). */
export function looked(looks: readonly Look[], look: Look): Look[] {
  const all = [...looks, look]
  const first = all.findIndex((one) => one.at >= look.at - KEPT_MS)
  return all.slice(Math.max(0, first - 1))
}

/** Had the person seen red under this point when their finger came down at `at`? In every look before that, without a break, for as long as an eye needs. */
export function seenThere(looks: readonly Look[], point: Point, at: number): boolean {
  let since: number | null = null
  for (const look of looks.filter((one) => one.at <= at).reverse()) {
    if (!look.boxes.some((box) => holds(box, point))) break
    since = look.at
  }
  // Red came up to one look before the first look that saw it.
  return since !== null && at - since >= SEEN_MS - LOOK_MS
}

/** Does this tap on a red button call? */
export const redCalls = (tap: { /** seenThere. */ readonly seen: boolean; /** The finger came down on a button that is not red. */ readonly beganElsewhere: boolean; readonly nearLastPress: boolean }): boolean =>
  tap.seen || !(tap.beganElsewhere || tap.nearLastPress)

const between = (least: number, value: number, most: number): number => Math.min(Math.max(value, least), most)

/**
 * Where red can be seen. What lies under a window is not seen: "Yes, the same person", tapped twice, closed the window, and "Call again" had lain under it all
 * the time. Looked at in the point of the button that is nearest to the last press, for that is where the next tap comes down.
 */
export const redBoxes = (page: Pick<Document, 'querySelectorAll' | 'elementFromPoint'>, lastPress: Point | null): Box[] =>
  [...page.querySelectorAll(RED)].flatMap((button) => {
    const box = button.getBoundingClientRect()
    const x = between(box.left + 1, lastPress?.x ?? (box.left + box.right) / 2, box.right - 1)
    const y = between(box.top + 1, lastPress?.y ?? (box.top + box.bottom) / 2, box.bottom - 1)
    return page.elementFromPoint(x, y)?.closest(RED) === button ? [box] : []
  })
