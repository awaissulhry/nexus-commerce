import { createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto'

/**
 * The server's own proof inside a token (office, portal and floor cookies, one-off links, invitations, password links,
 * enrolment codes). Every token is `<ids>.<secret>`; the ids say whose scope to look in, so they are read before anything
 * in the database can confirm them. A token made by this server says so by itself: of the 32 bytes of its secret, 16 are
 * random and 16 are an HMAC of the ids and those random bytes, with a key only the server has. Checking it needs no
 * database (auth/token-gate.ts of the API does it before a session's scope is opened).
 *
 *   kind     the HMAC names what the token is for (`TokenKind`): a link is no device, an invitation no session, whatever its shape.
 *   shape    unchanged: 32 bytes, base64url, 43 characters. Cookies, links, hashes and the web know nothing of it.
 *   secret   128 random bits stay unguessable, and the stored hash of the whole token still decides whether it is live: the
 *            proof says "we made this", never "this is valid".
 *   before   a token made without a key (or before 2026-12-22, or under another key) carries no proof. It stays as valid as
 *            it was; only the gate treats it with more care. In a cookie it gets the proof attached the first time it was
 *            right: `<token>~<HMAC of the token>` (`withProof`, `readProof`). The token itself, and so its row, never changes.
 *
 * The key is set once per process (`setTokenProofKey`: the app and the worker, from FACTORY_COOKIE_SECRET). When that secret is
 * changed, every token becomes one "from before": nobody is thrown out, each browser and device passes the gate's careful
 * way once and gets a new proof; right after the change the first requests of many people may wait a moment.
 */
const SECRET_BYTES = 32
const RANDOM_BYTES = 16

/** What a token is for. Portal: the session, and the sign-in, invitation and password links (their prefix says which). */
export type TokenKind = 'office-session' | 'office-invitation' | 'office-reset' | 'portal' | 'device' | 'enrolment' | 'link'

let key: Uint8Array | null = null

/** Sets the key of this process, derived from the server's cookie secret; null forgets it (tokens are then made without a proof). */
export function setTokenProofKey(serverSecret: string | null): void {
  key = serverSecret === null ? null : new Uint8Array(hkdfSync('sha256', serverSecret, '', 'factory token proof v1', 32))
}

const proofOf = (by: Uint8Array, kind: TokenKind, ids: string, random: Uint8Array): Buffer =>
  createHmac('sha256', by).update(`${kind}\n${ids}.`, 'utf8').update(random).digest().subarray(0, SECRET_BYTES - RANDOM_BYTES)

/** The 32 bytes of a new token's secret: random, with the proof in the second half when the process has a key. `ids` is all that stands before it. */
export function tokenSecret(kind: TokenKind, ids: string, random: (size: number) => Uint8Array = randomBytes): Uint8Array {
  const bytes = random(SECRET_BYTES)
  if (key === null || bytes.length !== SECRET_BYTES) return bytes
  const secret = Uint8Array.from(bytes)
  secret.set(proofOf(key, kind, ids, secret.subarray(0, RANDOM_BYTES)), RANDOM_BYTES)
  return secret
}

const SEAL = '~'
const sealOf = (by: Uint8Array, kind: TokenKind, token: string): string =>
  createHmac('sha256', by).update(`cookie~${kind}\n${token}`, 'utf8').digest().subarray(0, SECRET_BYTES - RANDOM_BYTES).toString('base64url')

/** The token as a cookie holds it: itself when it carries the proof, else with the proof attached. Without a key, itself. */
export function withProof(kind: TokenKind, token: string): string {
  return key === null || carriesProof(kind, token) ? token : `${token}${SEAL}${sealOf(key, kind, token)}`
}

/** What a cookie holds: the token alone, and whether this server's proof is in it or attached to it. A wrong attachment is only no proof. */
export function readProof(kind: TokenKind, value: string): { readonly token: string; readonly proven: boolean } {
  const at = value.indexOf(SEAL)
  if (at < 0) return { token: value, proven: carriesProof(kind, value) }
  const token = value.slice(0, at)
  if (key === null) return { token, proven: false }
  const given = Buffer.from(value.slice(at + 1), 'utf8')
  const right = Buffer.from(sealOf(key, kind, token), 'utf8')
  return { token, proven: given.length === right.length && timingSafeEqual(given, right) }
}

/** This server made the token, for this use. Constant time; no database. */
export function carriesProof(kind: TokenKind, token: string): boolean {
  const dot = token.lastIndexOf('.')
  if (key === null || dot < 1) return false
  const secret = Buffer.from(token.slice(dot + 1), 'base64url')
  if (secret.length !== SECRET_BYTES) return false
  return timingSafeEqual(proofOf(key, kind, token.slice(0, dot), secret.subarray(0, RANDOM_BYTES)), secret.subarray(RANDOM_BYTES))
}
