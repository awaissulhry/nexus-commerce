import { getBackendUrl } from '@/lib/backend-url'
export async function transferApi<T>(path: string, body?: unknown, signal?: AbortSignal, method?: string): Promise<T> {
  const response = await fetch(`${getBackendUrl()}/api/${path}`, { method: method ?? (body === undefined ? 'GET' : 'POST'), credentials: 'include', signal,
    ...(body !== undefined ? { body: body instanceof FormData ? body : JSON.stringify(body), ...(body instanceof FormData ? {} : { headers: { 'Content-Type': 'application/json' } }) } : {}) })
  // A server that is down answers with a page or with nothing: the number says more than "Unexpected end of JSON input".
  if (!response.ok) throw new Error(((await response.json().catch(() => null)) as { error?: string } | null)?.error ?? `Request failed (${response.status})`)
  return (await response.json()) as T
}
