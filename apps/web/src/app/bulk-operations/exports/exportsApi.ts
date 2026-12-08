'use client'

/**
 * Bulk operations › Exports — the page's calls (EXP-1). The list (`GET /api/export-jobs`), with its freshness and an
 * optional refresh every 5 or 15 minutes; the number of schedules for the Scheduled tab; and the download, which is a
 * credentialed fetch saved as a file (a plain link would reach the API without the session cookie and fail).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { getBackendUrl } from '@/lib/backend-url'
import { downloadName, type ExportJobRow } from './exportsModel'

const LIST_LIMIT = 200

async function readError(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { message?: unknown; error?: unknown } | null
  const said = typeof body?.message === 'string' ? body.message : typeof body?.error === 'string' ? body.error : null
  return said ?? `The server answered ${res.status}.`
}

export interface ExportJobsState {
  rows: ExportJobRow[] | null
  error: string | null
  loading: boolean
  lastFetchedAt: number | null
  refresh: () => Promise<void>
  /** How often the list reads itself again, in minutes (0 = never). */
  everyMinutes: number
  setEveryMinutes: (minutes: number) => void
}

/** The recent exports, newest first. A failed read keeps the last good list and says so (never an empty list). */
export function useExportJobs(enabled: boolean): ExportJobsState {
  const [rows, setRows] = useState<ExportJobRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [lastFetchedAt, setLastFetchedAt] = useState<number | null>(null)
  const [everyMinutes, setEveryMinutes] = useState(0)
  const live = useRef(true)

  const refresh = useCallback(async () => {
    if (!enabled) return
    setLoading(true)
    try {
      const res = await fetch(`${getBackendUrl()}/api/export-jobs?limit=${LIST_LIMIT}`, { cache: 'no-store' })
      if (!res.ok) throw new Error(await readError(res))
      const body = (await res.json()) as { jobs?: ExportJobRow[] }
      if (!live.current) return
      setRows(Array.isArray(body.jobs) ? body.jobs : [])
      setError(null)
      setLastFetchedAt(Date.now())
    } catch (err) {
      if (live.current) setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (live.current) setLoading(false)
    }
  }, [enabled])

  useEffect(() => {
    live.current = true
    void refresh()
    return () => { live.current = false }
  }, [refresh])

  useEffect(() => {
    if (!everyMinutes) return
    const timer = window.setInterval(() => { void refresh() }, everyMinutes * 60_000)
    return () => window.clearInterval(timer)
  }, [everyMinutes, refresh])

  return { rows, error, loading, lastFetchedAt, refresh, everyMinutes, setEveryMinutes }
}

/** How many scheduled exports there are, for the Scheduled tab's count (null = not known: no pill, never a false 0). */
export function useScheduledCount(enabled: boolean): number | null {
  const [count, setCount] = useState<number | null>(null)
  useEffect(() => {
    if (!enabled) return
    let live = true
    void (async () => {
      try {
        const res = await fetch(`${getBackendUrl()}/api/scheduled-exports?limit=500`, { cache: 'no-store' })
        if (!res.ok) return
        const body = (await res.json()) as { schedules?: unknown[] }
        if (live && Array.isArray(body.schedules)) setCount(body.schedules.length)
      } catch {
        // No count rather than a wrong one.
      }
    })()
    return () => { live = false }
  }, [enabled])
  return count
}

/** Start an export: the server makes it at once and answers with the finished (or failed) row. */
export async function startExport(body: Record<string, unknown>): Promise<{ job: ExportJobRow } | { error: string }> {
  try {
    const res = await fetch(`${getBackendUrl()}/api/export-jobs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!res.ok) return { error: await readError(res) }
    const answer = (await res.json()) as { job?: ExportJobRow }
    return answer.job ? { job: answer.job } : { error: 'The server did not say what it made.' }
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
}

/** Save the file. A refusal (403: a money column this person may not see) comes back in the server's words. */
export async function downloadExport(job: ExportJobRow): Promise<{ ok: true } | { error: string }> {
  try {
    const res = await fetch(`${getBackendUrl()}/api/export-jobs/${encodeURIComponent(job.id)}/download`)
    const type = res.headers.get('content-type') ?? ''
    if (!res.ok || type.includes('application/json')) {
      return { error: res.status === 404 ? 'This file is no longer on the server. Make the export again.' : await readError(res) }
    }
    const blob = await res.blob()
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = downloadName(res.headers.get('content-disposition'), job)
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    return { ok: true }
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
}

/** Delete exports one by one (there is no bulk call); the counts come from the server's answers. */
export async function deleteExports(ids: readonly string[]): Promise<{ deleted: number; failed: number }> {
  let deleted = 0
  let failed = 0
  for (const id of ids) {
    try {
      const res = await fetch(`${getBackendUrl()}/api/export-jobs/${encodeURIComponent(id)}`, { method: 'DELETE' })
      if (res.ok) deleted++
      else failed++
    } catch {
      failed++
    }
  }
  return { deleted, failed }
}
