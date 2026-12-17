'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ApiClient } from '../api/client'
import { markOrder, type MarkDoor, type MarkKind } from './api'
import { wasNewOrder } from './new-orders'

/**
 * N15 — an order's page and its mark: opened (its read is there), it is seen — ONE call per opening, whatever the page reads again later.
 * "Mark as not read" then holds: this page never marks it read again by itself (a live read, a refresh of its parts); "Mark as read"
 * takes it back. `enabled` false (the office's preview of the portal, a draft nobody marks): no call, no mark offered. A failed call
 * changes nothing for the reader: the row stays bold, and the next opening says it again.
 */
export function useOrderSeen(input: { readonly api: ApiClient; readonly door: MarkDoor; readonly kind: MarkKind; readonly id: string; readonly ready: boolean; readonly enabled: boolean }): {
  /** Marked "not read" on this page. */
  readonly unread: boolean
  /** It was a "New order" in this person's list when they opened it. */
  readonly isNew: boolean
  /** The mark; null: none offered here. */
  readonly mark: ((unread: boolean) => void) | null
} {
  const { api, door, kind, id, ready, enabled } = input
  const [unread, setUnread] = useState(false)
  const [isNew, setIsNew] = useState(false)
  const said = useRef<string | null>(null)
  const go = ready && enabled
  useEffect(() => {
    if (!go || said.current === id) return
    said.current = id
    setUnread(false)
    setIsNew(wasNewOrder(id))
    void markOrder(api, door, kind, id, false).catch(() => undefined)
  }, [go, api, door, kind, id])
  const mark = useCallback(
    (next: boolean) => {
      setUnread(next)
      void markOrder(api, door, kind, id, next).catch(() => setUnread(!next))
    },
    [api, door, kind, id],
  )
  return { unread, isNew, mark: go ? mark : null }
}
