'use client'

/**
 * ISR v2 IN-15 — on the first visit to Arrivals, the old Inbound page's saved views (surface `inbound`) are written as
 * Arrivals views (`oldViews.ts`, lead ruling 507). Runs once the Arrivals views are read; marks itself done in this browser
 * only after every write was answered, so a failed read or write is tried again on the next visit. Old rows stay.
 */
import { useEffect, useRef } from 'react'
import { OLD_VIEWS_DONE_KEY, OLD_VIEWS_SURFACE, oldViewsToConvert, type ConvertedView, type ListedView } from './oldViews'
import { keptLong } from '@/lib/workspaces/kept'

interface ArrivalsViews {
  loaded: boolean
  views: readonly ListedView[]
  saveRecord: (name: string, opts: { isDefault?: boolean; payload?: ConvertedView['payload'] }) => Promise<unknown>
}

function isDone(): boolean {
  // Without the older mark, which did not say for which business: a view that stands here already is skipped by its name.
  return keptLong.get(OLD_VIEWS_DONE_KEY) === '1'
}
function markDone() {
  keptLong.set(OLD_VIEWS_DONE_KEY, '1')
}

export function useOldViewsOnce(baseUrl: string, enabled: boolean, arrivals: ArrivalsViews) {
  const started = useRef(false)
  const viewsRef = useRef(arrivals)
  viewsRef.current = arrivals
  useEffect(() => {
    if (!enabled || !arrivals.loaded || started.current || isDone()) return
    started.current = true
    void (async () => {
      try {
        const res = await fetch(`${baseUrl}/api/saved-views?surface=${OLD_VIEWS_SURFACE}`, { credentials: 'include', cache: 'no-store' })
        if (!res.ok) return
        const body = (await res.json().catch(() => null)) as { items?: ListedView[] } | null
        if (!Array.isArray(body?.items)) return
        const todo = oldViewsToConvert(body.items, viewsRef.current.views)
        for (const view of todo) await viewsRef.current.saveRecord(view.name, { isDefault: view.isDefault, payload: view.payload })
        markDone()
      } catch {
        // Not done: the next visit tries again; a view already written is skipped by its name.
      }
    })()
  }, [baseUrl, enabled, arrivals.loaded])
}
