import { readCookie } from '../cookies'
import { askOnce } from './asked-once'
import { createApiClient, CSRF_COOKIE, type ApiClient } from './client'

/**
 * The client for browser code: same-origin `/api/*` (proxied to the factory API by next.config.ts), the CSRF token read
 * from the API's cookie at each unsafe call, the office's company when given. PR-14: its GET answers' signed file addresses are
 * remembered (lib/store-address/fresh.ts), so a picture whose address expired is drawn with a fresh one.
 */
export function browserApi(options: { company?: string | null; linkToken?: string | null } = {}): ApiClient {
  return createApiClient({
    baseUrl: '/api',
    fetch: askOnce,
    company: options.company ?? null,
    linkToken: options.linkToken ?? null,
    csrfToken: () => readCookie(CSRF_COOKIE),
    rememberAddresses: true, // PR-14 (OFF-08 fix 1): a picture's expired address is asked again (lib/store-address)
  })
}
