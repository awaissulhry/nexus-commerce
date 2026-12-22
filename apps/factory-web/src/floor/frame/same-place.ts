/**
 * Never two different acts at the same place, one right after the other. A hand that presses "Done" twice (a glove, a slow network, "did it
 * take it?") meets what stands there NOW: after "Done" that was "Undo", after "Start" it was "Done", after "I am coming" it was "Solved".
 *
 *   within `bounceMs` of a press     another act at that place is not pressed, wherever it is on the page. The same hand's second tap lands near the
 *                                    first (`nearPx`): a press elsewhere on a big button that also covers that place is meant, and goes
 *   within `holdMs`                  neither is an act where acts are done (HOLDS: the page's foot, a window's own buttons, a call's card). It
 *                                    looks pale meanwhile, so nobody meets a dead button, and is there again by itself
 *   never held                       the same act again ("Next", "Next"; a digit twice), a press by keyboard, and a telephone number
 *
 * Only the LAST press counts: who presses something else in between means what they press. One listener for the whole floor (FloorApp), so
 * no page can forget it.
 */
export const SAME_PLACE = Object.freeze({ bounceMs: 700, nearPx: 48, holdMs: 3_000, /** Pressed again while it was held: this much quiet before it is free. */ quietMs: 900 })

/** Where acts are done. */
export const HOLDS = '.nds-floor-frame-actions, .fw-bk-dock, .fw-bk-undo, .fw-floor-dialog-actions, .fw-calls'
const ACT = 'button, a[href], [role="button"], [role="switch"]'
const FREE = 'a[href^="tel:"], [data-hurt-button]'

export interface Press {
  /** Where the finger was. */
  readonly x: number
  readonly y: number
  /** When it was pressed (ms). */
  readonly at: number
  /** What it said. */
  readonly name: string
}

export interface Standing {
  readonly name: string
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
  /** It stands where acts are done. */
  readonly acts: boolean
}

/** How long (ms, from `now`) what stands there now may not be pressed; 0: it may. `held`: the last press that was held back there; `finger`: where it is pressed. */
export function heldFor(last: Press | null, standing: Standing, now: number, held: number | null = null, finger: { readonly x: number; readonly y: number } | null = null): number {
  if (!last || last.name === standing.name) return 0
  if (last.x < standing.left || last.x > standing.right || last.y < standing.top || last.y > standing.bottom) return 0
  if (!standing.acts && finger && Math.hypot(finger.x - last.x, finger.y - last.y) > SAME_PLACE.nearPx) return 0
  const free = last.at + (standing.acts ? SAME_PLACE.holdMs : SAME_PLACE.bounceMs)
  if (now >= free && (held === null || now >= held + SAME_PLACE.quietMs)) return 0
  return Math.max(free, held === null ? 0 : held + SAME_PLACE.quietMs) - now
}

const nameOf = (element: Element): string => (element.getAttribute('aria-label') ?? element.textContent ?? '').replace(/\s+/g, ' ').trim()

function standingOf(element: Element): Standing {
  const { left, top, right, bottom } = element.getBoundingClientRect()
  return { name: nameOf(element), left, top, right, bottom, acts: element.closest(HOLDS) !== null }
}

const MARK = 'data-not-yet'
const LOOK_EVERY_MS = 100

/** Watches every press on this page; the returned call ends it. */
export function guardSamePlace(target: Window = window): () => void {
  let last: Press | null = null
  let held: number | null = null
  let timer: number | null = null
  let pale: Element | null = null
  const clear = () => {
    pale?.removeAttribute(MARK)
    pale = null
  }
  const stop = () => {
    if (timer !== null) target.clearInterval(timer)
    timer = null
    clear()
  }
  /** While something else stands under the last press, it looks pale. */
  const look = () => {
    if (!last || target.performance.now() - last.at > SAME_PLACE.holdMs + SAME_PLACE.quietMs) return stop()
    const act = target.document.elementFromPoint(last.x, last.y)?.closest(ACT) ?? null
    const waits = act && !act.matches(FREE) ? heldFor(last, standingOf(act), target.performance.now(), held) : 0
    if (waits <= SAME_PLACE.bounceMs && !(pale && waits > 0)) return clear()
    if (act === pale) return
    clear()
    pale = act
    pale?.setAttribute(MARK, 'true')
  }
  const onClick = (event: MouseEvent) => {
    const act = event.target instanceof Element ? event.target.closest(ACT) : null
    // A press by keyboard has no place; one beside every button is none.
    if (!act || event.detail === 0) return
    const now = target.performance.now()
    if (!act.matches(FREE) && act.getAttribute('aria-disabled') !== 'true' && heldFor(last, standingOf(act), now, held, { x: event.clientX, y: event.clientY }) > 0) {
      held = now
      event.preventDefault()
      event.stopImmediatePropagation()
      return
    }
    last = { x: event.clientX, y: event.clientY, at: now, name: nameOf(act) }
    held = null
    clear()
    timer ??= target.setInterval(look, LOOK_EVERY_MS)
  }
  target.addEventListener('click', onClick, true)
  return () => {
    target.removeEventListener('click', onClick, true)
    stop()
  }
}
