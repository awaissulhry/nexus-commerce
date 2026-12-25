/**
 * Where the messages stand on the page, measured when one comes. At the foot in the middle there may be a bar (a phone's main bar, the page's own
 * act, what to do with the ticked rows), the box of a chat, or a window's buttons, and a message must lie on none of them. The bars are found by
 * what they are (fixed or sticky at the foot), not by name, so a new one needs no word here. Nothing is looked at while no message is drawn, and
 * no rule of a stylesheet asks what the page has inside (that styles the whole page again with each part that comes or goes).
 *
 * A message with a button is IN an open window (./windows.ts); here such a page only keeps the ones of words alone off the window's buttons.
 */
import { topWindow, watchWindows } from './windows'

export interface Seen {
  readonly width: number
  readonly height: number
  /** A window is open over the page. */
  readonly window: boolean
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
}

/** The least room a message is read in; a chat that leaves less has the page for itself. */
const ROOM = 240

export function standOf(seen: Seen): Stand {
  if (seen.window) return { at: 'top', off: 0, side: 0 }
  const { chat } = seen
  // The box where one writes is at the foot, with the newest message over it: the message stands under the head.
  if (chat && (chat.whole || chat.left < ROOM)) return { at: 'top', off: Math.min(chat.headEnds, seen.height / 2), side: 0 }
  const right = Math.min(chat?.left ?? seen.width, seen.dockLeft !== null && seen.dockLeft >= ROOM ? seen.dockLeft : seen.width)
  return { at: 'foot', off: Math.min(seen.height - seen.barsBegin(0, right), seen.height / 2), side: seen.width - right }
}

const drawn = (element: Element | null): DOMRect | null => {
  const box = element?.getBoundingClientRect()
  return box && box.width > 0 && box.height > 0 ? box : null
}

/** Bars lie one over the other (the act of the page over the main bar): look again over each one that is found. */
function barsBegin(page: Document, left: number, right: number, height: number): number {
  const view = page.defaultView!
  let begin = height
  for (let turn = 0; turn < 4; turn++) {
    let found = begin
    for (const part of [0.1, 0.3, 0.5, 0.7, 0.9])
      for (const element of page.elementsFromPoint(left + (right - left) * part, begin - 14)) {
        if (element.closest('.nds-toasts')) continue
        const { position } = view.getComputedStyle(element)
        if (position !== 'fixed' && position !== 'sticky') continue
        const box = element.getBoundingClientRect()
        if (box.height <= height * 0.4) found = Math.min(found, box.top)
      }
    if (found >= begin) return begin
    begin = found
  }
  return begin
}

function look(page: Document): Seen {
  const width = page.documentElement.clientWidth
  const height = page.defaultView!.innerHeight
  const panel = page.querySelector('.fw-cp')
  const chat = drawn(panel)
  const heads = Array.from(panel?.querySelectorAll('.fw-cp-head, .fw-cpp-head') ?? [], (head) => drawn(head)?.bottom ?? 0)
  const whole = page.querySelector("[data-thread='open'] .fw-rt-composer")
  return {
    width,
    height,
    window: topWindow(page) !== null,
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

  const stand = () => {
    if (!host?.querySelector(LIVE)) return
    const { at, off, side } = standOf(look(page))
    host.dataset.stands = at
    host.style.setProperty('--fw-msg-off', `${Math.round(off)}px`)
    host.style.setProperty('--fw-msg-side', `${Math.round(side)}px`)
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
    leave = () => {
      unwatch()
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
