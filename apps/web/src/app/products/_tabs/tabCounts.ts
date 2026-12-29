'use client'

/** The numbers on the tabs, read once for the page and again after a change. A number that could not be read is "…", never 0. */
import { useEffect, useSyncExternalStore } from 'react'
import { useAuth } from '@/lib/auth/AuthProvider'
import { useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import { read } from './api'

export interface TabCounts { unfinished?: number; problems?: number; missing?: number }
/** A store page of Listings: its tabs count that store alone. */
export interface CountScope { channel: string; marketplace?: string | null }
export const scopeKey = (scope?: CountScope | null) => (scope?.channel ? [scope.channel, scope.marketplace].filter(Boolean).join(':') : '')
const counts = new Map<string, TabCounts>(), asked = new Map<string, number>(), shown = new Map<string, number>(), listeners = new Set<() => void>()
let timer: number | null = null
export function setTabCounts(next: TabCounts, key = '') {
  const now = counts.get(key) ?? {}
  if (Object.entries(next).every(([k, v]) => now[k as keyof TabCounts] === v)) return
  counts.set(key, { ...now, ...next })
  listeners.forEach((l) => l())
}
async function refresh(key: string) {
  asked.set(key, Date.now())
  const [channel, market] = key.split(':'), { data } = await read<TabCounts>(`/products-tabs/counts${channel ? `?${new URLSearchParams({ channel, ...(market ? { market } : {}) })}` : ''}`)
  if (data) setTabCounts(data, key)
}
/** Many changes at once make one read, for the pages that are open. */
const soon = () => { timer ??= window.setTimeout(() => { timer = null; for (const [key, n] of shown) if (n > 0) void refresh(key) }, 2_500) }
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const NONE: TabCounts = {}

/** Until the numbers of this store are there, none is shown: never the number of all stores. */
export function useTabCounts(scope?: CountScope | null): TabCounts {
  const { status } = useAuth(), key = scopeKey(scope)
  useEffect(() => { shown.set(key, (shown.get(key) ?? 0) + 1); return () => { shown.set(key, (shown.get(key) ?? 1) - 1) } }, [key])
  useEffect(() => { if (status === 'authed' && Date.now() - (asked.get(key) ?? 0) > 30_000) void refresh(key) }, [status, key])
  useInvalidationChannel(['product.updated', 'product.created', 'product.deleted', 'listing.created', 'listing.deleted'], soon)
  return useSyncExternalStore(subscribe, () => counts.get(key) ?? NONE, () => NONE)
}
