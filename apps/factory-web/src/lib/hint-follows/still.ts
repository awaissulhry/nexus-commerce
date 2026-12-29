/**
 * A hint opens when the mouse comes to its button, never when the button comes to the mouse. After a press a window opens, and its button that still
 * waits ("Type the code first") stood just where the mouse lay: its hint opened by itself, over the six boxes the person had to type in. The same when a
 * list moves under a mouse that rests.
 *
 * The browser says "the mouse is over it" in both cases; only the place tells them apart. A hint that opened so is put away before it is drawn, in the
 * design system's own way: it opens again at the first real move.
 */
interface Spot {
  readonly x: number
  readonly y: number
}
export const sameSpot = (before: Spot | null, now: Spot): boolean => before !== null && before.x === now.x && before.y === now.y

export interface Still {
  /** The last thing the mouse got over came to it: the mouse did not move. */
  readonly came: () => boolean
  readonly stop: () => void
}

export function watchStill(page: Document): Still {
  let last: Spot | null = null
  let came = false
  const spot = (event: PointerEvent): Spot => ({ x: event.screenX, y: event.screenY })
  const at = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse') return
    if (!sameSpot(last, spot(event))) came = false
    last = spot(event)
  }
  const over = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse') return
    came = sameSpot(last, spot(event))
    last = spot(event)
  }
  const WATCHED = [['pointerover', over], ['pointermove', at], ['pointerdown', at], ['pointerup', at]] as const
  for (const [name, look] of WATCHED) page.addEventListener(name, look, { capture: true, passive: true })
  return {
    came: () => came,
    stop: () => {
      for (const [name, look] of WATCHED) page.removeEventListener(name, look, { capture: true })
    },
  }
}

/** Puts a hint away until the mouse moves on its button. The keyboard's own hint stays: who came with a key wants to read it. */
export function putAway(button: HTMLElement): boolean {
  if (button.matches(':focus-visible') || button.querySelector(':focus-visible') !== null) return false
  // What the design system takes for "the button was used": the hint goes, and a real move brings it back (primitives/Tooltip.tsx). It does not bubble: a
  // card that can be dragged, around the button, hears nothing.
  button.dispatchEvent(new Event('dragstart'))
  return true
}
