import { belongsTo, CLICK_WITHIN_MS, isPress, SAME_PRESS_MS, type Down, type Now } from './lost-press'

/** What a press is given to. A line of a list under a field takes the finger's event for itself (the caret stays in the field), so it is left alone (`give`). */
const BUTTONS = 'button, a[href], summary, [role="button"], [role="tab"], [role="switch"]'
const WINDOW = '[role="dialog"], [role="alertdialog"], [role="menu"]'
/** The floor has its own rules for a press (floor/frame: gloves, hammering, the red button), and its pages keep still. */
const FLOOR = /^\/floor(\/|$)/
/** The person does something else: this press is over. */
const ELSE = ['pointercancel', 'wheel', 'keydown', 'dragstart', 'contextmenu'] as const

const nameOf = (part: Element): string => (part.getAttribute('aria-label') ?? part.textContent ?? '').replace(/\s+/g, ' ').trim()

interface Press extends Down<Element> {
  readonly within: Element | null
  /** The page it was made on: "Save" of the next page is not this one. */
  readonly path: string
  /** Who took one of these for itself acts at finger down, or did not let the press count. */
  readonly events: Event[]
}

/**
 * It must listen before every page does: a click that a rule of the page stops (a second tap, a stray one) is heard here all the same, so it was not lost. The
 * press goes to its button as a click like the browser's own, so each of those rules has its say in it. Returns the way back.
 */
export function watchLostPresses(page: Window): () => void {
  const { document } = page
  let press: Press | null = null
  /** The finger is up, and its click did not come yet. */
  let waiting: Press | null = null
  let timer = 0
  let givenAt = -Infinity

  const alikeIn = (within: Element | null, name: string): Element[] => [...(within ?? document).querySelectorAll(BUTTONS)].filter((one) => (one.closest(WINDOW) ?? null) === within && nameOf(one) === name)
  const covered = (part: Element): boolean => [...document.querySelectorAll('[aria-modal="true"]')].some((window) => window.checkVisibility() && !window.contains(part))
  const now = (part: Element): Now<Element> => ({ part, name: nameOf(part), free: part.checkVisibility() && !part.matches(':disabled') && !covered(part) })

  /** Gives the press to its button; what it does then is the page's. Whether it could. */
  const give = (lost: Press): boolean => {
    if (lost.path !== page.location.pathname || lost.events.some((event) => event.defaultPrevented)) return false
    const itself = lost.part.isConnected ? now(lost.part) : null
    const alike = itself || (lost.within && !lost.within.isConnected) ? [] : alikeIn(lost.within, lost.name).map(now)
    const part = belongsTo(lost, itself, alike)
    if (!part) return false
    givenAt = page.performance.now()
    part.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, view: page, detail: 1, clientX: lost.x, clientY: lost.y }))
    return true
  }
  const over = (): void => {
    page.clearTimeout(timer)
    press = waiting = null
  }

  const down = (event: PointerEvent): void => {
    over()
    givenAt = -Infinity
    if (FLOOR.test(page.location.pathname) || !event.isTrusted || !event.isPrimary || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    const part = event.target instanceof Element ? event.target.closest(BUTTONS) : null
    if (!part || part.matches(':disabled')) return
    const within = part.closest(WINDOW)
    const name = nameOf(part)
    press = { part, name, within, path: page.location.pathname, x: event.clientX, y: event.clientY, at: page.performance.now(), touch: event.pointerType !== 'mouse', only: name !== '' && alikeIn(within, name).length === 1, events: [event] }
  }
  const mouse = (event: Event): void => void press?.events.push(event)
  const up = (event: PointerEvent): void => {
    const lifted = press
    press = null
    if (!lifted || !event.isPrimary) return
    lifted.events.push(event)
    if (!isPress(lifted, { x: event.clientX, y: event.clientY, at: page.performance.now() })) return
    waiting = lifted
    timer = page.setTimeout(() => {
      const lost = waiting
      waiting = null
      if (lost) give(lost)
    }, CLICK_WITHIN_MS[lifted.touch ? 'touch' : 'mouse'])
  }
  const click = (event: MouseEvent): void => {
    // A click of a key, of a screen reader or of a program is no press of a finger.
    if (!event.isTrusted || event.detail === 0) return
    const stop = (): void => {
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    if (page.performance.now() - givenAt < SAME_PRESS_MS) return stop()
    const lost = waiting
    if (!lost) return
    page.clearTimeout(timer)
    waiting = null
    if (event.target instanceof Node && lost.part.contains(event.target)) return
    // The page moved under the finger, and the click fell on what lies there now, or on what both lie in.
    if (give(lost)) stop()
  }

  page.addEventListener('pointerdown', down, { capture: true })
  page.addEventListener('mousedown', mouse, { capture: true })
  page.addEventListener('pointerup', up, { capture: true })
  page.addEventListener('click', click, { capture: true })
  for (const kind of ELSE) page.addEventListener(kind, over, { capture: true, passive: true })
  return () => {
    over()
    page.removeEventListener('pointerdown', down, { capture: true })
    page.removeEventListener('mousedown', mouse, { capture: true })
    page.removeEventListener('pointerup', up, { capture: true })
    page.removeEventListener('click', click, { capture: true })
    for (const kind of ELSE) page.removeEventListener(kind, over, { capture: true })
  }
}
