/**
 * Outbound v2 (U3, ov2/order-modal-frame) — the list the order popup walks with J / K and ▲ / ▼.
 *
 * The page that shows orders (Ship queue, Shipments …) publishes its rows in the order it shows them now, with the
 * list's name ("Ready to ship"); the popup reads it: "1 of 12 · Ready to ship". A row also carries what the page already
 * knows (order number, buyer · channel, ship-by tag), so the popup keeps a useful header when its own read fails
 * (board O10b: "From the Ship queue row: Giulia Ferri · Amazon IT"). One list at a time: the page on show.
 */
import { useEffect, useSyncExternalStore } from 'react'

export interface OrderListRow {
  /** The order id (what `?order=` carries). */
  id: string
  /** The channel's order number. */
  ref: string
  /** "Giulia Ferri · Amazon IT". */
  who: string
  /** The row's ship-by tag, when the page shows one. */
  shipBy?: { tone: 'danger' | 'warning' | 'info' | 'neutral'; label: string } | null
}

export interface OrderList {
  /** The list as the page names it: "Ready to ship", "Shipments". */
  name: string
  /** Where the rows come from, for the error header: "Ship queue". */
  page: string
  rows: readonly OrderListRow[]
  /** Rows before this page (page 3 of 50 → 100), and every matching row, when the page is one page of a longer list. */
  offset?: number
  total?: number
}

let current: OrderList | null = null
const listeners = new Set<() => void>()

export function publishOrderList(list: OrderList | null): void {
  if (list === current) return
  current = list
  for (const fn of listeners) fn()
}

export function readOrderList(): OrderList | null {
  return current
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

/** The popup: the list on show now (null on a page that publishes none, or on the server). */
export function useOrderList(): OrderList | null {
  return useSyncExternalStore(subscribe, readOrderList, () => null)
}

/** A page: publish `list` while it is mounted (memoise it; a new object each render republishes). */
export function usePublishOrderList(list: OrderList | null): void {
  useEffect(() => {
    publishOrderList(list)
    return () => { if (readOrderList() === list) publishOrderList(null) }
  }, [list])
}

/** The row `id` of the list, if it is in it. */
export function orderListRow(list: OrderList | null, id: string | null): OrderListRow | null {
  if (!list || !id) return null
  return list.rows.find((r) => r.id === id) ?? null
}

/** The header line when the order could not be read: "From the Ship queue row: Giulia Ferri · Amazon IT". */
export function fromRowWords(list: OrderList | null, row: OrderListRow | null): string | null {
  if (!list || !row) return null
  return `From the ${list.page} row: ${row.who}`
}
