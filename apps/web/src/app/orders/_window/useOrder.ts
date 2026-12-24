'use client'

/**
 * One order for the window: read once, kept, and read again behind what stands on the screen. J and K are instant because the
 * neighbours are read before the press. Every press on an order says it on the invalidation channel (`changedOrder`), so the
 * window, the lists and the other tabs of this browser read again.
 */
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import type { OrderWindowData } from '@nexus/shared/orders'
import { emitInvalidation, useInvalidationChannel, type InvalidationType } from '@/lib/sync/invalidation-channel'
import { browserWorkspaceId } from '@/lib/workspaces/paths'
import { get } from '../../messages/_lib/api'

export const ORDER_CHANGED = ['shipment.created', 'shipment.updated', 'shipment.deleted', 'order.shipped'] as const satisfies readonly InvalidationType[]
/** Say it after every press: lists and windows read again. */
export const changedOrder = (orderId: string | null) => emitInvalidation({ type: 'shipment.updated', meta: { orderId } })

export interface KeptOrder { data: OrderWindowData | null; error: string | null; status: number; at: number; reading: boolean }
const NOTHING: KeptOrder = { data: null, error: null, status: 0, at: 0, reading: true }
const MOST_KEPT = 60
/** A neighbour that was read this long ago is read again when it is opened, and not before. */
const FRESH = 20_000

const kept = new Map<string, KeptOrder>()
const running = new Map<string, Promise<KeptOrder>>()
const listeners = new Set<() => void>()
const keyOf = (id: string) => `${browserWorkspaceId() ?? ''}|${id}`
const put = (key: string, order: KeptOrder) => {
  kept.delete(key)
  kept.set(key, order)
  if (kept.size > MOST_KEPT) kept.delete(kept.keys().next().value!)
  for (const listener of listeners) listener()
}

/** Reads the order. Two asks at once are one read; `again` = something changed since, so the running one is too old. */
export function readOrder(id: string, again = false): Promise<KeptOrder> {
  const key = keyOf(id)
  const now = running.get(key)
  if (now && !again) return now
  const work: Promise<KeptOrder> = get<OrderWindowData>(`/orders/${encodeURIComponent(id)}/window`).then((answer) => {
    const old = kept.get(key)
    const next: KeptOrder = answer.data
      ? { data: answer.data, error: null, status: answer.status, at: Date.now(), reading: false }
      // A failed read keeps what stands; "not here" does not.
      : { data: answer.status === 404 ? null : old?.data ?? null, error: answer.status === 404 ? 'This order is not here. It may be deleted for good, or it belongs to another business.' : answer.error, status: answer.status, at: old?.at ?? 0, reading: false }
    if (running.get(key) === work) { running.delete(key); put(key, next) }
    return next
  })
  running.set(key, work)
  return work
}
export const prefetchOrder = (id: string | null | undefined): void => { if (id && Date.now() - (kept.get(keyOf(id))?.at ?? 0) > FRESH) void readOrder(id) }
/** What is known of an order now, without a read. */
export const knownOrder = (id: string): OrderWindowData | null => kept.get(keyOf(id))?.data ?? null

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }

export function useOrder(id: string): KeptOrder & { refresh: () => Promise<KeptOrder> } {
  const order = useSyncExternalStore(subscribe, () => kept.get(keyOf(id)) ?? NOTHING, () => NOTHING)
  const current = useRef(id)
  useEffect(() => { current.current = id }, [id])
  useEffect(() => { if (Date.now() - (kept.get(keyOf(id))?.at ?? 0) > 2_000) void readOrder(id) }, [id])
  useInvalidationChannel([...ORDER_CHANGED], (event) => {
    const about = event.meta?.orderId
    if (typeof about !== 'string' || about === current.current) void readOrder(current.current, true)
  })
  return { ...order, refresh: useCallback(() => readOrder(id, true), [id]) }
}
