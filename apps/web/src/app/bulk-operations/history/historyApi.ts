'use client'

/**
 * Bulk operations › History — the page's calls (HIST-1). The runs list (`GET /api/bulk-operations/history`) with its
 * freshness and an optional refresh every 5 or 15 minutes (every 5 s while a run is running, so its progress moves);
 * a run's items; the previews (roll back, retry failed — they write nothing) and the actions (roll back, retry + start,
 * cancel); the schedules (list, pause / resume, delete).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { getBackendUrl } from '@/lib/backend-url'
import {
  ITEMS_READ, isRunning, runsUrl, sheetSavesUrl, type Actor, type ItemChip, type SheetSaveDetail, type SheetSaveLine, type ItemRow, type OutboundSends, type RetryPreview, type RollbackPreview, type RunQuery,
  type RunRow, type ScheduleRow,
} from './historyModel'

/** While a run is running, the list reads itself again this often. */
const LIVE_MS = 5_000

async function readError(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { message?: unknown; error?: unknown } | null
  const said = typeof body?.message === 'string' ? body.message : typeof body?.error === 'string' ? body.error : null
  return said ?? `The server answered ${res.status}.`
}

async function call<T>(path: string, init?: RequestInit): Promise<{ ok: true; body: T } | { ok: false; error: string; status: number }> {
  try {
    const res = await fetch(`${getBackendUrl()}${path}`, { cache: 'no-store', ...init })
    if (!res.ok) return { ok: false, error: await readError(res), status: res.status }
    return { ok: true, body: (await res.json().catch(() => ({}))) as T }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err), status: 0 }
  }
}

export interface ListState<T> {
  rows: T[] | null
  error: string | null
  loading: boolean
  lastFetchedAt: number | null
  refresh: () => Promise<void>
}

export interface RunsState extends ListState<RunRow> {
  /** How often the list reads itself again, in minutes (0 = never). */
  everyMinutes: number
  setEveryMinutes: (minutes: number) => void
}

/** The newest runs for this query. A failed read keeps the last good list and says so (never an empty list). */
export function useRuns(query: RunQuery): RunsState {
  const [rows, setRows] = useState<RunRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [lastFetchedAt, setLastFetchedAt] = useState<number | null>(null)
  const [everyMinutes, setEveryMinutes] = useState(5)
  const live = useRef(true)
  const key = `${query.chip}|${query.types.join(',')}|${query.started}|${query.who.join(',')}|${query.q.trim()}`
  const keyRef = useRef(key)
  keyRef.current = key

  const refresh = useCallback(async () => {
    const asked = key
    setLoading(true)
    const res = await call<{ jobs?: RunRow[] }>(runsUrl('', query))
    // A newer query answered first, or the page left: this answer is not shown.
    if (!live.current || keyRef.current !== asked) return
    if (res.ok) {
      setRows(Array.isArray(res.body.jobs) ? res.body.jobs : [])
      setError(null)
      setLastFetchedAt(Date.now())
    } else setError(res.error)
    setLoading(false)
  }, [key]) // `key` names the whole query

  useEffect(() => {
    live.current = true
    void refresh()
    return () => { live.current = false }
  }, [refresh])

  const anyRunning = !!rows?.some(isRunning)
  useEffect(() => {
    const every = anyRunning ? LIVE_MS : everyMinutes * 60_000
    if (!every) return
    const timer = window.setInterval(() => { void refresh() }, every)
    return () => window.clearInterval(timer)
  }, [anyRunning, everyMinutes, refresh])

  return { rows, error, loading, lastFetchedAt, refresh, everyMinutes, setEveryMinutes }
}

/** One run's items, filtered by status (the window's chips). */
export function useItems(jobId: string, chip: ItemChip, version: number): ListState<ItemRow> {
  const [rows, setRows] = useState<ItemRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [lastFetchedAt, setLastFetchedAt] = useState<number | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    const q = new URLSearchParams({ limit: String(ITEMS_READ) })
    if (chip !== 'all') q.set('status', chip)
    const res = await call<{ items?: ItemRow[] }>(`/api/bulk-operations/${encodeURIComponent(jobId)}/items?${q.toString()}`)
    if (res.ok) {
      setRows(Array.isArray(res.body.items) ? res.body.items : [])
      setError(null)
      setLastFetchedAt(Date.now())
    } else setError(res.error)
    setLoading(false)
  }, [jobId, chip])

  // `version` moves when the run's numbers move (a running run), so its items follow.
  useEffect(() => { void refresh() }, [refresh, version])
  return { rows, error, loading, lastFetchedAt, refresh }
}

export const readRollbackPreview = (jobId: string) =>
  call<{ preview: RollbackPreview }>(`/api/bulk-operations/${encodeURIComponent(jobId)}/rollback/preview`)

export const readRetryPreview = (jobId: string) =>
  call<{ preview: RetryPreview }>(`/api/bulk-operations/${encodeURIComponent(jobId)}/retry-failed/preview`)

export const rollBack = (jobId: string) =>
  call<{ rollbackJobId: string; succeeded: number; failed: number; skipped: number; sends?: OutboundSends }>(
    `/api/bulk-operations/${encodeURIComponent(jobId)}/rollback`, { method: 'POST' })

