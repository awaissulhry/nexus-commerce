'use client'

/**
 * FBA v3 FW-6 — the supply status of the Stock › Overview rows (board X05). One hook the page mounts; it reads:
 *
 *   the rows' statuses     GET /api/fulfillment/supply?ids=… (the visible products and every family's sizes, ≤ 200 a read)
 *   the ladder counts      GET /api/fulfillment/supply?pageSize=1 (every judged SKU; the Where filter applies)
 *   the families          GET /api/fulfillment/supply?parentIds=… (≤ 200 a read; a family shows its WORST size)
 *   the filter's ids      GET /api/fulfillment/supply?idsOnly=1&level=…&where=… (SK-4b): every judged SKU that matches;
 *                         `useSupplyMatch`, mounted BEFORE the page's list read: the page hands them to that read
 *                         (`stockIds` → `ids=`), so the filter covers every product, not only this page's rows
 *
 * Fresh: the rows' statuses are read again with the page's own stock read (`stamp`: its poll, its invalidation events,
 * Refresh), the counts on the same events and every minute, and both on `supply.status_changed` from the inbound event
 * stream (FB-5; harmless while that event never comes). The cells read a small store, so a new status redraws only the
 * cells, never the grid.
 *
 * The filter lives in the address (`supply=`, `supplyWhere=`): the Status chip and the ladder parts both set it.
 * Outbound › FBA › SKUs (X11, FW-12) mounts it for the cells only: `counts: false`, `stream: 'outbound'`, no filter.
 * Read only: nothing here writes, and never an Amazon FBA quantity.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { SupplyStatus } from '@nexus/shared/supply-status'
import type { FilterDimension } from '@/design-system/patterns'
import { getBackendUrl } from '@/lib/backend-url'
import type { InvalidationType } from '@/lib/sync/invalidation-channel'
import { usePolledList } from '@/lib/sync/use-polled-list'
import {
  deskCount, familiesUrl, familyIds, filterFromValues, filterValues, idChunks, matchNote, neededIds,
  parseSupplyFilter, rowSupplyView, stockIdsParam, supplyCountsUrl, supplyDimensionOptions, supplyFiltersOn, supplyIdsUrl,
  supplyMatchUrl, toggleLevel, withSupplyFilter,
  type StockSupplyView, type SupplyFamily, type SupplyFilter, type SupplyIdsAnswer, type SupplyListAnswer, type SupplyReadState,
  type SupplyRow,
} from './stockSupplyModel'
import { useSupplyStatusChanged, type SupplyStream } from './useSupplyLive'
import { fbaUnreadOf } from './useSupplyStatus'

/** The cells' store: they redraw on its version, never the grid. */
export interface SupplyStore {
  subscribe: (fn: () => void) => () => void
  version: () => number
  view: (row: SupplyRow) => StockSupplyView
}

function createStore(): SupplyStore & { set: (read: SupplyReadState) => void } {
  let read: SupplyReadState = { statuses: new Map(), families: {}, loading: true, failed: false }
  let v = 0
  const fns = new Set<() => void>()
  return {
    subscribe: (fn) => { fns.add(fn); return () => { fns.delete(fn) } },
    version: () => v,
    view: (row) => rowSupplyView(row, read),
    set: (next) => { read = next; v += 1; for (const fn of fns) fn() },
  }
}

async function readJson<T>(path: string, signal?: AbortSignal): Promise<T | null> {
  try {
    const res = await fetch(`${getBackendUrl()}${path}`, { cache: 'no-store', signal })
    return res.ok ? ((await res.json()) as T) : null
  } catch {
    return null
  }
}

