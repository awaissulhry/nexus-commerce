import type { FastifyReply, FastifyRequest } from 'fastify'
import { CSRF_COOKIE } from '../sessions/cookies'
import { SESSION_LIFETIME } from '../sessions/session-store'
import { cookieToken, nothingOwed, withProof } from '../token-gate'

/**
 * The portal cookie (B-W2b-159; A1 §3.10): `__Host-factory_portal` holds the portal session token (auth/portal/token.ts,
 * `ps1.<tenant>.<party>.<user>.<secret>`), HttpOnly, SameSite=Lax, Secure, Path=/, no Domain. A cookie of its own, apart
 * from the office's `__Host-factory_session`, so an office person who opens a partner's portal preview (B-W2b-162) in
 * the same browser keeps their office session, and an office route never reads a portal cookie (sessions/office-auth.ts
 * sends a request to the portal authenticator only for a partner route).
 *
 * The CSRF double submit is the office's (`__Host-factory_csrf` + `x-csrf-token`, GET /auth/csrf before sign-in): one
 * readable token per browser serves both, so a portal sign-in keeps the browser's token (the one the sign-in request just
 * proved) and keeps its office lifetime. Signing out of the portal clears only the portal cookie, so an office tab in the
 * same browser keeps working. (`__Host-` cookies cannot be set by another host: the kept token cannot be planted.)
 */

export const PORTAL_COOKIE = '__Host-factory_portal'

const base = { path: '/', secure: true, sameSite: 'lax' as const }

export function portalCookieOf(request: FastifyRequest): string | null {
  return cookieToken(request, PORTAL_COOKIE, 'portal')
}

/** Sets the portal cookie until the session's end, and the CSRF cookie (the same token) with the office's lifetime, or as long as a kept session. */
export function setPortalCookies(reply: FastifyReply, token: string, csrfToken: string, maxAgeMs: number): void {
  renewPortalCookie(reply, token, maxAgeMs)
  void reply.setCookie(CSRF_COOKIE, csrfToken, { ...base, httpOnly: false, maxAge: Math.floor(Math.max(SESSION_LIFETIME.absoluteMs, maxAgeMs) / 1000) })
}

/** The portal cookie alone, with the server's proof (token-gate.ts); the CSRF token stays. */
export function renewPortalCookie(reply: FastifyReply, token: string, maxAgeMs: number): void {
  nothingOwed(reply.request)
  void reply.setCookie(PORTAL_COOKIE, withProof('portal', token), { ...base, httpOnly: true, maxAge: Math.max(0, Math.floor(maxAgeMs / 1000)) })
}

/** Clears the portal cookie only (an office session in the same browser keeps its CSRF token). */
export function clearPortalCookie(reply: FastifyReply): void {
  nothingOwed(reply.request)
  void reply.clearCookie(PORTAL_COOKIE, { ...base, httpOnly: true })
}
