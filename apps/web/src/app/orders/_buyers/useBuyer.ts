'use client'

/** One buyer for the window: read once, kept, and read again behind what stands. The neighbours are read before J or K. */
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import type { BuyerDetail } from '@nexus/shared/buyers'
import { useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import { browserWorkspaceId } from '@/lib/workspaces/paths'
import { get } from '../../messages/_lib/api'
import { ORDER_CHANGED } from '../_window/useOrder'

interface Kept { data: BuyerDetail | null; error: string | null; status: number; at: number }
const NOTHING: Kept = { data: null, error: null, status: 0, at: 0 }
const kept = new Map<string, Kept>()
const listeners = new Set<() => void>()
const turns = new Map<string, number>()
const keyOf = (id: string) => `${browserWorkspaceId() ?? ''}|${id}`

export async function readBuyer(id: string): Promise<void> {
  const key = keyOf(id)
  const turn = (turns.get(key) ?? 0) + 1
  turns.set(key, turn)
  const answer = await get<BuyerDetail>(`/buyers/${encodeURIComponent(id)}`)
  if (turns.get(key) !== turn) return
  const old = kept.get(key)
  kept.delete(key)
  kept.set(key, answer.data ? { data: answer.data, error: null, status: answer.status, at: Date.now() } : { data: answer.status === 404 ? null : old?.data ?? null, error: answer.error, status: answer.status, at: old?.at ?? 0 })
  if (kept.size > 40) kept.delete(kept.keys().next().value!)
  for (const listener of listeners) listener()
}
export const prefetchBuyer = (id: string | undefined): void => { if (id && Date.now() - (kept.get(keyOf(id))?.at ?? 0) > 20_000) void readBuyer(id) }

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export function useBuyer(id: string): Kept & { refresh: () => Promise<void> } {
  const buyer = useSyncExternalStore(subscribe, () => kept.get(keyOf(id)) ?? NOTHING, () => NOTHING)
  const current = useRef(id)
  useEffect(() => { current.current = id; if (Date.now() - (kept.get(keyOf(id))?.at ?? 0) > 2_000) void readBuyer(id) }, [id])
  useInvalidationChannel([...ORDER_CHANGED], () => { void readBuyer(current.current) })
  return { ...buyer, refresh: useCallback(() => readBuyer(id), [id]) }
}