export interface StockSupplyOptions<R extends SupplyRow> {
  /** The page's rows (families, their open sizes, products). */
  rows: R[]
  /** The address's query (no '?'); the filter is read from it. */
  query: string
  /** Write the address (a query without '?', '' = none). */
  navigate: (query: string) => void
  /** Read at all (the person may see stock, the Table or phone list is shown). */
  enabled: boolean
  /** The page's own list read time: the statuses are read again with it. */
  stamp: number | null
  /** The page's invalidation events (stock moves): the counts are read again at once (the rows follow `stamp`). */
  invalidationTypes?: InvalidationType[]
  /** The page's `useSupplyMatch`: read again with the statuses on `supply.status_changed`. */
  match?: Pick<SupplyMatch, 'refetch'>
  /** The area's event stream (`supply.status_changed`): Outbound › FBA listens on its own. Default inbound. */
  stream?: SupplyStream
  /** Read the ladder counts (the ladder bar, the Status chip). False: a page with the cells only (X11). Default true. */
  counts?: boolean
}

export interface StockSupply {
  store: SupplyStore
  filter: SupplyFilter
  /** A ladder part pressed (null: clear the levels). */
  toggle: (level: SupplyFilter['levels'][number] | null) => void
  /** How many chips the filter counts as (0 or 1). */
  filtersOn: number
  /** The Status chip (the ladder words + Where). */
  dimension: FilterDimension
  counts: SupplyListAnswer['counts'] | null
  countsState: 'loading' | 'ready' | 'failed'
  /** Out + Critical: "Supply desk N". */
  desk: number | null
  /** Amazon's numbers could not be read for the rows: a status with no FBA lane is "not read", not "not sold on FBA". */
  fbaUnread: boolean
}

export const MATCH_FAILED_NOTE = 'The supply status filter could not be read: every product is shown. Refresh to try again.'

/** The Status filter over every product (SK-4b): the matching ids for the page's Stock list read. */
export interface SupplyMatch {
  /**
   * The Stock list read's `ids=` while the filter is on and its ids are read (the first 200, worst first; '' = none
   * match). null: no filter, or the ids are still being read (`matching`), or their read failed (`failed`).
   */
  stockIds: string | null
  /** The filter is on and its ids are being read: the page waits before it reads its list. */
  matching: boolean
  /** The filter is on but its ids could not be read: the page reads every product and says so (`note`). */
  failed: boolean
  /** Under the grid: more ids matched than one Stock read takes, or the read failed. */
  note: string | null
  refetch: () => void
}

export function useSupplyMatch({ query, enabled, invalidationTypes = [] }: { query: string; enabled: boolean; invalidationTypes?: InvalidationType[] }): SupplyMatch {
  const filter = useMemo(() => parseSupplyFilter(query), [query])
  const read = usePolledList<SupplyIdsAnswer>({ url: enabled ? supplyMatchUrl(filter) : null, intervalMs: 60_000, invalidationTypes })
  const answer = read.data && Array.isArray(read.data.ids) ? read.data : null
  const on = supplyFiltersOn(filter) > 0
  const failed = on && !answer && !!read.error
  return {
    stockIds: on && answer ? stockIdsParam(answer) : null,
    matching: on && !answer && !failed,
    failed,
    note: failed ? MATCH_FAILED_NOTE : on && answer ? matchNote(answer) : null,
    refetch: read.refetch,
  }
}

