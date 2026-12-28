'use client'

/**
 * ISR v2 RE-3 — one read of the window (a tab's own read: supplier comparison, accuracy, history, Amazon restock):
 * read when the address changes, again on `reload()`. A failed read keeps the last good answer for the same address
 * (`refreshFailed`), else says why (`error`, the server's own words). `null` url: nothing is read.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { getBackendUrl } from '@/lib/backend-url'
import { answerWords, thrownWords } from '../../_lib/readErrorWords'

export interface WindowRead<T> {
  data: T | null
  /** The answer's status (404 = none, e.g. no Amazon restock row). */
  status: number | null
  error: string | null
  reading: boolean
  at: number | null
  reload: () => void
}

export function useWindowRead<T>(path: string | null): WindowRead<T> {
  const [state, setState] = useState<{ path: string | null; data: T | null; status: number | null; error: string | null; reading: boolean; at: number | null }>(
    { path: null, data: null, status: null, error: null, reading: false, at: null },
  )
  const [tick, setTick] = useState(0)
  const abort = useRef<AbortController | null>(null)

  useEffect(() => {
    abort.current?.abort()
    if (!path) { setState({ path: null, data: null, status: null, error: null, reading: false, at: null }); return }
    const ctrl = new AbortController()
    abort.current = ctrl
    setState((s) => (s.path === path ? { ...s, reading: true } : { path, data: null, status: null, error: null, reading: true, at: null }))
    void (async () => {
      try {
        const res = await fetch(`${getBackendUrl()}${path}`, { cache: 'no-store', signal: ctrl.signal })
        const body = await res.json().catch(() => null)
        if (ctrl.signal.aborted) return
        setState((s) => (res.ok
          ? { path, data: body as T, status: res.status, error: null, reading: false, at: Date.now() }
          : { path, data: s.path === path ? s.data : null, status: res.status, error: answerWords(res.status, body), reading: false, at: s.at }))
      } catch (e) {
        if (ctrl.signal.aborted) return
        setState((s) => ({ path, data: s.path === path ? s.data : null, status: null, error: thrownWords(e), reading: false, at: s.at }))
      }
    })()
    return () => ctrl.abort()
  }, [path, tick])

  const reload = useCallback(() => setTick((n) => n + 1), [])
  const mine = state.path === path
  return {
    data: mine ? state.data : null,
    status: mine ? state.status : null,
    error: mine ? state.error : null,
    reading: !mine || state.reading,
    at: mine ? state.at : null,
    reload,
  }
}

/** A write of the window: JSON in, `{ status, body }` out; `status` null when Nexus did not answer. */
export async function sendJson(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number | null; body: unknown }> {
  try {
    const res = await fetch(`${getBackendUrl()}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return { status: res.status, body: await res.json().catch(() => null) }
  } catch {
    return { status: null, body: null }
  }
}
