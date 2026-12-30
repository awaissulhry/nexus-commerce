/**
 * A press is a finger down and up on ONE button, says the browser. When the page moves that button away in between, or builds it anew, there is no click, and
 * nobody is told: the person pressed "Give it to the designer" and nothing happened. A finger stays down for about 100 ms, and a page that just opened still
 * gets its answers then: a band comes in above, and everything under it moves. So, on every page:
 *
 *   a press whose finger stayed still belongs to the button it went down on, wherever that button is when the finger goes up.
 *
 * Not given:
 *   the finger moved               a drag, a scroll, or a change of mind: who slides off a button does not want it
 *   it stayed long                 a long press has a meaning of its own
 *   other words stand on it        "Pause" became "Go on": that is another act
 *   it is gone                     and no button, or more than one, came with its words into the same window. With twins ("Remove" of two rows) nobody knows
 *   it acts at finger down         the page took that event for itself
 *   a window came over it, or it is held
 *
 * Not on the floor: it has its own rules for a press. Pure: the listeners are in watch.ts.
 */
export const STILL_PX = 10
/** Longer than this is no tap: with a finger a menu may come, with a mouse the person thinks again. */
export const TAP_MS = { touch: 450, mouse: 1_500 } as const
/** So long after finger up the browser's own click is waited for. A phone may send it late. */
export const CLICK_WITHIN_MS = { touch: 350, mouse: 40 } as const
/** A click of the browser that still comes after the press was given is the same press. */
export const SAME_PRESS_MS = 700

export interface Down<Part> {
  readonly part: Part
  readonly name: string
  readonly x: number
  readonly y: number
  readonly at: number
  readonly touch: boolean
  /** No other button of its window had these words. */
  readonly only: boolean
}

export interface Up {
  readonly x: number
  readonly y: number
  readonly at: number
}

/** A press of a finger that meant this button, and not a drag, a scroll or a long press. */
export const isPress = (down: Pick<Down<unknown>, 'x' | 'y' | 'at' | 'touch'>, up: Up): boolean =>
  Math.hypot(up.x - down.x, up.y - down.y) <= STILL_PX && up.at - down.at <= TAP_MS[down.touch ? 'touch' : 'mouse']

export interface Now<Part> {
  readonly part: Part
  readonly name: string
  /** It can be seen, is not held, and no window lies over it. */
  readonly free: boolean
}

/** The button this press belongs to now; null: nobody can know, so nothing is pressed. `itself`: null when it is no longer on the page. `alike`: the buttons of its window with its words. */
export function belongsTo<Part>(down: Down<Part>, itself: Now<Part> | null, alike: readonly Now<Part>[]): Part | null {
  const now = itself ?? (down.only && down.name !== '' && alike.length === 1 ? alike[0]! : null)
  return now && now.free && now.name === down.name ? now.part : null
}
