import { getBackendUrl } from '@/lib/backend-url'
import { serverReason } from '@/app/products/[id]/edit/_studio/ebay-look/DescriptionStudio/fetchJson'

export const linkedEndpoint = (path: string, suffix: string, params: Record<string, string | undefined> = {}) => {
  const [base, query] = path.split('?'), search = new URLSearchParams(query)
  for (const [key, value] of Object.entries(params)) if (value !== undefined) search.set(key, value)
  return `${base}${suffix}?${search}`
}
export async function linkedRequest<T>(path: string, method: 'GET' | 'POST' | 'PUT' = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  let response: Response
  try {
    const timeout = AbortSignal.timeout(method === 'GET' ? 60000 : 120000)
    response = await fetch(`${getBackendUrl()}${path}`, { method, credentials: 'include', cache: 'no-store',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new Error(method === 'GET' ? 'Shopify could not be reached. Try again.' : 'The connection broke. Nexus does not know if it was saved. Your changes are kept: reload the page before you try again.')
  }
  let data: any
  try { data = await response.json() } catch { throw new Error('The answer of the server could not be read. Reload the page before you try again.') }
  if (!response.ok) throw new Error(serverReason(data, `The server could not answer (${response.status}). Try again in a moment.`))
  return data as T
}
