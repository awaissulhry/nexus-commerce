/**
 * Where the messages stand on the page, measured when one comes. At the foot in the middle there may be a bar (a phone's main bar, the page's own
 * act, what to do with the ticked rows), the box of a chat, or a window's buttons, and a message must lie on none of them. The bars are found by
 * what they are (fixed or sticky at the foot; the foot of a drawer), not by name, so a new one needs no word here. Nothing is looked at while no message is drawn, and
 * no rule of a stylesheet asks what the page has inside (that styles the whole page again with each part that comes or goes).
 *
 * A message with a button is IN an open window, above its buttons (./windows.ts). One of words alone is drawn over the page: here it is kept off
 * those buttons too.
 */
import { topWindow, watchWindows } from './windows'

export interface Seen {
  readonly width: number
  readonly height: number
  /** A window is open over the page: where its buttons are, with the messages that stand over them in it (null: it has neither at its foot). */
  readonly window: { readonly buttons: { readonly top: number; readonly bottom: number } | null } | null
  /** The open chat: where it begins, whether it takes the whole page, and where its head ends. */
  readonly chat: { readonly left: number; readonly whole: boolean; readonly headEnds: number } | null
  /** A record's messages docked at the end of the page: where they begin. */
  readonly dockLeft: number | null
  /** Where the bars at the foot begin (the page's height: there are none), between these two edges. */
  readonly barsBegin: (left: number, right: number) => number
}

export interface Stand {
  readonly at: 'top' | 'foot'
  /** So far from that edge. */
  readonly off: number
  /** So much at the end of the page is taken. */
  readonly side: number
  /** It stands in what begins here, not in the page: inside a wide chat, never across its edge. */
  readonly start?: number
}

/** The least room a message is read in; a chat that leaves less has the page for itself. */
const ROOM = 240
/** So much of the foot a message takes: a small window in the middle of the page ends above it. */
const TAKES = 160

export function standOf(seen: Seen): Stand {
  if (seen.window) {
    const { buttons } = seen.window
    return { at: 'foot', off: buttons && buttons.bottom > seen.height - TAKES ? seen.height - buttons.top : 0, side: 0 }
  }
  const { chat } = seen
  // The box where one writes is at the foot, with the newest message over it: the message stands under the head.
  if (chat && (chat.whole || chat.left < ROOM)) return { at: 'top', off: Math.min(chat.headEnds, seen.height / 2), side: 0, ...(chat.left > 0 ? { start: chat.left } : {}) }
  const right = Math.min(chat?.left ?? seen.width, seen.dockLeft !== null && seen.dockLeft >= ROOM ? seen.dockLeft : seen.width)
  return { at: 'foot', off: Math.min(seen.height - seen.barsBegin(0, right), seen.height / 2), side: seen.width - right }
}

const drawn = (element: Element | null): DOMRect | null => {
  const box = element?.getBoundingClientRect()
  return box && box.width > 0 && box.height > 0 ? box : null
}

/** So far over the edge, or over the bar that was found, the next one is looked for: one that lies on it, and one with a gap under it. */
const LOOKS = [14, 34]

/** What is pressed at the foot of a window: its buttons, and the messages with a button that stand in it (./windows.ts puts them over those). */
export function buttonsOf(window: Pick<ParentNode, 'querySelectorAll'>): { top: number; bottom: number } | null {
  const boxes = Array.from(window.querySelectorAll('.nds-modal-f, .nds-drawer-f, .fw-undo-window'), drawn).filter((box) => box !== null)
  return boxes.length > 0 ? { top: Math.min(...boxes.map((box) => box.top)), bottom: Math.max(...boxes.map((box) => box.bottom)) } : null
}

