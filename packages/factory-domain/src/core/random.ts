/**
 * owr-b-50: random bytes for ids and tokens from Web Crypto (`globalThis.crypto.getRandomValues`): a CSPRNG (a random source that is
 * safe for secrets) in Node ≥ 19 — the same source as node:crypto — and in every browser. It replaces `node:crypto` randomFillSync, so a
 * module the web imports no longer pulls Next's crypto polyfill (441 KB) into the browser bundle.
 */

/** getRandomValues fills at most 65 536 bytes per call. */
const MAX_PER_CALL = 65_536

/** Fills `bytes` with cryptographically strong random bytes. */
export function fillRandom(bytes: Uint8Array): void {
  for (let start = 0; start < bytes.length; start += MAX_PER_CALL) globalThis.crypto.getRandomValues(bytes.subarray(start, start + MAX_PER_CALL))
}
