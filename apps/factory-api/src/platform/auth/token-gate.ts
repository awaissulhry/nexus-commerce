import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { carriesProof, readProof, setTokenProofKey, withProof, type TokenKind } from '@nexus/factory-domain/auth/token-proof'
import { saidAlways } from '@nexus/factory-domain/core/errors'
import { clientAddressOf } from '../../core/client-address'
import { ApiError } from '../../core/errors'
import { networkOf } from '../abuse/guard'
import { tokenHash } from './sessions/secrets'

/**
 * The gate in front of every token a request brings: a session is checked before its scope is opened. A token names the scope
 * its row is read in (tenant, party, site).
 *
 *   with the server's proof (factory-domain auth/token-proof.ts): straight on, no count, no limit. Every token made since 2026-12-22.
 *   from before, known to be right: straight on. A session, a portal session and a device that were once right are
 *     remembered here, and their cookie gets the proof attached with that answer, so the old kind dies out by itself.
 *   from before, not known: one look in the database, as always, but only so many different ones a minute: for each network (an
 *     IPv4 address, an IPv6 /64), and for all together, where a quiet network still gets its few. Over the limit: 429 with
 *     Retry-After, never 401, so no page signs anybody out.
 *   a device, and signing out: never refused here, whatever everybody else does. A floor tablet, a line TV and a call for help do not
 *     stop at this door, and a shared computer never keeps the person before.
 *
 * The gate decides only whether the database may be asked. Whether a session is live is decided there, by its row and hash, as before.
 *
 * The gate also remembers which sessions had ended when they were looked up: a request with such a cookie counts for its network
 * (core/urgent.ts callerOf), as one without a cookie does.
 *
 * Every `parse…Token(…)` of the API stands inside `admitted(…)`; token-gate.vitest.test.ts holds that. The memory is this
 * process's own: after a restart a token from before is looked up once more.
 */
export const TOKEN_GATE = {
  windowMs: 60_000,
  /** Different unknown tokens a minute from one network. */
  perNetwork: 120,
  /** Different unknown tokens a minute from everybody together … */
  all: 1_200,
  /** … beyond which each network still gets this many. */
  quiet: 3,
  /** Tokens from before that were right, and as many of sessions that have ended; the longest unused is forgotten first. */
  remembered: 20_000,
} as const

interface Window {
  readonly endsAt: number
  readonly seen: Set<string>
  readonly byNetwork: Map<string, number>
}

function keep(map: Map<string, true>, hash: string): void {
  map.delete(hash)
  map.set(hash, true)
  if (map.size > TOKEN_GATE.remembered) map.delete(map.keys().next().value!)
}

export class TokenGate {
  private readonly right = new Map<string, true>()
  private readonly ended = new Map<string, true>()
  private window: Window | null = null

  constructor(private readonly now: () => number = Date.now) {}

  /** Lets an unknown token through to its one look, or returns how long to wait, in ms. */
  look(address: string, hash: string): number {
    if (this.right.delete(hash)) {
      this.right.set(hash, true)
      return 0
    }
    const at = this.now()
    let window = this.window
    if (!window || window.endsAt <= at) window = this.window = { endsAt: at + TOKEN_GATE.windowMs, seen: new Set(), byNetwork: new Map() }
    if (window.seen.has(hash)) return 0
    const network = networkOf(address)
    const count = window.byNetwork.get(network) ?? 0
    if (count >= TOKEN_GATE.perNetwork || (window.seen.size >= TOKEN_GATE.all && count >= TOKEN_GATE.quiet)) return window.endsAt - at
    window.seen.add(hash)
    window.byNetwork.set(network, count + 1)
    return 0
  }

  /** The token was right: it needs no look any more. */
  remember(hash: string): void {
    keep(this.right, hash)
  }

  /** The session of this token was looked up: it has ended (`true`), or it is live. */
  looked(hash: string, ended: boolean): void {
    if (ended) keep(this.ended, hash)
    else this.ended.delete(hash)
  }

  /** Whether the session of this token had ended when it was looked up last. */
  hasEnded(hash: string): boolean {
    return this.ended.has(hash)
  }
}

declare module 'fastify' {
  interface FastifyInstance {
    readonly tokenGate: TokenGate
  }
}

