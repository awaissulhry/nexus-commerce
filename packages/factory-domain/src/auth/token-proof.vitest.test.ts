import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '../core/ids'
import { linkTokenHash, matchesLinkHash, mintLinkToken, parseLinkToken } from '../links/token'
import { matchesPortalToken, mintPortalToken, parsePortalToken, portalTokenHash } from './portal/token'
import { carriesProof, readProof, setTokenProofKey, tokenSecret, withProof } from './token-proof'

const SECRET = 'a-server-secret-only-for-this-test-0123456789'
const portal = () => mintPortalToken('session', { tenantId: newId(), scopeId: newId(), userId: newId() })
const link = () => mintLinkToken({ tenantId: newId(), partyId: newId(), linkId: newId() })
/** A token as it was made before there was a proof. */
const before = <T>(make: () => T): T => {
  setTokenProofKey(null)
  try {
    return make()
  } finally {
    setTokenProofKey(SECRET)
  }
}

beforeEach(() => setTokenProofKey(SECRET))
afterEach(() => setTokenProofKey(null))

describe('the proof inside a token', () => {
  it('is in every token the server makes, and changes neither its shape nor how it is stored and compared', () => {
    const [p, l] = [portal(), link()]
    expect(carriesProof('portal', p.value)).toBe(true)
    expect(carriesProof('link', l.value)).toBe(true)
    expect(p.value).toHaveLength(before(portal).value.length)
    expect(l.value).toHaveLength(before(link).value.length)
    expect(parsePortalToken('session', p.value)).toEqual(p)
    expect(parseLinkToken(l.value)).toEqual(l)
    expect(matchesPortalToken(p, portalTokenHash(p.value))).toBe(true)
    expect(matchesLinkHash(l, linkTokenHash(l.value))).toBe(true)
  })

  it('leaves 128 random bits in every secret', () => {
    const halves = new Set(Array.from({ length: 1_000 }, () => Buffer.from(tokenSecret('device', 'the.same.ids')).subarray(0, 16).toString('hex')))
    expect(halves.size).toBe(1_000)
  })

  it('is about these ids and this secret: any other tenant, party, person, kind or secret has none', () => {
    const token = portal()
    const parts = token.value.split('.')
    for (const at of [1, 2, 3]) expect(carriesProof('portal', parts.map((part, index) => (index === at ? newId() : part)).join('.'))).toBe(false)
    expect(carriesProof('portal', ['pl1', ...parts.slice(1)].join('.'))).toBe(false)
    const secret = Buffer.from(parts[4]!, 'base64url')
    for (const at of [0, 15, 16, 31]) {
      const changed = Buffer.from(secret)
      changed[at]! ^= 1
      expect(carriesProof('portal', [...parts.slice(0, 4), changed.toString('base64url')].join('.'))).toBe(false)
    }
    for (const text of ['', '.', 'x', 'a.b', `${parts.slice(0, 4).join('.')}.`, `${token.value}.x`]) expect(carriesProof('portal', text)).toBe(false)
  })

  it('is about one use: a link is no device, an invitation no session, though they look the same', () => {
    const l = link().value
    expect(carriesProof('link', l)).toBe(true)
    for (const kind of ['device', 'enrolment', 'office-session', 'portal'] as const) expect(carriesProof(kind, l), kind).toBe(false)
    const ids = `${newId()}.${newId()}`
    const invitation = `${ids}.${Buffer.from(tokenSecret('office-invitation', ids)).toString('base64url')}`
    expect(carriesProof('office-invitation', invitation)).toBe(true)
    for (const kind of ['office-session', 'office-reset'] as const) expect(carriesProof(kind, invitation), kind).toBe(false)
    const cookie = withProof('device', before(link).value)
    expect(readProof('device', cookie).proven).toBe(true)
    expect(readProof('office-session', cookie).proven).toBe(false)
  })

  it('is not there without the key, before it, or under another one', () => {
    const old = before(portal)
    expect(carriesProof('portal', old.value)).toBe(false)
    const token = portal()
    setTokenProofKey('another-server-secret-for-this-test-0123456789')
    expect(carriesProof('portal', token.value)).toBe(false)
    setTokenProofKey(null)
    expect(carriesProof('portal', token.value)).toBe(false)
  })
})

describe('the proof attached in a cookie', () => {
  it('goes behind a token from before, which itself stays as it was; a new token needs none', () => {
    const old = before(portal).value
    const cookie = withProof('portal', old)
    expect(cookie).toMatch(/^[A-Za-z0-9._~-]+$/)
    expect(readProof('portal', cookie)).toEqual({ token: old, proven: true })
    expect(withProof('portal', cookie.slice(0, old.length))).toBe(cookie)
    const fresh = portal().value
    expect(withProof('portal', fresh)).toBe(fresh)
    expect(readProof('portal', fresh)).toEqual({ token: fresh, proven: true })
  })

  it('wrong, cut, of another token or under another key it is only no proof: the token is read all the same', () => {
    const [one, two] = [before(portal).value, before(portal).value]
    const proof = withProof('portal', one).slice(one.length)
    expect(readProof('portal', one)).toEqual({ token: one, proven: false })
    for (const cookie of [`${two}${proof}`, `${one}~`, `${one}${proof.slice(0, -1)}`, `${one}${proof}x`, `${one}~${proof}`]) expect(readProof('portal', cookie).proven).toBe(false)
    const cookie = withProof('portal', one)
    setTokenProofKey('another-server-secret-for-this-test-0123456789')
    expect(readProof('portal', cookie)).toEqual({ token: one, proven: false })
    setTokenProofKey(null)
    expect(readProof('portal', cookie)).toEqual({ token: one, proven: false })
    expect(withProof('portal', one)).toBe(one)
  })
})
