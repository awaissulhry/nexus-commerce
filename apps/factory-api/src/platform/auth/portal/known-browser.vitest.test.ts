import type { FastifyReply, FastifyRequest } from 'fastify'
import { describe, expect, it } from 'vitest'
import { KNOWN_COOKIE, KNOWN_TTL_MS, knownBrowserOf, markKnownBrowser } from './known-browser'

/** The mark of a browser a person was in with: for one person under one address, never made by hand, up to four people in one browser. */

const KEY = Buffer.from('a key of the test, 32 bytes long')
const NOW = new Date('2026-12-22T09:00:00.000Z')
const PAOLO = { tenantId: 't-1', userId: 'u-1', email: 'paolo@people.example.com' }
const request = (value?: string) => ({ cookies: value === undefined ? {} : { [KNOWN_COOKIE]: value } }) as unknown as FastifyRequest
/** The cookie after a right sign-in in a browser that held `before`. */
function marked(person: typeof PAOLO, before?: string, now = NOW): { value: string; options: Record<string, unknown> } {
  let set = { value: '', options: {} as Record<string, unknown> }
  markKnownBrowser(KEY, { request: request(before), setCookie: (_name: string, value: string, options: Record<string, unknown>) => void (set = { value, options }) } as unknown as FastifyReply, person, now)
  return set
}

describe('a known browser', () => {
  it('holds for its person under their address, for 180 days', () => {
    const { value, options } = marked(PAOLO)
    expect(options).toMatchObject({ httpOnly: true, secure: true, sameSite: 'lax', path: '/' })
    expect(value).not.toContain('paolo')
    expect(knownBrowserOf(KEY, request(value), PAOLO.email, NOW)).toMatchObject({ tenantId: 't-1', userId: 'u-1' })
    expect(knownBrowserOf(KEY, request(value), 'anna@people.example.com', NOW)).toBeNull()
    expect(knownBrowserOf(KEY, request(value), PAOLO.email, new Date(NOW.getTime() + KNOWN_TTL_MS))).toBeNull()
    expect(knownBrowserOf(KEY, request(), PAOLO.email, NOW)).toBeNull()
  })
  it('is never made by hand: another key, another person, another name of the browser', () => {
    const { value } = marked(PAOLO)
    expect(knownBrowserOf(Buffer.from('another key of the test, 32 byte'), request(value), PAOLO.email, NOW)).toBeNull()
    expect(knownBrowserOf(KEY, request(value.replace('u-1', 'u-2')), PAOLO.email, NOW)).toBeNull()
    const parts = value.split('.')
    for (const forged of ['x', '....', [...parts.slice(0, 2), 'f'.repeat(32), ...parts.slice(3)].join('.'), parts.slice(0, 4).join('.')]) expect(knownBrowserOf(KEY, request(forged), PAOLO.email, NOW)).toBeNull()
  })
  it('keeps the other people of a shared computer, four at most, each once', () => {
    let value = marked(PAOLO).value
    for (const n of [2, 3, 4]) value = marked({ tenantId: 't-1', userId: `u-${n}`, email: `p${n}@people.example.com` }, value).value
    expect(knownBrowserOf(KEY, request(value), PAOLO.email, NOW)).not.toBeNull()
    value = marked(PAOLO, value).value
    expect(value.split('~')).toHaveLength(4)
    value = marked({ tenantId: 't-1', userId: 'u-5', email: 'p5@people.example.com' }, value).value
    expect(value.split('~')).toHaveLength(4)
    expect(knownBrowserOf(KEY, request(value), 'p2@people.example.com', NOW)).toBeNull()
    expect(knownBrowserOf(KEY, request(value), PAOLO.email, NOW)).not.toBeNull()
  })
})
