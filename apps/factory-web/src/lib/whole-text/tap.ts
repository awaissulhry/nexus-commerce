/**
 * A finger cannot rest on a text. So on a touch screen a tap shows a cut text whole, but only where the tap does nothing else: a link, a button or a
 * row that opens shows the thing itself, and the text stands whole there.
 */

/** Who answers a tap by itself. What a page made pressable without one of these shows the hand (`cursor: pointer`), which is looked at too. */
export const ANSWERS =
  'a, button, label, summary, input, textarea, select, audio, video, [contenteditable="true"], [draggable="true"], [role="button"], [role="link"], [role="tab"], [role="switch"], [role="checkbox"], [role="radio"], [role="slider"], [role^="menuitem"], [role="option"], [role="treeitem"], [role="tooltip"]'

/** A press that is held: it does nothing, and says why to the mouse and to who listens. */
export const HELD = '[aria-disabled="true"]'
/** Why it is held, as it is written on the press itself; null: nothing is written there (the page says it beside it). */
export const heldReasonOf = (held: Pick<Element, 'getAttribute'>): string | null => (held.getAttribute('aria-description') ?? held.getAttribute('title') ?? '').trim() || null

/** A finger that moved scrolls; one that stays marks a word. */
const MOVES_PX = 10
const STAYS_MS = 500

export interface Touch {
  readonly x: number
  readonly y: number
  readonly at: number
}
export const isTap = (down: Touch | null, up: Touch): boolean => down !== null && up.at - down.at < STAYS_MS && Math.hypot(up.x - down.x, up.y - down.y) < MOVES_PX

interface Box {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly bottom: number
}
export interface Place {
  readonly left: number
  readonly top: number
  /** Where its arrow points, from its own left side. */
  readonly arrow: number
  readonly below: boolean
}
/** Above the text, where the finger hides nothing; below it when there is no room; never over the side of the screen. */
export function placeOf(text: Box, bubble: { readonly width: number; readonly height: number }, screen: { readonly width: number; readonly height: number }): Place {
  const [side, gap] = [8, 8]
  const middle = Math.min(Math.max(text.left + text.width / 2, side), screen.width - side)
  const left = Math.max(side, Math.min(middle - bubble.width / 2, screen.width - bubble.width - side))
  const below = text.top - bubble.height - gap < side && text.bottom + gap + bubble.height <= screen.height - side
  return { left, top: below ? text.bottom + gap : Math.max(side, text.top - gap - bubble.height), arrow: Math.max(10, Math.min(middle - left, bubble.width - 10)), below }
}
