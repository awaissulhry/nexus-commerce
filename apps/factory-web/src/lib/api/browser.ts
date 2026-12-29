import { readCookie } from '../cookies'
import { askOnce } from './asked-once'
import { createApiClient, CSRF_COOKIE, type ApiClient } from './client'
import { SamePress } from './same-press'

/**
 * The client for browser code: same-origin `/api/*` (proxied to the factory API by next.config.ts), the CSRF token read
 * from the API's cookie at each unsafe call, the office's company when given. PR-14: its GET answers' signed file addresses are
 * remembered (lib/store-address/fresh.ts), so a picture whose address expired is drawn with a fresh one.
 */
/** One for all clients of this tab: a page makes its own again and again. */
const presses = new SamePress()

/** `handedOn`: the floor. Its device goes from hand to hand, and a basket goes to and fro: it remembers its presses itself (src/floor). */
export function browserApi(options: { company?: string | null; linkToken?: string | null; handedOn?: boolean } = {}): ApiClient {
  return createApiClient({
    baseUrl: '/api',
    fetch: askOnce,
    company: options.company ?? null,
    linkToken: options.linkToken ?? null,
    csrfToken: () => readCookie(CSRF_COOKIE),
    ...(options.handedOn ? {} : { samePress: presses, readAgain: true, askDone: true }),
    rememberAddresses: true, // PR-14 (OFF-08 fix 1): a picture's expired address is asked again (lib/store-address)
  })
}
