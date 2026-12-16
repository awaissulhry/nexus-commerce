'use client'

/**
 * ISR v2 W0-3 — the ONE place an area's window (DetailModal) opens, on every page of the area; lifted from Outbound v2's
 * OrderModalHost. Mounted once in the area shell (`AreaShell` host slot); pages only link (`windowHref`) or write
 * (`withWindow`) the address.
 *
 * `?<key>=` opens the window, `&<tabKey>=` names its tab; moving to another row keeps the tab and drops the `with` keys.
 * Old addresses still open the right row, once each: a `rename` key becomes `?<key>=`; a `lookup` key is read once by
 * `lookup` to find its row (none: the old key is dropped and nothing opens). Closing removes the keys; the DS DetailModal
 * gives focus back to what opened it.
 */
import { useCallback, useEffect, type ReactNode } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { useRouter } from '@/lib/workspaces/navigation'
import { withoutWorkspace } from '@/lib/workspaces/paths'
import { parseWindowParam, withWindow, type WindowSpec } from './windowParam'

export interface WindowView {
  id: string
  extras: Record<string, string | null>
  tab: string | null
  /** Move the window to another row (keeps the tab). */
  go: (id: string) => void
  /** Show another tab of the same row. */
  goTab: (tab: string) => void
  close: () => void
}

/** What an old `lookup` key points at: the row to open (and its `with` keys), or null for none. */
export type WindowLookup = (key: string, value: string, signal: AbortSignal) => Promise<{ id: string; extras?: Record<string, string | null> } | null>

export interface WindowHostProps {
  spec: WindowSpec
  lookup?: WindowLookup
  /** The window, while one is open. */
  render: (view: WindowView) => ReactNode
}

export function WindowHost({ spec, lookup, render }: WindowHostProps) {
  const pathname = withoutWorkspace(usePathname() ?? '/')
  const params = useSearchParams()
  const search = params?.toString() ?? ''
  const router = useRouter()
  const { id, extras, tab, legacy } = parseWindowParam(spec, search)
  const legacyKey = legacy?.key
  const legacyValue = legacy?.value
  const legacyResolve = legacy?.resolve

  const replace = useCallback((query: string) => {
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false })
  }, [pathname, router])

  // The old addresses, once each.
  useEffect(() => {
    if (legacyResolve === 'rename' && legacyValue) replace(withWindow(spec, search, legacyValue))
  }, [legacyResolve, legacyValue, search, replace, spec])
  useEffect(() => {
    if (legacyResolve !== 'lookup' || !legacyKey || !legacyValue) return
    const ctrl = new AbortController()
    void (async () => {
      try {
        const found = lookup ? await lookup(legacyKey, legacyValue, ctrl.signal) : null
        if (ctrl.signal.aborted) return
        // Nothing found: drop the old key, open nothing.
        replace(found ? withWindow(spec, search, found.id, found.extras) : withWindow(spec, search, null))
      } catch {
        /* aborted: the address moved on */
      }
    })()
    return () => ctrl.abort()
  }, [legacyResolve, legacyKey, legacyValue, search, replace, lookup, spec])

  const close = useCallback(() => replace(withWindow(spec, search, null)), [replace, search, spec])
  const go = useCallback((next: string) => replace(withWindow(spec, search, next, undefined, tab)), [replace, search, spec, tab])
  const extrasKey = JSON.stringify(extras)
  const goTab = useCallback((next: string) => {
    if (id) replace(withWindow(spec, search, id, JSON.parse(extrasKey) as Record<string, string | null>, next))
  }, [replace, search, spec, id, extrasKey])

  if (!id) return null
  return <>{render({ id, extras, tab, go, goTab, close })}</>
}
