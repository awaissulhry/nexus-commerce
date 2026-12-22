import { describe, expect, it } from 'vitest'
import { linkWay, loginState, type LoginFacts } from './logins'

/** One state per login, and the link that fits it. */
const NOW = new Date('2026-12-22T09:00:00Z')
const DAY = 86_400_000
const facts = (over: Partial<LoginFacts>): LoginFacts => ({ status: 'ACTIVE', everCameIn: true, linkOpen: false, asks: false, accessUntil: null, door: 'OPEN', ...over })
const state = (over: Partial<LoginFacts>) => loginState(facts(over), NOW)

describe('where a login stands', () => {
  it('has one state in words', () => {
    expect(state({})).toBe('SIGNS_IN')
    expect(state({ accessUntil: new Date(NOW.getTime() + 5 * DAY) })).toBe('ENDS_SOON')
    expect(state({ accessUntil: new Date(NOW.getTime() - DAY), asks: true })).toBe('ENDED')
    expect(state({ asks: true })).toBe('ASKS')
    expect(state({ linkOpen: true })).toBe('LINK_WAITS')
    expect(state({ status: 'SUSPENDED', asks: true })).toBe('PAUSED')
    expect(state({ status: 'INVITED', everCameIn: false, linkOpen: true })).toBe('LINK_WAITS')
    expect(state({ status: 'INVITED', everCameIn: false })).toBe('NO_LINK')
    expect(state({ status: 'DEACTIVATED', everCameIn: false })).toBe('NO_LINK')
    expect(state({ status: 'DEACTIVATED' })).toBeNull()
  })
  it('never says "signs in" of somebody who did not come in yet', () => {
    expect(state({ everCameIn: false })).toBe('NEVER_IN')
    expect(state({ everCameIn: false, accessUntil: new Date(NOW.getTime() + 5 * DAY) })).toBe('NEVER_IN')
    // A link that waits, an ask, a pause and a closed door say more.
    expect(state({ everCameIn: false, linkOpen: true })).toBe('LINK_WAITS')
    expect(state({ everCameIn: false, asks: true })).toBe('ASKS')
    expect(state({ everCameIn: false, status: 'SUSPENDED' })).toBe('PAUSED')
    expect(state({ everCameIn: false, door: 'OFF' })).toBe('DOOR_CLOSED')
  })
  it('never "signs in" behind a closed door; a pause and an ended access keep their own words', () => {
    for (const door of ['OFF', 'BLOCKED'] as const) {
      expect(state({ door })).toBe('DOOR_CLOSED')
      expect(state({ door, asks: true })).toBe('DOOR_CLOSED')
      expect(state({ door, status: 'INVITED', everCameIn: false, linkOpen: true })).toBe('DOOR_CLOSED')
      expect(state({ door, status: 'SUSPENDED' })).toBe('PAUSED')
      expect(state({ door, accessUntil: new Date(NOW.getTime() - DAY) })).toBe('ENDED')
    }
  })
})

describe('the link the office can give', () => {
  const way = (over: Partial<Parameters<typeof linkWay>[0]>, mailReady = false) => linkWay({ status: 'ACTIVE', everCameIn: true, kind: 'CUSTOMER', state: 'SIGNS_IN', door: 'OPEN', ...over }, mailReady)
  it('is the invitation until the first visit, with and without mail', () => {
    for (const mail of [true, false]) expect(way({ status: 'INVITED', everCameIn: false }, mail)).toBe('INVITATION')
    expect(way({ status: 'DEACTIVATED', everCameIn: false }, true)).toBe('INVITATION')
  })
  it('afterwards only while no mail can go: a new password for a customer, 15 minutes for the others; never for a paused or ended login', () => {
    expect(way({})).toBe('PASSWORD')
    expect(way({ kind: 'SUPPLIER' })).toBe('SIGN_IN')
    expect(way({ everCameIn: false, state: 'NEVER_IN' })).toBe('PASSWORD')
    expect(way({}, true)).toBeNull()
    expect(way({ status: 'SUSPENDED' })).toBeNull()
    expect(way({ state: 'ENDED' })).toBeNull()
    // An invitation opens a portal that is off; nothing opens the one of a blocked organisation.
    expect(way({ door: 'OFF', state: 'DOOR_CLOSED' })).toBeNull()
    expect(way({ door: 'OFF', state: 'DOOR_CLOSED', status: 'INVITED', everCameIn: false })).toBe('INVITATION')
    expect(way({ door: 'BLOCKED', state: 'DOOR_CLOSED', status: 'INVITED', everCameIn: false })).toBeNull()
  })
})
