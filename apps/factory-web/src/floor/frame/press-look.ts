/**
 * The button under a finger answers at once, before anything is worked out.
 *
 * A small phone needs a quarter of a second to work out what a press changes, and until then nothing moved: the finger presses again, and again. The
 * browser's own look of a pressed button (`:active`) comes late on a phone, or not at all for a quick tap. So the floor marks the button itself, in the
 * moment the finger comes down and without the page's own work: `data-pressed`, drawn in ../floor.css.
 *
 *   - it stays a moment after the finger has left, so that a quick tap is seen too
 *   - a finger that scrolls presses nothing: the mark goes at once
 *   - a held button (`aria-disabled`) stays as it is: it says its reason; one that rests for a moment (`data-not-yet`) takes no press, so it shows none
 *   - the keys of a PIN are not marked: a mark that stays tells the PIN to whoever stands behind
 */
const PRESSES = 'button, a[href], [role="button"], [role="radio"], [role="tab"]'
const TAKES_NONE = ':disabled, [aria-disabled="true"], [data-not-yet], .nds-floor-pin-key'
/** How long the mark is seen, counted from the finger coming down. */
const SEEN_MS = 300

type Marked = Pick<Element, 'setAttribute' | 'removeAttribute'>

/** The button that a finger pressed, if it takes a press. */
export function pressedAt(target: EventTarget | null): Element | null {
  const button = (target as Partial<Element> | null)?.closest?.(PRESSES) ?? null
  return button && !button.matches(TAKES_NONE) ? button : null
}

export function watchPresses(page: Pick<Document, 'addEventListener' | 'removeEventListener'>): () => void {
  let marked: Marked | null = null
  let since = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const clear = () => {
    clearTimeout(timer)
    marked?.removeAttribute('data-pressed')
    marked = null
  }
  const down = (event: Event) => {
    clear()
    marked = pressedAt(event.target)
    marked?.setAttribute('data-pressed', 'true')
    since = Date.now()
  }
  const up = () => {
    clearTimeout(timer)
    timer = setTimeout(clear, Math.max(0, since + SEEN_MS - Date.now()))
  }
  page.addEventListener('pointerdown', down, true)
  page.addEventListener('pointerup', up, true)
  page.addEventListener('pointercancel', clear, true)
  return () => {
    clear()
    page.removeEventListener('pointerdown', down, true)
    page.removeEventListener('pointerup', up, true)
    page.removeEventListener('pointercancel', clear, true)
  }
}

const waiting = new Set<string>()

/**
 * Does the work of a press after the phone has drawn the pressed button: one picture later. A page that is not in sight draws none, so it never waits
 * long. `button`: a second tap at the same button in that moment is the same press.
 */
export function afterLook(button: string, work: () => void): void {
  if (waiting.has(button)) return
  waiting.add(button)
  const go = () => {
    if (waiting.delete(button)) work()
  }
  requestAnimationFrame(() => setTimeout(go))
  setTimeout(go, 100)
}
