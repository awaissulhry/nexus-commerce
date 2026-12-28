/**
 * Go to a part of a long page and stay there until the page is quiet. The parts above it often load after the jump (a table of a thousand
 * rows): the part that was asked for slid away, and the person stood in the middle of another list.
 *
 * It holds while the page still grows, at most `HOLD_MS`, and lets go at once when the person scrolls, presses or types.
 * Answers a function that ends it: call it when the page or the part changes.
 */
export const HOLD_MS = 10_000
const HANDS = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const

export function stayAt(part: Element, how: { smooth?: boolean; page?: Element | null } = {}): () => void {
  const go = (behavior: ScrollBehavior) => part.scrollIntoView({ behavior, block: 'start' })
  go(how.smooth ? 'smooth' : 'auto')
  const page = how.page ?? part.parentElement
  if (!page || typeof ResizeObserver === 'undefined') return () => {}
  // The first word of the observer is the size of now: no change yet.
  let first = true
  const seen = new ResizeObserver(() => { if (first) first = false; else go('auto') })
  let ended = false
  const end = () => {
    if (ended) return
    ended = true
    seen.disconnect()
    window.clearTimeout(timer)
    for (const hand of HANDS) window.removeEventListener(hand, end, true)
  }
  const timer = window.setTimeout(end, HOLD_MS)
  for (const hand of HANDS) window.addEventListener(hand, end, { capture: true, passive: true })
  seen.observe(page)
  return end
}
