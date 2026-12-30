import { FREE, SAME_PLACE } from './same-place'
import { topWindow } from './calls-over'

/**
 * The dark ground around an open window closes it, and so does Escape. Not always meant so:
 *
 *   rest   right after a card of a call (./CallsHere.tsx) was pressed, came, went, or got small, the finger was on its way to something else:
 *          the ground takes no press for a moment, and the window's × shows itself
 *   ask    a window in which something was typed or picked, or that came filled in: the ground and Escape ask first (./LeaveAsk.tsx). Its × and
 *          its own buttons say what is meant
 *
 * And when a card moved what stands in the window all the same (./keep-place.ts), a press in that moment takes nothing. That is for the
 * buttons that write work: what helps a person who is hurt (TO_HELP) goes at every moment. The same holds for a page into which a card came by
 * itself ("All used?", ../basket/used/view/UsedCard.tsx).
 *
 * One listener for the whole floor (LeaveAsk, in FloorApp), before the window's own.
 */
const GROUND = '.nds-backdrop'
/** A switch is no pick: it takes effect at once. */
const PICKS = '[aria-pressed], [role="radio"], [role="checkbox"], [role="option"]'
const FIELDS = 'textarea, input:not([type="checkbox"], [type="radio"], [type="button"], [type="search"], [type="hidden"], [type="file"])'
const PICKED = '[aria-pressed="true"], [role="radio"][aria-checked="true"], [role="checkbox"][aria-checked="true"], input:checked'
const CARD = '.fw-calls-over, .fw-calls-page'
const CLOSE = '.nds-modal-x'
/** Never held in a window: the number to call, Help, and every red button for a person who is hurt. */
export const TO_HELP = FREE
/** A list that is open over the window: Escape is for it. */
const LISTS = '[role="listbox"], [role="menu"]'

let heldUntil = 0
/** A card came, went, or changed: the ground rests. */
export const restGround = (now = Date.now()): void => {
  heldUntil = now + SAME_PLACE.holdMs
}

let insideUntil = 0
const INSIDE_MS = 600
/** What stands in the window has moved: the finger may be on its way to another place. */
export const restInside = (now = Date.now()): void => {
  insideUntil = now + INSIDE_MS
}

let pageUntil = 0
/** The page, and the card itself where it stands at the foot. */
const PAGE = '.nds-floor-frame-main, .fw-bk-used'
/** A card came into the page by itself, changed, or went: every row under it moved. */
export const restPage = (now = Date.now()): void => {
  pageUntil = now + INSIDE_MS
}

/** What a press on the ground does now. */
export const groundDoes = (until: number, now: number, worked: boolean): 'rest' | 'ask' | 'close' => (now < until ? 'rest' : worked ? 'ask' : 'close')

/** A form that came filled in (a draft, a pick of its own) counts as worked in: the person takes it for theirs. */
export function filledIn(dialog: Pick<Element, 'querySelectorAll' | 'querySelector'>): boolean {
  const fields = [...dialog.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(FIELDS)]
  return fields.some((field) => !field.readOnly && field.value.trim() !== '') || (fields.length > 0 && dialog.querySelector(PICKED) !== null)
}

const SHOWN = 'data-look-here'
const SHOWN_MS = 1_200

/** `ask`: draws the question; its answer "close" is `close`, which presses the window's own ×. */
export function guardGround(ask: (close: () => void) => void, target: Window = window): () => void {
  const touched = new WeakSet<Element>()
  const windowOf = (element: Element | null) => element?.closest('[role="dialog"]') ?? null
  const elementOf = (event: Event) => (event.target instanceof Element ? event.target : null)
  const crossOf = (dialog: Element | null) => dialog?.querySelector<HTMLButtonElement>(CLOSE) ?? null
  const worked = (dialog: Element | null) => dialog !== null && (touched.has(dialog) || filledIn(dialog))
  const stop = (event: Event) => {
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  const onWork = (event: Event) => {
    const element = elementOf(event)
    const dialog = windowOf(element)
    if (dialog && !element?.closest(CARD)) touched.add(dialog)
  }
  /** Held: the window itself says why it does not close. */
  const asks = (event: Event, dialog: Element | null) => {
    const cross = crossOf(dialog)
    if (!cross || cross.getAttribute('aria-disabled') === 'true') return
    stop(event)
    ask(() => cross.click())
  }
  const onPress = (event: Event) => {
    const element = elementOf(event)
    if (!element) return
    if (element.closest(CARD)) return restGround()
    if (element.matches(GROUND)) {
      const dialog = element.querySelector(':scope > [role="dialog"]')
      const does = groundDoes(heldUntil, Date.now(), worked(dialog))
      if (does === 'close') return
      if (does === 'ask') return asks(event, dialog)
      stop(event)
      const cross = crossOf(dialog)
      cross?.setAttribute(SHOWN, 'true')
      target.setTimeout(() => cross?.removeAttribute(SHOWN), SHOWN_MS)
      return
    }
    if (Date.now() < insideUntil && windowOf(element) && !element.closest(TO_HELP) && (event as MouseEvent).detail > 0) return stop(event)
    if (Date.now() < pageUntil && !windowOf(element) && element.closest(PAGE) && !element.closest(TO_HELP) && (event as MouseEvent).detail > 0) return stop(event)
    if (element.closest(PICKS)) onWork(event)
  }
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
    const dialog = topWindow(target.document)
    if (!dialog?.parentElement?.matches(GROUND) || !worked(dialog)) return
    if (elementOf(event)?.getAttribute('aria-expanded') === 'true' || [...target.document.querySelectorAll(LISTS)].some((list) => list.getClientRects().length > 0 && !list.closest('[inert]'))) return
    asks(event, dialog)
  }
  target.addEventListener('input', onWork, true)
  target.addEventListener('change', onWork, true)
  target.addEventListener('click', onPress, true)
  target.addEventListener('keydown', onKey, true)
  return () => {
    target.removeEventListener('input', onWork, true)
    target.removeEventListener('change', onWork, true)
    target.removeEventListener('click', onPress, true)
    target.removeEventListener('keydown', onKey, true)
  }
}