/** Retry failed = a new run of the failed items, then its start (`/process`). */
export async function retryFailed(jobId: string) {
  const made = await call<{ job: { id: string; jobName: string; totalItems: number } }>(`/api/bulk-operations/${encodeURIComponent(jobId)}/retry-failed`, { method: 'POST' })
  if (!made.ok) return made
  const started = await call<unknown>(`/api/bulk-operations/${encodeURIComponent(made.body.job.id)}/process`, { method: 'POST' })
  if (!started.ok) return { ok: false as const, error: `The retry run was made but did not start: ${started.error}`, status: started.status }
  return made
}

/** Cancel each run; the counts of what was asked to stop and what refused. */
export async function cancelRuns(ids: readonly string[]): Promise<{ cancelled: number; failed: number }> {
  let cancelled = 0
  let failed = 0
  for (const id of ids) {
    const res = await call<unknown>(`/api/bulk-operations/${encodeURIComponent(id)}/cancel`, { method: 'POST' })
    if (res.ok) cancelled++
    else failed++
  }
  return { cancelled, failed }
}

/** The schedules (`GET /api/scheduled-bulk-actions`), the next to run first. */
export function useSchedules(): ListState<ScheduleRow> {
  const [rows, setRows] = useState<ScheduleRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [lastFetchedAt, setLastFetchedAt] = useState<number | null>(null)
  const live = useRef(true)

  const refresh = useCallback(async () => {
    setLoading(true)
    const res = await call<{ schedules?: ScheduleRow[] }>('/api/scheduled-bulk-actions?limit=200')
    if (!live.current) return
    if (res.ok) {
      setRows(Array.isArray(res.body.schedules) ? res.body.schedules : [])
      setError(null)
      setLastFetchedAt(Date.now())
    } else setError(res.error)
    setLoading(false)
  }, [])

  useEffect(() => {
    live.current = true
    void refresh()
    return () => { live.current = false }
  }, [refresh])
  return { rows, error, loading, lastFetchedAt, refresh }
}

export async function setSchedulesEnabled(ids: readonly string[], enabled: boolean): Promise<{ done: number; failed: number }> {
  let done = 0
  let failed = 0
  for (const id of ids) {
    const res = await call<unknown>(`/api/scheduled-bulk-actions/${encodeURIComponent(id)}/enabled`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }),
    })
    if (res.ok) done++
    else failed++
  }
  return { done, failed }
}

export async function deleteSchedules(ids: readonly string[]): Promise<{ done: number; failed: number }> {
  let done = 0
  let failed = 0
  for (const id of ids) {
    const res = await call<unknown>(`/api/scheduled-bulk-actions/${encodeURIComponent(id)}`, { method: 'DELETE' })
    if (res.ok) done++
    else failed++
  }
  return { done, failed }
}

/** One run by id (a link to a run the list does not hold: older, or filtered out). */
export const readRun = (jobId: string) => call<{ job: RunRow }>(`/api/bulk-operations/${encodeURIComponent(jobId)}`)

/** People who started runs (`runs`) or saved the sheet (`saves`), for a Who filter; [] until read. */
export function useActors(kind: 'runs' | 'saves'): Actor[] {
  const [actors, setActors] = useState<Actor[]>([])
  useEffect(() => {
    let live = true
    void call<{ actors?: Actor[] }>(kind === 'runs' ? '/api/bulk-operations/history/actors' : '/api/bulk-operations/sheet-saves/actors').then((res) => {
      if (live && res.ok && Array.isArray(res.body.actors)) setActors(res.body.actors)
    })
    return () => { live = false }
  }, [kind])
  return actors
}

export interface SheetSavesState extends ListState<SheetSaveLine> {
  /** The page shown (0-based); a next page exists when `hasNext`. */
  page: number
  hasNext: boolean
  next: () => void
  previous: () => void
}

/** Edits: one page of sheet saves; pages follow the server's cursor (a stack of them, for Previous). */
export function useSheetSaves(filters: { who: readonly string[]; when: string }): SheetSavesState {
  const [rows, setRows] = useState<SheetSaveLine[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [lastFetchedAt, setLastFetchedAt] = useState<number | null>(null)
  const [cursors, setCursors] = useState<Array<string | null>>([null])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const filterKey = `${filters.who.join(',')}|${filters.when}`
  // A change of filter starts again at the first page.
  useEffect(() => { setCursors([null]) }, [filterKey])
  const cursor = cursors[cursors.length - 1] ?? null

  const refresh = useCallback(async () => {
    setLoading(true)
    const res = await call<{ lines?: SheetSaveLine[]; nextCursor?: string | null }>(sheetSavesUrl('', filters, cursor))
    if (res.ok) {
      setRows(Array.isArray(res.body.lines) ? res.body.lines : [])
      setNextCursor(res.body.nextCursor ?? null)
      setError(null)
      setLastFetchedAt(Date.now())
    } else setError(res.error)
    setLoading(false)
  }, [filterKey, cursor]) // `filterKey` names the filters

  useEffect(() => { void refresh() }, [refresh])
  return {
    rows, error, loading, lastFetchedAt, refresh,
    page: cursors.length - 1,
    hasNext: !!nextCursor,
    next: () => { if (nextCursor) setCursors((c) => [...c, nextCursor]) },
    previous: () => setCursors((c) => (c.length > 1 ? c.slice(0, -1) : c)),
  }
}

/** One sheet save's cells, before → after, grouped by product. */
export const readSheetSave = (key: string) => call<SheetSaveDetail>(`/api/bulk-operations/sheet-saves/${encodeURIComponent(key)}`)
