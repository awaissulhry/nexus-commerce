/**
 * After a press at the foot of a long page the answer stands above it: the part that says it comes into view, once the page is drawn again.
 * The page's own top when no part is named. `write`: it is a field that waits for words, so the hand can type at once.
 */
export function bringIntoView(id = 'main-content', write = false): void {
  if (typeof window === 'undefined') return
  window.requestAnimationFrame(() =>
    window.requestAnimationFrame(() => {
      const part = document.getElementById(id)
      if (write) part?.focus({ preventScroll: true })
      // One that is taller than half the screen shows its beginning: in the middle, its first words would be above the edge.
      part?.scrollIntoView({ block: id === 'main-content' || part.offsetHeight > window.innerHeight / 2 ? 'start' : 'center' })
    }),
  )
}

/** What stands in a window says something new: it begins at its top again. False: it stands in no window, or was there already. */
export function windowToTop(part: Element | null): boolean {
  const dialog = part?.closest('[role="dialog"]')
  if (!part || !dialog) return false
  for (let box = part.parentElement; box && dialog.contains(box); box = box.parentElement) {
    if (box.scrollTop === 0) continue
    box.scrollTop = 0
    return true
  }
  return false
}
