/** Settings › Developer › API keys in their new build (25 December 2026): each state and right in words, and a form that says why it waits. */
import { describe, expect, it } from 'vitest'
import { CANONICAL_SCOPES } from '@/lib/api-key-scopes'
import { AREAS, addressesOf, badAddresses, canChange, code, endsSoon, EVERYTHING, lifeWords, rightsWords, stateOf, toggled, whyHeld, type ApiKeyRow } from './keysModel'

const NOW = new Date('2026-12-25T09:00:00Z')
const key = (more: Partial<ApiKeyRow> = {}): ApiKeyRow => ({ id: 'k1', label: 'Warehouse screen', keyPrefix: 'nxk_12345678…', createdAt: '2026-12-01T08:00:00Z', lastUsed: null, revokedAt: null, scopes: ['products:read'], ipAllowlist: [], expiresAt: null, rotatedAt: null, rotatedToId: null, rotationGraceUntil: null, ...more })

describe('the state of a key', () => {
  it('works, replaced but still open, replaced, ended, switched off', () => {
    expect(stateOf(key(), NOW)).toMatchObject({ id: 'works', works: true })
    expect(stateOf(key({ rotatedAt: '2026-12-25T08:00:00Z', rotationGraceUntil: '2026-12-26T08:00:00Z' }), NOW)).toMatchObject({ id: 'soon', works: true })
    expect(stateOf(key({ rotatedAt: '2026-12-20T08:00:00Z', rotationGraceUntil: '2026-12-21T08:00:00Z' }), NOW)).toMatchObject({ id: 'replaced', works: false })
    expect(stateOf(key({ expiresAt: '2026-12-24T08:00:00Z' }), NOW)).toMatchObject({ id: 'ended', works: false })
    expect(stateOf(key({ revokedAt: '2026-12-24T08:00:00Z', expiresAt: '2026-12-20T08:00:00Z' }), NOW)).toMatchObject({ id: 'off', works: false })
  })
  it('says when it was made, used and ends', () => {
    expect(lifeWords(key({ lastUsed: '2026-12-25T08:58:00Z' }), NOW)).toEqual(['Made Tue 1 Dec 09:00', 'last used 2 min ago', 'has no end'])
    expect(lifeWords(key({ expiresAt: '2027-01-04T09:00:00Z' }), NOW)).toEqual(['Made Tue 1 Dec 09:00', 'never used', 'ends on 4 Jan 2027 (10 days left)'])
    expect([endsSoon(key({ expiresAt: '2027-01-04T09:00:00Z' }), NOW), endsSoon(key({ expiresAt: '2027-03-04T09:00:00Z' }), NOW), endsSoon(key(), NOW)]).toEqual([true, false, false])
  })
})

describe('what a key opens', () => {
  it('has a box for every right of the server, and no other', () => {
    const boxes = AREAS.flatMap(({ id }) => [code(id, false), ...(canChange(id) ? [code(id, true)] : [])])
    expect([...boxes, EVERYTHING].sort()).toEqual(CANONICAL_SCOPES.map((one) => one.value).sort())
  })
  it('in words; a key without a right is told as what it is', () => {
    expect(rightsWords(['products:read', 'products:write', 'orders:read'], true)).toEqual(['Products: read and change', 'Orders: read'])
    expect(rightsWords(['admin', 'orders:read'], true)).toEqual(['Everything'])
    expect([rightsWords([], true), rightsWords([], false)]).toEqual([['No right: it opens nothing'], ['From before: it opens everything']])
  })
  it('"change" brings "read" with it, and without "read" there is no "change"', () => {
    expect(toggled([], 'stock', true)).toEqual(['stock:read', 'stock:write'])
    expect(toggled(['stock:read', 'stock:write'], 'stock', false)).toEqual([])
    expect(toggled(['stock:read', 'stock:write'], 'stock', true)).toEqual(['stock:read'])
  })
})

describe('the form', () => {
  it('says why the key cannot be made yet', () => {
    expect(whyHeld({ name: ' ', scopes: [], addresses: '' })).toBe('Give the key a name first.')
    expect(whyHeld({ name: 'A', scopes: [], addresses: '' })).toBe('Choose what the key may open.')
    expect(whyHeld({ name: 'A', scopes: ['admin'], addresses: '203.0.113.5, hello' })).toBe('This is no address: hello')
    expect(whyHeld({ name: 'A', scopes: ['admin'], addresses: '203.0.113.5\n198.51.100.0/24 2001:db8::/32' })).toBeNull()
  })
  it('reads addresses with commas, spaces or lines, each once', () => {
    expect(addressesOf(' 203.0.113.5,203.0.113.5\n10.0.0.0/8 ')).toEqual(['203.0.113.5', '10.0.0.0/8'])
    expect(badAddresses('10.0.0.0/8 nexus.example')).toEqual(['nexus.example'])
  })
})
