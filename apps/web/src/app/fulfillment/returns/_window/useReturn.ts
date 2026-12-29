'use client'

/**
 * One return for the window: read once, kept, and read again behind what stands on the screen. J and K are instant because the
 * neighbours are read before the press. Every press on a return says it (`changedReturn`), so the window, the lists, the numbers of
 * the tabs, the order and the other tabs of this browser read again.
 */
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import type { ReturnWindow } from '@nexus/shared/returns'
import { emitInvalidation, useInvalidationChannel, type InvalidationType } from '@/lib/sync/invalidation-channel'
import { browserWorkspaceId } from '@/lib/workspaces/paths'
import { changedOrder } from '../../../orders/_window/useOrder'
import { deskOf, read } from '../_lib/api'

export const RETURN_CHANGED = ['return.changed', 'shipment.updated'] as const satisfies readonly InvalidationType[]
export function changedReturn(returnId: string | null, orderId?: string | null): void {
  emitInvalidation({ type: 'return.changed', meta: { returnId } })
  if (orderId) changedOrder(orderId)
}

export interface KeptReturn { data: ReturnWindow | null; error: string | null; status: number; at: number; reading: boolean }
const NOTHING: KeptReturn = { data: null, error: null, status: 0, at: 0, reading: true }
const MOST_KEPT = 60
const FRESH = 20_000
const kept = new Map<string, KeptReturn>()
const running = new Map<string, Promise<void>>()
const listeners = new Set<() => void>()
const keyOf = (id: string) => `${browserWorkspaceId() ?? ''}|${id}`

/** Two asks at once are one read; `again` = something changed since, so the running one is too old. */
export function readReturn(id: string, again = false): Promise<void> {
  const key = keyOf(id)
  const now = running.get(key)
  if (now && !again) return now
  const work: Promise<void> = read<ReturnWindow>(deskOf(id)).then((answer) => {
    if (running.get(key) !== work) return
    running.delete(key)
    const old = kept.get(key)
    kept.delete(key)
    kept.set(key, answer.data
      ? { data: answer.data, error: null, status: answer.status, at: Date.now(), reading: false }
      : { data: answer.status === 404 ? null : old?.data ?? null, error: answer.status === 404 ? 'This return is not here. It may belong to another business.' : answer.error, status: answer.status, at: old?.at ?? 0, reading: false })
    if (kept.size > MOST_KEPT) kept.delete(kept.keys().next().value!)
    for (const tell of listeners) tell()
  })
  running.set(key, work)
  return work
}
export const prefetchReturn = (id: string | null | undefined): void => { if (id && Date.now() - (kept.get(keyOf(id))?.at ?? 0) > FRESH) void readReturn(id) }

const subscribe = (tell: () => void) => { listeners.add(tell); return () => { listeners.delete(tell) } }
export function useReturn(id: string): KeptReturn & { refresh: () => Promise<void> } {
  const kept_ = useSyncExternalStore(subscribe, () => kept.get(keyOf(id)) ?? NOTHING, () => NOTHING)
  const current = useRef(id)
  useEffect(() => { current.current = id }, [id])
  useEffect(() => { if (Date.now() - (kept.get(keyOf(id))?.at ?? 0) > 2_000) void readReturn(id) }, [id])
  useInvalidationChannel([...RETURN_CHANGED], (event) => {
    const about = event.meta?.returnId
    if (typeof about !== 'string' || about === current.current) void readReturn(current.current, true)
  })
  return { ...kept_, refresh: useCallback(() => readReturn(id, true), [id]) }
}
