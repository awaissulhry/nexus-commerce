/** "Mozilla/5.0 (Macintosh …) Chrome/126 …" → "Chrome on Mac"; what cannot be read is "Unknown device". Pure. */
export interface Device { words: string; phone: boolean }
export function deviceOf(agent: string | null): Device {
  const a = agent ?? ''
  const phone = /iphone|android.+mobile|\bmobile\b/i.test(a)
  const browser = /edg/i.test(a) ? 'Edge' : /opr\/|opera/i.test(a) ? 'Opera' : /firefox|fxios/i.test(a) ? 'Firefox' : /chrome|crios/i.test(a) ? 'Chrome' : /safari/i.test(a) ? 'Safari' : null
  const system = /iphone/i.test(a) ? 'iPhone' : /ipad/i.test(a) ? 'iPad' : /android/i.test(a) ? 'Android' : /mac ?os|macintosh/i.test(a) ? 'Mac' : /windows/i.test(a) ? 'Windows' : /linux/i.test(a) ? 'Linux' : null
  return { words: browser && system ? `${browser} on ${system}` : browser ?? system ?? 'Unknown device', phone }
}
export const placeOf = (r: { ipCity: string | null; ipCountry: string | null; ipAddress: string | null }): string => [r.ipCity, r.ipCountry].filter(Boolean).join(', ') || (r.ipAddress ? `address ${r.ipAddress}` : 'Place not known')

/** What came of a try to sign in. */
const OUTCOME: Record<string, { words: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }> = {
  success: { words: 'Signed in', tone: 'success' }, ok: { words: 'Signed in', tone: 'success' }, mfa_required: { words: 'Asked for a code', tone: 'neutral' }, mfa_failed: { words: 'Wrong code', tone: 'warning' }, totp_failed: { words: 'Wrong code', tone: 'warning' }, bad_password: { words: 'Wrong password', tone: 'warning' },
  invalid_password: { words: 'Wrong password', tone: 'warning' }, failure: { words: 'Refused', tone: 'warning' }, failed: { words: 'Refused', tone: 'warning' }, locked: { words: 'Locked', tone: 'danger' }, rate_limited: { words: 'Too many tries', tone: 'warning' }, unknown_user: { words: 'Refused', tone: 'warning' },
}
export const outcomeOf = (outcome: string) => OUTCOME[outcome.toLowerCase()] ?? { words: outcome.replace(/[_-]+/g, ' '), tone: 'neutral' as const }

/** The server's own limit (apps/api/src/lib/auth/password.ts, MIN_PASSWORD_LENGTH); a test holds the two together. */
export const PASSWORD_MIN = 12
