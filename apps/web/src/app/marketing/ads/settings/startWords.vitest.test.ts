/** Ads settings › Start here. Every name and number is made up. */
import { describe, expect, it } from 'vitest'
import type { AdsConnectionPlace, AdsLimitRow, AdsLimitsAnswer } from '@nexus/shared/ads-settings'
import type { Account, MarketRow } from './connectWords'
import { lookAt, stepsOf, type Known } from './startWords'

const market = (code: string, open: boolean, campaigns = 10, letIn = 10): MarketRow => ({ account: { profileId: code, marketplace: code, isActive: true } as Account, market: code, open, test: false, place: { id: `amazon-${code}`, channel: 'AMAZON', market: code, campaigns, letIn } as AdsConnectionPlace })
const line = (code: string, over: Partial<AdsLimitRow> = {}): AdsLimitRow => ({ id: code, market: code, currency: 'EUR', level: 'MARKET', scopeId: code, name: code, targetAcosPct: { value: 28, from: null }, maxBidCents: { value: 120, from: null }, month: { capCents: 50000, spentCents: 0, reached: false }, older: null, ...over } as AdsLimitRow)
const limits = (rows: AdsLimitRow[], write = true): AdsLimitsAnswer => ({ markets: rows.map((r) => ({ code: r.market, currency: 'EUR', write })), rows } as AdsLimitsAnswer)
const known = (over: Partial<Known> = {}): Known => ({ markets: [market('IT', true)], more: { places: [], ebay: [{ id: 'e', name: 'Lamps', error: null, readAt: null }], unread: [] }, limits: limits([line('IT')]), autonomy: 'SUGGEST', halted: false, ...over })

describe('the five steps', () => {
  it('are done only when it is true', () => { expect(stepsOf(known()).map((s) => s.done)).toEqual([true, true, true, true, true]) })
  it('a read that failed is not "to do"', () => { expect(stepsOf(known({ markets: null, limits: null, autonomy: null })).map((s) => s.done)).toEqual([null, null, null, null, null]) })
  it('an open market without a limit is not done, and is named; a market that is only read needs none', () => {
    const open = stepsOf(known({ limits: limits([line('IT', { month: null })]) }))[3]!, closed = stepsOf(known({ limits: limits([line('IT', { month: null })], false) }))[3]!
    expect([open.done, open.sum, closed.done]).toEqual([false, 'A limit is missing: Italy.', true])
  })
  it('says the numbers', () => { expect(stepsOf(known({ limits: limits([line('IT'), line('DE', { targetAcosPct: { value: 20, from: null } })]) })).slice(2, 4).map((s) => s.sum)).toEqual(['Ads may cost up to 20% to 28% of the sales they bring.', 'At most €500 and €500 a month, and a highest price for a click in each market.']) })
})
it('what to look at: markets that are only read, campaigns that are closed', () => { expect(lookAt(known({ markets: [market('IT', true, 10, 9), market('ES', false, 5)] })).map((l) => l.words)).toEqual(['Spain is only read: 5 campaigns without help.', '1 campaign of Italy is closed for Nexus.']) })
