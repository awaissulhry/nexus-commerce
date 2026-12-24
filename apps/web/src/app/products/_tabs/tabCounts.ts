'use client'

/** The numbers on the tabs, read once for the page and again after a change. A number that could not be read is "…", never 0. */
import { useEffect, useSyncExternalStore } from 'react'
import { useAuth } from '@/lib/auth/AuthProvider'
import { useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import { read } from './api'

export interface TabCounts { unfinished?: number; problems?: number; missing?: number; found?: number }
let counts: TabCounts = {}, asked = 0, timer: number | null = null
const listeners = new Set<() => void>()
export function setTabCounts(next: TabCounts) {
  if (Object.entries(next).every(([k, v]) => counts[k as keyof TabCounts] === v)) return
  counts = { ...counts, ...next }
  listeners.forEach((l) => l())
}
async function refresh() {
  asked = Date.now()
  const { data } = await read<TabCounts>('/products-tabs/counts')
  if (data) setTabCounts(data)
}
/** Many changes at once make one read. */
const soon = () => { timer ??= window.setTimeout(() => { timer = null; void refresh() }, 2_500) }
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const NONE: TabCounts = {}

export function useTabCounts(): TabCounts {
  const { status } = useAuth()
  useEffect(() => { if (status === 'authed' && Date.now() - asked > 30_000) void refresh() }, [status])
  useInvalidationChannel(['product.updated', 'product.created', 'product.deleted', 'listing.created', 'listing.deleted'], soon)
  return useSyncExternalStore(subscribe, () => counts, () => NONE)
}
