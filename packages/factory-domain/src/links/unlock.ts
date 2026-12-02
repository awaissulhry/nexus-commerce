import { createHmac, timingSafeEqual } from 'node:crypto'
import { isUuid } from '../core/ids'
import { LINK_PASSWORD } from './password'

/**
 * owr-b-50: server-only (an HMAC with node:crypto). The unlock key of a password link, moved out of links/password.ts, which the web
 * imports for the password rule and its words: keeping the HMAC there pulled Next's crypto polyfill into the browser bundle.
 */

// ---- the unlock key ---------------------------------------------------------------------------------------------------

const UNLOCK = /^lu1\.([0-9a-f-]{36})\.(\d{13})\.([A-Za-z0-9_-]{43})$/

const mac = (key: Uint8Array, linkId: string, untilMs: number): Buffer => createHmac('sha256', key).update(`link-unlock|${linkId}|${untilMs}`, 'utf8').digest()

/** The unlock key of a link after a right password, and until when it opens its files. */
export function mintUnlock(key: Uint8Array, linkId: string, now: Date, linkExpiresAt: Date): { readonly value: string; readonly until: Date } {
  if (!isUuid(linkId)) throw new Error('An unlock key names a link id.')
  const untilMs = Math.min(now.getTime() + LINK_PASSWORD.unlockMs, linkExpiresAt.getTime())
  return { value: `lu1.${linkId.toLowerCase()}.${untilMs}.${mac(key, linkId.toLowerCase(), untilMs).toString('base64url')}`, until: new Date(untilMs) }
}

/** The unlock key opens this link now (constant-time compare; anything malformed, expired or another link's: no). */
export function unlockOpens(key: Uint8Array, value: unknown, linkId: string, now: Date): boolean {
  if (typeof value !== 'string') return false
  const match = UNLOCK.exec(value.trim())
  if (!match || match[1] !== linkId.toLowerCase()) return false
  const untilMs = Number(match[2])
  if (!Number.isSafeInteger(untilMs) || untilMs <= now.getTime()) return false
  const given = Buffer.from(match[3]!, 'base64url')
  const expected = mac(key, match[1]!, untilMs)
  return given.length === expected.length && timingSafeEqual(given, expected)
}
