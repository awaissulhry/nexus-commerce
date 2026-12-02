import { createHash } from 'node:crypto'

/**
 * owr-b-50: server-only (it hashes with node:crypto). Moved out of privacy/notices.ts, which the web's screens import for its lists
 * and checks: keeping the hash there pulled Next's crypto polyfill into the browser bundle.
 */

/** SHA-256 (lower-case hex) of the text as UTF-8: the fingerprint an acknowledgement stores. */
export function noticeFingerprint(body: string): string {
  return createHash('sha256').update(body, 'utf8').digest('hex')
}