/** Gives the app its gate and its key (buildApp, after the cookies and before any authenticator runs). */
export function installTokenGate(app: FastifyInstance, serverSecret: string, now?: () => number): void {
  setTokenProofKey(serverSecret)
  app.decorate('tokenGate', new TokenGate(now))
  // A route without an access check of its own (a line TV's, a sign-out, an invitation) settles as its answer leaves. The others
  // settle right after the check (core/app.ts), before the route may set a newer cookie.
  app.addHook('onSend', async (request, reply) => settleTokens(request, reply))
}

const gateOf = (request: FastifyRequest): TokenGate | undefined => (request.server as Partial<FastifyInstance> | undefined)?.tokenGate

/** The tokens whose cookie carried the proof attached, per request. */
const attached = new WeakMap<FastifyRequest, Set<string>>()

/** The token a cookie holds, without the proof that may be attached to it; null for none. */
export function cookieToken(request: FastifyRequest, name: string, kind: TokenKind): string | null {
  const value = request.cookies?.[name]
  if (typeof value !== 'string' || value === '') return null
  const { token, proven } = readProof(kind, value)
  if (proven) {
    const set = attached.get(request) ?? new Set<string>()
    attached.set(request, set.add(`${kind} ${token}`))
  }
  return token
}

const isProven = (request: FastifyRequest, kind: TokenKind, value: string): boolean => attached.get(request)?.has(`${kind} ${value}`) === true || carriesProof(kind, value)

/** The office reads it, and so do a portal and whoever holds a link (they with "voi": factory-domain core/said-to-outside). */
export const TOO_MANY_LOOKS = saidAlways('Too many people are being checked at the moment. Try again in a minute; you stay signed in.', 'Adesso controlliamo troppe persone insieme. Riprova tra un minuto: resti nell’app.')

/**
 * The parsed token, when the database may be asked in the scope it names; null stays null. Throws 429 for one token too many
 * from before, except for a device and with `'always'` (signing out). Put it around every parse…Token(…), before any scope is opened.
 */
export function admitted<T extends { readonly value: string }>(request: FastifyRequest, token: T | null, kind: TokenKind, when: 'limited' | 'always' = 'limited'): T | null {
  if (token !== null && (kind === 'office-session' || kind === 'portal')) looks.set(request, token.value)
  if (token === null || kind === 'device' || when === 'always' || isProven(request, kind, token.value)) return token
  const waitMs = gateOf(request)?.look(clientAddressOf(request), tokenHash(token.value)) ?? 0
  if (waitMs > 0) {
    waits.set(request, waitMs)
    throw new ApiError('rate_limited', TOO_MANY_LOOKS)
  }
  return token
}

/** The session token a request was looked up with, until it was found live. */
const looks = new WeakMap<FastifyRequest, string>()
const waits = new WeakMap<FastifyRequest, number>()
const owed = new WeakMap<FastifyRequest, (reply: FastifyReply) => void>()

/** The token was right. From before: it is remembered, and `renew` puts the same token with the proof into its cookie. */
export function wasRight(request: FastifyRequest, token: { readonly value: string }, kind: TokenKind, renew?: (reply: FastifyReply) => void): void {
  if (looks.delete(request)) gateOf(request)?.looked(tokenHash(token.value), false)
  if (isProven(request, kind, token.value)) return
  gateOf(request)?.remember(tokenHash(token.value))
  if (renew) owed.set(request, renew)
}

/** The access check found no session: the one its cookie named, if any, has ended. */
export function noSession(request: FastifyRequest): void {
  const value = looks.get(request)
  if (value !== undefined) gateOf(request)?.looked(tokenHash(value), true)
}

/** The answer sets or clears such a cookie itself: what it says holds, not the proof of the one the request brought. */
export function nothingOwed(request: FastifyRequest): void {
  owed.delete(request)
}

/** The cookie a token from before is owed, and how long a refused one is to wait. Harmless a second time. */
export function settleTokens(request: FastifyRequest, reply: FastifyReply): void {
  const renew = owed.get(request)
  owed.delete(request)
  renew?.(reply)
  const waitMs = waits.get(request)
  if (waitMs !== undefined) void reply.header('retry-after', Math.max(1, Math.ceil(waitMs / 1000)))
}

export { withProof }
