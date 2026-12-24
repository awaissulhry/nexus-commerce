/**
 * The browser's session read, kept free of React so its order can be tested.
 *
 * P2 (2026-09-30, I4-2) — `/auth/csrf` and `/auth/me` used to run one after the other, and every page waited for both
 * before it drew anything. The CSRF token is only needed by the first WRITE, so the two reads now start together.
 *
 * 2026-12-24 — only the server can say "signed out", and it says it with 401. A server that does not answer (no
 * connection, a time-out, 5xx, the page of a proxy) was read as "no session", and the person stood before the sign-in
 * page. Now that is its own answer (`none`): the person stays where they are, and nothing is shown without a session.
 */

/** `in`: a session. `out`: the server says there is none. `none`: the server did not answer. */
export type SessionState = 'in' | 'out' | 'none'
export interface SessionAnswer {
  csrfToken: string | null
  state: SessionState
  /** The `/auth/me` body, or `null` when there is no session (or no answer). */
  me: { user?: unknown; isOwner?: unknown; permissions?: unknown } | null
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>
/** A server that starts may let a call hang: after this it counts as no answer. */
export const SESSION_TIMEOUT_MS = 10_000

const isJson = (response: Response) => /\bjson\b/i.test(response.headers.get('content-type') ?? '')
const isBody = (body: unknown): body is NonNullable<SessionAnswer['me']> => !!body && typeof body === 'object' && !Array.isArray(body)

/** What `/auth/me` answered. Everything that is not the server's own yes or no is no answer. */
async function sessionOf(response: Response): Promise<Pick<SessionAnswer, 'state' | 'me'>> {
  const none = { state: 'none' as const, me: null }
  if (!isJson(response)) return none
  if (response.ok) { const body: unknown = await response.json(); return isBody(body) ? { state: 'in', me: body } : none }
  return response.status === 401 || response.status === 403 ? { state: 'out', me: null } : none
}

/** Read the CSRF token and the session at once. A failed CSRF read never costs the session. */
export async function readSession(base: string, doFetch: FetchLike = fetch, timeoutMs = SESSION_TIMEOUT_MS): Promise<SessionAnswer> {
  const init = (): RequestInit => ({ credentials: 'include', signal: AbortSignal.timeout(timeoutMs) })
  const csrf = doFetch(`${base}/api/auth/csrf`, init())
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
  const me = doFetch(`${base}/api/auth/me`, init()).then(sessionOf).catch(() => ({ state: 'none' as const, me: null }))
  const [token, session] = await Promise.all([csrf, me])
  return { csrfToken: typeof token?.csrfToken === 'string' ? token.csrfToken : null, ...session }
}

/**
 * What a call of any page says about the server (`connection.ts`). An answer below 500 comes from the server itself, and so does
 * a 500 in JSON. 502, 503 and 504, or a 500 that a proxy wrote, are a reason to ask the server, not yet a verdict.
 */
export function answerKind(response: Response): 'good' | 'doubt' {
  return response.status < 500 || (response.status === 500 && isJson(response)) ? 'good' : 'doubt'
}

/**
 * Routes that draw while `/auth/me` is still on its way.
 *
 * The product studio starts its own reads at once (`_studio/studioPrefetch.ts`); the API still refuses every one of them
 * without a session or a permission, and the studio treats an unresolved session as "checking" (no edits, no actions).
 * Only the ORDER changes: nothing is shown that the API would not serve, and an anonymous visitor is still sent to the
 * login page when the answer lands. Every other route keeps the blank frame until the session is known.
 */
export function rendersBeforeSession(pathname: string): boolean {
  return /^\/products\/[^/]+\/edit\/studio(?:\/|$)/.test(pathname)
}
