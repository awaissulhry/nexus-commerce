import { createContext, useEffect, useSyncExternalStore, type ComponentType } from 'react'

/**
 * What an app puts into the head of every window of its own, before Close, and how many windows are open. The floor puts its red Help there: a
 * window covers the page's head, and nobody closes a window first when somebody is hurt. An app that gives nothing (the office) draws its windows
 * as before.
 */
export interface WindowHelpProps {
  /** Closes the window it stands in. */
  readonly close: () => void
}
export const WindowHelpContext = createContext<ComponentType<WindowHelpProps> | null>(null)

let count = 0
const listeners = new Set<() => void>()
const change = (by: number) => {
  count += by
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** Whether a window covers the page now. */
export const useWindowOpen = (): boolean => useSyncExternalStore(subscribe, () => count > 0, () => false)

/** This window counts while it is open. */
export function useCountsAsWindow(open: boolean): void {
  useEffect(() => {
    if (!open) return
    change(1)
    return () => change(-1)
  }, [open])
}
