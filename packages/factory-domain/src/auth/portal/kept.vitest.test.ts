import { describe, expect, it } from 'vitest'
import { liveUntil } from '../sessions/lengths'
import { isKept, mayKeepSignedIn, PORTAL_KEPT_MS, PORTAL_SESSION, portalLengthsOf } from './session'
import { mintPortalToken, parsePortalToken } from './token'

/** "Keep me signed in": 30 days, said by the session's end alone, and only while the tenant did not shorten its portal sessions. */
describe('a kept portal session', () => {
  const start = new Date('2026-12-22T08:00:00Z')
  const ends = (ms: number) => new Date(start.getTime() + ms)
  const longest = { idleMs: PORTAL_SESSION.idleMs, longestMs: PORTAL_SESSION.absoluteMs }
  const kept = { createdAt: start, lastSeenAt: start, idleExpiresAt: ends(PORTAL_KEPT_MS), absoluteExpiresAt: ends(PORTAL_KEPT_MS) }

  it('is known by an end more than 12 hours after its start', () => {
    expect(isKept(kept)).toBe(true)
    expect(isKept({ createdAt: start, absoluteExpiresAt: ends(PORTAL_SESSION.absoluteMs) })).toBe(false)
  })
  it('lives its 30 days, or at once the tenant\'s own lengths when those are shorter than the longest', () => {
    expect(liveUntil(kept, portalLengthsOf(kept, longest)).absoluteExpiresAt).toEqual(ends(PORTAL_KEPT_MS))
    const strict = { idleMs: 10 * 60_000, longestMs: 4 * 60 * 60_000 }
    expect(mayKeepSignedIn(longest)).toBe(true)
    expect(mayKeepSignedIn(strict)).toBe(false)
    expect(liveUntil(kept, portalLengthsOf(kept, strict)).idleExpiresAt).toEqual(ends(10 * 60_000))
  })
  it('and the link for a new password is a token of its own kind', () => {
    const id = (n: number) => `0190f0e2-1640-7000-8000-00000000000${n}`
    const token = mintPortalToken('reset', { tenantId: id(1), scopeId: id(2), userId: id(3) })
    expect(token.value.startsWith('pr1.')).toBe(true)
    expect(parsePortalToken('invite', token.value)).toBeNull()
    expect(parsePortalToken('reset', token.value)).toEqual(token)
  })
})
