import { SAME_PLACE } from './same-place'

/**
 * The dark ground around an open window closes it. Two presses on it are not meant so:
 *
 *   a second tap   on the button of a call's card (./CallsHere.tsx) that has just gone, or got small: it falls on the ground, and the window
 *                  would close with what was typed in it. So the ground takes no press for a moment after a press on a card and after a card went
 *   work in it     a window in which something was typed or picked never closes by its ground: its × and its own buttons say what is meant
 *
 * And when a card moved what stands in the window all the same (./keep-place.ts), a press in that moment takes nothing.
 *
 * One listener for the whole floor (FloorApp), before the window's own.
 */
const GROUND = '.nds-backdrop'
const PICKS = '[aria-pressed], [role="radio"], [role="checkbox"], [role="switch"], [role="option"]'
const CARD = '.fw-calls-over, .fw-calls-page'

let heldUntil = 0
/** A card went, or changed: the ground rests. */
export const restGround = (now = Date.now()): void => {
  heldUntil = now + SAME_PLACE.holdMs
}

let insideUntil = 0
const INSIDE_MS = 600
/** What stands in the window has moved: the finger may be on its way to another place. */
export const restInside = (now = Date.now()): void => {
  insideUntil = now + INSIDE_MS
}

/** Whether a press on the ground closes nothing now. */
export const groundRests = (until: number, now: number, worked: boolean): boolean => worked || now < until

export function guardGround(target: Window = window): () => void {
  const worked = new WeakSet<Element>()
  const windowOf = (element: Element | null) => element?.closest('[role="dialog"]') ?? null
  const elementOf = (event: Event) => (event.target instanceof Element ? event.target : null)
  const onWork = (event: Event) => {
    const element = elementOf(event)
    const dialog = windowOf(element)
    if (dialog && !element?.closest(CARD)) worked.add(dialog)
  }
  const onPress = (event: Event) => {
    const element = elementOf(event)
    if (!element) return
    if (element.closest(CARD)) return restGround()
    if (element.matches(GROUND)) {
      const dialog = element.querySelector(':scope > [role="dialog"]')
      if (!groundRests(heldUntil, Date.now(), dialog !== null && worked.has(dialog))) return
      event.preventDefault()
      event.stopImmediatePropagation()
      return
    }
    if (Date.now() < insideUntil && windowOf(element) && (event as MouseEvent).detail > 0) {
      event.preventDefault()
      event.stopImmediatePropagation()
      return
    }
    if (element.closest(PICKS)) onWork(event)
  }
  target.addEventListener('input', onWork, true)
  target.addEventListener('change', onWork, true)
  target.addEventListener('click', onPress, true)
  return () => {
    target.removeEventListener('input', onWork, true)
    target.removeEventListener('change', onWork, true)
    target.removeEventListener('click', onPress, true)
  }
}
