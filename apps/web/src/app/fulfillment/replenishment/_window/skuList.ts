/**
 * ISR v2 RE-3 — the list the Replenishment window walks with ▲ ▼ and J / K ("Suggestions · 2 of 47").
 *
 * The page that shows suggestions publishes its rows in the order it shows them now (filtered, sorted), with the
 * list's name; the window reads it. A row may carry the page's own suggestion row (`row`): the window then draws at once
 * and reads only the detail. A SKU that is not in the list (another filter, a pasted link) still opens: the window reads
 * its row itself. One list at a time: the page on show.
 *
 *   const list = useMemo(() => ({ name: 'Suggestions', rows: shown.map((s) => ({ sku: s.sku, productId: s.productId, row: s })),
 *     offset: (page - 1) * pageSize, total }), [shown, page, pageSize, total])
 *   usePublishSkuList(list)
 */
import { useEffect, useSyncExternalStore } from 'react'

export interface SkuListRow {
  /** What `?sku=` carries. */
  sku: string
  productId: string
  /** The page's suggestion row (GET /fulfillment/replenishment `suggestions[]` shape), when it has one. */
  row?: unknown
}

export interface SkuList {
  /** The list as the page names it: "Suggestions", "By supplier · Shenzhen Ridewear". */
  name: string
  rows: readonly SkuListRow[]
  /** Rows before this page, and every matching row, when the page is one page of a longer list. */
  offset?: number
  total?: number
}

let current: SkuList | null = null
const listeners = new Set<() => void>()

export function publishSkuList(list: SkuList | null): void {
  if (list === current) return
  current = list
  for (const fn of listeners) fn()
}

export function readSkuList(): SkuList | null {
  return current
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

/** The window: the list on show now (null on a page that publishes none, or on the server). */
export function useSkuList(): SkuList | null {
  return useSyncExternalStore(subscribe, readSkuList, () => null)
}

/** A page: publish `list` while it is mounted (memoise it; a new object each render republishes). */
export function usePublishSkuList(list: SkuList | null): void {
  useEffect(() => {
    publishSkuList(list)
    return () => { if (readSkuList() === list) publishSkuList(null) }
  }, [list])
}

/** The list's row for `sku` (SKUs compare without case). */
export function skuListRow(list: SkuList | null, sku: string | null): SkuListRow | null {
  if (!list || !sku) return null
  const want = sku.trim().toLowerCase()
  return list.rows.find((r) => r.sku.toLowerCase() === want) ?? null
}
