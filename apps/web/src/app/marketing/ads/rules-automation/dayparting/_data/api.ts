/**
 * Asking and telling the API on the Hourly bids pages. `useRead` keeps what it read when a later read fails (with the time
 * it is from), tries again every minute by itself, and never lets a slow old answer replace a newer one.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { getBackendUrl } from '@/lib/backend-url'
import { latestRead } from '../../../_shared/latestRead'
import { isLost, lostWords } from '../../../_shared/lostWords'

export interface Answer<T> { ok: boolean; status: number; body: T | null; error: string }
/** Of a read. A write whose answer is lost may be done: it has words of its own (`_shared/lostWords.ts`). */
const NO_ANSWER = 'Nexus did not answer. Try again in a minute.'
const wordsOf = (body: unknown): string => {
  const b = body as { error?: unknown; message?: unknown } | null
  // What a server says by itself when it broke is no reason.
  if (b?.error === 'Internal Server Error') return ''
  return typeof b?.error === 'string' && b.error.trim() ? b.error.trim() : typeof b?.message === 'string' ? b.message : ''
}

export async function call<T = unknown>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<Answer<T>> {
  const lost = method === 'GET' ? NO_ANSWER : lostWords(method === 'DELETE' ? 'deleted' : 'saved')
  try {
    const res = await fetch(`${getBackendUrl()}/api/advertising/${path}`, {
      method, cache: 'no-store', credentials: 'include', ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    })
    const read = (await res.json().catch(() => null)) as T | null
    return { ok: res.ok, status: res.status, body: read, error: res.ok ? '' : wordsOf(read) || (res.status === 403 ? 'You may not do this. Ask an owner of the business.' : isLost(res) ? lost : NO_ANSWER) }
  } catch {
    return { ok: false, status: 0, body: null, error: lost }
  }
}

export interface Read<T> {
  data: T | null
  /** The last try failed; `data` may still hold older numbers, from `at`. */
  error: string | null
  loading: boolean
  at: number | null
  again: () => Promise<void>
}
/** `path` null: nothing to read (yet). `body`: ask with a POST (a question too long for an address). `every`: read again, only while the page is looked at. */
export function useRead<T>(path: string | null, { body, every, keep = true }: { body?: unknown; every?: number; keep?: boolean } = {}): Read<T> {
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean; at: number | null; of: string | null }>({ data: null, error: null, loading: path !== null, at: null, of: null })
  const ticket = useRef(latestRead())
  const question = path === null ? null : `${path} ${body === undefined ? '' : JSON.stringify(body)}`
  const now = useRef({ path, body, question }); now.current = { path, body, question }

  const again = useCallback(async () => {
    const { path: p, body: b, question: of } = now.current
    if (p === null) return
    const mine = ticket.current()
    setState((s) => ({ ...s, loading: true }))
    const res = await call<T>(b === undefined ? 'GET' : 'POST', p, b)
    if (!res.ok && isLost(res) && b !== undefined && res.error === lostWords()) res.error = NO_ANSWER // a question too long for an address: nothing was written
    if (!mine()) return
    setState((s) => (res.ok && res.body !== null ? { data: res.body, error: null, loading: false, at: Date.now(), of } : { ...s, error: res.error || NO_ANSWER, loading: false }))
  }, [])
  useEffect(() => {
    if (question === null) { ticket.current(); setState({ data: null, error: null, loading: false, at: null, of: null }); return }
    if (!keep) setState((s) => (s.of === question ? s : { data: null, error: null, loading: true, at: null, of: null }))
    void again()
  }, [question, keep, again])
  const wait = state.error ? 60_000 : every
  useEffect(() => {
    if (!wait || question === null) return
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') void again() }, wait)
    return () => window.clearInterval(t)
  }, [wait, question, again])
  return { data: state.data, error: state.error, loading: state.loading, at: state.at, again }
}
