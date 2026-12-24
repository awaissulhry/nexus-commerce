'use client'

/**
 * Bulk operations › Automation — the page's calls (AUTO-1). The rules (`/api/bulk-automation-rules`: list with what
 * each changes live, turn on / off, delete), every rule's runs (`GET /api/bulk-automation-rules/executions`, paged by a
 * cursor), and the approvals queue (`/api/bulk-automation-approvals`: pending list, a live preview, approve, reject).
 * A failed read keeps the last good list and says so — never an empty list.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { getBackendUrl } from '@/lib/backend-url'
import type { ApprovalRow, LiveChanges, RuleRow, RunChip, RunRow, SampleItem } from './automationModel'
import type { StoredRule, TemplateRow, TrySource } from './rule/ruleForm'

async function readError(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { message?: unknown; error?: unknown } | null
  const said = typeof body?.error === 'string' ? body.error : typeof body?.message === 'string' ? body.message : null
  return said ?? `The server answered ${res.status}.`
}

export async function call<T>(path: string, init?: RequestInit): Promise<{ ok: true; body: T } | { ok: false; error: string; status: number }> {
  try {
    const res = await fetch(`${getBackendUrl()}${path}`, { cache: 'no-store', ...init })
    if (!res.ok) return { ok: false, error: await readError(res), status: res.status }
    return { ok: true, body: (await res.json().catch(() => ({}))) as T }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err), status: 0 }
  }
}

export const json = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
})

export interface ListState<T> {
  rows: T[] | null
  error: string | null
  loading: boolean
  lastFetchedAt: number | null
  refresh: () => Promise<void>
}

/** A list read on mount, again on `refresh`, and every `everyMs` when given. */
export function useList<T>(path: string, pick: (body: Record<string, unknown>) => T[], everyMs?: number): ListState<T> {
  const [rows, setRows] = useState<T[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [lastFetchedAt, setLastFetchedAt] = useState<number | null>(null)
  const live = useRef(true)
  const pickRef = useRef(pick)
  pickRef.current = pick

  const refresh = useCallback(async () => {
    setLoading(true)
    const res = await call<Record<string, unknown>>(path)
    if (!live.current) return
    if (res.ok) { setRows(pickRef.current(res.body)); setError(null); setLastFetchedAt(Date.now()) } else setError(res.error)
    setLoading(false)
  }, [path])

  useEffect(() => {
    live.current = true
    void refresh()
    const timer = everyMs ? window.setInterval(() => void refresh(), everyMs) : null
    return () => { live.current = false; if (timer) window.clearInterval(timer) }
  }, [refresh, everyMs])

  return { rows, error, loading, lastFetchedAt, refresh }
}

const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : [])

export const useRules = () => useList<RuleRow>('/api/bulk-automation-rules?limit=500', (b) => arr<RuleRow>(b.rules))

/** The approvals queue refreshes itself every 30 s (the board's words). */
export const APPROVALS_EVERY_MS = 30_000
export const useApprovals = () => useList<ApprovalRow>('/api/bulk-automation-approvals?status=PENDING&limit=500', (b) => arr<ApprovalRow>(b.approvals), APPROVALS_EVERY_MS)

export interface RunsState extends ListState<RunRow> {
  hasMore: boolean
  loadMore: () => Promise<void>
}

const RUNS_PAGE = 50

/** Every rule's runs for one status chip and (optionally) one rule; "Show more" reads the next page. */
export function useRuleRuns(chip: RunChip, ruleId: string | null): RunsState {
  const [rows, setRows] = useState<RunRow[] | null>(null)
  const [cursor, setCursor] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [lastFetchedAt, setLastFetchedAt] = useState<number | null>(null)
  const key = `${chip}|${ruleId ?? ''}`
  const keyRef = useRef(key)
  keyRef.current = key

  const url = useCallback((after: string | null) => {
    const q = new URLSearchParams({ limit: String(RUNS_PAGE) })
    if (chip !== 'all') q.set('status', chip)
    if (ruleId) q.set('ruleId', ruleId)
    if (after) q.set('cursor', after)
    return `/api/bulk-automation-rules/executions?${q.toString()}`
  }, [chip, ruleId])

  const read = useCallback(async (after: string | null) => {
    const asked = key
    setLoading(true)
    const res = await call<{ executions?: RunRow[]; nextCursor?: string | null }>(url(after))
    if (keyRef.current !== asked) return
    if (res.ok) {
      const page = arr<RunRow>(res.body.executions)
      setRows((prev) => (after && prev ? [...prev, ...page] : page))
      setCursor(res.body.nextCursor ?? null)
      setError(null)
      setLastFetchedAt(Date.now())
    } else setError(res.error)
    setLoading(false)
  }, [key, url])

  const refresh = useCallback(() => read(null), [read])
  useEffect(() => { void refresh() }, [refresh])
  const loadMore = useCallback(async () => { if (cursor) await read(cursor) }, [cursor, read])

  return { rows, error, loading, lastFetchedAt, refresh, hasMore: !!cursor, loadMore }
}

