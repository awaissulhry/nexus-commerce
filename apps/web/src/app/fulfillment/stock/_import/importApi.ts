/**
 * ISR v2 ST-16 — every address the Import / Export page reads or writes (apps/api/src/routes/stock.routes.ts
 * import/export block). None of these routes is keyed (COMMAND_SCOPES): apply is made once by the server itself — it
 * claims the preview's DRAFT job exactly once, a second click or a second tab gets 409 "already applied".
 *
 *   parseFile(file)                 POST /api/stock/import/parse (multipart; the server parses once, ≤ 5000 rows)
 *   resolve(rows)                   POST /api/stock/import/resolve (tier + candidates per row)
 *   preview(body)                   POST /api/stock/import/preview (would-be numbers; a DRAFT job backs it)
 *   apply(body)                     POST /api/stock/import/apply → 202 { jobId, total } · 409 already applied
 *   progress(id) · cancel(id)       GET …/jobs/:id/progress · POST …/jobs/:id/cancel (stops between batches)
 *   revert(id)                      POST …/jobs/:id/revert (at most once, through the ledger)
 *   readJob(id)                     GET …/history/:id (per-row results)
 *   addAliases(entries) · deleteAlias(id)
 *   searchProducts(q)               GET /api/products/search
 *   download(path, name)            a file answer (exports) saved as a download
 */
import { getBackendUrl } from '@/lib/backend-url'
import { downloadBlob } from '@/design-system/lib/download'
import type { ApplyProgress, FileRow, ImportJob, ImportMode, ImportTarget, ParsedFileResult, PreviewRow, ResolvedRow } from './importModel'

const BASE = '/api/stock/import'
export const HISTORY_READ_URL = `${BASE}/history`
export const ALIASES_READ_URL = `${BASE}/aliases`
export const LOCATIONS_READ_URL = '/api/stock/locations'

export type Answer<T> = { ok: true; value: T } | { ok: false; status: number; error: string }

const url = (path: string) => `${getBackendUrl()}${path}`

async function call<T>(path: string, init: RequestInit = {}): Promise<Answer<T>> {
  try {
    const res = await fetch(url(path), { cache: 'no-store', ...init })
    const body = await res.json().catch(() => null) as (T & { error?: string }) | null
    if (!res.ok) return { ok: false, status: res.status, error: body?.error ?? `The server answered ${res.status}.` }
    return { ok: true, value: body as T }
  } catch {
    return { ok: false, status: 0, error: 'The server did not answer. Check the connection, then try again.' }
  }
}

const json = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

export function parseFile(file: File): Promise<Answer<ParsedFileResult>> {
  const form = new FormData()
  form.append('file', file)
  return call<ParsedFileResult>(`${BASE}/parse`, { method: 'POST', body: form })
}

export async function resolve(rows: FileRow[]): Promise<Answer<ResolvedRow[]>> {
  const a = await call<{ rows: ResolvedRow[] }>(`${BASE}/resolve`, json({ rows }))
  return a.ok ? { ok: true, value: a.value.rows ?? [] } : a
}

export interface PreviewBody {
  rows: ResolvedRow[]
  locationCode: string
  mode: ImportMode
  target: ImportTarget
  filename?: string
  fileKind?: string
  jobId?: string
}
export async function preview(body: PreviewBody): Promise<Answer<{ rows: PreviewRow[]; jobId: string | null }>> {
  const a = await call<{ rows: Omit<PreviewRow, '_idx'>[]; jobId?: string }>(`${BASE}/preview`, json(body))
  return a.ok ? { ok: true, value: { rows: (a.value.rows ?? []).map((r, i) => ({ ...r, _idx: i })), jobId: a.value.jobId ?? null } } : a
}

export interface ApplyBody {
  rows: Array<Record<string, unknown>>
  locationCode: string
  mode: ImportMode
  target: ImportTarget
  pinOverride: boolean
  filename?: string
  fileKind?: string
  jobId?: string
}
export function apply(body: ApplyBody): Promise<Answer<{ jobId: string; total?: number }>> {
  return call<{ jobId: string; total?: number }>(`${BASE}/apply`, json(body))
}

