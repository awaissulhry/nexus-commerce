/** Ads settings › Connections in words. Every name and number is made up. */
import { describe, expect, it } from 'vitest'
import type { AdsConnectionPlace } from '@nexus/shared/ads-settings'
import { loginWords, nextWords, rowsOf, stateWords, stepsToOpen, testedWords, type Account } from './connectWords'

const account = (over: Partial<Account> = {}): Account => ({ profileId: '1', marketplace: 'IT', region: 'EU', accountLabel: 'Lamps', mode: 'production', writesEnabledAt: '2026-01-01', lastWriteAt: null, isActive: true, lastErrorAt: null, lastError: null, tokenIssuedAt: null, tokenIssuedAtIsEstimate: false, tokenExpiresAt: null, daysToTokenExpiry: null, tokenExpiryStatus: 'no_expiry', ...over })
const place = (over: Partial<AdsConnectionPlace> = {}): AdsConnectionPlace => ({ id: 'amazon-IT', channel: 'AMAZON', market: 'IT', write: true, why: null, campaigns: 10, letIn: 6, lastReadAt: null, readThrough: null, lastChangeAt: null, ...over })
const one = (a: Partial<Account> = {}, p: Partial<AdsConnectionPlace> = {}) => rowsOf([account(a)], [place(p)])[0]!

describe('a market', () => {
  it('has two doors: a market that only plays is not open, and one that is not read is not open either', () => {
    expect([one(), one({ mode: 'sandbox' }), one({ writesEnabledAt: null }), one({ isActive: false })].map(stateWords)).toEqual(['Changes ads', 'Only reads', 'Only reads', 'Not read'])
  })
  it('GB is UK; what is read comes first, then the market with the most campaigns', () => {
    const rows = rowsOf([account({ profileId: '1', marketplace: 'GB', isActive: false }), account({ profileId: '2', marketplace: 'DE' }), account({ profileId: '3' })], [place(), place({ id: 'amazon-DE', market: 'DE', campaigns: 3 })])
    expect(rows.map((r) => r.market)).toEqual(['IT', 'DE', 'UK'])
  })
  it('opens with the steps that are still to do, and always tests the login first', () => {
    expect(stepsToOpen(one({ isActive: false, mode: 'sandbox', writesEnabledAt: null }), true)).toEqual(['read', 'login', 'real', 'open', 'campaigns'])
    expect(stepsToOpen(one({ writesEnabledAt: null }), false)).toEqual(['login', 'open'])
    // Out of the test mode the old permission is gone: it is given again.
    expect(stepsToOpen(one({ mode: 'sandbox' }, { letIn: 10 }), true)).toEqual(['login', 'real', 'open'])
  })
  it('says what is next', () => {
    expect([one(), one({}, { letIn: 9 }), one({}, { letIn: 10 }), one({ tokenExpiryStatus: 'expired' })].map(nextWords)).toEqual(['Let in 4 more campaigns', 'Let in 1 more campaign', 'Nothing to do', 'Sign in again'])
  })
})
describe('the login', () => {
  it('warns 60 days before its end', () => {
    expect([{ tokenExpiryStatus: 'ok', daysToTokenExpiry: 200 }, { tokenExpiryStatus: 'critical', daysToTokenExpiry: 20 }, { tokenExpiryStatus: 'unknown', daysToTokenExpiry: null }].map((a) => loginWords(a).words)).toEqual(['Good for 200 days', 'Ends in 20 days', 'End not known'])
  })
  it('a test in the test mode is no test', () => {
    expect([testedWords({ ok: true, ms: 420, words: null, played: false }), testedWords({ ok: true, ms: 1, words: null, played: true }), testedWords({ ok: false, ms: 9, words: 'code 401', played: false })]).toEqual(['Works, 0.4 s', 'Test mode: nobody asked Amazon', 'Does not work: code 401'])
  })
})
