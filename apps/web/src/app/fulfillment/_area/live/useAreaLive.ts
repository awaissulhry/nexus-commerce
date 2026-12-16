'use client'

/**
 * ISR v2 W0-4 — one live read for an area page: the page's list (or panel) read, kept fresh by the area's server event
 * stream (SSE), a 30 s poll while the tab is visible, and a read on focus. It wraps the existing helpers, it does not
 * replace them: `usePolledList` (poll, ETag, focus, invalidation channel) and the area's `use-*-events` stream, which
 * re-emits its events on the invalidation channel.
 *
 * `stream` must stay the same for the life of the component (it picks which stream hook runs).
 *
 *   data           the last good answer (kept when a later read fails)
 *   updatedAt      when it arrived (ms) — the LiveNote's "Updated 14:52"
 *   live           the server stream is connected (else the page lives on the poll)
 *   refreshFailed  a read failed while data is shown → RefreshFailedBanner ("Try again")
 *   readFailed     the first read failed, nothing to show → ReadError
 *   error          the failed read's words (the server's message when it sent one), null when the last read worked —
 *                  for ReadError / RefreshFailedBanner to say what went wrong
 */
import type { InvalidationType } from '@/lib/sync/invalidation-channel'
import { useInboundEvents } from '@/lib/sync/use-inbound-events'
import { useOutboundEvents } from '@/lib/sync/use-outbound-events'
import { usePoEvents } from '@/lib/sync/use-po-events'
import { usePolledList } from '@/lib/sync/use-polled-list'

export type AreaStream = 'inbound' | 'outbound' | 'po' | 'none'

const noStream = () => ({ connected: false })
const STREAMS: Record<AreaStream, () => { connected: boolean }> = {
  inbound: useInboundEvents,
  outbound: useOutboundEvents,
  po: usePoEvents,
  none: noStream,
}

export interface AreaLiveOptions {
  /** `/api/…` path (the backend URL is added); null suspends the read. */
  url: string | null
  stream: AreaStream
  /** Invalidation events that read the page again at once. */
  invalidationTypes?: InvalidationType[]
  /** Poll every … ms while visible. Default 30 s; 0: no poll. */
  intervalMs?: number
}

export interface AreaLive<T> {
  data: T | null
  updatedAt: number | null
  live: boolean
  loading: boolean
  refreshFailed: boolean
  readFailed: boolean
  error: string | null
  refresh: () => void
}

export function useAreaLive<T>({ url, stream, invalidationTypes, intervalMs = 30_000 }: AreaLiveOptions): AreaLive<T> {
  const { connected } = STREAMS[stream]()
  const { data, loading, error, lastFetchedAt, refetch } = usePolledList<T>({ url, intervalMs, invalidationTypes })
  return {
    data,
    updatedAt: lastFetchedAt,
    live: connected,
    loading,
    refreshFailed: error !== null && data !== null,
    readFailed: error !== null && data === null,
    error,
    refresh: refetch,
  }
}
