/**
 * Where a message with a button stands. A window that is open makes everything under it inert, the message at the foot of the page too: it is
 * seen there and cannot be pressed. So while a window is open the message stands INSIDE the one on top, between its body and its buttons
 * (it takes room there and covers nothing); with no window, at the foot of the page. Plain DOM, so its rules are held without a browser.
 */

/** The design system's own windows. A page that draws itself over the whole screen (a paper before it is printed) is none: the message stands over it. */
const WINDOWS = '.nds-modal[aria-modal="true"], .nds-drawer[aria-modal="true"], .nds-drawer-ovcard[aria-modal="true"]'
/**
 * "Someone is hurt" and "I am coming" (areas/production/calls/alarm) take no message in: "your press arrived" would be read there as "they know that I am coming".
 * It waits under them, at the foot of the page. They are windows all the same: a notice that waits while one is open (./done-at-foot.ts) waits for them too.
 */
const TAKES_NONE_IN = '.fw-hurt-screen, .fw-hurt-coming'
const BUTTONS = ['nds-modal-f', 'nds-drawer-f']
const HOST = 'fw-undo-window'

/** The window on top: the design system makes every other one inert; of the rest (a drawer opened over a window) the last in the page. */
export function topWindow(page: Pick<ParentNode, 'querySelectorAll'> = document): HTMLElement | null {
  let top: HTMLElement | null = null
  for (const window of page.querySelectorAll<HTMLElement>(WINDOWS)) if (window.closest('[inert]') === null) top = window
  return top
}

/** Calls `look` when a window may have opened, closed or gone under another one. Returns the way to stop. */
export function watchWindows(look: () => void): () => void {
  const watch = new MutationObserver(look)
  watch.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['inert'] })
  return () => watch.disconnect()
}

/** A place in this window for the message with this number (a later message has a higher one): the newest first, all above the buttons. */
export function placeIn(window: HTMLElement, number: number): { readonly slot: HTMLElement; readonly leave: () => void } {
  const page = window.ownerDocument
  const inside = (names: readonly string[]) => Array.from(window.children).find((child) => names.some((name) => child.classList.contains(name))) as HTMLElement | undefined
  let host = inside([HOST])
  if (!host) {
    host = page.createElement('div')
    host.className = HOST
    window.insertBefore(host, inside(BUTTONS) ?? null)
  }
  const slot = page.createElement('div')
  slot.dataset.number = String(number)
  host.insertBefore(slot, Array.from(host.children).find((other) => Number((other as HTMLElement).dataset.number) < number) ?? null)
  return {
    slot,
    leave: () => {
      slot.remove()
      if (host.childElementCount === 0) host.remove()
      // The pressed button went with its message: the focus stays in the window, not at the start of the page.
      if (window.isConnected && (page.activeElement === null || page.activeElement === page.body)) window.focus({ preventScroll: true })
    },
  }
}

/** Where a message stands now. */
export interface Stands {
  /** Its place in the open window on top; null: at the foot of the page. */
  readonly slot: HTMLElement | null
  /** The text a screen reader heard already, where the message stood before: that one is not said again here. */
  readonly heard: string | null
}

/** A text that stood shorter than this was not heard: its window closed in the same moment. */
const HEARD_MS = 1_000

/** Keeps one message where it can be pressed, from now until it is stopped: `onMove` at once, and whenever another window is on top. */
export function followTop(number: number, said: () => string, onMove: (stands: Stands) => void): () => void {
  let window: HTMLElement | null | undefined
  let since = 0
  let heard: string | null = null
  let leave: (() => void) | null = null
  const look = (): void => {
    const top = topWindow()
    if (top === window) return
    if (window !== undefined && Date.now() - since >= HEARD_MS) heard = said()
    const left = leave
    const place = top && !top.matches(TAKES_NONE_IN) ? placeIn(top, number) : null
    window = top
    since = Date.now()
    leave = place?.leave ?? null
    onMove({ slot: place?.slot ?? null, heard })
    left?.()
  }
  look()
  const stop = watchWindows(look)
  return () => {
    stop()
    leave?.()
  }
}
