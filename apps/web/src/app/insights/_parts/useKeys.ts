'use client'

/** The keys that the foot of a list promises. They rest while a person types, while a window is open, and with Ctrl, Alt or Cmd. */
import { useEffect, useRef } from 'react'

export function useKeys(keys: Record<string, () => void>): void {
  const now = useRef(keys)
  useEffect(() => { now.current = keys })
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      const at = e.target as HTMLElement | null
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || at?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="listbox"]') || document.querySelector('[role="dialog"][aria-modal="true"]')) return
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
