/**
 * ISR v2 IN-5 — the list the shipment window walks with ▲ / ▼ and J / K (Addendum 1: "Receiving · 3 of 22").
 *
 * The page that shows shipments (Arrivals) publishes its rows in the order it shows them now, with the list's name; the
 * window reads it. A row also carries what the page already knows (name, sender), so the window keeps a useful header
 * while it reads or when its read fails. One list at a time: the page on show. Lifted from Outbound's `orderList`.
 */
import { useEffect, useSyncExternalStore } from 'react'

export interface ShipmentListRow {
  /** The shipment id (what `?shipment=` carries). */
  id: string
  /** The row's name: "PO-2026-0412". */
  title: string
  /** Who sends it, when the row knows: "Dongguan Riders Gear Co.". */
  sender: string | null
}

export interface ShipmentList {
  /** The list as the page names it: "Receiving", "Expected", "Trash". */
  name: string
  rows: readonly ShipmentListRow[]
  /** Rows before this page, and every matching row, when the page is one page of a longer list. */
  offset?: number
  total?: number
}

let current: ShipmentList | null = null
const listeners = new Set<() => void>()

export function publishShipmentList(list: ShipmentList | null): void {
  if (list === current) return
  current = list
  for (const fn of listeners) fn()
}

export function readShipmentList(): ShipmentList | null {
  return current
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

/** The window: the list on show now (null on a page that publishes none, or on the server). */
export function useShipmentList(): ShipmentList | null {
  return useSyncExternalStore(subscribe, readShipmentList, () => null)
}

/** A page: publish `list` while it is mounted (memoise it; a new object each render republishes). */
export function usePublishShipmentList(list: ShipmentList | null): void {
  useEffect(() => {
    publishShipmentList(list)
    return () => { if (readShipmentList() === list) publishShipmentList(null) }
  }, [list])
}

/** The row `id` of the list, if it is in it. */
export function shipmentListRow(list: ShipmentList | null, id: string | null): ShipmentListRow | null {
  if (!list || !id) return null
  return list.rows.find((r) => r.id === id) ?? null
}

/** The counter beside ▲ ▼: "Receiving · 3 of 22" (Addendum 1); no list → "3 of 22". */
export function positionWords(listName: string | null | undefined, place: number, total: number): string {
  const name = listName?.trim()
  return name ? `${name} · ${place} of ${total}` : `${place} of ${total}`
}
