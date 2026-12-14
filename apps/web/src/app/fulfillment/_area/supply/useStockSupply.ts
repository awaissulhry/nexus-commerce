'use client'

/**
 * FBA v3 FW-6 — the supply status of the Stock › Overview rows (board X05). One hook the page mounts; it reads:
 *
 *   the rows' statuses     GET /api/fulfillment/supply?ids=… (the visible products and every family's sizes, ≤ 200 a read)
 *   the ladder counts      GET /api/fulfillment/supply?pageSize=1 (every judged SKU; the Where filter applies)
 *   a family's sizes       GET /api/stock/products?parentId=… once per family (a family shows its WORST size)
 *
 * Fresh: the rows' statuses are read again with the page's own stock read (`stamp`: its poll, its invalidation events,
 * Refresh), the counts on the same events and every minute, and both on `supply.status_changed` from the inbound event
 * stream (FB-5; harmless while that event never comes). The cells read a small store, so a new status redraws only the
 * cells, never the grid.
 *
 * The filter lives in the address (`supply=`, `supplyWhere=`): the Status chip and the ladder parts both set it.
 * Read only: nothing here writes, and never an Amazon FBA quantity.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { SupplyStatus } from '@nexus/shared/supply-status'
import type { FilterDimension } from '@/design-system/patterns'
import { getBackendUrl } from '@/lib/backend-url'
import { streamsEnabled } from '@/lib/sync/dev-stream-gate'
import type { InvalidationType } from '@/lib/sync/invalidation-channel'
import { usePolledList } from '@/lib/sync/use-polled-list'
import {
  PAGE_ONLY_NOTE, SUPPLY_EVENT, deskCount, familyUrl, filterFromValues, filterSupplyRows, filterValues,
  idChunks, neededIds, parseSupplyFilter, rowSupplyView, sizeName, supplyCountsUrl, supplyDimensionOptions, supplyFiltersOn,
  supplyIdsUrl, toggleLevel, unreadFamilies, withSupplyFilter,
  type FamilyMember, type StockSupplyView, type SupplyFilter, type SupplyListAnswer, type SupplyReadState, type SupplyRow,
} from './stockSupplyModel'

/** The cells' store: they redraw on its version, never the grid. */
export interface SupplyStore {
  subscribe: (fn: () => void) => () => void
  version: () => number
  view: (row: SupplyRow) => StockSupplyView
}

function createStore(): SupplyStore & { set: (read: SupplyReadState) => void } {
  let read: SupplyReadState = { statuses: new Map(), members: {}, loading: true, failed: false }
  let v = 0
  const fns = new Set<() => void>()
  return {
    subscribe: (fn) => { fns.add(fn); return () => { fns.delete(fn) } },
    version: () => v,
    view: (row) => rowSupplyView(row, read),
    set: (next) => { read = next; v += 1; for (const fn of fns) fn() },
  }
}

const FAMILY_READS_AT_ONCE = 4

async function readJson<T>(path: string, signal?: AbortSignal): Promise<T | null> {
  try {
    const res = await fetch(`${getBackendUrl()}${path}`, { cache: 'no-store', signal })
    return res.ok ? ((await res.json()) as T) : null
  } catch {
    return null
  }
}

/** Listens for `supply.status_changed` on the inbound event stream (only where the page's streams are on). */
function useSupplyEvent(enabled: boolean, onEvent: () => void) {
  const cb = useRef(onEvent)
  cb.current = onEvent
  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || typeof EventSource === 'undefined' || !streamsEnabled()) return
    const source = new EventSource(`${getBackendUrl()}/api/fulfillment/inbound/events`)
    const named = () => cb.current()
    const message = (e: MessageEvent) => {
      try { if ((JSON.parse(String(e.data)) as { type?: string }).type === SUPPLY_EVENT) cb.current() } catch { /* a ping or a heartbeat */ }
    }
    source.addEventListener(SUPPLY_EVENT, named)
    source.addEventListener('message', message)
    return () => source.close()
  }, [enabled])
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
}

export interface StockSupply<R extends SupplyRow> {
  store: SupplyStore
  /** The rows that match the filter (every row when it is off). */
  rows: R[]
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
  /** Under the grid while the filter narrows only this page. */
  note: string | null
}

