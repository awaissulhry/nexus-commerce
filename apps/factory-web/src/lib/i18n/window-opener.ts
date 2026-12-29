import { useCallback, useRef } from 'react'

/**
 * Where the focus goes when a window closes: back to the button that opened it. A button is often drawn anew meanwhile (it was held while the window was
 * read, so its hint stood around it), and the one that was pressed is no longer on the page: then its twin is taken, the button that says the same, in
 * the same place among those that do.
 */
export interface Opener {
  readonly element: HTMLElement
  readonly words: string
  /** Which one it is of those that say the same. */
  readonly place: number
}

const PRESSED = 'button, a[href], [role="button"], [role="menuitem"]'
const wordsOf = (element: Element): string => (element.getAttribute('aria-label') ?? element.textContent ?? '').replace(/\s+/g, ' ').trim()
const twins = (page: Pick<ParentNode, 'querySelectorAll'>, words: string): HTMLElement[] => Array.from(page.querySelectorAll<HTMLElement>(PRESSED)).filter((element) => wordsOf(element) === words)

export function openerNow(page: Document = document): Opener | null {
  const element = page.activeElement as HTMLElement | null
  if (!element || element === page.body || !element.matches(PRESSED)) return null
  const words = wordsOf(element)
  return { element, words, place: Math.max(0, twins(page, words).indexOf(element)) }
}

/** The button now: itself while it is there, else its twin; null: the page has none (the window's own rule goes on). */
export function openerAgain(opener: Opener | null, page: Pick<ParentNode, 'querySelectorAll'> = document): HTMLElement | null {
  if (!opener || opener.element.isConnected) return opener?.element ?? null
  if (opener.words === '') return null
  const same = twins(page, opener.words)
  return same[opener.place] ?? same[0] ?? null
}

/** Put on the button that opens the page's own window, for the time the window opens by itself (an address, a press on the page before). */
export const WINDOW_DOOR = { 'data-window-door': '' } as const
/** Where a window leaves the person that nobody opened here: at the button that opens it, else at the page itself, never at nothing. */
export const doorHere = (page: Pick<ParentNode, 'querySelector'> = document): HTMLElement | null =>
  page.querySelector<HTMLElement>('[data-window-door]:not(:disabled)') ?? page.querySelector<HTMLElement>('#main-content[tabindex]')

/**
 * The page itself takes the focus where it stands: nothing moves. On a phone the head of the portal moves along with the page, and the browser
 * brought the page's own top to the edge: the head was gone. Null: it is done, the window has nothing more to do.
 */
export function onThePage(here: HTMLElement | null): HTMLElement | null {
  if (here?.id !== 'main-content') return here
  here.focus({ preventScroll: true })
  return null
}

/** For a window: where its focus goes as it closes, unless its page says so itself. Read as it opens, before the window takes the focus. */
export function useWayBack(open: boolean | undefined): () => HTMLElement | null {
  const was = useRef(false)
  const opener = useRef<Opener | null>(null)
  /** Nothing had the focus as it opened: no button of this page was pressed. */
  const alone = useRef(false)
  if (open && !was.current && typeof document !== 'undefined') {
    opener.current = openerNow()
    alone.current = !document.activeElement || document.activeElement === document.body
  }
  was.current = !!open
  return useCallback(() => (alone.current ? onThePage(doorHere()) : openerAgain(opener.current)), [])
}