/** Bars lie one over the other (the act of the page over the main bar): look again over each one that is found. */
function barsBegin(page: Document, left: number, right: number, height: number): number {
  const view = page.defaultView!
  let begin = height
  for (let turn = 0; turn < 4; turn++) {
    let found = begin
    for (const part of [0.1, 0.3, 0.5, 0.7, 0.9])
      for (const over of LOOKS)
        for (const element of page.elementsFromPoint(left + (right - left) * part, begin - over)) {
          if (element.closest('.nds-toasts, [data-done]')) continue
          const { position, bottom } = view.getComputedStyle(element)
          // Sticky at the foot has a `bottom`; the first column of a table, or its head, has none.
          // The foot of a drawer beside the page (on a phone: over it) stands in the drawer, which is no bar itself: it is as high as the page.
          if (!element.matches('.nds-drawer-f') && position !== 'fixed' && (position !== 'sticky' || bottom === 'auto')) continue
          const box = element.getBoundingClientRect()
          if (box.height <= height * 0.4) found = Math.min(found, box.top)
        }
    if (found >= begin) return begin
    begin = found
  }
  return begin
}

/** What stands on the page now. */
export function seenOn(page: Document): Seen {
  const width = page.documentElement.clientWidth
  const height = page.defaultView!.innerHeight
  const panel = page.querySelector('.fw-cp')
  const chat = drawn(panel)
  const heads = Array.from(panel?.querySelectorAll('.fw-cp-head, .fw-cpp-head') ?? [], (head) => drawn(head)?.bottom ?? 0)
  const whole = page.querySelector("[data-thread='open'] .fw-rt-composer")
  const window = topWindow(page)
  return {
    width,
    height,
    window: window && { buttons: buttonsOf(window) },
    chat: chat && panel ? { left: chat.left, whole: panel.matches('.is-phone, .is-big'), headEnds: Math.max(chat.top, ...heads) } : null,
    dockLeft: drawn(page.querySelector("[data-mode='docked'] > .fw-prf-dock"))?.left ?? null,
    barsBegin: (left, right) => Math.min(barsBegin(page, left, right, height), drawn(whole)?.top ?? height),
  }
}

/** A message whose time is over, or one that stands in a window, is not drawn here. */
const LIVE = ':scope > .nds-toast:not(:has(.fw-undo-over, .fw-undo-away))'
const OVER = ':scope > .nds-toast:not(:has(.fw-undo-over))'
const PAUSE_MS = 100

/** Keeps the page's messages clear of what stands there, from now until it is stopped. */
export function keepClear(page: Document = document): () => void {
  let host: HTMLElement | null = null
  let leave: (() => void) | null = null
  let pulled: (() => void) | null = null

  const stand = () => {
    if (!host?.querySelector(LIVE)) return
    pulled?.()
    const { at, off, side, start = 0 } = standOf(seenOn(page))
    host.dataset.stands = at
    host.style.setProperty('--fw-msg-off', `${Math.round(off)}px`)
    host.style.setProperty('--fw-msg-side', `${Math.round(side)}px`)
    host.style.setProperty('--fw-msg-start', `${Math.round(start)}px`)
  }
  const follow = () => {
    if (!host?.querySelector(OVER)) {
      leave?.()
      leave = null
      return
    }
    stand()
    if (leave) return
    const view = page.defaultView!
    let timer = 0
    const soon = () => {
      timer ||= view.setTimeout(() => {
        timer = 0
        follow()
      }, PAUSE_MS)
    }
    const unwatch = watchWindows(soon)
    view.addEventListener('resize', soon)
    // The chat is pulled wider while a message stands: only its width changes, nothing comes or goes.
    const widths = new ResizeObserver(soon)
    let panel: Element | null = null
    pulled = () => {
      const now = page.querySelector('.fw-cp')
      if (now === panel) return
      widths.disconnect()
      panel = now
      if (panel) widths.observe(panel)
    }
    pulled()
    leave = () => {
      unwatch()
      widths.disconnect()
      pulled = null
      view.removeEventListener('resize', soon)
      view.clearTimeout(timer)
    }
  }

  const messages = new MutationObserver(follow)
  const find = () => {
    const next = page.querySelector<HTMLElement>('body > .nds-toasts:not(.nds-toasts-fallback)')
    if (next === host) return
    host = next
    messages.disconnect()
    if (host) messages.observe(host, { childList: true })
    follow()
  }
  const places = new MutationObserver(find)
  places.observe(page.body, { childList: true })
  find()
  return () => {
    places.disconnect()
    messages.disconnect()
    leave?.()
  }
}
