import { saidAlways } from '@nexus/factory-domain/core/errors'
import type { FastifyReply, FastifyRequest } from 'fastify'
import type { Redis } from 'ioredis'
import { failoverStore, memoryAbuseStore, redisAbuseStore, type AbuseStore, type WindowCount } from '../platform/abuse/store'
import { clientNetworkOf } from './client-address'
import type { RequestContext } from './context'
import { ApiError } from './errors'
import { sessionSeenOf } from './manifest'
import { callerOf, isUrgent, networkKeyOf, urgentKeyOf } from './urgent'

/**
 * The API's request limits (B-W2b-GF6, the Owner's decision of 11-15 on B-W2b-F57; PLT-244, A1 §3.10 "rate limits on every
 * public route"). Before, every request counted on its client address alone (core/client-address.ts), so an office and its
 * floor tablets behind one public address (NAT) shared one 300 a minute. Now:
 *
 *   budget     PERSON_A_MINUTE per signed-in PERSON, from whatever address: the person of the session the access check read
 *              (an office user, the operator signed in on a floor device, a portal person, the holder of a one-off link),
 *              key `person:<audience>:<id>`. A request without a session (a public route: health, sign-in, public links;
 *              a session that opens nothing; a route that does not exist) spends 300 a minute of its caller,
 *              key `anonymous:<caller>`. Counted AFTER the access check (core/manifest.ts), so the person is the one the
 *              session proved: a forged cookie names nobody, and nobody can spend another person's budget.
 *   ceiling    3000 a minute per CALLER over every request, signed in or not, counted as the request arrives, before any
 *              session is read (a flood costs no database work).
 *   house      30000 a minute per NETWORK over every request that is not urgent and that its caller's ceiling let through. Key `house:<network>`.
 *   caller     (core/urgent.ts callerOf) a request whose cookie carries the server's proof counts for that cookie,
 *              `token:<hash>`; every other one, and one whose session has ended, for its network, `address:<network>`. So
 *              everybody of a house has their own number, and the network's is for the requests that bring no live session.
 *              Without a session only a device spends a budget of its own.
 *   urgent     a call for help and an injury report (`urgent` in the route's manifest entry, core/urgent.ts) count in neither of the
 *              two above: a number of their own as high as the ceiling, by the device or session itself, so that nothing else
 *              behind the same address can stop them.
 *   own limit  a route with its own `config.rateLimit` (sign-in, password reset, codes, links, floor devices; counted by
 *              @fastify/rate-limit, core/security.ts, by address or by its own key) keeps it INSTEAD of the budget, as
 *              before; the ceiling counts it too.
 *
 * One page asks the API 11 to 27 things as it opens, an order's page 66 (measured 2026-12-22): a person's 1500 are 22 orders in a minute, in several tabs.
 * Wherever an address is counted, its network is meant (core/client-address.ts `clientNetworkOf`): an IPv4 address whole, IPv6 by its /64.
 *
 * `budgetKeyOf` is the one place that decides whose budget a request spends. The counters are fixed windows from the
 * first hit (platform/abuse/store.ts): in Redis under the rate-limit namespace (core/app.ts rateLimitNamespace: shared by
 * every replica), in this process's memory while Redis does not answer (each replica then counts on its own, which still
 * limits) and in an app without Redis (tests). Over a limit: 429 `rate_limited` in words, with Retry-After.
 */

export interface RequestLimits {
  /** Requests per signed-in person per window. */
  readonly max: number
  /** Requests without a session per caller per window. */
  readonly anonymousMax: number
  /** Requests per caller per window over every request (signed in or not): the ceiling. */
  readonly perAddressMax: number
  /** Requests per network per window, whoever they count for. */
  readonly houseMax: number
  readonly timeWindowMs: number
}

/** The Owner's number: 1500 a minute per person (2026-12-22). Theirs to change; nothing else follows from it. */
export const PERSON_A_MINUTE = 1500

/** Per person the Owner's number; without a session 300, and 3000 over everything, per caller. The Owner's number: 30,000 a minute per network, 2026-12-23. */
export const DEFAULT_REQUEST_LIMITS: RequestLimits = Object.freeze({ max: PERSON_A_MINUTE, anonymousMax: 300, perAddressMax: 3000, houseMax: 30_000, timeWindowMs: 60_000 })

/** The ceiling of a budget given without one (a test's): ten budgets, as 300 → 3000. */
export const CEILING_IN_BUDGETS = 10

