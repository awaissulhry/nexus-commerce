import { useEffect } from 'react'

/**
 * The focus stays in an open window. A part that has it is often drawn anew or switched off while the window reads or saves (its X is held first and free
 * a moment later); the browser then leaves the focus nowhere: Tab starts at the top of the page and nothing is read aloud.
 *
 * It goes back to the same part where that is sure: the only one in the window that says so, before and now, and newly drawn. In every other case to the window itself, never
 * to another part: the person may still be pressing or typing, and the next key must not act on something else (forty lines with "Remove", Enter held a
 * little long). From the window Tab goes on to its first part, and Esc closes it. Where the person or the page put the focus, it stays.
 */
const PARTS = 'button, a[href], input, select, textarea, [tabindex]'
const WINDOW = '[role="dialog"], [role="alertdialog"]'
/** The browser lets go of a part that is switched off, and a window gives the focus back, a moment after the change. */
const A_MOMENT = 60

export interface Held {
  readonly last: HTMLElement
  readonly dialog: HTMLElement
  /** No other part of the window said the same when this one took the focus. */
  readonly only: boolean
  /** What stood in the window then: one of these is never the same part drawn anew ("Remove line 5" is line 6 once line 5 is out). */
  readonly there: ReadonlySet<Element>
}

const nameOf = (element: Element): string => (element.getAttribute('aria-label') ?? element.textContent ?? '').replace(/\s+/g, ' ').trim()
const sameIn = (dialog: HTMLElement, last: HTMLElement): HTMLElement[] => {
  const name = nameOf(last)
  return name === '' ? [] : Array.from(dialog.querySelectorAll<HTMLElement>(PARTS)).filter((part) => part.tagName === last.tagName && nameOf(part) === name)
}
const takesIt = (element: HTMLElement): boolean => element.tabIndex >= 0 && !element.matches(':disabled') && !element.closest('[inert], [hidden]') && element.getClientRects().length > 0

export const heldNow = (last: HTMLElement, dialog: HTMLElement): Held => ({ last, dialog, only: sameIn(dialog, last).length === 1, there: new Set(dialog.querySelectorAll(PARTS)) })

/** Where the focus goes when that part can hold it no more; null: it still can. */
export function focusHome({ last, dialog, only, there }: Held): HTMLElement | null {
  if (last.isConnected) return last.matches(':disabled') ? dialog : null
  const same = only ? sameIn(dialog, last) : []
  return same.length === 1 && !there.has(same[0]!) && takesIt(same[0]!) ? same[0]! : dialog
}

export function useFocusStays(open: boolean | undefined): void {
  useEffect(() => {
    if (!open) return
    let held: Held | null = null
    let later: ReturnType<typeof setTimeout> | undefined
    // A key that is still down would press what gets the focus: the window holds it until the key is up.
    let keyDown = false
    let waiting: Held | null = null
    const nowhere = () => !document.activeElement || document.activeElement === document.body
    const note = () => {
      const last = document.activeElement as HTMLElement | null
      if (!last || last === document.body) return
      const dialog = last.closest<HTMLElement>(WINDOW)
      held = dialog ? heldNow(last, dialog) : null
    }
    const look = () => {
      if (!held || !nowhere()) return
      if (!held.dialog.isConnected) return
      const home = focusHome(held)
      if (!home) return
      const was = held
      ;(keyDown ? was.dialog : home).focus({ preventScroll: true })
      waiting = keyDown ? was : null
    }
    // Once more a moment later: a part that was switched off, or a second window that closed and whose button is gone: then the window below it.
    const lookAgain = () => {
      if (!held || !nowhere()) return
      if (held.dialog.isConnected) look()
      else Array.from(document.querySelectorAll<HTMLElement>('[aria-modal="true"]')).at(-1)?.focus({ preventScroll: true })
    }
    // The window took the focus already, before this began to look.
    note()
    const watch = new MutationObserver(() => {
      if (!held) return
      look()
      if (held.dialog.isConnected && !(held.last.isConnected && held.last.matches(':disabled'))) return
      clearTimeout(later)
      later = setTimeout(lookAgain, A_MOMENT)
    })
    watch.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] })
    const down = () => void (keyDown = true)
    const up = () => {
      keyDown = false
      const was = waiting
      waiting = null
      if (was && document.activeElement === was.dialog) focusHome(was)?.focus({ preventScroll: true })
    }
    document.addEventListener('focusin', note)
    document.addEventListener('keydown', down, true)
    document.addEventListener('keyup', up, true)
    window.addEventListener('blur', up)
    return () => {
      watch.disconnect()
      clearTimeout(later)
      document.removeEventListener('focusin', note)
      document.removeEventListener('keydown', down, true)
      document.removeEventListener('keyup', up, true)
      window.removeEventListener('blur', up)
    }
  }, [open])
}
