/**
 * Channels and Settings — every read and write. An answer is `{ data }` or `{ error }`: the error is always a sentence a person
 * can act on (the server writes it). An aborted read throws; everything else answers. `useRead` keeps what stands while it reads
 * again, and says when a read failed, so a page never goes empty or green because of us.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ANSWERS_AGAIN } from '@/lib/auth/nexus-answers'
import { getBackendUrl } from '@/lib/backend-url'

export type Answer<T> = { data: T; error: null; status: number; body: unknown } | { data: null; error: string; status: number; body: unknown }
export const UNREACHABLE = 'Nexus could not be reached. Check your connection and try again.'
const sentence = (value: unknown): string | null => (typeof value === 'string' && /\s/.test(value.trim()) ? value.trim() : null)
export function failureWords(status: number, body: unknown): string {
  if (status === 401) return 'Your sign-in has ended. Sign in again, then try again.'
  const own = body && typeof body === 'object' ? sentence((body as { error?: unknown }).error) ?? sentence((body as { message?: unknown }).message) : null
  if (status === 403) return own && own !== 'Access denied' ? own : 'You do not have the right for this. Ask the owner.'
  if (own) return own
  if (status === 404) return 'This is not here any more. Reload the page.'
  return 'Nexus could not do this. Try again.'
}
export const url = (path: string) => `${getBackendUrl()}/api${path}`
async function answer<T>(run: () => Promise<Response>): Promise<Answer<T>> {
  try {
    const response = await run(), body: unknown = response.status === 204 ? {} : await response.json().catch(() => null)
    return response.ok ? { data: body as T, error: null, status: response.status, body } : { data: null, error: failureWords(response.status, body), status: response.status, body }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    return { data: null, error: UNREACHABLE, status: 0, body: null }
  }
}
export const get = <T>(path: string, signal?: AbortSignal) => answer<T>(() => fetch(url(path), { cache: 'no-store', signal }))
export const send = <T>(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown, key?: string) =>
  answer<T>(() => fetch(url(path), { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }), headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(key ? { 'Idempotency-Key': key } : {}) } }))
export const query = (path: string, params: Record<string, string | number | null | undefined>) => {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== '') q.set(k, String(v))
  const text = q.toString()
  return text ? `${path}?${text}` : path
}
export const seg = encodeURIComponent
/** A file of the server, saved by the browser under its own name. Null = done, else why not. */
export async function download(path: string): Promise<string | null> {
  try {
    const response = await fetch(url(path), { cache: 'no-store' })
    if (!response.ok) return failureWords(response.status, await response.json().catch(() => null))
    const name = /filename="([^"]+)"/.exec(response.headers.get('Content-Disposition') ?? '')?.[1] ?? 'nexus.csv'
    const href = URL.createObjectURL(await response.blob()), a = document.createElement('a')
    a.href = href; a.download = name; a.click()
    window.setTimeout(() => URL.revokeObjectURL(href), 1_000)
    return null
  } catch { return UNREACHABLE }
}

export interface Read<T> {
  data: T | null
  /** Why the last read failed. The data that stands is then older than `at` says. */
  error: string | null
  /** The first read of this address is on its way. */
  loading: boolean
  reading: boolean
  at: number | null
  reload: () => Promise<void>
  /** Put a value in at once (after a press), before the server is asked again. */
  set: (next: (now: T) => T) => void
}
/** Read an address, again every `every` ms while the page is seen, at once when somebody comes back to it, and when Nexus answers again. `null` = nothing to read. */
export function useRead<T>(path: string | null, every = 0): Read<T> {
  const [state, setState] = useState<{ path: string | null; data: T | null; error: string | null; at: number | null }>({ path: null, data: null, error: null, at: null })
  const [reading, setReading] = useState(false)
  const run = useRef<AbortController | null>(null)
  const reload = useCallback(async () => {
    if (!path) return
    run.current?.abort()
    const mine = new AbortController()
    run.current = mine
    setReading(true)
    try {
      const { data, error } = await get<T>(path, mine.signal)
      if (run.current !== mine) return
      setState((s) => (data !== null ? { path, data, error: null, at: Date.now() } : { ...(s.path === path ? s : { data: null, at: null }), path, error }))
      setReading(false)
    } catch { /* another read took its place */ }
  }, [path])
  useEffect(() => {
    void reload()
    const again = () => void reload()
    window.addEventListener(ANSWERS_AGAIN, again)
    const stop = () => { window.removeEventListener(ANSWERS_AGAIN, again); run.current?.abort() }
    if (!every) return stop
    const tick = () => { if (!document.hidden) void reload() }
    const timer = window.setInterval(tick, every)
    window.addEventListener('focus', tick)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', tick); stop() }
  }, [reload, every])
  const here = state.path === path
  const set = useCallback((next: (now: T) => T) => setState((s) => (s.data === null ? s : { ...s, data: next(s.data) })), [])
  return { data: here ? state.data : null, error: here ? state.error : null, loading: !here && path !== null, reading, at: here ? state.at : null, reload, set }
}