/** The limits of an app: the Owner's numbers, or a test's budget with its own ceiling (else ten budgets). */
export function requestLimitsOf(given?: { readonly max: number; readonly timeWindowMs: number; readonly perAddressMax?: number; readonly houseMax?: number }): RequestLimits {
  if (!given) return DEFAULT_REQUEST_LIMITS
  const perAddressMax = given.perAddressMax ?? given.max * CEILING_IN_BUDGETS
  return { max: given.max, anonymousMax: given.max, timeWindowMs: given.timeWindowMs, perAddressMax, houseMax: given.houseMax ?? perAddressMax * CEILING_IN_BUDGETS }
}

/** Whose budget: the session's person, else the caller (pure: the key rule itself). */
export function budgetKey(session: RequestContext | null, caller: string): string {
  if (!session) return `anonymous:${caller}`
  return session.audience === 'link' ? `person:link:${session.linkId}` : `person:${session.audience}:${session.actorId}`
}

/** THE budget a request spends: the person of the session the access check read, else its caller. */
export function budgetKeyOf(request: FastifyRequest): string {
  const caller = callerOf(request)
  return budgetKey(sessionSeenOf(request), caller.own === 'device' ? caller.key : networkKeyOf(request))
}

export const LIMIT_WORDS = Object.freeze({
  person: saidAlways('You sent too many requests in a minute. Try again shortly.', 'Hai mandato troppe richieste in un minuto. Riprova tra poco.'),
  house: saidAlways('Many people here at once: try again in a minute.', 'Qui ci sono molte persone insieme: riprova tra un minuto.'),
})

/** The number of a whole network is used up: said as that, with a path the page knows (it is not this person's doing). */
export const HOUSE_FULL = 'limit/HOUSE'
export const houseFull = (): ApiError => new ApiError('rate_limited', LIMIT_WORDS.house, [{ path: HOUSE_FULL, message: LIMIT_WORDS.house }])

export interface RequestLimiter {
  readonly limits: RequestLimits
  /** onRequest (core/security.ts): the caller's ceiling over every request, before any session is read. */
  ceiling(request: FastifyRequest, reply: FastifyReply): Promise<void>
  /**
   * After the access check (core/manifest.ts, also when it refused): the budget of the request's person, or of its
   * caller without a session. A route with its own limit keeps that instead.
   */
  budget(request: FastifyRequest, reply: FastifyReply): Promise<void>
}

export interface RequestLimiterOptions {
  readonly limits: RequestLimits
  /** The Redis key prefix (core/app.ts rateLimitNamespace). */
  readonly namespace: string
  /** Shared counters; without it, this process's memory. */
  readonly redis?: Redis | undefined
  /** Where the switch to memory and back is logged (once each). */
  readonly log?: { warn(object: object, message: string): void; info(message: string): void }
}

const seconds = (ms: number) => Math.max(1, Math.ceil(ms / 1000))

function tell(reply: FastifyReply, max: number, window: WindowCount): void {
  void reply
    .header('x-ratelimit-limit', max)
    .header('x-ratelimit-remaining', Math.max(0, max - window.count))
    .header('x-ratelimit-reset', seconds(window.resetInMs))
}

function refuse(reply: FastifyReply, max: number, window: WindowCount, whose: 'person' | 'house'): never {
  tell(reply, max, window)
  void reply.header('retry-after', seconds(window.resetInMs))
  throw whose === 'house' ? houseFull() : new ApiError('rate_limited', LIMIT_WORDS.person)
}

export function requestLimiter(options: RequestLimiterOptions): RequestLimiter {
  const { limits, namespace } = options
  const store: AbuseStore = options.redis
    ? failoverStore(redisAbuseStore(options.redis), memoryAbuseStore(), options.log, 'the rate-limit counters')
    : memoryAbuseStore()
  const count = (key: string) => store.hit(`${namespace}${key}`, limits.timeWindowMs)
  return {
    limits,
    async ceiling(request, reply) {
      const caller = callerOf(request)
      const urgent = isUrgent(request)
      const window = await count(urgent ? urgentKeyOf(request) : caller.key)
      if (window.count > limits.perAddressMax) refuse(reply, limits.perAddressMax, window, caller.own ? 'person' : 'house')
      // Only what the caller's own number let through counts for the house, and never something urgent.
      if (urgent) return
      const house = await count(`house:${clientNetworkOf(request)}`)
      if (house.count > limits.houseMax) refuse(reply, limits.houseMax, house, 'house')
    },
    async budget(request, reply) {
      if (request.routeOptions.config?.rateLimit !== undefined || isUrgent(request)) return
      const key = budgetKeyOf(request)
      const max = key.startsWith('person:') ? limits.max : limits.anonymousMax
      const window = await count(key)
      if (window.count > max) refuse(reply, max, window, key.startsWith('anonymous:address:') ? 'house' : 'person')
      tell(reply, max, window)
    },
  }
}
