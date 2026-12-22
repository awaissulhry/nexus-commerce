import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { FastifyReply, FastifyRequest } from 'fastify'

/**
 * A browser this person was in with before: after every right sign-in of a person who may have a password, their browser keeps a signed
 * mark. It opens nothing by itself. It only says whose wrong tries are whose: a stranger who types an address again and again locks that
 * address for strangers, never the person's own browser, which has a count of its own (password.ts).
 *
 *   `__Host-factory_portal_known` = up to 4 marks (a shared computer), the newest first, `<tenant>.<user>.<device>.<made>.<mac>` each,
 *   HttpOnly, Secure, SameSite=Lax, 180 days. The mac is an HMAC over all of it and the e-mail address, so a mark holds for one person
 *   under one address, cannot be made by hand and does not say the address. A mark that does not hold is no mark: nobody is told.
 */

export const KNOWN_COOKIE = '__Host-factory_portal_known'
export const KNOWN_TTL_MS = 180 * 24 * 60 * 60_000
const MOST = 4
const cookie = { path: '/', secure: true, sameSite: 'lax' as const, httpOnly: true }

export interface KnownBrowser {
  readonly tenantId: string
  readonly userId: string
  /** The random name of the browser: its own count of wrong tries stands under it. */
  readonly device: string
}

const macOf = (key: Uint8Array, parts: readonly string[], email: string): string => createHmac('sha256', key).update(`known-browser|v1|${parts.join('|')}|${email}`, 'utf8').digest('hex')
const same = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
const marksOf = (request: FastifyRequest): string[] => (request.cookies?.[KNOWN_COOKIE] ?? '').split('~').filter((mark) => mark !== '' && mark.length <= 300).slice(0, MOST)

/** The mark of this browser that holds for an address now, or null. */
export function knownBrowserOf(key: Uint8Array, request: FastifyRequest, email: string, now: Date): KnownBrowser | null {
  for (const mark of marksOf(request)) {
    const parts = mark.split('.')
    if (parts.length !== 5) continue
    const [tenantId, userId, device, made, mac] = parts as [string, string, string, string, string]
    const age = now.getTime() - Number.parseInt(made, 36)
    if (!(age >= 0 && age < KNOWN_TTL_MS) || !same(mac, macOf(key, [tenantId, userId, device, made], email))) continue
    return { tenantId, userId, device }
  }
  return null
}

/** Marks this browser after a right sign-in; the marks of other people in it stay. */
export function markKnownBrowser(key: Uint8Array, reply: FastifyReply, person: { readonly tenantId: string; readonly userId: string; readonly email: string }, now: Date): void {
  const parts = [person.tenantId, person.userId, randomBytes(16).toString('hex'), now.getTime().toString(36)]
  const own = `${person.tenantId}.${person.userId}.`
  const marks = [[...parts, macOf(key, parts, person.email)].join('.'), ...marksOf(reply.request).filter((mark) => !mark.startsWith(own))].slice(0, MOST)
  void reply.setCookie(KNOWN_COOKIE, marks.join('~'), { ...cookie, maxAge: Math.floor(KNOWN_TTL_MS / 1000) })
}
