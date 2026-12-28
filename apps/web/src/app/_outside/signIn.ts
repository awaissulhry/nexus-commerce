/**
 * The one way in, for the sign-in page and for "save and sign in" after a new password: the same request, the same answers.
 * Nothing is kept in the browser but the CSRF token in memory, as before.
 */
import { getBackendUrl } from '@/lib/backend-url'
import { installAuthFetch } from '@/lib/auth/install-fetch'
import { setCsrfToken } from '@/lib/auth/csrf-store'
import { tellOtherTabs } from '@/lib/auth/session-channel'
import { forgetKept } from '@/lib/workspaces/kept'

export type SignInAnswer = 'in' | 'code' | 'wrong' | 'wrongCode' | 'network' | 'off' | 'page' | 'down' | 'failed'
export interface SignInInput { email: string; password: string; code?: string; remember?: boolean }

/** What the server's answer means for the page. Pure. */
export function answerOf(status: number, body: { mfaRequired?: unknown; code?: unknown }): SignInAnswer {
  if (status >= 200 && status < 300) return body.mfaRequired ? 'code' : 'in'
  if (status === 429) return 'network'
  if (status === 401) return body.code === 'mfa_failed' ? 'wrongCode' : 'wrong'
  if (status === 403) return body.code === 'deactivated' ? 'off' : body.code === 'csrf_failed' ? 'page' : 'failed'
  return status >= 500 || status === 404 ? 'down' : 'failed'
}

export async function signIn(input: SignInInput): Promise<SignInAnswer> {
  installAuthFetch()
  const base = getBackendUrl()
  try {
    const csrf = await fetch(`${base}/api/auth/csrf`, { credentials: 'include' }).then((r) => r.json())
    setCsrfToken(csrf.csrfToken)
    const res = await fetch(`${base}/api/auth/login`, {
      method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json', 'x-nexus-csrf': csrf.csrfToken },
      body: JSON.stringify({ email: input.email, password: input.password, ...(input.code ? { code: input.code } : {}), ...(input.remember === false ? { remember: false } : {}) }),
    })
    const body = await res.json().catch(() => ({}))
    if (res.ok && body.csrfToken) setCsrfToken(body.csrfToken)
    const answer = answerOf(res.status, body)
    if (answer === 'in') tellOtherTabs()
    return answer
  } catch { return 'down' }
}

/**
 * The way out: true when the session is really over. What this browser kept of the businesses goes with it, for the next person at
 * this computer; ask first when something is unsaved (`unsavedDrafts`). `samePerson`: they only sign in again, so it stays.
 */
export async function signOut({ samePerson = false } = {}): Promise<boolean> {
  installAuthFetch()
  try {
    const csrf = await fetch(`${getBackendUrl()}/api/auth/csrf`, { credentials: 'include' }).then((r) => r.json())
    setCsrfToken(csrf.csrfToken)
    const over = (await fetch(`${getBackendUrl()}/api/auth/logout`, { method: 'POST', credentials: 'include', headers: { 'x-nexus-csrf': csrf.csrfToken } })).ok
    if (over && !samePerson) forgetKept()
    if (over) tellOtherTabs()
    return over
  } catch { return false }
}

/**
 * How many tries are left. The server never says it: an answer that counts only for real accounts would tell a stranger which
 * addresses have one. So the page counts its own tries, the same for every address, by the server's rule (lib/auth/lockout.ts):
 * the fifth wrong password closes the door for 1 minute, the next for 2, then 4, at most 60. Pure.
 */
export const TRIES = 5
export interface Tries { wrong: number; until: number }
export const waitMinutes = (wrong: number): number => (wrong < TRIES ? 0 : Math.min(2 ** (wrong - TRIES), 60))
export function afterWrong(before: Tries | undefined, now: number): Tries {
  // While the door is closed the server does not count, so neither do we.
  if (before && before.until > now) return before
  const wrong = (before?.wrong ?? 0) + 1
  return { wrong, until: now + waitMinutes(wrong) * 60_000 }
}
