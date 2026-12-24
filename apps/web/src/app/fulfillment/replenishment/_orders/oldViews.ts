'use client'

/**
 * The saved views of the old Purchase orders page (surface `purchase-orders`, the page's address in `filters.qs`) become views
 * of the new page, once. Old rows are never changed or deleted. A view whose name stands here already is not written again, so a
 * second browser makes no copies. "Done" is kept in this browser only after every write was answered.
 */
import { useEffect, useRef } from 'react'
import { parseOrders, type OrdersState } from './ordersParams'

export interface ListedView { name: string; filters?: unknown; isDefault?: boolean; owned?: boolean; legacyShared?: boolean }
export interface ConvertedView { name: string; isDefault: boolean; payload: { v: 1; gridState: Record<string, never>; page: Omit<OrdersState, 'page'> } }
const OLD_SURFACE = 'purchase-orders'
const DONE_KEY = 'nexus:purchase-orders-v2:old-views:v1'

/** Only the person's own old views, each name once; the old star comes along when the new page has none. */
export function oldViewsToConvert(old: readonly ListedView[], here: readonly ListedView[]): ConvertedView[] {
  const taken = new Set(here.map((v) => v.name.trim().toLowerCase()))
  let starFree = !here.some((v) => v.isDefault)
  return old.flatMap((view) => {
    const name = view.name.trim()
    if (!name || view.owned === false || view.legacyShared || taken.has(name.toLowerCase())) return []
    taken.add(name.toLowerCase())
    const isDefault = !!view.isDefault && starFree
    if (isDefault) starFree = false
    const qs = (view.filters as { qs?: unknown } | null | undefined)?.qs
    // The old page without a filter showed every order.
    const { page: _page, ...page } = parseOrders(typeof qs === 'string' && qs ? qs : 'view=all')
    return [{ name, isDefault, payload: { v: 1 as const, gridState: {}, page } }]
  })
}

interface Views { loaded: boolean; views: readonly ListedView[]; saveRecord: (name: string, opts: { isDefault?: boolean; payload?: ConvertedView['payload'] }) => Promise<unknown> }

export function useOldViewsOnce(baseUrl: string, enabled: boolean, views: Views) {
  const started = useRef(false)
  const now = useRef(views); now.current = views
  useEffect(() => {
    if (!enabled || !views.loaded || started.current) return
    try { if (window.localStorage.getItem(DONE_KEY) === '1') return } catch { /* private window: the name check keeps it from copying twice */ }
    started.current = true
    void (async () => {
      try {
        const res = await fetch(`${baseUrl}/api/saved-views?surface=${OLD_SURFACE}`, { cache: 'no-store' })
        const body = res.ok ? await res.json() as { items?: ListedView[] } : null
        if (!Array.isArray(body?.items)) return
        for (const view of oldViewsToConvert(body.items, now.current.views)) await now.current.saveRecord(view.name, { isDefault: view.isDefault, payload: view.payload })
        try { window.localStorage.setItem(DONE_KEY, '1') } catch { /* private window */ }
      } catch { /* not done: the next visit tries again */ }
    })()
  }, [baseUrl, enabled, views.loaded])
}
