'use client'

/**
 * FBA v3 FW-2 — the Supply story of ONE SKU (GET /api/fulfillment/supply/:productId/story, FB-3; boards X02–X04). The
 * same read for the four windows (Stock ?product=, Replenishment ?sku=, the Inbound line pop-over, the Outbound FBA SKU
 * window).
 *
 *   answer       the last good first page of the range: counts per page, what is ahead, the forecast, warnings
 *   shown        the events on screen, newest first (the first page + the older pages asked for)
 *   incoming     events the live refresh found while the story was open: they wait under "1 new event · show"
 *   newIds       the events "show" moved in (drawn "New")
 *   loadOlder    the next 50 ("Show older")
 *   exportCsv    every page of the range, for "Export CSV = the filtered events"
 *
 * Fresh: read again on `supply.status_changed` for this SKU (FB-5), every minute while the tab is visible, and when the
 * tab comes back. A failed first read: `error` + `errorAt` (X03 "Nexus answered 503 at 16:20"); a later failed read
 * keeps the story on screen. Read only: nothing on this tab changes anything.
 */
import { useCallback, useEffect, useReducer, useState } from 'react'
import { getBackendUrl } from '@/lib/backend-url'
import { usePolledList } from '@/lib/sync/use-polled-list'
import {
  DEFAULT_RANGE, EMPTY_STORY_LIST, EXPORT_MAX_PAGES, filterByChip, storyCsv, storyListReducer, storyUrl,
  type StoryChip, type StoryRange, type SupplyStoryAnswer, type SupplyStoryEvent,
} from './supplyStoryModel'
import { useSupplyStatusChanged, type SupplyStream } from './useSupplyLive'

async function readPage(path: string): Promise<{ answer: SupplyStoryAnswer | null; error: string | null }> {
  try {
    const res = await fetch(`${getBackendUrl()}${path}`, { cache: 'no-store' })
    if (!res.ok) return { answer: null, error: `HTTP ${res.status}` }
    return { answer: (await res.json()) as SupplyStoryAnswer, error: null }
  } catch (e) {
    return { answer: null, error: e instanceof Error ? e.message : String(e) }
  }
}

export interface SupplyStoryRead {
  answer: SupplyStoryAnswer | null
  shown: SupplyStoryEvent[]
  incoming: SupplyStoryEvent[]
  newIds: ReadonlySet<string>
  /** When the waiting events arrived (ms). */
  incomingAt: number | null
  hasOlder: boolean
  range: StoryRange
  setRange: (r: StoryRange) => void
  loading: boolean
  /** The first read failed and nothing is shown. */
  error: string | null
  errorAt: number | null
  /** A read is running (Try again is held). */
  reading: boolean
  updatedAt: number | null
  refresh: () => void
  showIncoming: () => void
  loadOlder: () => void
  olderLoading: boolean
  olderError: string | null
  /** The CSV of the range's events under the chip (every page read). */
  exportCsv: (chip: StoryChip) => Promise<string>
}

export function useSupplyStory(productId: string | null | undefined, opts: { enabled?: boolean; stream?: SupplyStream } = {}): SupplyStoryRead {
  const on = (opts.enabled ?? true) && !!productId
  const [range, setRange] = useState<StoryRange>(DEFAULT_RANGE)
  const key = on ? `${productId}|${range}` : null

  const first = usePolledList<SupplyStoryAnswer>({ url: on ? storyUrl(productId!, range) : null, intervalMs: 60_000 })
  // The answer of an earlier SKU or range is never shown as this one's.
  const answer = first.data && first.data.productId === productId && first.data.rangeDays === range ? first.data : null

  const [list, dispatch] = useReducer(storyListReducer, EMPTY_STORY_LIST)
  const [incomingAt, setIncomingAt] = useState<number | null>(null)
  useEffect(() => {
    if (answer && key) dispatch({ type: 'first', key, answer })
  }, [answer, key])
  const current = list.key === key ? list : EMPTY_STORY_LIST
  const waiting = current.incoming.length
  useEffect(() => { setIncomingAt(waiting ? Date.now() : null) }, [waiting])

  const [errorAt, setErrorAt] = useState<number | null>(null)
  useEffect(() => { setErrorAt(first.error ? Date.now() : null) }, [first.error])

  useSupplyStatusChanged({ enabled: on, productId, stream: opts.stream, onEvent: first.refetch })

  const [older, setOlder] = useState<{ loading: boolean; error: string | null }>({ loading: false, error: null })
  useEffect(() => { setOlder({ loading: false, error: null }) }, [key])
  const cursor = current.cursor
  const loadOlder = useCallback(() => {
    if (!key || !cursor || !productId) return
    setOlder({ loading: true, error: null })
    void readPage(storyUrl(productId, range, cursor)).then(({ answer: page, error }) => {
      if (page) dispatch({ type: 'older', key, answer: page })
      setOlder({ loading: false, error })
    })
  }, [key, cursor, productId, range])

  const exportCsv = useCallback(async (chip: StoryChip) => {
    if (!productId) return storyCsv([])
    const events: SupplyStoryEvent[] = []
    let next: string | null = null
    for (let i = 0; i < EXPORT_MAX_PAGES; i++) {
      const { answer: page, error } = await readPage(storyUrl(productId, range, next))
      if (!page) throw new Error(error ?? 'Nexus did not answer.')
      events.push(...page.events)
      next = page.nextCursor
      if (!next) break
    }
    return storyCsv(filterByChip(events, chip))
  }, [productId, range])

  return {
    answer,
    shown: current.shown,
    incoming: current.incoming,
    newIds: current.newIds,
    incomingAt,
    hasOlder: current.cursor != null,
    range,
    setRange,
    loading: on && !answer && !first.error,
    error: answer ? null : first.error,
    errorAt,
    reading: first.loading,
    updatedAt: first.lastFetchedAt,
    refresh: first.refetch,
    showIncoming: () => dispatch({ type: 'show' }),
    loadOlder,
    olderLoading: older.loading,
    olderError: older.error,
    exportCsv,
  }
}
