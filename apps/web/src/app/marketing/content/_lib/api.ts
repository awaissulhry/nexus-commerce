/**
 * Content — every read and write of the area. An answer is `{ data }` or `{ error }`: the error is always a sentence a person can
 * act on (the server writes it). An aborted read throws; everything else answers.
 */
import { getBackendUrl } from '@/lib/backend-url'

export type Answer<T> = { data: T; error: null; status: number } | { data: null; error: string; status: number }
export const UNREACHABLE = 'Nexus could not be reached. Check your connection and try again.'
const sentence = (value: unknown): string | null => (typeof value === 'string' && /\s/.test(value.trim()) ? value.trim() : null)
export function failureWords(status: number, body: unknown): string {
  if (status === 401) return 'Your sign-in has ended. Sign in again, then try again.'
  const own = body && typeof body === 'object' ? sentence((body as { error?: unknown }).error) ?? sentence((body as { message?: unknown }).message) : null
  if (own) return own
  if (status === 403) return 'You do not have the right to do this. Ask an owner.'
  if (status === 404) return 'This is not here any more. Reload the page.'
  return 'Nexus could not do this. Try again.'
}
const url = (path: string) => `${getBackendUrl()}/api/content${path}`
async function answer<T>(run: () => Promise<Response>): Promise<Answer<T>> {
  try {
    const response = await run(), body: unknown = await response.json().catch(() => null)
    return response.ok ? { data: body as T, error: null, status: response.status } : { data: null, error: failureWords(response.status, body), status: response.status }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    return { data: null, error: UNREACHABLE, status: 0 }
  }
}
export const get = <T>(path: string, signal?: AbortSignal) => answer<T>(() => fetch(url(path), { cache: 'no-store', signal }))
export const send = <T>(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown, options: { keepalive?: boolean } = {}) =>
  answer<T>(() => fetch(url(path), { method, keepalive: options.keepalive, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) }))
/** A picture the server draws for the window ("Make a version"): an address of this page, or the reason. */
export async function picture(path: string, body: unknown, signal?: AbortSignal): Promise<Answer<string>> {
  try {
    const response = await fetch(url(path), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal })
    if (!response.ok) return { data: null, error: failureWords(response.status, await response.json().catch(() => null)), status: response.status }
    return { data: URL.createObjectURL(await response.blob()), error: null, status: response.status }
  } catch (error) { if (error instanceof DOMException && error.name === 'AbortError') throw error; return { data: null, error: UNREACHABLE, status: 0 } }
}
/** One file with its progress: fetch says nothing about the bytes that have left. */
export function upload<T>(path: string, file: File, onPart: (part: number) => void, signal?: AbortSignal): Promise<Answer<T>> {
  return new Promise(resolve => {
    const xhr = new XMLHttpRequest(), form = new FormData()
    form.append('file', file)
    xhr.open('POST', url(path)); xhr.withCredentials = true
    xhr.upload.onprogress = event => { if (event.lengthComputable) onPart(event.loaded / event.total) }
    const end = () => { const body: unknown = (() => { try { return JSON.parse(xhr.responseText) } catch { return null } })(); resolve(xhr.status >= 200 && xhr.status < 300 ? { data: body as T, error: null, status: xhr.status } : { data: null, error: xhr.status ? failureWords(xhr.status, body) : UNREACHABLE, status: xhr.status }) }
    xhr.onload = end; xhr.onerror = end; xhr.onabort = () => resolve({ data: null, error: 'Stopped.', status: 0 })
    signal?.addEventListener('abort', () => xhr.abort())
    xhr.send(form)
  })
}
export const query = (path: string, params: Record<string, string | number | null | undefined>) => { const q = new URLSearchParams(); for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== '') q.set(k, String(v)); const text = q.toString(); return text ? `${path}?${text}` : path }
const id = encodeURIComponent
export const at = (base: string, ...parts: string[]) => `${base}/${parts.map(id).join('/')}`
