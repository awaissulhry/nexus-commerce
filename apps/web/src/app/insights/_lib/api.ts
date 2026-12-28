/** Insights — every read, write and file of the area. An answer is `{ data }` or `{ error }`: the error is a sentence a person can act on. */
import { getBackendUrl } from '@/lib/backend-url'
import { commandConflictMessage, sendCommand, type CommandKey } from '@/lib/command-key'

export type Answer<T> = { data: T; error: null; status: number } | { data: null; error: string; status: number }
export const UNREACHABLE = 'Nexus could not be reached. Check your connection and try again.'
const url = (path: string) => `${getBackendUrl()}/api${path}`
export const tabPath = (path: string, query: Record<string, string> = {}) => { const q = new URLSearchParams(query).toString(); return `/insights/tabs${path}${q ? `?${q}` : ''}` }

export function failureWords(status: number, body: unknown): string {
  const own = body && typeof body === 'object' ? (body as { error?: unknown }).error : null
  if (status === 401) return 'Your sign-in has ended. Sign in again, then try again.'
  if (typeof own === 'string' && /\s/.test(own.trim())) return own.trim()
  if (status === 403) return 'You do not have the right to do this. Ask an owner.'
  if (status === 429) return 'Too many requests at once. Wait a minute, then try again.'
  return 'Nexus could not do this. Try again.'
}

export async function get<T>(path: string, signal?: AbortSignal): Promise<Answer<T>> {
  try {
    const response = await fetch(url(path), { cache: 'no-store', signal })
    const body: unknown = await response.json().catch(() => null)
    return response.ok && body !== null ? { data: body as T, error: null, status: response.status } : { data: null, error: failureWords(response.status, body), status: response.status }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    return { data: null, error: UNREACHABLE, status: 0 }
  }
}

/** `key`: a press that must not run twice (lib/command-key.ts). */
export async function send<T>(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown, key?: CommandKey): Promise<Answer<T>> {
  const init: RequestInit = { method, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) }
  try {
    if (key) {
      const { response, body: answer, conflict } = await sendCommand<unknown>(key, url(path), init)
      return response.ok ? { data: answer as T, error: null, status: response.status } : { data: null, error: conflict ? commandConflictMessage(conflict, 'request') : failureWords(response.status, answer), status: response.status }
    }
    const response = await fetch(url(path), init)
    const answer: unknown = await response.json().catch(() => null)
    return response.ok ? { data: answer as T, error: null, status: response.status } : { data: null, error: failureWords(response.status, answer), status: response.status }
  } catch {
    return { data: null, error: UNREACHABLE, status: 0 }
  }
}

/** Reads a file and saves it. A plain link would not say which business it is for. Answers with a problem in words, or null. */
export async function saveFile(path: string, name: string): Promise<string | null> {
  try {
    const response = await fetch(url(path), { cache: 'no-store' })
    if (!response.ok) return failureWords(response.status, await response.json().catch(() => null))
    // A browser hides this header when the API stands on another address (a local machine): then the page's own name.
    const own = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1]
    const href = URL.createObjectURL(await response.blob())
    const link = document.createElement('a')
    link.href = href
    link.download = own ?? name
    link.click()
    setTimeout(() => URL.revokeObjectURL(href), 10_000)
    return null
  } catch {
    return UNREACHABLE
  }
}
