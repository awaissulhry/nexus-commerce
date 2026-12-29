/**
 * Esc in a box with suggestions that stands in a window. The design system's box keeps every Esc for itself, also when its list is closed, so the
 * window never heard it. While the list is open Esc closes the list; closed, it is the window's: it gets an Esc of its own, and the words
 * stay as they are (a window that asks before it closes finds them again).
 */
export function escIsTheWindows(box: { getAttribute(name: string): string | null; closest(selector: string): Element | null }): Element | null {
  return box.getAttribute('aria-expanded') === 'true' ? null : box.closest('[aria-modal="true"]')
}

/** For as long as the box is on the page; gives back the way to stop. */
export function handEscOn(box: HTMLInputElement): () => void {
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.isComposing) return
    const window = escIsTheWindows(box)
    if (!window) return
    event.stopPropagation()
    event.preventDefault()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }))
  }
  box.addEventListener('keydown', onKey)
  return () => box.removeEventListener('keydown', onKey)
}
