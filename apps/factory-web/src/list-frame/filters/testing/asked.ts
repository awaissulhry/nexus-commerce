import { createApiClient, type ApiClient } from '../../../lib/api/client'

/**
 * N33, tests only: what a page's read function sends. It answers nothing: the read fails after it asked, and only the question counts.
 * `body` of a read that is a POST. A read that forgets the bar's term shows every row under a bar that says it filters.
 */
export async function asked(read: (api: ApiClient) => Promise<unknown>): Promise<{ readonly path: string; readonly query: Record<string, string>; readonly body: unknown }> {
  const calls: { url: string; body: unknown }[] = []
  const fetcher = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), body: typeof init?.body === 'string' ? JSON.parse(init.body) : null })
    return new Response('{}', { status: 400, headers: { 'content-type': 'application/json' } })
  }) as unknown as typeof fetch
  await read(createApiClient({ baseUrl: '/api', fetch: fetcher, company: 'DEMO', csrfToken: () => 'csrf-demo' })).catch(() => undefined)
  const url = new URL(calls[0]!.url, 'http://page')
  return { path: url.pathname.replace(/^\/api/, ''), query: Object.fromEntries(url.searchParams), body: calls[0]!.body }
}
