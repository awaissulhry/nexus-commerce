import type { FastifyRequest } from 'fastify'
import { readProof, type TokenKind } from '@nexus/factory-domain/auth/token-proof'
import { DEVICE_COOKIE } from '../platform/auth/floor/cookies'
import { PORTAL_COOKIE } from '../platform/auth/portal/cookies'
import { SESSION_COOKIE } from '../platform/auth/sessions/cookies'
import { tokenHash } from '../platform/auth/sessions/secrets'
import { clientNetworkOf } from './client-address'

/**
 * A call for help and an injury report (`urgent: true` in the route's manifest entry; also what a screen reads to make or to hear
 * one: who and where it is after a reload, and the lists of calls), and signing out. They count in no limit that anybody else can use
 * up: a whole factory often stands behind one address, and whatever its other browsers and guests send, the red button works.
 *
 *   with the server's proof in the request's cookie (a device, an office or a portal session): a number of that token's own
 *   without it (a device from before the proof, until its first answer; nothing else): a number of the network, for urgent requests alone
 *
 * Each number is as high as the address ceiling, so a machine gone wrong is still stopped (core/rate-limit.ts).
 */
export const isUrgent = (request: FastifyRequest): boolean => request.routeOptions?.config?.manifest?.urgent === true

const COOKIES: readonly (readonly [name: string, kind: TokenKind])[] = [
  [DEVICE_COOKIE, 'device'],
  [SESSION_COOKIE, 'office-session'],
  [PORTAL_COOKIE, 'portal'],
]

const known = new WeakMap<FastifyRequest, string>()

/**
 * Who a request counts for before any session is read: its own cookie, when that carries the server's proof (`token:<hash>`), else its
 * network (`address:<network>`). Asked as a request arrives, before the cookies are read: it reads the header itself. Once per request.
 */
export function callerKeyOf(request: FastifyRequest): string {
  const seen = known.get(request)
  if (seen !== undefined) return seen
  let key = `address:${clientNetworkOf(request)}`
  const header = request.headers.cookie
  const cookies = header ? request.server.parseCookie(header) : {}
  for (const [name, kind] of COOKIES) {
    const value = cookies[name]
    if (!value) continue
    const { token, proven } = readProof(kind, value)
    if (!proven) continue
    key = `token:${tokenHash(token)}`
    break
  }
  known.set(request, key)
  return key
}

/** Whose number an urgent request spends. */
export const urgentKeyOf = (request: FastifyRequest): string => `urgent:${callerKeyOf(request)}`