export function useStockSupply<R extends SupplyRow>({ rows, query, navigate, enabled, stamp, invalidationTypes = [], match, stream, counts: withCounts = true }: StockSupplyOptions<R>): StockSupply {
  const filter = useMemo(() => parseSupplyFilter(query), [query])
  const queryRef = useRef(query)
  queryRef.current = query
  const setFilter = useCallback((f: SupplyFilter) => {
    const next = withSupplyFilter(queryRef.current, f)
    if (next !== queryRef.current) navigate(next)
  }, [navigate])

  // ── The ladder counts ──
  const countsRead = usePolledList<SupplyListAnswer>({ url: enabled && withCounts ? supplyCountsUrl(filter.where) : null, intervalMs: 60_000, invalidationTypes })
  const counts = countsRead.data?.counts ?? null

  const [tick, setTick] = useState(0)
  const refetchCounts = countsRead.refetch
  const refetchMatch = match?.refetch
  const refresh = useCallback(() => { setTick((t) => t + 1); refetchCounts(); refetchMatch?.() }, [refetchCounts, refetchMatch])

  // ── The families, each judged by its worst size: one parentIds= read per 200 families (FB-3b) ──
  const [families, setFamilies] = useState<Record<string, SupplyFamily | null>>({})
  const parentsKey = useMemo(() => familyIds(rows).join(','), [rows])
  useEffect(() => {
    if (!enabled) return
    const chunks = idChunks(parentsKey ? parentsKey.split(',') : [])
    if (!chunks.length) return
    const ac = new AbortController()
    void Promise.all(chunks.map((c) => readJson<SupplyListAnswer>(familiesUrl(c), ac.signal))).then((answers) => {
      if (ac.signal.aborted) return
      setFamilies((prev) => {
        const next = { ...prev }
        chunks.forEach((c, i) => {
          const list = answers[i]?.families
          if (Array.isArray(list)) for (const f of list) next[f.parentId] = f
          // A failed read keeps the last good answer; with none, the family says "not read".
          else for (const id of c) if (next[id] === undefined) next[id] = null
        })
        return next
      })
    })
    return () => ac.abort()
  }, [enabled, parentsKey, stamp, tick])

  // ── The statuses of the page (batched): the rows' products and each family's worst size ──
  const ids = useMemo(() => neededIds(rows, families), [rows, families])
  const idsKey = ids.join(',')
  const [statuses, setStatuses] = useState<ReadonlyMap<string, SupplyStatus>>(new Map())
  const [reading, setReading] = useState(true)
  const [fbaUnread, setFbaUnread] = useState(false)
  /** The ids whose last read failed (as one key): a new page is not failed before it is read. */
  const [failedFor, setFailedFor] = useState<string | null>(null)
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => {
    if (!enabled) return
    const chunks = idChunks(idsKey ? idsKey.split(',') : [])
    if (!chunks.length) { setReading(false); return }
    const ac = new AbortController()
    setReading(true)
    void Promise.all(chunks.map((c) => readJson<SupplyListAnswer>(supplyIdsUrl(c), ac.signal))).then((answers) => {
      if (ac.signal.aborted) return
      const ok = answers.filter((a): a is SupplyListAnswer => a != null && Array.isArray(a.rows))
      if (ok.length) {
        setFbaUnread(ok.some(fbaUnreadOf))
        // A new read replaces the statuses of the ids it read; the others stay as they were.
        setStatuses((prev) => {
          const next = new Map(prev)
          for (const c of chunks.filter((_, i) => answers[i] != null)) for (const id of c) next.delete(id)
          for (const a of ok) for (const s of a.rows) next.set(s.productId, s)
          return next
        })
        setAnswered((prev) => new Set([...prev, ...chunks.filter((_, i) => answers[i] != null && Array.isArray(answers[i]!.rows)).flat()]))
      }
      setFailedFor(ok.length < chunks.length ? idsKey : null)
      setReading(false)
    })
    return () => ac.abort()
  }, [enabled, idsKey, stamp, tick])

  useSupplyStatusChanged({ enabled, stream, onEvent: refresh })

  // ── The cells' store ──
  const [store] = useState(createStore)
  useEffect(() => {
    store.set({ statuses, families, loading: reading && statuses.size === 0, failed: failedFor === idsKey, answered })
  }, [store, statuses, families, reading, failedFor, idsKey, answered])

  const dimension = useMemo<FilterDimension>(() => ({
    key: 'status',
    label: 'Status',
    kind: 'multiselect',
    options: supplyDimensionOptions(counts),
    value: filterValues(filter),
    onChange: (values) => setFilter(filterFromValues(values, filter)),
  }), [counts, filter, setFilter])

  return {
    store,
    filter,
    toggle: (level) => setFilter(toggleLevel(filter, level)),
    filtersOn: supplyFiltersOn(filter),
    dimension,
    counts,
    countsState: counts ? 'ready' : countsRead.error ? 'failed' : 'loading',
    desk: deskCount(counts),
    fbaUnread,
  }
}
