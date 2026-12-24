'use client'

/** The view of the Ad Manager, held for the page and written to its address (rules: `view.ts`). */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from '@/lib/workspaces/navigation'
import { nextView, sameView, viewFromAddress, withView, VIEW_PARAMS, type ManagerView } from './view'
import { startQuery } from './views'

export function useView(): { view: ManagerView; set: (change: Partial<ManagerView>) => void; replace: (query: string) => void } {
  const text = useSearchParams()?.toString() ?? ''
  const [view, setView] = useState(() => viewFromAddress(new URLSearchParams(text)))
  const latest = useRef(view), wrote = useRef<string | null>(null)
  latest.current = view

  // "Back", or a link to this page with another view.
  useEffect(() => {
    if (text === wrote.current) return
    const next = viewFromAddress(new URLSearchParams(text))
    if (!sameView(next, latest.current)) setView(next)
  }, [text])
  const write = useCallback((next: ManagerView, step: boolean) => {
    const query = withView(window.location.search, next), to = `${window.location.pathname}${query ? `?${query}` : ''}`
    wrote.current = query
    window.history[step ? 'pushState' : 'replaceState'](null, '', to)
  }, [])
  // The view a person wants to start with, when the address asks for nothing.
  useEffect(() => {
    const p = new URLSearchParams(window.location.search), asks = [...p.keys()].some((k) => (VIEW_PARAMS as readonly string[]).includes(k))
    const mine = asks || p.has('open') ? null : startQuery()
    if (mine) { const next = viewFromAddress(new URLSearchParams(mine)); setView(next); write(next, false) }
  }, [write])

  const set = useCallback((change: Partial<ManagerView>) => {
    const next = nextView(latest.current, change)
    latest.current = next
    setView(next); write(next, !!change.level)
  }, [write])
  const replace = useCallback((query: string) => { const next = viewFromAddress(new URLSearchParams(query)); latest.current = next; setView(next); write(next, true) }, [write])
  return { view, set, replace }
}
