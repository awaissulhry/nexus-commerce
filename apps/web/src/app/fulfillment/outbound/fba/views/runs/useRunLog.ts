'use client'

/**
 * FBA home › Run log — the reads. The list (90 days, up to `LIST_PAGES` pages at once, "Show older runs" for the rest),
 * the stored decisions of the last 30 nights (FB-11, one per send) and the open run's SKU lines and cards (one read per
 * rule run of the open run time). All read again when `tick` changes (the home's `automationTick`, live on
 * fba.automation_changed: a run finished, a card changed).
 */
import { useCallback, useEffect, useState } from 'react'

import { getBackendUrl } from '@/lib/backend-url'

import {
  LIST_PAGES, RUN_READS, readRunDetail, readRunList, type RunDetail, type RunRow,
} from './runLogModel'
import { DECISIONS_READ, DECISION_PAGES, readDecisions, type SendDecision } from './runBoard'

async function getJson(url: string, signal?: AbortSignal): Promise<{ status: number; body: unknown }> {
  try {
    const res = await fetch(`${getBackendUrl()}${url}`, { cache: 'no-store', signal })
    return { status: res.status, body: await res.json().catch(() => null) }
  } catch (e) {
    if ((e as { name?: string })?.name === 'AbortError') throw e
    return { status: 0, body: null }
  }
}

export interface RunListState {
  runs: RunRow[] | null
  error: string | null
  next: string | null
  loadingOlder: boolean
  loadOlder: () => void
  reload: () => void
}

export function useRunList(tick: number): RunListState {
  const [runs, setRuns] = useState<RunRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [next, setNext] = useState<string | null>(null)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [again, setAgain] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      const all: RunRow[] = []
      let cursor: string | null = null
      try {
        for (let page = 0; page < LIST_PAGES; page++) {
          const { status, body } = await getJson(RUN_READS.list(cursor), controller.signal)
          const read = readRunList(status, body)
          if (!read.ok) { setError(read.message); if (page === 0) setRuns((r) => r ?? []); return }
          all.push(...read.value.runs)
          cursor = read.value.next
          if (!cursor) break
        }
      } catch { return }
      setError(null)
      setRuns(all)
      setNext(cursor)
    })()
    return () => controller.abort()
  }, [tick, again])

  const loadOlder = useCallback(() => {
    if (!next || loadingOlder) return
    setLoadingOlder(true)
    void getJson(RUN_READS.list(next)).then(({ status, body }) => {
      const read = readRunList(status, body)
      if (!read.ok) { setError(read.message); return }
      setRuns((r) => [...(r ?? []), ...read.value.runs])
      setNext(read.value.next)
    }).finally(() => setLoadingOlder(false))
  }, [next, loadingOlder])

  return { runs, error, next, loadingOlder, loadOlder, reload: useCallback(() => setAgain((n) => n + 1), []) }
}

export interface RunDetailState {
  /** One per rule run of the open run time, in the batch's order; null while the first read runs. */
  details: RunDetail[] | null
  error: string | null
}

/** The SKU lines and cards of the open run time (`runIds` = its rule runs; the first page names the SKUs the board picks). */
export function useRunDetails(runIds: readonly string[] | null, tick: number): RunDetailState {
  const key = runIds ? runIds.join(',') : ''
  const [details, setDetails] = useState<RunDetail[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!key) { setDetails(null); setError(null); return }
    const controller = new AbortController()
    setDetails(null)
    void (async () => {
      try {
        const reads = await Promise.all(key.split(',').map((id) => getJson(RUN_READS.one(id, null), controller.signal)))
        const out: RunDetail[] = []
        const problems: string[] = []
        for (const { status, body } of reads) {
          const read = readRunDetail(status, body)
          if (read.ok) out.push(read.value)
          else problems.push(read.message)
        }
        setDetails(out)
        setError(problems.length ? [...new Set(problems)].join(' · ') : null)
      } catch { /* aborted: a newer read runs */ }
    })()
    return () => controller.abort()
  }, [key, tick])

  return { details, error }
}

export interface DecisionsState {
  /** The stored decisions of the last 30 nights; null before the first answer. */
  decisions: SendDecision[] | null
  error: string | null
}

/** Every send's stored decision (FB-11) of the last 30 nights, up to `DECISION_PAGES` pages; again on `tick`. */
export function useDecisions(tick: number): DecisionsState {
  const [decisions, setDecisions] = useState<SendDecision[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      const all: SendDecision[] = []
      let cursor: string | null = null
      try {
        for (let page = 0; page < DECISION_PAGES; page++) {
          const { status, body } = await getJson(DECISIONS_READ(cursor), controller.signal)
          const read = readDecisions(status, body)
          if (!read.ok) { setError(read.message); return }
          all.push(...read.value.decisions)
          cursor = read.value.next
          if (!cursor) break
        }
      } catch { return }
      setError(null)
      setDecisions(all)
    })()
    return () => controller.abort()
  }, [tick])
  return { decisions, error }
}
