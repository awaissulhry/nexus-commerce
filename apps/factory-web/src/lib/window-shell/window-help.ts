import { createContext, type ComponentType } from 'react'

/**
 * What an app puts into the head of every window of its own, before Close. The floor puts its red Help there: a
 * window covers the page's head, and nobody closes a window first when somebody is hurt. An app that gives nothing (the office) draws its windows
 * as before.
 */
export interface WindowHelpProps {
  /** Closes the window it stands in. */
  readonly close: () => void
}
export const WindowHelpContext = createContext<ComponentType<WindowHelpProps> | null>(null)