export function useStockSupply<R extends SupplyRow>({ rows, query, navigate, enabled, stamp, invalidationTypes = [] }: StockSupplyOptions<R>): StockSupply<R> {
  const filter = useMemo(() => parseSupplyFilter(query), [query])
  const queryRef = useRef(query)
  queryRef.current = query
  const setFilter = useCallback((f: SupplyFilter) => {
    const next = withSupplyFilter(queryRef.current, f)
    if (next !== queryRef.current) navigate(next)
  }, [navigate])

  // ── The ladder counts ──
  const countsRead = usePolledList<SupplyListAnswer>({ url: enabled ? supplyCountsUrl(filter.where) : null, intervalMs: 60_000, invalidationTypes })
  const counts = countsRead.data?.counts ?? null

  // ── A family's sizes, once per family ──
  const [members, setMembers] = useState<Record<string, readonly FamilyMember[] | null>>({})
  const membersRef = useRef(members)
  membersRef.current = members
  const asked = useRef(new Set<string>())
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  useEffect(() => {
    if (!enabled) return
    const todo = unreadFamilies(rows, membersRef.current).filter((id) => !asked.current.has(id))
    if (!todo.length) return
    for (const id of todo) asked.current.add(id)
    const skus = new Map(rows.filter((r) => r.kind === 'parent').map((r) => [r.productId, r.sku]))
    const queue = [...todo]
    const work = async () => {
      for (let id = queue.shift(); id; id = queue.shift()) {
        const answer = await readJson<{ items?: Array<{ id: string; sku: string; isParent?: boolean }> }>(familyUrl(id))
        if (!alive.current) return
        const parentSku = skus.get(id) ?? null
        const list = answer && Array.isArray(answer.items)
          ? answer.items.filter((c) => !c.isParent).map((c) => ({ productId: c.id, sku: c.sku, size: sizeName(c.sku, parentSku) }))
          : null
        // A failed read is asked again with the next page read.
        if (list === null) asked.current.delete(id)
        setMembers((m) => ({ ...m, [id]: list }))
      }
    }
    for (let i = 0; i < Math.min(FAMILY_READS_AT_ONCE, queue.length); i++) void work()
  }, [enabled, rows, stamp])

  // ── The statuses of the page (batched) ──
  const ids = useMemo(() => neededIds(rows, members), [rows, members])
  const idsKey = ids.join(',')
  const [statuses, setStatuses] = useState<ReadonlyMap<string, SupplyStatus>>(new Map())
  const [reading, setReading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [tick, setTick] = useState(0)
  const refetchCounts = countsRead.refetch
  const refresh = useCallback(() => { setTick((t) => t + 1); refetchCounts() }, [refetchCounts])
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
        // A new read replaces the statuses of the ids it read; the others stay as they were.
        setStatuses((prev) => {
          const next = new Map(prev)
          for (const c of chunks.filter((_, i) => answers[i] != null)) for (const id of c) next.delete(id)
          for (const a of ok) for (const s of a.rows) next.set(s.productId, s)
          return next
        })
      }
      setFailed(ok.length === 0)
      setReading(false)
    })
    return () => ac.abort()
  }, [enabled, idsKey, stamp, tick])

  useSupplyEvent(enabled, refresh)

  // ── The cells' store ──
  const [store] = useState(createStore)
  useEffect(() => {
    store.set({ statuses, members, loading: reading && statuses.size === 0, failed: failed && statuses.size === 0 })
  }, [store, statuses, members, reading, failed])

  const read = useMemo<SupplyReadState>(() => ({ statuses, members, loading: reading, failed }), [statuses, members, reading, failed])
  const shown = useMemo(() => filterSupplyRows(rows, filter, read), [rows, filter, read])
  const on = supplyFiltersOn(filter)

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
    rows: shown,
    filter,
    toggle: (level) => setFilter(toggleLevel(filter, level)),
    filtersOn: on,
    dimension,
    counts,
    countsState: counts ? 'ready' : countsRead.error ? 'failed' : 'loading',
    desk: deskCount(counts),
    note: on ? PAGE_ONLY_NOTE : null,
  }
}
