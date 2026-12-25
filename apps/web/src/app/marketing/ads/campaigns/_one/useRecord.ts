'use client'

/** The tab and the view of a page about one thing, held for the page and written to its address (words: `tabs.ts`, `view.ts`). */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from '@/lib/workspaces/navigation'
import { nextView, viewFromAddress, withView, type ManagerView } from '../_manager/view'
import { LEVEL_OF, TAB_PARAMS, fromOld, tabOf, type Tab } from './tabs'

/** The days an address asks for, before the page knows its tabs: the head is read with them at once. */
export function useAskedDays(): ManagerView['days'] {
  const text = useSearchParams()?.toString() ?? ''
  return useMemo(() => viewFromAddress(fromOld(new URLSearchParams(text))).days, []) // eslint-disable-line react-hooks/exhaustive-deps
}
export interface Record_ { tab: Tab; view: ManagerView; set: (change: Partial<ManagerView>) => void; go: (tab: Tab, more?: Record<string, string>) => void; asked: URLSearchParams }

/** `has` null: what the page is about is still read, so its tabs are not known. `start`: the view a tab begins with. */
export function useRecord(has: readonly Tab[] | null, start: (tab: Tab) => Partial<ManagerView>): Record_ {
  const text = useSearchParams()?.toString() ?? ''
  const [query, setQuery] = useState(() => fromOld(new URLSearchParams(text)).toString())
  const wrote = useRef<string | null>(null)
  useEffect(() => { if (text !== wrote.current) setQuery(fromOld(new URLSearchParams(text)).toString()) }, [text])
  const asked = useMemo(() => new URLSearchParams(query), [query])
  const tab = tabOf(asked.get('tab'), has ?? ['keywords', 'searches', 'blocked', 'products', 'groups', 'automation', 'settings', 'audience', 'history', 'campaigns', 'pageone', 'words'])
  const starting = useRef(start); starting.current = start
  const view = useMemo((): ManagerView => {
    const p = new URLSearchParams(query), level = LEVEL_OF[tab] ?? 'keywords'
    p.set('level', level)
    const from = viewFromAddress(p), own = starting.current(tab)
    return { ...from, ...(p.has('size') ? {} : { size: own.size ?? 100 }), ...(own.cols && !p.has('cols') && !p.has('set') ? { set: 'own' as const, cols: own.cols } : {}), ...(own.sort && !p.has('sort') && !p.has('dir') ? { sort: own.sort, dir: own.dir ?? 'desc' } : {}) }
  }, [query, tab])

  const write = useCallback((next: string, step: boolean) => {
    wrote.current = next
    window.history[step ? 'pushState' : 'replaceState'](null, '', `${window.location.pathname}${next ? `?${next}` : ''}`)
    setQuery(next)
  }, [])
  const latest = useRef({ query, view, tab }); latest.current = { query, view, tab }
  const set = useCallback((change: Partial<ManagerView>) => {
    const { query: now, view: was, tab: at } = latest.current, { level: _level, ...more } = change
    const p = new URLSearchParams(withView(now, nextView(was, more))), own = starting.current(at)
    p.delete('level')
    // This page starts with another number of lines than the Ad Manager: a size a person chose is always written.
    if (more.size !== undefined) p.set('size', String(more.size))
    else if (new URLSearchParams(now).has('size')) p.set('size', new URLSearchParams(now).get('size')!)
    else p.delete('size')
    if (own.cols && p.get('cols') === own.cols.join(',')) p.delete('cols')
    write(p.toString(), false)
  }, [write])
  const go = useCallback((to: Tab, more: Record<string, string> = {}) => {
    const p = new URLSearchParams(latest.current.query)
    for (const k of TAB_PARAMS) p.delete(k)
    p.set('tab', to)
    for (const [k, v] of Object.entries(more)) p.set(k, v)
    write(p.toString(), true)
  }, [write])
  return { tab, view, set, go, asked }
}
