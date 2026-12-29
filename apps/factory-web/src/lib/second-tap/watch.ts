import { LOOK_MS, SAME_PLACE_PX, tap, type Tapping } from './second-tap'

/** What a person presses. A field is none: a second tap that puts the caret somewhere does no harm. */
const PARTS =
  'button, a[href], summary, label, input[type="checkbox"], input[type="radio"], [role="button"], [role="tab"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], [role="radio"], [role="checkbox"], [role="switch"]'

const partOf = (target: EventTarget | null): Element | null => (target instanceof Element ? target.closest(PARTS) : null)
const nameOf = (part: Element | null): string => (part?.getAttribute('aria-label') ?? part?.textContent ?? '').replace(/\s+/g, ' ').trim()

/** Helps a person who is hurt: the red button, the way to it, and the ambulance's number. Never held back here; the red button's own rule knows more. */
const HELPS = '[data-hurt-button], [data-to-help], a[href^="tel:"]'

const WINDOW = '[role="dialog"], [role="alertdialog"], [role="menu"]'

/** The place is looked at so often after a press; from OFTEN_MS on half as often, for a slow tablet has other work too. */
const LOOK_EVERY_MS = 50
const OFTEN_MS = 1_000
/** A part that moved less than this lies where it lay. */
const MOVED_PX = 8
/** A click comes this soon after its finger went up, or not at all. */
const CLICK_AFTER_MS = 400
const FOLLOW = ['pointerup', 'mousedown', 'mouseup', 'touchend', 'click', 'dblclick'] as const
/** The person does something else: what is pressed after it is a first press. A finger that scrolls ends its press (`pointercancel`); one that only
 * trembles does not. */
const ELSE = ['pointercancel', 'wheel', 'keydown'] as const

/** The finger's own point and what is around it, as far as the next tap may hit: a neighbour is pressed as well. */
const AROUND = [0, 1, 2, 3, 4, 5, 6, 7].flatMap((turn) => [0.45, 0.95].map((far) => [Math.cos((turn * Math.PI) / 4) * far * SAME_PLACE_PX, Math.sin((turn * Math.PI) / 4) * far * SAME_PLACE_PX] as const))
const FINGER = [[0, 0]] as const

interface Lies {
  readonly left: number
  readonly top: number
  /** null: before the finger came down. */
  readonly since: number | null
}

/** Listens before every page does. Returns the way back. */
export function watchSecondTaps(page: Window): () => void {
  let tapping: Tapping<Element> | null = null
  let eaten = false
  let release = 0
  let looking = 0
  let place: { readonly x: number; readonly y: number; readonly from: number; readonly lies: Map<Element, Lies>; /** When something came to the finger's own point last. */ changedAt: number | null } | null = null

  /** What lies at these points now; `since`: when what is new there came. */
  const look = (points: readonly (readonly [number, number])[], since: number | null): boolean => {
    let anew = false
    for (const [dx, dy] of points) {
      const part = place && partOf(page.document.elementFromPoint(place.x + dx, place.y + dy))
      if (!place || !part) continue
      const { left, top } = part.getBoundingClientRect()
      const known = place.lies.get(part)
      if (known && Math.hypot(left - known.left, top - known.top) < MOVED_PX) continue
      place.lies.set(part, { left, top, since })
      anew = true
    }
    return anew
  }
  /** Since when the part lies here. What the points around missed came with what they saw, or was there. */
  const sinceOf = (part: Element, at: number): number | null => {
    if (!place) return null
    if (look(FINGER, at)) place.changedAt = at
    look(AROUND, place.changedAt ?? at)
    const known = place.lies.get(part)
    return known ? known.since : place.changedAt
  }
  const lookOn = (): void => {
    page.clearTimeout(looking)
    if (!place) return
    looking = page.setTimeout(
      () => {
        const at = page.performance.now()
        if (!place || at - place.from > LOOK_MS) return
        if (look(FINGER, at)) place.changedAt = at
        // Beside the finger's point too: a button that came a few pixels away is as old as one that came right under it.
        look(AROUND, at)
        lookOn()
      },
      page.performance.now() - place.from < OFTEN_MS ? LOOK_EVERY_MS : 2 * LOOK_EVERY_MS,
    )
  }
  const stop = (event: Event): void => {
    event.preventDefault()
    event.stopImmediatePropagation()
  }

  const down = (event: PointerEvent): void => {
    if (!event.isPrimary || event.button !== 0) return
    const at = page.performance.now()
    const part = partOf(event.target)
    const own = part?.matches(HELPS) ?? false
    const since = part && !own ? sinceOf(part, at) : null
    const { counts, next } = tap(own ? null : tapping, { at, x: event.clientX, y: event.clientY, part, name: nameOf(part), within: part?.closest(WINDOW) ?? null, since, ...(part?.className ? { kind: `${part.tagName} ${part.getAttribute('class')}` } : {}) })
    tapping = next
    eaten = !counts
    page.clearTimeout(release)
    if (eaten) return stop(event)
    place = { x: event.clientX, y: event.clientY, from: at, lies: new Map(), changedAt: null }
    look(FINGER, null)
    look(AROUND, null)
    lookOn()
  }
  /** What follows a press that did not count: its release and its click. A click of a key or of a screen reader has no press (`detail` 0). */
  const follow = (event: Event): void => {
    if (!eaten || (event.type === 'click' && (event as MouseEvent).detail === 0)) return
    stop(event)
    if (event.type === 'pointerup') release = page.setTimeout(() => (eaten = false), CLICK_AFTER_MS)
  }
  const another = (): void => {
    // The next press counts whatever lies there: nothing is looked at for it.
    page.clearTimeout(looking)
    tapping = null
    eaten = false
  }
  page.addEventListener('pointerdown', down, { capture: true })
  for (const kind of FOLLOW) page.addEventListener(kind, follow, { capture: true, passive: false })
  for (const kind of ELSE) page.addEventListener(kind, another, { capture: true, passive: true })
  return () => {
    page.clearTimeout(release)
    page.clearTimeout(looking)
    page.removeEventListener('pointerdown', down, { capture: true })
    for (const kind of FOLLOW) page.removeEventListener(kind, follow, { capture: true })
    for (const kind of ELSE) page.removeEventListener(kind, another, { capture: true })
  }
}
