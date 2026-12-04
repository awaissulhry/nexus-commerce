import { useEffect, useRef } from 'react'

/**
 * owr-b-60 (FINISH row 3; P nav.js:7 + :19 — "The browser's own Back (and the swipe on a phone) does the same step. With a window open,
 * Back closes the window first.") — each open window that can close holds ONE history entry of its own (the same address); the
 * browser's Back takes that entry away and closes the window, and the page stays. A window closed any other way (×, Esc, its act)
 * takes its entry away itself, a moment later — a window opened at once (React's double start in development) takes that entry
 * over, so no dead entry stays behind.
 * Next.js copies its own state into the entry (app-router's pushState), so Back restores the same page.
 * owr-b-66: the Back that takes a closed window's entry away is OURS — it never reaches the router (`ownBackGuard`), else Next.js
 * traverses and cancels a move that the window's act started (⌘K search: pick a page; Create → the new record).
 */
const MARK = 'fwWindow'

interface HistoryLike {
  readonly state: unknown
  pushState(data: unknown, unused: string): void
  back(): void
}
interface PopEvent {
  readonly state: unknown
  stopImmediatePropagation?(): void
}
interface PopTarget {
  addEventListener(type: 'popstate', listener: (event: PopEvent) => void, options?: boolean): void
}

const stack: { readonly id: string; readonly close: () => void }[] = []
/** Entries of windows that closed another way, waiting to be taken away (a moment later). */
const leaving = new Set<string>()
let seq = 0
const listening = new WeakSet<object>()

const markOf = (state: unknown): unknown => (state && typeof state === 'object' ? (state as Record<string, unknown>)[MARK] : undefined)

/**
 * owr-b-66: our own Backs (a closed window's entry taken away) still on their way. Each lands on the entry under — the SAME page — so
 * nobody else needs that popstate; Next.js's router would traverse to it and so CANCEL a page move the window's act just started.
 * A Back that never arrived (none in 2 s) is forgotten, so a person's Back later is never swallowed.
 */
let ownBacks = 0
let ownBacksUntil = 0
const OWN_BACK_MS = 2000

function ownBackGuard(event: PopEvent): void {
  if (ownBacks === 0) return
  if (Date.now() > ownBacksUntil) {
    ownBacks = 0
    return
  }
  ownBacks -= 1
  event.stopImmediatePropagation?.()
}

const guarded = new WeakSet<object>()
/**
 * owr-b-66: the guard listens FIRST — a capture listener, added when this module loads (before Next.js's router adds its own popstate
 * listener as the app starts); a browser calls capture listeners of the window first anyway.
 */
export function installOwnBackGuard(target: PopTarget): void {
  if (guarded.has(target)) return
  target.addEventListener('popstate', ownBackGuard, true)
  guarded.add(target)
}
if (typeof window !== 'undefined') installOwnBackGuard(window)

function onPop(event: PopEvent): void {
  const top = stack[stack.length - 1]
  if (!top || markOf(event.state) === top.id) return // no window, or still on the top window's own entry (a window above it closed)
  stack.pop()
  top.close()
}

/** A window opened: its entry; `close` closes it when the person goes Back. */
export function openWindowEntry(close: () => void, history: HistoryLike = window.history, target: PopTarget = window): string {
  installOwnBackGuard(target)
  if (!listening.has(target)) {
    target.addEventListener('popstate', onPop)
    listening.add(target)
  }
  // A window opened while the entry under it still waits to be taken away (React's double start in development; a window closed
  // and another opened at once) takes that entry over: one entry per open window, never a dead one left behind.
  const current = markOf(history.state)
  if (typeof current === 'string' && leaving.has(current)) {
    leaving.delete(current)
    stack.push({ id: current, close })
    return current
  }
  const id = `w${++seq}`
  stack.push({ id, close })
  try {
    const state = history.state && typeof history.state === 'object' ? history.state : {}
    history.pushState({ ...state, [MARK]: id }, '')
  } catch {
    // a place without history: the window still opens and closes
  }
  return id
}

/** The window closed another way: its entry goes (a moment later; nothing when Back already took it). */
export function closeWindowEntry(id: string, history: HistoryLike = window.history, later: (run: () => void) => void = (run) => void setTimeout(run, 0)): void {
  const at = stack.findIndex((entry) => entry.id === id)
  if (at === -1) return
  stack.splice(at, 1)
  leaving.add(id)
  later(() => {
    if (!leaving.delete(id)) return // a window opened at once took the entry over
    if (markOf(history.state) !== id) return
    // owr-b-66: OUR Back — the guard keeps it from the router (a page move the window's act started goes on)
    ownBacks += 1
    ownBacksUntil = Date.now() + OWN_BACK_MS
    history.back()
  })
}

/**
 * A route change while a window holds the current entry (an act in a window opens another page): the new page TAKES that entry
 * (replaceState) instead of a new one on top — else the window's entry stays under the new page, and Back from it lands on the old
 * page and needs one more press to leave it. Only a change of PAGE (path); a change of query (`?tab=`) is pushed as before. Installed
 * once over the router's pushState (Next.js's app router pushes every navigation through window.history.pushState).
 * owr-b-66: the entry of a window that just CLOSED (its act opens the page, and the page arrives before the entry is taken away) is
 * taken the same way.
 */
export function guardRouteChanges(win: { readonly history: HistoryLike & { pushState(data: unknown, unused: string, url?: string | URL | null): void; replaceState(data: unknown, unused: string, url?: string | URL | null): void }; readonly location: { readonly href: string } }): void {
  const history = win.history as typeof win.history & { [GUARD]?: true }
  if (history[GUARD]) return
  const push = history.pushState.bind(history)
  history.pushState = function pushState(data: unknown, unused: string, url?: string | URL | null) {
    const top = stack[stack.length - 1]
    const mark = markOf(history.state)
    const held = (top !== undefined && mark === top.id) || (typeof mark === 'string' && leaving.has(mark))
    if (url != null && held && pathOf(url, win.location.href) !== pathOf(win.location.href, win.location.href)) {
      history.replaceState(data, unused, url)
      return
    }
    push(data, unused, url)
  }
  history[GUARD] = true
}
const GUARD = Symbol.for('fw.windowRouteGuard')
const pathOf = (url: string | URL, base: string): string => new URL(String(url), base).pathname.replace(/\/+$/, '') || '/'

/** For tests: the windows open now (top last). */
export const openWindowIds = (): string[] => stack.map((entry) => entry.id)
/** For tests: how many entries wait to be taken away. */
export const leavingCount = (): number => leaving.size

/** An open window that can close (`onClose`) closes on the browser's Back first. */
export function useBackClosesWindow(open: boolean | undefined, onClose: (() => void) | undefined): void {
  const close = useRef(onClose)
  close.current = onClose
  const closable = onClose !== undefined
  useEffect(() => {
    if (!open || !closable || typeof window === 'undefined') return
    guardRouteChanges(window)
    const id = openWindowEntry(() => close.current?.())
    return () => closeWindowEntry(id)
  }, [open, closable])
}
