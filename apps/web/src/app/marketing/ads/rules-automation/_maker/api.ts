'use client'

/** Reading and sending for the rule maker. A read keeps its answer until the next one; a slow old answer never replaces a newer one. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { getBackendUrl } from '@/lib/backend-url'
import type { Send } from './save'

const at = (path: string) => `${getBackendUrl()}/api/advertising/${path}`

export async function read<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(at(path), { cache: 'no-store', signal })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return (await res.json()) as T
}
/** Throws only when no answer came back. */
export const send: Send = async (method, path, body) => {
  const res = await fetch(at(path), { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  return { ok: res.ok, status: res.status, body: await res.json().catch(() => null) }
}
export async function remove(path: string): Promise<boolean> {
  try { return (await fetch(at(path), { method: 'DELETE' })).ok } catch { return false }
}

export interface Read<T> { data: T | null; state: 'reading' | 'ready' | 'notRead'; again: () => void }
/** `path` null: nothing to read. */
export function useRead<T>(path: string | null): Read<T> {
  const [state, setState] = useState<{ of: string | null; data: T | null; failed: boolean }>({ of: null, data: null, failed: false })
  const [round, setRound] = useState(0), latest = useRef(0)
  useEffect(() => {
    if (path == null) return
    const mine = ++latest.current, stop = new AbortController()
    setState((s) => (s.of === path ? { ...s, failed: false } : { of: path, data: null, failed: false }))
    read<T>(path, stop.signal)
      .then((data) => { if (mine === latest.current) setState({ of: path, data, failed: false }) })
      .catch(() => { if (mine === latest.current && !stop.signal.aborted) setState((s) => ({ ...s, of: path, failed: true })) })
    return () => stop.abort()
  }, [path, round])
  const here = state.of === path
  return { data: here ? state.data : null, state: here && state.data != null ? 'ready' : here && state.failed ? 'notRead' : 'reading', again: useCallback(() => setRound((n) => n + 1), []) }
}
