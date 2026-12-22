/**
 * Partner sessions (B-W2b-152 schema; B-W2b-159; A1 §3.10 "invite only, a 6-digit code, 12 h sessions"; design
 * portal.frame stay-signed-in "For your security we sign you out after 30 minutes without use"). A portal session is
 * bound to ONE party (its person's) and the company whose portal it opened, and runs as factory_partner_runtime:
 *
 *   idle       30 minutes without a request ends it; slid forward at most once a minute, never past the absolute end
 *              (the database refuses an idle end more than 30 minutes after the last request);
 *   absolute   12 hours after sign-in at most;
 *   step-up    a fresh e-mail code, or the own password, on THIS session opens the sensitive partner acts for 5 minutes;
 *   kept       "Keep me signed in": a customer's person, on their own device, for 30 days — used or not. That it is kept is said by its
 *              end alone (more than 12 hours after its start), which the database never lets an ordinary session reach. Only while the
 *              tenant's portal lengths stand at their longest: a tenant that shortened them wants short sessions, so a kept one falls
 *              back to its lengths at the next request and none is offered.
 */

export const PORTAL_SESSION = Object.freeze({
  idleMs: 30 * 60_000,
  absoluteMs: 12 * 60 * 60_000,
  /** The idle end moves at most this often (one write a minute per session, not one per request). */
  slideEveryMs: 60_000,
  /** A step-up opens the sensitive partner acts for this long. */
  stepUpValidMs: 5 * 60_000,
})

/** "Keep me signed in": this long after sign-in. */
export const PORTAL_KEPT_MS = 30 * 24 * 60 * 60_000

interface Lengths {
  readonly idleMs: number
  readonly longestMs: number
}

/** The session is a kept one. */
export const isKept = (session: { readonly createdAt: Date; readonly absoluteExpiresAt: Date }): boolean => session.absoluteExpiresAt.getTime() - session.createdAt.getTime() > PORTAL_SESSION.absoluteMs

/** The tenant lets a customer's person stay signed in: its portal lengths are not shortened. */
export const mayKeepSignedIn = (tenant: Lengths): boolean => tenant.idleMs >= PORTAL_SESSION.idleMs && tenant.longestMs >= PORTAL_SESSION.absoluteMs

/** The lengths that hold for a session: 30 days for a kept one while the tenant allows it, else the tenant's. */
export const portalLengthsOf = (session: { readonly createdAt: Date; readonly absoluteExpiresAt: Date }, tenant: Lengths): Lengths =>
  isKept(session) && mayKeepSignedIn(tenant) ? { idleMs: PORTAL_KEPT_MS, longestMs: PORTAL_KEPT_MS } : tenant

/**
 * The idle end after a request at `now`, never later than the absolute end. B-W2b-404 (PLT-068): `idleMs` is the tenant's
 * portal idle time (SecuritySettings, at most these 30 minutes; factory-domain auth/sessions/lengths); default A1's.
 */
export function portalIdleExpiryAt(now: Date, absoluteExpiresAt: Date, idleMs: number = PORTAL_SESSION.idleMs): Date {
  return new Date(Math.min(now.getTime() + idleMs, absoluteExpiresAt.getTime()))
}

/** The end of a session started at `now`; `absoluteMs` the tenant's longest portal session (at most these 12 hours). */
export function portalAbsoluteExpiryAt(now: Date, absoluteMs: number = PORTAL_SESSION.absoluteMs): Date {
  return new Date(now.getTime() + absoluteMs)
}

/** Until when the last step-up of a session holds (null: none, or none any more). */
export function portalStepUpUntil(stepUpAt: Date | null, now: Date): Date | null {
  if (stepUpAt === null) return null
  const until = new Date(stepUpAt.getTime() + PORTAL_SESSION.stepUpValidMs)
  return until.getTime() > now.getTime() ? until : null
}
