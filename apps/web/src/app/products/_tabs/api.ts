/** The tabs of Products and Listings — reads and writes. An error is a sentence a person can act on; `body` keeps the reasons per row. */
import { getBackendUrl } from '@/lib/backend-url'
import { UNREACHABLE, failureWords } from '../../insights/_lib/api'

export type Answer<T> = { data: T; error: null; status: number; body?: undefined } | { data: null; error: string; status: number; body?: Record<string, unknown> }

async function ask<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Answer<T>> {
  try {
    const res = await fetch(`${getBackendUrl()}/api${path}`, { method, signal, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) })
    const answer = (await res.json().catch(() => null)) as unknown
    if (!res.ok) return { data: null, error: failureWords(res.status, answer), status: res.status, body: (answer ?? undefined) as Record<string, unknown> | undefined }
    return { data: answer as T, error: null, status: res.status }
  } catch (error) {
    return { data: null, error: (error as Error)?.name === 'AbortError' ? '' : UNREACHABLE, status: 0 }
  }
}
export const read = <T,>(path: string, signal?: AbortSignal) => ask<T>('GET', path, undefined, signal)
export const send = <T,>(path: string, body: unknown = {}, method: 'POST' | 'PATCH' | 'PUT' | 'DELETE' = 'POST') => ask<T>(method, path, body)
