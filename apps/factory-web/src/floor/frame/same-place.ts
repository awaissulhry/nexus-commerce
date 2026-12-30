import { looked, LOOK_MS, RED, redBoxes, redCalls, seenThere, SLOW_AFTER_MS, SLOW_LOOK_MS, type Look } from './red-button'

/**
 * Never two different acts at the same place, one right after the other. A hand that presses "Done" twice (a glove, a slow network, "did it
 * take it?") meets what stands there NOW: after "Done" that was "Undo", after "Start" it was "Done", after "I am coming" it was "Solved".
 *
 *   within `bounceMs` of a press     another act at that place is not pressed, wherever it is on the page. The same hand's second tap lands near the
 *                                    first (`nearPx`): a press elsewhere on a big button that also covers that place is meant, and goes
 *   within `holdMs`                  neither is an act where acts are done (HOLDS: the page's foot, a window's own buttons, a call's card, the
 *                                    checks of a final inspection, "All used?"). It
 *                                    looks pale meanwhile, so nobody meets a dead button, and is there again by itself
 *   beside the button                a second tap lands up to `reachPx` beside the first: a button that reaches there now is held too, unless it
 *                                    stood there already at the first press (the next key of a number pad is meant)
 *   never held                       the same act again ("Next", "Next"; a digit twice), a press by keyboard, a telephone number, every
 *                                    red button for a person who is hurt, and Help, the way to them (it writes nothing). Only a tap that was
 *                                    not meant for the red button calls nobody: ./red-button.ts
 *
 * Only the LAST press counts: who presses something else in between means what they press. One listener for the whole floor (FloorApp), so
 * no page can forget it.
 */
export const SAME_PLACE = Object.freeze({ bounceMs: 700, nearPx: 48, /** A second tap lands some pixels beside the first. */ reachPx: 24, holdMs: 3_000, /** Pressed again while it was held: this much quiet before it is free. */ quietMs: 900 })

/** Where acts are done. */
export const HOLDS = '.nds-floor-frame-actions, .fw-bk-dock, .fw-bk-undo, .fw-floor-dialog-actions, .fw-calls, .fw-final-acts, .fw-bk-used'
const ACT = 'button, a[href], [role="button"], [role="switch"]'
/** Never held, here and in a window whose inside moved (./window-ground.ts): the number to call, every red button for a person who is hurt, and Help (`.nds-floor-help`: the design system's). */
export const FREE = `a[href^="tel:"], ${RED}, [data-help], .nds-floor-help`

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
  /** It stood there, beside the finger, when the last press was made. */
  readonly stood?: boolean
}

/** How long (ms, from `now`) what stands there now may not be pressed; 0: it may. `held`: the last press that was held back there; `finger`: where it is pressed. */
export function heldFor(last: Press | null, standing: Standing, now: number, held: number | null = null, finger: { readonly x: number; readonly y: number } | null = null): number {
  if (!last || last.name === standing.name) return 0
  const beside = Math.max(standing.left - last.x, last.x - standing.right, standing.top - last.y, last.y - standing.bottom)
  if (beside > (standing.stood ? 0 : SAME_PLACE.reachPx)) return 0
  if ((!standing.acts || beside > 0) && finger && Math.hypot(finger.x - last.x, finger.y - last.y) > SAME_PLACE.nearPx) return 0
  const free = last.at + (standing.acts ? SAME_PLACE.holdMs : SAME_PLACE.bounceMs)
  if (now >= free && (held === null || now >= held + SAME_PLACE.quietMs)) return 0
  return Math.max(free, held === null ? 0 : held + SAME_PLACE.quietMs) - now
}

const nameOf = (element: Element): string => (element.getAttribute('aria-label') ?? element.textContent ?? '').replace(/\s+/g, ' ').trim()

/** The acts beside a point, as the eye sees them now: one that lies under something else is not there. */
function actsBeside(page: Document, x: number, y: number): Set<Element> {
  const found = new Set<Element>()
  for (const [dx, dy] of [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]] as const)
    for (const far of [SAME_PLACE.reachPx / 2, SAME_PLACE.reachPx]) {
      const act = page.elementFromPoint(x + dx * far, y + dy * far)?.closest(ACT)
      if (act) found.add(act)
    }
  return found
}