export async function progress(jobId: string): Promise<Answer<ApplyProgress>> {
  const a = await call<{ job: { id: string; status: string; totalRows: number; processed: number; succeeded: number; failed: number; skipped: number; errorSummary?: string | null }; rowsPerSec: number | null; etaSeconds: number | null }>(
    `${BASE}/jobs/${encodeURIComponent(jobId)}/progress`,
  )
  if (!a.ok) return a
  const { job, rowsPerSec, etaSeconds } = a.value
  return {
    ok: true,
    value: {
      jobId: job.id, status: job.status, total: job.totalRows, processed: job.processed, succeeded: job.succeeded,
      failed: job.failed, skipped: job.skipped, rowsPerSec: rowsPerSec ?? null, etaSeconds: etaSeconds ?? null, errorSummary: job.errorSummary ?? null,
    },
  }
}

export function cancel(jobId: string): Promise<Answer<{ ok: boolean; accepted: boolean; status?: string }>> {
  return call(`${BASE}/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' })
}

export function revert(jobId: string): Promise<Answer<{ warehouse?: { succeeded?: number }; channel?: { restored?: number } }>> {
  return call(`${BASE}/jobs/${encodeURIComponent(jobId)}/revert`, { method: 'POST' })
}

export async function readJob(jobId: string): Promise<Answer<ImportJob>> {
  const a = await call<{ job: ImportJob }>(`${BASE}/history/${encodeURIComponent(jobId)}`)
  if (!a.ok) return a
  // results is a JSON column: anything but a list of rows reads as "no per-row results kept".
  const results = (a.value.job as { results?: unknown }).results
  return { ok: true, value: { ...a.value.job, results: Array.isArray(results) ? results as ImportJob['results'] : null } }
}

export function addAliases(entries: Array<{ productId: string; raw: string; source: string }>): Promise<Answer<{ created: number }>> {
  return call(`${BASE}/aliases`, json({ entries }))
}

export function deleteAlias(id: string): Promise<Answer<{ ok: boolean }>> {
  return call(`${BASE}/aliases/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export interface ProductHit { id: string; sku: string; name: string }
export async function searchProducts(q: string, signal?: AbortSignal): Promise<ProductHit[]> {
  const res = await fetch(url(`/api/products/search?${new URLSearchParams({ search: q, limit: '10' })}`), { cache: 'no-store', signal })
  if (!res.ok) throw new Error(`The product search answered ${res.status}.`)
  const body = (await res.json()) as { items?: Array<{ id: string; sku: string; name: string }> }
  return (body.items ?? []).map((p) => ({ id: p.id, sku: p.sku, name: p.name }))
}

// ── Files ──

export type ExportFormat = 'csv' | 'xlsx'
export const stockExportPath = (locationCode: string, format: ExportFormat) => `/api/stock/export?${new URLSearchParams({ locationCode, format })}`
/** Every own warehouse in one file, beside each other: to read, not to import. */
export const allStockExportPath = (format: ExportFormat) => `/api/stock/export?${new URLSearchParams({ all: '1', format })}`
export const jobExportPath = (jobId: string, scope: 'failed' | 'all', format: ExportFormat) =>
  `${BASE}/history/${encodeURIComponent(jobId)}/export?${new URLSearchParams({ scope, format })}`
export const movementsExportPath = (locationId: string | null) => `/api/stock/movements/export.csv${locationId ? `?${new URLSearchParams({ locationId })}` : ''}`

/** Read a file answer and save it; the server's refusal comes back in its own words. */
export async function download(path: string, filename: string): Promise<string | null> {
  try {
    const res = await fetch(url(path), { cache: 'no-store' })
    if (!res.ok) {
      const body = await res.json().catch(() => null) as { error?: string } | null
      return body?.error ?? `The file did not come: the server answered ${res.status}.`
    }
    downloadBlob(await res.blob(), filename)
    return null
  } catch {
    return 'The file did not come: the server did not answer.'
  }
}