/** Run one call per id, side by side; count what worked. A refusal's words are kept (the first one). */
export async function each(ids: readonly string[], one: (id: string) => Promise<{ ok: boolean; error?: string }>): Promise<{ done: number; failed: number; firstError: string | null }> {
  const results = await Promise.all(ids.map(one))
  const failed = results.filter((r) => !r.ok)
  return { done: results.length - failed.length, failed: failed.length, firstError: failed[0]?.error ?? null }
}

export const setRulesEnabled = (ids: readonly string[], enabled: boolean) =>
  each(ids, async (id) => { const r = await call(`/api/bulk-automation-rules/${encodeURIComponent(id)}`, json('PATCH', { enabled })); return r.ok ? { ok: true } : { ok: false, error: r.error } })

export const deleteRules = (ids: readonly string[]) =>
  each(ids, async (id) => { const r = await call(`/api/bulk-automation-rules/${encodeURIComponent(id)}`, json('DELETE')); return r.ok ? { ok: true } : { ok: false, error: r.error } })

export const approveApprovals = (ids: readonly string[]) =>
  each(ids, async (id) => { const r = await call(`/api/bulk-automation-approvals/${encodeURIComponent(id)}/approve`, json('POST', {})); return r.ok ? { ok: true } : { ok: false, error: r.error } })

export const rejectApprovals = (ids: readonly string[], reason: string | null) =>
  each(ids, async (id) => { const r = await call(`/api/bulk-automation-approvals/${encodeURIComponent(id)}/reject`, json('POST', { reason })); return r.ok ? { ok: true } : { ok: false, error: r.error } })

export interface ApprovalPreview {
  steps: Array<{ actionType: string | null; affectedCount: number | null; sampleItems: SampleItem[]; error?: string }>
}

/** What a queued change would do now (the Review window). */
export async function readApprovalPreview(id: string): Promise<{ ok: true; preview: ApprovalPreview } | { ok: false; error: string }> {
  const r = await call<ApprovalPreview>(`/api/bulk-automation-approvals/${encodeURIComponent(id)}/preview`)
  return r.ok ? { ok: true, preview: { steps: arr(r.body.steps) } } : { ok: false, error: r.error }
}

// ── AUTO-2: the rule editor ──────────────────────────────────────────────────────────────────────────────────────────
type Result<T> = { ok: true; value: T } | { ok: false; error: string; status: number }
const as = <A, T>(r: { ok: true; body: A } | { ok: false; error: string; status: number }, pick: (body: A) => T): Result<T> =>
  r.ok ? { ok: true, value: pick(r.body) } : r

export async function readRule(id: string): Promise<Result<StoredRule>> {
  return as(await call<{ rule: StoredRule }>(`/api/bulk-automation-rules/${encodeURIComponent(id)}`), (b) => b.rule)
}
export async function readTemplates(): Promise<Result<TemplateRow[]>> {
  return as(await call<{ templates?: TemplateRow[] }>('/api/bulk-action-templates'), (b) => arr<TemplateRow>(b.templates))
}
export async function readTrySources(trigger: string): Promise<Result<TrySource[]>> {
  return as(await call<{ sources?: TrySource[] }>(`/api/bulk-automation-rules/try-sources?trigger=${encodeURIComponent(trigger)}`), (b) => arr<TrySource>(b.sources))
}
export interface TryStep {
  type: string; actionType?: string; templateName?: string; changes?: LiveChanges; wouldWaitForApproval?: boolean
  affectedCount?: number; sampleItems?: SampleItem[]; wouldPause?: number; error?: string
}
export interface TryResult { matched: boolean; steps: TryStep[] }
export async function tryRule(body: { trigger: string; conditions: unknown; actions: unknown; sourceId: string | null }): Promise<Result<TryResult>> {
  return as(await call<TryResult>('/api/bulk-automation-rules/try', json('POST', body)), (b) => ({ matched: !!b.matched, steps: arr<TryStep>(b.steps) }))
}
export async function saveRule(id: string | null, body: unknown): Promise<Result<StoredRule>> {
  const r = id
    ? await call<{ rule: StoredRule }>(`/api/bulk-automation-rules/${encodeURIComponent(id)}`, json('PATCH', body))
    : await call<{ rule: StoredRule }>('/api/bulk-automation-rules', json('POST', body))
  return as(r, (b) => b.rule)
}
export async function readLastRuns(ruleId: string): Promise<Result<RunRow[]>> {
  return as(await call<{ executions?: RunRow[] }>(`/api/bulk-automation-rules/executions?ruleId=${encodeURIComponent(ruleId)}&limit=4`), (b) => arr<RunRow>(b.executions))
}
