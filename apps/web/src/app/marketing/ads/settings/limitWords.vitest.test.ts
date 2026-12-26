/** Ads settings › Limits in words. Every name and number is made up. */
import { describe, expect, it } from 'vitest'
import type { AdsLimitRow } from '@nexus/shared/ads-settings'
import { bidOf, gateWord, inOrder, lineSays, raiseName, shownOf, tooFast } from './limitWords'

const row = (over: Partial<AdsLimitRow> = {}): AdsLimitRow => ({ id: 'IT', market: 'IT', currency: 'EUR', level: 'MARKET', scopeId: 'IT', name: 'IT', imageUrl: null, version: 1, updatedAt: null, updatedBy: null, stage: null, targetAcosPct: { value: 28, from: null }, minBidCents: { value: 5, from: null }, maxBidCents: { value: 150, from: null }, maxChangePct: null, older: null, month: null, gone: null, ...over })
describe('the numbers of a line', () => {
  it('its own, or from the line over it, or none', () => {
    expect([shownOf(row(), 'target'), shownOf(row({ maxBidCents: { value: 150, from: 'IT' } }), 'hi'), shownOf(row(), 'step')]).toEqual([{ words: '28%', under: null, own: true }, { words: '€1.50', under: 'from Italy', own: false }, { words: 'Not set', under: null, own: false }])
  })
  it('two highest bids: the lower one holds and is the one that is shown', () => {
    expect([bidOf(row({ older: { maxBidCents: 120 } }), 'hi'), bidOf(row({ older: { maxBidCents: 200 } }), 'hi'), shownOf(row({ older: { maxBidCents: 120 } }), 'hi').under]).toEqual([{ value: 120, from: null, old: true }, { value: 150, from: null, old: false }, 'from the old limits'])
  })
  it('money a person may not see is hidden, not "not set"', () => { const { maxBidCents: _, ...hidden } = row(); expect(shownOf(hidden as AdsLimitRow, 'hi').words).toBe('Hidden') })
})
describe('the table', () => {
  it('each market first, then its categories and products', () => {
    const rows = [row({ id: 'p', level: 'PRODUCT' }), row({ id: 'DE', market: 'DE' }), row(), row({ id: 'c', level: 'CATEGORY' })]
    expect(inOrder({ markets: [{ code: 'IT', currency: 'EUR', write: true }, { code: 'DE', currency: 'EUR', write: true }], rows }).map((r) => r.id)).toEqual(['IT', 'c', 'p', 'DE'])
    expect([lineSays(row({ level: 'PRODUCT' })), lineSays(row({ gone: 'x' }))]).toEqual(['Product, only in Italy', 'It is gone: these numbers hold nothing'])
  })
  it('money that goes faster than the days', () => { expect([tooFast(50, 100, 10, 30), tooFast(35, 100, 10, 30), tooFast(5, 0, 1, 30)]).toEqual([true, false, false]) })
  it('the words of the server in short', () => { expect([gateWord('spend_ceiling'), gateWord('new_one'), raiseName({ grain: 'PORTFOLIO', label: 'the Lamps portfolio', scopeId: 'x' }), raiseName({ grain: 'MARKET', label: 'the IT market', scopeId: 'IT' })]).toEqual(['Budgets up in a day', 'A limit', 'Lamps', 'Italy']) })
})
