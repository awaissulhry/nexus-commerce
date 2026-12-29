import { putAway, watchStill } from './still'

/**
 * A hint that is open stays at its button. The design system places it when it opens and when something scrolls; when rows come in above (a list read
 * again, a message) the button moves and nothing scrolls, and the hint pointed at another thing. While a hint is open its button is looked at once
 * a frame; nothing runs while none is.
 */
const HINT = '.nds-tooltip--portal'

interface Spot { readonly left: number; readonly top: number; readonly width: number }
export const moved = (before: Spot | null, now: Spot): boolean => before !== null && (Math.abs(before.left - now.left) >= 1 || Math.abs(before.top - now.top) >= 1 || Math.abs(before.width - now.width) >= 1)

/** The hints that are open: each is a child of the page itself, with the id its button names. */
export function openHints(page: Document): { readonly hint: HTMLElement; readonly button: HTMLElement }[] {
  return [...page.body.children].flatMap((child) => {
    if (!(child as HTMLElement).matches(HINT)) return []
    const id = child.querySelector('[role="tooltip"]')?.id
    const button = id ? page.querySelector<HTMLElement>(`[aria-describedby~="${CSS.escape(id)}"]`) : null
    return button ? [{ hint: child as HTMLElement, button }] : []
  })
}

/** Watches the page until the function it gives back is called. */
export function followHints(page: Document = document): () => void {
  const spots = new WeakMap<HTMLElement, Spot>()
  const still = watchStill(page)
  let frame = 0
  const look = () => {
    const hints = openHints(page)
    frame = hints.length > 0 ? requestAnimationFrame(look) : 0
    for (const { hint, button } of hints) {
      const now = button.getBoundingClientRect()
      const was = spots.get(hint) ?? null
      if (was !== null && !moved(was, now)) continue
      // The design system places an open hint anew at a scroll. The place is written down only then: a slow move adds up, frame by frame.
      if (was !== null) hint.dispatchEvent(new Event('scroll'))
      spots.set(hint, { left: now.left, top: now.top, width: now.width })
    }
  }
  const born = new MutationObserver(() => {
    if (still.came()) for (const { hint, button } of openHints(page)) if (!spots.has(hint)) putAway(button)
    if (frame === 0) frame = requestAnimationFrame(look)
  })
  born.observe(page.body, { childList: true })
  // Who types reads no hint: one that a small move of the mouse opened goes with the first letter.
  const typed = () => {
    for (const { button } of openHints(page)) putAway(button)
  }
  page.addEventListener('input', typed, true)
  return () => {
    born.disconnect()
    still.stop()
    page.removeEventListener('input', typed, true)
    cancelAnimationFrame(frame)
    frame = 0
  }
}
