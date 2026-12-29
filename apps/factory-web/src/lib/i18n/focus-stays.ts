import { useEffect } from 'react'

/**
 * The focus stays in an open window. A part that has it is often drawn anew or switched off while the window reads or saves (its X is held first and free
 * a moment later); the browser then leaves the focus nowhere: Tab starts at the top of the page and nothing is read aloud. Then it goes to the part that
 * says the same now; else to the part the window names (`data-autofocus`), its first part, or the window itself. Where the person or the page put the
 * focus, it stays.
 */
const PARTS = 'button, a[href], input, select, textarea, [tabindex]'
const WINDOW = '[role="dialog"], [role="alertdialog"]'
const nameOf = (element: Element): string => (element.getAttribute('aria-label') ?? element.textContent ?? '').replace(/\s+/g, ' ').trim()
const takesIt = (element: HTMLElement): boolean => element.tabIndex >= 0 && !element.matches(':disabled') && !element.closest('[inert], [hidden]') && element.getClientRects().length > 0

/** Where the focus goes when `last`, a part of this window, can hold it no more; null: it still can. */
export function focusHome(last: HTMLElement, dialog: HTMLElement): HTMLElement | null {
  const gone = !last.isConnected
  if (!gone && !last.matches(':disabled')) return null
  // Switched off (a press that is running): the window itself, so nothing else is said to be chosen.
  if (!gone) return dialog
  const parts = Array.from(dialog.querySelectorAll<HTMLElement>(PARTS)).filter(takesIt)
  const name = nameOf(last)
  return (name === '' ? undefined : parts.find((part) => part.tagName === last.tagName && nameOf(part) === name)) ?? parts.find((part) => part.matches('[data-autofocus], [autofocus]')) ?? parts[0] ?? dialog
}

export function useFocusStays(open: boolean | undefined): void {
  useEffect(() => {
    if (!open) return
    let held: { readonly last: HTMLElement; readonly dialog: HTMLElement } | null = null
    const note = () => {
      const last = document.activeElement as HTMLElement | null
      const dialog = last?.closest<HTMLElement>(WINDOW) ?? null
      if (last && last !== document.body) held = dialog ? { last, dialog } : null
    }
    // The window took the focus already, before this began to look.
    note()
    const look = new MutationObserver(() => {
      if (!held || !held.dialog.isConnected || (document.activeElement && document.activeElement !== document.body)) return
      focusHome(held.last, held.dialog)?.focus()
    })
    look.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] })
    document.addEventListener('focusin', note)
    return () => {
      look.disconnect()
      document.removeEventListener('focusin', note)
    }
  }, [open])
}
