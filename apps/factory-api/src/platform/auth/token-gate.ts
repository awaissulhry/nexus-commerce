import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { carriesProof, readProof, setTokenProofKey, withProof } from '@nexus/factory-domain/auth/token-proof'
import { clientAddressOf } from '../../core/client-address'
import { ApiError } from '../../core/errors'
import { tokenHash } from './sessions/secrets'

/**
 * The gate in front of every token a request brings: a session is checked before its scope is opened. A token names the scope
 * its row is read in (tenant, party, site).
 *
 *   with the server's proof (factory-domain auth/token-proof.ts): straight on, no count, no limit. Every token made since 2026-12-22.
 *   from before, known to be right: straight on. A session, a portal session and a device that were once right are
 *     remembered here, and their cookie gets the proof attached with that answer, so the old kind dies out by itself.
 *   from before, not known: one look in the database, as always, but only so many different ones a minute: for each client address,
 *     and for all together. Over the limit: 429 with Retry-After, never 401, so no page signs anybody out.
 *
 * A device has a limit of its own, per address only: nothing that happens elsewhere may keep a floor tablet from working.
 * The gate decides only whether the database may be asked. Whether a session is live is decided there, by its row and hash, as before.
 *
 * Every `parse…Token(…)` of the API stands inside `admitted(…)`; token-gate.vitest.test.ts holds that. The memory is this
 * process's own: after a restart a token from before is looked up once more.
 */
export const TOKEN_GATE = {
  windowMs: 60_000,
  /** Different unknown tokens a minute from one client address. */
  perAddress: 120,
  /** The same for devices (enrolled tablets and phones, enrolment codes); they share no limit with anybody else. */
  devicesPerAddress: 120,
  /** Different unknown tokens a minute from everybody together, devices not among them. */
  all: 1_200,
  /** Tokens from before that were right; the longest unused is forgotten first. */
  remembered: 20_000,
} as const

export type TokenKind = 'session' | 'device'

interface Window {
  readonly endsAt: number
  readonly seen: Set<string>
  readonly byAddress: Map<string, number>
}

export class TokenGate {
  private readonly right = new Map<string, true>()
  private readonly windows: Partial<Record<TokenKind, Window>> = {}

  constructor(private readonly now: () => number = Date.now) {}

  /** Lets an unknown token through to its one look, or returns how long to wait, in ms. */
  look(kind: TokenKind, address: string, hash: string): number {
    if (this.right.delete(hash)) {
      this.right.set(hash, true)
      return 0
    }
    const at = this.now()
    let window = this.windows[kind]
    if (!window || window.endsAt <= at) window = this.windows[kind] = { endsAt: at + TOKEN_GATE.windowMs, seen: new Set(), byAddress: new Map() }
    if (window.seen.has(hash)) return 0
    const count = window.byAddress.get(address) ?? 0
    const full = kind === 'device' ? count >= TOKEN_GATE.devicesPerAddress : count >= TOKEN_GATE.perAddress || window.seen.size >= TOKEN_GATE.all
    if (full) return window.endsAt - at
    window.seen.add(hash)
    window.byAddress.set(address, count + 1)
    return 0
  }

  /** The token was right: it needs no look any more. */
  remember(hash: string): void {
    this.right.delete(hash)
    this.right.set(hash, true)
    if (this.right.size > TOKEN_GATE.remembered) this.right.delete(this.right.keys().next().value!)
  }
}

declare module 'fastify' {
  interface FastifyInstance {
    readonly tokenGate: TokenGate
  }
}

/** Gives the app its gate and its key (buildApp, before any authenticator runs). */
export function installTokenGate(app: FastifyInstance, serverSecret: string, now?: () => number): void {
  setTokenProofKey(serverSecret)
  app.decorate('tokenGate', new TokenGate(now))
}

/** The tokens whose cookie carried the proof attached, per request. */
const attached = new WeakMap<FastifyRequest, Set<string>>()

/** The token a cookie holds, without the proof that may be attached to it; null for none. */
export function cookieToken(request: FastifyRequest, name: string): string | null {
  const value = request.cookies?.[name]
  if (typeof value !== 'string' || value === '') return null
  const { token, proven } = readProof(value)
  if (proven) {
    const set = attached.get(request) ?? new Set<string>()
    attached.set(request, set.add(token))
  }
  return token
}

const isProven = (request: FastifyRequest, value: string): boolean => attached.get(request)?.has(value) === true || carriesProof(value)

/**
 * The parsed token, when the database may be asked in the scope it names; null stays null. Throws 429 for one token too many
 * from before. Put it around every parse…Token(…), before any scope is opened.
 */
export function admitted<T extends { readonly value: string }>(request: FastifyRequest, token: T | null, kind: TokenKind = 'session'): T | null {
  if (token === null || isProven(request, token.value)) return token
  const waitMs = (request.server as Partial<FastifyInstance> | undefined)?.tokenGate?.look(kind, clientAddressOf(request), tokenHash(token.value)) ?? 0
  if (waitMs > 0) {
    waits.set(request, waitMs)
    throw new ApiError('rate_limited', 'Too many people are being checked at the moment. Try again in a minute; you stay signed in.')
  }
  return token
}

const waits = new WeakMap<FastifyRequest, number>()
const owed = new WeakMap<FastifyRequest, (reply: FastifyReply) => void>()

/** The token was right. From before: it is remembered, and `renew` puts the same token with the proof into its cookie. */
export function wasRight(request: FastifyRequest, token: { readonly value: string }, renew?: (reply: FastifyReply) => void): void {
  if (isProven(request, token.value)) return
  ;(request.server as Partial<FastifyInstance> | undefined)?.tokenGate?.remember(tokenHash(token.value))
  if (renew) owed.set(request, renew)
}

/** After the access check, whatever it said: the cookie a token from before is owed, or how long to wait. */
export function settleTokens(request: FastifyRequest, reply: FastifyReply): void {
  owed.get(request)?.(reply)
  owed.delete(request)
  const waitMs = waits.get(request)
  if (waitMs !== undefined) void reply.header('retry-after', Math.max(1, Math.ceil(waitMs / 1000)))
}

export { withProof }
