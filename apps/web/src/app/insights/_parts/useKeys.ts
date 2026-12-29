'use client'

/**
 * The keys that the foot of a list promises. They rest while a person types, while a window is open, and with Ctrl, Alt or Cmd. Enter on a
 * button or a link presses that one: on Sales and offers "Change" opened the sale, and on a phone Enter pressed nothing at all.
 */
import { useEffect, useRef } from 'react'

const PRESSES = 'button, a[href], summary, [role="button"], [role="tab"], [role="menuitem"]'
/** Does this key belong to the control that has the focus, and not to the page? */
export const isTheControls = (key: string, at: Pick<Element, 'closest'> | null | undefined): boolean => key === 'Enter' && !!at?.closest(PRESSES)

export function useKeys(keys: Record<string, () => void>): void {
  const now = useRef(keys)
  useEffect(() => { now.current = keys })
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      const at = e.target as HTMLElement | null
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || at?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="listbox"]') || document.querySelector('[role="dialog"][aria-modal="true"]')) return
      if (isTheControls(e.key, at)) return
      const run = now.current[e.key]
      if (run) { e.preventDefault(); run() }
    }
    // "/" belongs to the app: it says 'nexus:focus-search' and the page puts the focus in its own search box.
    const search = () => document.querySelector<HTMLInputElement>('[data-insights-tab] input[aria-label="Search"]')?.focus()
    window.addEventListener('keydown', press)
    window.addEventListener('nexus:focus-search', search)
    return () => { window.removeEventListener('keydown', press); window.removeEventListener('nexus:focus-search', search) }
  }, [])
}
