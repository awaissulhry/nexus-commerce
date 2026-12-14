'use client'

/**
 * ISR v2 ST-4 — the list the product window walks with ▲ / ▼ (and J / K): "3 of 22 · Overview". Same pattern as
 * Outbound's `orderList.ts`: the page that shows products publishes them in the order it shows them now; the window
 * reads it. A row also carries what the page knows (product id, title, parent), so the window opens without a lookup
 * and keeps a useful header while its own read runs. One list at a time: the page on show.
 *
 * The pure half (`productListOf`, `listRow`) is tested in Node (`productList.vitest.test.ts`).
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react'

export interface ProductListRow {
  /** The SKU (what `?product=` carries). */
  sku: string
  productId: string
  parentId: string | null
  title: string
  isParent: boolean
}

export interface ProductList {
  /** The list as the page names it: "Overview". */
  name: string
  rows: readonly ProductListRow[]
}

/** The rows a page shows, one per SKU in the order shown (a product on two shelves is two rows on screen, one here). */
export function productListOf(
  name: string,
  rows: ReadonlyArray<{ sku: string; productId: string; parentId: string | null; title: string; kind?: string; sizes?: number }>,
): ProductList {
  const seen = new Set<string>()
  const out: ProductListRow[] = []
  for (const r of rows) {
    if (!r.sku || seen.has(r.sku)) continue
    seen.add(r.sku)
    out.push({ sku: r.sku, productId: r.productId, parentId: r.parentId, title: r.title, isParent: r.kind === 'parent' })
  }
  return { name, rows: out }
}

/** The row of `sku` in the list, if it is in it. */
export function listRow(list: ProductList | null, sku: string | null): ProductListRow | null {
  if (!list || !sku) return null
  return list.rows.find((r) => r.sku === sku) ?? null
}

let current: ProductList | null = null
const listeners = new Set<() => void>()

export function publishProductList(list: ProductList | null): void {
  if (list === current) return
  current = list
  for (const fn of listeners) fn()
}

export function readProductList(): ProductList | null {
  return current
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

/** The window: the list on show now (null on a page that publishes none, or on the server). */
export function useProductList(): ProductList | null {
  return useSyncExternalStore(subscribe, readProductList, () => null)
}

/** A page: publish its rows (in the order shown) while it is mounted. ONE line in the page: `usePublishProductList('Overview', rows)`. */
export function usePublishProductList(
  name: string,
  rows: ReadonlyArray<{ sku: string; productId: string; parentId: string | null; title: string; kind?: string; sizes?: number }>,
): void {
  const list = useMemo(() => productListOf(name, rows), [name, rows])
  useEffect(() => {
    publishProductList(list)
    return () => { if (readProductList() === list) publishProductList(null) }
  }, [list])
}