function standingOf(element: Element, stood = false): Standing {
  const { left, top, right, bottom } = element.getBoundingClientRect()
  return { name: nameOf(element), left, top, right, bottom, acts: element.closest(HOLDS) !== null, stood }
}

const MARK = 'data-not-yet'
const LOOK_EVERY_MS = 100

/** A finger that came down: on which button, where, and when it touched the glass. */
interface Down {
  readonly act: Element | null
  readonly x: number
  readonly y: number
  readonly at: number
}

/** Watches every press on this page; the returned call ends it. */
export function guardSamePlace(target: Window = window): () => void {
  let last: Press | null = null
  let held: number | null = null
  let timer: number | null = null
  let pale: Element | null = null
  let beside: ReadonlySet<Element> = new Set()
  let looks: readonly Look[] = []
  let eyes: number | null = null
  const downs = new Map<number, Down>()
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
  /** Where red lies, again and again. */
  const watchRed = () => {
    if (eyes !== null) target.clearTimeout(eyes)
    const now = target.performance.now()
    looks = looked(looks, { at: now, boxes: redBoxes(target.document, last) })
    eyes = target.setTimeout(watchRed, last && now - last.at < SLOW_AFTER_MS ? LOOK_MS : SLOW_LOOK_MS)
  }
  const onDown = (event: PointerEvent) => {
    downs.delete(event.pointerId)
    downs.set(event.pointerId, { act: event.target instanceof Element ? event.target.closest(ACT) : null, x: event.clientX, y: event.clientY, at: event.timeStamp })
  }
  // A finger that scrolled presses nothing.
  const onCancel = (event: PointerEvent) => void downs.delete(event.pointerId)
  /** How the finger of this click came down. A browser whose clicks do not name their finger: the last one that did. */
  const downOf = (event: MouseEvent): Down | null => {
    const id = (event as Partial<PointerEvent>).pointerId
    const down = (id === undefined ? undefined : downs.get(id)) ?? [...downs.values()].at(-1) ?? null
    if (id === undefined) downs.clear()
    else downs.delete(id)
    return down
  }
  const onClick = (event: MouseEvent) => {
    const down = downOf(event)
    const act = event.target instanceof Element ? event.target.closest(ACT) : null
    // A press by keyboard has no place; one beside every button is none.
    if (!act || event.detail === 0) return
    const now = target.performance.now()
    if (act.matches(RED)) {
      const { x, y, at } = down ?? { x: event.clientX, y: event.clientY, at: event.timeStamp }
      const beganElsewhere = down !== null && down.act !== null && !down.act.matches(RED)
      const nearLastPress = last !== null && Math.hypot(x - last.x, y - last.y) <= SAME_PLACE.nearPx
      if (!redCalls({ seen: seenThere(looks, { x, y }, at), beganElsewhere, nearLastPress })) {
        event.preventDefault()
        event.stopImmediatePropagation()
        return
      }
    }
    if (!act.matches(FREE) && act.getAttribute('aria-disabled') !== 'true' && heldFor(last, standingOf(act, beside.has(act)), now, held, { x: event.clientX, y: event.clientY }) > 0) {
      held = now
      event.preventDefault()
      event.stopImmediatePropagation()
      return
    }
    beside = actsBeside(target.document, event.clientX, event.clientY)
    last = { x: event.clientX, y: event.clientY, at: now, name: nameOf(act) }
    held = null
    watchRed()
    clear()
    timer ??= target.setInterval(look, LOOK_EVERY_MS)
  }
  watchRed()
  target.addEventListener('pointerdown', onDown, true)
  target.addEventListener('pointercancel', onCancel, true)
  target.addEventListener('click', onClick, true)
  return () => {
    target.removeEventListener('pointerdown', onDown, true)
    target.removeEventListener('pointercancel', onCancel, true)
    target.removeEventListener('click', onClick, true)
    if (eyes !== null) target.clearTimeout(eyes)
    stop()
  }
}
