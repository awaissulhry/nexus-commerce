import { useEffect, useRef } from 'react'

/**
 * owr-b-60 (FINISH row 3; P nav.js:7 + :19 — "The browser's own Back (and the swipe on a phone) does the same step. With a window open,
 * Back closes the window first.") — each open window that can close holds ONE history entry of its own (the same address); the
 * browser's Back takes that entry away and closes the window, and the page stays. A window closed any other way (×, Esc, its act)
 * takes its entry away itself, a moment later (React's double start in development reopens it at once: then the entry stays).
 * Next.js copies its own state into the entry (app-router's pushState), so Back restores the same page.
 */
const MARK = 'fwWindow'

interface HistoryLike {
  readonly state: unknown
  pushState(data: unknown, unused: string): void
  back(): void
}
interface PopTarget {
  addEventListener(type: 'popstate', listener: (event: { readonly state: unknown }) => void): void
}

const stack: { readonly id: string; readonly close: () => void }[] = []
let seq = 0
const listening = new WeakSet<object>()

const markOf = (state: unknown): unknown => (state && typeof state === 'object' ? (state as Record<string, unknown>)[MARK] : undefined)

function onPop(event: { readonly state: unknown }): void {
  const top = stack[stack.length - 1]
  if (!top || markOf(event.state) === top.id) return // no window, or still on the top window's own entry (a window above it closed)
  stack.pop()
  top.close()
}

/** A window opened: its entry; `close` closes it when the person goes Back. */
export function openWindowEntry(close: () => void, history: HistoryLike = window.history, target: PopTarget = window): string {
  const id = `w${++seq}`
  stack.push({ id, close })
  if (!listening.has(target)) {
    target.addEventListener('popstate', onPop)
    listening.add(target)
  }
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
  later(() => {
    if (markOf(history.state) === id) history.back()
  })
}

/** For tests: the windows open now (top last). */
export const openWindowIds = (): string[] => stack.map((entry) => entry.id)

/** An open window that can close (`onClose`) closes on the browser's Back first. */
export function useBackClosesWindow(open: boolean | undefined, onClose: (() => void) | undefined): void {
  const close = useRef(onClose)
  close.current = onClose
  const closable = onClose !== undefined
  useEffect(() => {
    if (!open || !closable || typeof window === 'undefined') return
    const id = openWindowEntry(() => close.current?.())
    return () => closeWindowEntry(id)
  }, [open, closable])
}
