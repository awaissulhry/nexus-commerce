/**
 * A number to call, and the way to Help, ask nothing. A page with something that is not saved has the browser ask before it is left, and for the browser a tap
 * on a number leaves the page too: the question stood before the call to the ambulance, and until somebody answered it the page did nothing else either. So
 * after a tap on such a link the browser's own event reaches no page. Everything else asks as before.
 *
 * Only the browser's: the office sends the same event itself, to hear whether a move would lose something (production/calls/alarm/leaving.ts).
 */
const CALLS = 'a[href^="tel:"], a[href^="/floor/help"]'
/** The browser asks at once after the tap, or not at all. */
export const CALLS_MS = 5_000

/**
 * It must listen before any page does: a browser calls the listeners of this event in the order they came, whatever `capture` says (seen in Chromium, with
 * real taps).
 */
export function watchCallsFirst(page: Window): void {
  let tappedAt = -Infinity
  const click = (event: Event): void => {
    tappedAt = (event.target as Partial<Element> | null)?.closest?.(CALLS) ? page.performance.now() : -Infinity
  }
  const leave = (event: Event): void => {
    if (event.isTrusted && page.performance.now() - tappedAt < CALLS_MS) event.stopImmediatePropagation()
  }
  page.addEventListener('click', click, { capture: true })
  page.addEventListener('beforeunload', leave)
}
